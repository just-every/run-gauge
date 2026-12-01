import { estimateStaffing } from './estimate-staffing'
import { canonicalJson, sha256 } from '../modules/import-kit/src/d1/index'
import type { Bindings } from '../auth.server'
import { type Row, need } from './model'
import { type Transaction, all } from './store'
import { type CommercialProposalDocument, proposalMoney } from './commercial-proposal-document'

export type ScopeResolution = 'milestone' | 'retainer'
export const scopeReviewType = 'signed-scope-review'
export const scopeResolutionLabel = { milestone: 'Milestone fee', retainer: 'Retainer fee' }

export function scopeBillingClauses(d: CommercialProposalDocument) {
 const sow = d.statementOfWork
 if (!sow) return []
 return [
  { key: 'milestone' as const, quote: `Bill ${proposalMoney(d.currency, sow.milestone.amountMinor)} for ${sow.milestone.name} upon approved delivery. Payment due ${sow.milestone.due}.` },
  ...(sow.retainer ? [{ key: 'retainer' as const, quote: `Bill ${proposalMoney(d.currency, sow.retainer.feeMinor)} at the start of the ${sow.retainer.start} to ${sow.retainer.end} retainer for ${sow.retainer.service}. This fee includes the same delivery, with no separate milestone charge.` }] : []),
 ]
}

export function scopePlan(estimate: Row, proposal: Row, decision: Row, resolution: ScopeResolution) {
 const d = proposal.value.document as CommercialProposalDocument
 const sow = d.statementOfWork!
 const billing = resolution === 'retainer' ? sow.retainer : sow.milestone
 need(billing, 'Choose a billing interpretation in the signed statement of work')
 const clauses = scopeBillingClauses(d)
 const quote = (path: string, value: string) => ({ path, quote: value })
 const lines: { key: string; role: string; personId: string | null; personName: string | null; effortSeconds: number }[] = estimate.value.lines
 const staffing = lines.map((line, index) => ({
  lineKey: line.key, role: line.role, personId: line.personId, personName: line.personName,
  effortSeconds: line.effortSeconds, from: d.from, to: d.to,
  feasibleEnd: estimate.value.feasibility.find((f: { lineKey: string }) => f.lineKey === line.key)?.feasibleEnd ?? null,
  citation: quote(`/statementOfWork/roles/${index}`, sow.roles[index]),
 }))
 const plan = {
  estimateId: estimate.id, estimateRevision: estimate.revision,
  proposalId: proposal.id, proposalRevision: proposal.revision, fingerprint: proposal.value.fingerprint,
  decisionId: decision.id, decisionRevision: decision.revision, signatureEvidenceId: decision.value.signatureEvidenceId,
  opportunityId: estimate.value.opportunityId, resolution, currency: d.currency,
  scope: quote('/scope', d.scope),
  deliverables: d.deliverables.map((item, index) => quote(`/deliverables/${index}`, item)),
  exclusions: d.exclusions.map((item, index) => quote(`/exclusions/${index}`, item)),
  staffing, staffingDrafts: estimateStaffing(estimate.value), feeMinor: resolution === 'retainer' ? sow.retainer!.feeMinor : sow.milestone.amountMinor,
  effortSeconds: d.effortSeconds,
  expensesMinor: d.expenseMinor,
  billing: resolution === 'retainer'
   ? { trigger: 'period-start' as const, ...sow.retainer! }
   : { trigger: 'approved-delivery' as const, deliveryDue: d.to, ...sow.milestone },
  billingCitations: clauses.map(c => ({ ...quote('/statementOfWork/' + c.key, c.quote), selected: c.key === resolution })),
 }
 return { ...plan, digest: sha256(canonicalJson(plan)) }
}

export async function scopeReviews(env: Bindings, plan: ReturnType<typeof scopePlan>) {
 return (await all(env, 'commercialEvents')).filter(r => r.value.type === scopeReviewType &&
  r.value.proposalId === plan.proposalId && r.value.proposalRevision === plan.proposalRevision)
}

export async function scopeReviewContext(env: Bindings, tx: Transaction, proposal: Row) {
 const source = 'FROM g_commercial_proposal_authority WHERE proposal_id=? AND revision=?'
 const row = await env.DB.prepare('SELECT scope_context ' + source).bind(proposal.id, proposal.revision).first<{scope_context: string}>()
 need(row?.scope_context, 'The owner must restore access to the signed proposal before fresh review', 409)
 tx.guard('EXISTS(SELECT 1 ' + source + ' AND scope_context=?)', proposal.id, proposal.revision, row.scope_context)
 return row.scope_context
}

function reviewerAuthority(review: Row) {
 const { operatorId, operatorVersion, actorRole, grantVersion, personId, reviewContext, proposalId, proposalRevision } = review.value
 const live = `EXISTS(SELECT 1 FROM oa_operators o WHERE o.id=? AND o.version=? AND o.status='active' AND ${actorRole === 'owner'
  ? "o.role='owner'"
  : "o.role='member' AND EXISTS(SELECT 1 FROM g_grants g WHERE g.operator_id=o.id AND g.enabled=1 AND g.role=? AND g.version=? AND g.person_id IS ?)"}${personId ? " AND EXISTS(SELECT 1 FROM g_people p WHERE p.id=? AND COALESCE(json_extract(p.data,'$.privacyErased'),0)=0)" : ''})
  AND EXISTS(SELECT 1 FROM g_commercial_proposal_authority WHERE proposal_id=? AND revision=? AND scope_context=?)`
 const params = [operatorId, operatorVersion, ...(actorRole === 'owner' ? [] : [actorRole, grantVersion, personId]), ...(personId ? [personId] : []), proposalId, proposalRevision, reviewContext ?? null]
 return { live, params }
}

export async function liveScopeReview(env: Bindings, review: Row, tx?: Transaction) {
 const {live, params} = reviewerAuthority(review)
 tx?.guard(live, ...params)
 return !!(await env.DB.prepare(`SELECT ${live} AS ok`).bind(...params).first<{ok:number}>())?.ok
}

export async function approvedScopePlan(env: Bindings, tx: Transaction, estimate: Row, proposal: Row, decision: Row) {
 const milestone = scopePlan(estimate, proposal, decision, 'milestone')
 const reviews = await scopeReviews(env, milestone)
 const lead = reviews.find(r => r.value.reviewRole === 'lead')
 const finance = reviews.find(r => r.value.reviewRole === 'finance')
 need(lead && finance && lead.value.personId === estimate.value.leadId &&
  lead.value.operatorId !== finance.value.operatorId && lead.value.personId !== finance.value.personId &&
  lead.value.digest === finance.value.digest,
  'The assigned lead and finance must approve the same signed scope plan before creation', 409)
 const plan = lead.value.resolution === 'retainer' ? scopePlan(estimate, proposal, decision, 'retainer') : milestone
 need(plan.digest === lead.value.digest, 'Signed scope sources changed; review the exact plan again', 409)
 for (const review of [lead, finance]) {
  need(await liveScopeReview(env, review, tx), 'Reviewer access or proposal release changed; obtain fresh signed scope approval', 409)
  tx.observe('commercialEvents', review)
 }
 return { ...plan, reviews: [lead, finance].map(r => ({ id: r.id, revision: r.revision, role: r.value.reviewRole, reason: r.value.reason })) }
}
