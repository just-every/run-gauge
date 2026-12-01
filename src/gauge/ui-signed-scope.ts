import type { Row } from './model'
import { scopePlan, scopeResolutionLabel, scopeReviewType, type ScopeResolution } from './signed-scope'
import { finance, type Actor } from './store'
import { area, escape as e, form } from './ui-forms'
import { hours, money } from './ui-format'

const hidden = (name: string, value: string) => `<input type="hidden" name="${name}" value="${e(value)}">`
const citation = (c: { path: string; quote: unknown }) => `<q>${e(c.quote)}</q> <small>${e(c.path)}</small>`
type ReviewedPlan = ReturnType<typeof scopePlan>
const scopeAndStaffing = (plan: ReviewedPlan) => `
 <h3>Scope and staffing</h3><p>${citation(plan.scope)}</p>
 <h4>Deliverables</h4><ul>${plan.deliverables.map(c=>`<li>${citation(c)}</li>`).join('')}</ul>
 <h4>Exclusions</h4><ul>${plan.exclusions.map(c=>`<li>${citation(c)}</li>`).join('')}</ul>
 <h4>Staffing requests</h4><ul>${plan.staffing.map(s=>`<li>${citation(s.citation)} · ${e(s.personName??'Unassigned')} · ${s.from} to ${s.to} · feasible finish ${e(s.feasibleEnd??'unknown')}</li>`).join('')}</ul>`

export function convertedSignedScope(conversion: Row) {
 const plan: ReviewedPlan & { reviews: { role: 'lead' | 'finance'; reason: string }[] } = conversion.value.signedScopePlan
 const competing = plan.billingCitations.find(c=>!c.selected)
 return `<section id="signed-scope-plan" class="g-card"><h2>Signed scope delivery plan</h2>${signedScopeDraft(plan)}
  ${competing?`<details><summary>Competing signed billing clause</summary><p>${citation(competing)}</p></details>`:''}
  ${scopeAndStaffing(plan)}
  <h3>Recorded approvals</h3><ul>${plan.reviews.map(r=>`<li>${r.role==='lead'?'Lead':'Finance'} · ${e(r.reason)}</li>`).join('')}</ul>
  <p><a href="/app/engagements?edit=${e(conversion.value.engagementId)}">Open the delivery drafts</a></p></section>`
}

export function signedScopeDraft(plan: ReviewedPlan) {
 const billing = plan.billing
 const trigger = billing.trigger === 'period-start'
  ? `Retainer billing at period start · ${billing.start} to ${billing.end} · ${e(billing.service)}`
  : `Bill on approved delivery of ${e(billing.name)} · payment due ${billing.due}`
 return `<p>Draft fee budget ${money(plan.feeMinor, plan.currency)} · ${hours(plan.effortSeconds)}</p><p>${trigger}</p><ul>${plan.billingCitations.filter(c=>c.selected).map(c=>`<li>${citation(c)}</li>`).join('')}</ul>`
}

export function signedScopeReview(a: Actor, estimate: Row, proposal: Row, accepted: Row, events: Row[]) {
 const reviews = events.filter(r => r.value.type === scopeReviewType && r.value.proposalId === proposal.id && r.value.proposalRevision === proposal.revision)
 const lead = reviews.find(r => r.value.reviewRole === 'lead')
 const financial = reviews.find(r => r.value.reviewRole === 'finance')
 const own = finance(a) ? financial : lead
 const sow = proposal.value.document.statementOfWork
 const milestone = scopePlan(estimate, proposal, accepted, 'milestone')
 const plans = sow.retainer ? [milestone, scopePlan(estimate, proposal, accepted, 'retainer')] : [milestone]
 const agreed = plans.find(p => p.digest === lead?.value.digest && p.digest === financial?.value.digest)
 const feasible = estimate.value.feasibility.every((f: { complete: boolean; late?: boolean }) => f.complete && !f.late)
 const describeReview = (review?: Row) => review
  ? `${scopeResolutionLabel[review.value.resolution as ScopeResolution]} · ${e(review.value.reason)}`
  : 'Awaiting approval'
 const html = `<section id="signed-scope-plan" class="g-card"><h2>Signed scope delivery plan</h2>
  <p>Signed statement of work · proposal version ${e(proposal.value.number)} · estimate version ${e(estimate.value.number)}</p>
  ${sow.retainer ? '<p>The milestone fee and retainer fee cover the same delivery. The assigned lead and finance must approve the same billing interpretation.</p>' : '<p>The assigned lead and finance must both approve this draft plan.</p>'}
  <dl><dt>Lead review</dt><dd>${describeReview(lead)}</dd><dt>Finance review</dt><dd>${describeReview(financial)}</dd></dl>
  ${scopeAndStaffing(milestone)}
  ${feasible ? '' : '<p>Prepare a fresh estimate with feasible staffing and dates before reviewing this plan.</p>'}
  ${plans.map(p=>`<article class="g-card"><h3>${scopeResolutionLabel[p.resolution]}</h3>${signedScopeDraft(p)}
   ${feasible ? form('proposal:review-signed-scope','Record your approval',hidden('resolution',p.resolution)+hidden('digest',p.digest)+hidden('reviewRevision',own?.revision??'')+area('reason','Review reason'),estimate,`Approve ${scopeResolutionLabel[p.resolution].toLowerCase()}`,'g-bare') : ''}
  </article>`).join('')}
  ${agreed ? '<p>Both reviewers approved the same plan. Finance can create the drafts.</p>' : ''}</section>`
 return { html, digest: agreed?.digest ?? null }
}
