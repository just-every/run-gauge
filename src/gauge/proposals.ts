import { canonicalJson, sha256 } from '../modules/import-kit/src/d1/index'
import { acceptedCommercial, verifiedScopeSignature } from './commercial-proposals'
import { scopePlan, scopeReviews, scopeReviewType } from './signed-scope'
import type { Bindings } from '../auth.server'
import { type Value, type Row, need, text, integer, money, date, zone, flag, workDate, timeBillingHeld } from './model'
import { type Actor, Transaction, finance, access, fence, get, all } from './store'
import { catalog } from './catalog'
import { timeCommand } from './time'
import { assertAdHocTime } from './retainer-eligibility'
import { requireAgentScope } from './agent-grants'
import { captureSources, validateCitations, fenceProposal } from './proposal-sources'
import { billingCommand } from './billing'
import { staffingReplacement } from './recovery-feasibility'

// Agent preparation: an agent grant prepares evidence-backed
// proposals; only the person with the authority each kind needs approves or declines
// the exact revision. Approval writes the effect through the ordinary command in the
// same transaction, so every guard of that command still applies to the approver.
export const proposalKinds = ['time', 'staffing', 'billing', 'change-order'] as const

const evidenceList = (value: unknown) => {
 need(Array.isArray(value) && value.length > 0 && value.length <= 20, 'Cite between 1 and 20 evidence items')
 return value.map(item => ({ source: text(item?.source, 'Evidence source', 200), summary: text(item?.summary, 'Evidence summary'), ...(item?.record?{record:{kind:text(item.record.kind,'Source kind'),id:text(item.record.id,'Source id'),revision:text(item.record.revision,'Source revision')}}:{}) }))
}
const sourceList = (value: unknown) => {
 const sources = Array.isArray(value) ? value.map(String) : []
 need(sources.length > 0 && sources.length <= 100, 'Select between 1 and 100 approved source lines')
 need(new Set(sources).size === sources.length, 'A source line appears twice')
 return sources
}

// Who may decide: the person whose time it is, the engagement lead or finance for
// staffing and change orders, finance for billing. Never an agent, never the preparer.
export async function canDecide(env: Bindings, a: Actor, p: Row) {
 if (a.role === 'agent' || a.session.operator.id === p.value.preparedBy) return false
 if (p.value.kind === 'time') return a.personId === p.value.plan.personId
 if (p.value.kind === 'billing') return finance(a)
 return access(env, a, p.value.engagementId, true).then(() => true, () => false)
}

async function plan(env: Bindings, tx: Transaction, kind: string, engagement: Row, input: Value) {
 const p = input.plan ?? {}
 if (kind === 'time') {
  need(engagement.value.type!=='internal'||!flag(p.billable),'Internal time cannot be billable')
  const person = await get(env, 'people', text(p.personId, 'Person')); tx.observe('people', person)
  need(engagement.value.leadId === person.id || (engagement.value.members ?? []).includes(person.id), 'That person is not assigned to this engagement')
  const task = await get(env, 'tasks', text(p.taskId, 'Task')); need(task.value.engagementId === engagement.id, 'Task belongs to another engagement'); tx.observe('tasks', task)
  for (const field of ['start', 'end']) need(typeof p[field] === 'string' && /(?:Z|[+-]\d\d:\d\d)$/.test(p[field]) && Number.isFinite(Date.parse(p[field])), 'Start and end need ISO instants with an explicit UTC offset')
  need(Date.parse(p.end) > Date.parse(p.start) && Date.parse(p.end) - Date.parse(p.start) <= 86400000, 'A drafted entry spans more than zero and at most 24 hours')
  return { personId: person.id, taskId: task.id, service: text(p.service, 'Service', 200), start: p.start, end: p.end, timezone: zone(p.timezone), notes: String(p.notes ?? '').slice(0, 4000), billable: flag(p.billable), ambiguity: p.ambiguity ? text(p.ambiguity, 'Ambiguity note') : null }
 }
 if (kind === 'staffing') {
  need(Array.isArray(p.alternatives) && p.alternatives.length > 0 && p.alternatives.length <= 5, 'Offer between 1 and 5 staffing alternatives')
  need(p.commitment === undefined || p.commitment === 'tentative', 'Agents propose tentative staffing only; a lead commits it')
  const alternatives = []
  for (const alternative of p.alternatives) {
   const person = await get(env, 'people', text(alternative.personId, 'Person')); tx.observe('people', person)
   const from = date(alternative.from), to = date(alternative.to); need(to >= from && Date.parse(to) - Date.parse(from) <= 366 * 86400000, 'Use a period of at most one year')
   alternatives.push({ personId: person.id, from, to, dailySeconds: integer(alternative.dailySeconds, 'Allocation seconds per day', 1, 86400), rationale: text(alternative.rationale, 'Rationale') })
  }
  return { alternatives, commitment: 'tentative' }
 }
 if (kind === 'billing') {
  need(engagement.value.type!=='internal','Internal work cannot be billed')
  // Check eligibility now so an agent learns about missing rates or repeated
  // allocations before finance reviews; amounts stay private to finance.
  const sources = sourceList(p.sources)
  for (const source of sources) {
   const [k, id] = source.split(':'); need(['time', 'expenses', 'milestones'].includes(k), 'Unknown source type')
   const row = await get(env, k as 'time', id), v = row.value
   need(v.engagementId === engagement.id && v.status === 'approved', `${source} is not approved work for this engagement`)
   need(!(await env.DB.prepare('SELECT 1 FROM g_billing_sources WHERE kind=? AND source_id=?').bind(k, id).first()), `${source} is already allocated to a billing packet`)
   if (k === 'time') {
    need(!timeBillingHeld(v), `${source} is held from billing`)
    await assertAdHocTime(env,tx,v)
    need(v.billable && v.economics?.mode === 'hourly' && v.economics.billMinor !== null, `${source} lacks hourly terms or a bill rate`)
   }
   if (k === 'expenses') need(v.reimbursable, `${source} is not reimbursable`)
  }
  return { title: text(p.title, 'Packet title', 200), sources }
 }
 need(engagement.value.type!=='internal','Internal work has no commercial terms')
 need(['hourly', 'fixed'].includes(p.mode), 'Choose hourly or fixed terms')
 return { mode: p.mode, amountMinor: money(p.amountMinor), effortSeconds: integer(p.effortSeconds, 'Estimated effort seconds'), roundingSeconds: integer(p.roundingSeconds, 'Billing rounding seconds', 1, 3600), brief: text(p.brief, 'Change-order brief') }
}

async function effect(env: Bindings, a: Actor, tx: Transaction, p: Row, input: Value): Promise<{ kind: string, row: Row | Value }> {
 const v = p.value, x = v.plan
 if (v.kind === 'time') {
  // The person confirms the actual interval and billability; the draft stays theirs to submit.
  const row = await timeCommand(env, a, tx, 'time:save', { personId: x.personId, engagementId: v.engagementId, taskId: x.taskId, service: x.service, timezone: x.timezone, notes: x.notes, start: input.start || x.start, end: input.end || x.end, billable: input.billable === undefined ? x.billable : flag(input.billable) })
  return { kind: 'time', row: row! }
 }
 if (v.kind === 'staffing') {
  const choice = integer(input.choice ?? 0, 'Alternative', 0, x.alternatives.length - 1), chosen = x.alternatives[choice]
  return { kind: 'staffing', row: (await catalog(env, a, tx, 'save:staffing', { engagementId: v.engagementId, personId: chosen.personId, from: chosen.from, to: chosen.to, dailySeconds: chosen.dailySeconds, commitment: 'tentative' }))! }
 }
 if (v.kind === 'billing') return { kind: 'packets', row: (await billingCommand(env, a, tx, 'packet:create', { engagementId: v.engagementId, title: x.title, sources: x.sources }))! }
 return { kind: 'budgets', row: (await catalog(env, a, tx, 'save:budgets', { engagementId: v.engagementId, mode: x.mode, amountMinor: x.amountMinor, effortSeconds: x.effortSeconds, roundingSeconds: x.roundingSeconds, reason: x.brief }))! }
}

async function reviewSignedScope(env: Bindings, a: Actor, tx: Transaction, input: Value) {
 const financeReviewer = finance(a)
 need(a.session.kind === 'native' && (financeReviewer || a.role === 'lead'), 'Signed scope requires the assigned lead or finance', 403)
 const estimate = await get(env, 'estimates', text(input.id, 'Estimate'))
 const opportunity = await get(env, 'opportunities', estimate.value.opportunityId)
 need(financeReviewer || (a.personId === estimate.value.leadId && a.personId === opportunity.value.ownerId),
  'Only the assigned lead reviews this signed scope', 403)
 need(estimate.revision === input.revision && opportunity.revision === estimate.value.opportunityRevision && !opportunity.value.engagementId,
  'Estimate or opportunity changed; review the current version', 409)
 tx.observe('estimates', estimate)
 tx.observe('opportunities', opportunity)
 const versions = (await all(env, 'estimates')).filter(r=>r.value.rootId===estimate.value.rootId)
 need(versions.at(-1)?.id===estimate.id, 'A newer estimate version needs fresh acceptance and scope review', 409)
 tx.guard("(SELECT COUNT(*) FROM g_estimates WHERE json_extract(data,'$.rootId')=?)=?", estimate.value.rootId, versions.length)
 const accepted = await acceptedCommercial(env, tx, estimate)
 need(accepted?.proposal.value.document.statementOfWork, 'Accept the current proposal with its signed statement of work first', 409)
 await verifiedScopeSignature(env, tx, accepted.proposal, accepted.decision)
 need(estimate.value.feasibility.every((f: Value) => f.complete && !f.late), 'Resolve staffing capacity and dates in a fresh estimate before review', 409)
 const resolution = input.resolution
 need(resolution === 'milestone' || resolution === 'retainer', 'Choose a billing interpretation')
 const plan = scopePlan(estimate, accepted.proposal, accepted.decision, resolution)
 need(input.digest === plan.digest, 'Review the exact signed scope and draft plan first', 409)
 const reviewRole = financeReviewer ? 'finance' : 'lead'
 const reviews = await scopeReviews(env, plan)
 const previous = reviews.find(r => r.value.reviewRole === reviewRole)
 need((input.reviewRevision || null) === (previous?.revision ?? null), 'This review changed; reload the current plan', 409)
 tx.guard("(SELECT COUNT(*) FROM g_commercialEvents WHERE json_extract(data,'$.type')=? AND json_extract(data,'$.proposalId')=? AND json_extract(data,'$.proposalRevision')=? AND json_extract(data,'$.reviewRole')=?)=?",
  scopeReviewType, plan.proposalId, plan.proposalRevision, reviewRole, previous ? 1 : 0)
 return tx.record('commercialEvents', {
  type: scopeReviewType, reviewRole, resolution, digest: plan.digest, proposalId: plan.proposalId,
  proposalRevision: plan.proposalRevision, estimateId: estimate.id, opportunityId: opportunity.id,
  operatorId: a.session.operator.id, operatorVersion: a.session.operator.version,
  actorRole: a.role, grantVersion: a.grantVersion, personId: a.personId,
  reason: text(input.reason, 'Review reason'), at: Date.now(),
 }, previous)
}

export async function proposalCommand(env: Bindings, a: Actor, tx: Transaction, action: string, input: Value): Promise<Row | null> {
 if (action.startsWith('recovery:staffing-')) return staffingRecoveryCommand(env, a, tx, action, input)
 if (!action.startsWith('proposal:')) return null
 if (action === 'proposal:review-signed-scope') return reviewSignedScope(env, a, tx, input)
 if (action === 'proposal:prepare') {
  need(a.role === 'agent', 'Proposals are prepared by an agent grant; people act directly', 403)
  const kind = text(input.kind, 'Proposal kind'); need((proposalKinds as readonly string[]).includes(kind), 'Choose time, staffing, billing or change-order')
  requireAgentScope(a,kind,text(input.engagementId,'Engagement'))
  const engagement = await get(env, 'engagements', input.engagementId); tx.observe('engagements', engagement)
  const evidence=evidenceList(input.evidence);await validateCitations(env,a,evidence)
  const value={ kind, engagementId: engagement.id, status: 'proposed', preparedBy: a.session.operator.id, agentGrantVersion:a.grantVersion, preparedAt: Date.now(), assumptions: text(input.assumptions, 'Assumptions'), evidence, plan: await plan(env, tx, kind, engagement, input) }
  return tx.record('proposals', {...value,sources:await captureSources(env,value,tx)})
 }
 const p = await get(env, 'proposals', text(input.id, 'Proposal')); need(p.revision === input.revision, 'Proposal changed; review the current version', 409); need(p.value.status === 'proposed', 'Proposal already decided', 409)
 if (action === 'proposal:withdraw') {
  need(a.role === 'agent' && p.value.preparedBy === a.session.operator.id, 'Only the preparing agent withdraws its proposal', 403)
  requireAgentScope(a,p.value.kind,p.value.engagementId)
  return tx.record('proposals', { ...p.value, status: 'withdrawn', decidedBy: a.session.operator.id, decidedAt: Date.now() }, p, undefined, action)
 }
 need(['proposal:approve', 'proposal:decline'].includes(action), 'Unknown proposal command')
 need(await canDecide(env, a, p), 'This proposal needs a decision from its own person, the engagement lead or finance', 403)
 await fenceProposal(env,a,tx,p)
 const decision = { decidedBy: a.session.operator.id, decidedAt: Date.now() }
 if (action === 'proposal:decline') return tx.record('proposals', { ...p.value, ...decision, status: 'declined', reason: text(input.reason, 'Decline reason') }, p, undefined, action)
 const result = await effect(env, a, tx, p, input), row = result.row as Row
 return tx.record('proposals', { ...p.value, ...decision, status: 'approved', choice: p.value.kind === 'staffing' ? Number(input.choice ?? 0) : null, effect: { kind: result.kind, id: row.id, revision: row.revision } }, p, undefined, action)
}

export const canLeadStaffingRecovery = (a: Actor, engagement: Row | undefined) =>
 !!engagement && engagement.value.type !== 'internal' && (a.role === 'owner' || (a.role === 'lead' && a.personId === engagement.value.leadId))

export const isStaffingRecoveryWorker = (a: Actor, value: Value) =>
 a.personId === value.personId && a.session.operator.id === value.workerId

const eligibleWorkers = `FROM g_grants g JOIN oa_operators o ON o.id=g.operator_id
 JOIN g_people p ON p.id=g.person_id
 WHERE g.enabled=1 AND g.role IN ('staff','lead','finance') AND o.status='active'
 AND COALESCE(json_extract(p.data,'$.privacyErased'),0)=0`
const exactRecipient = `SELECT 1 ${eligibleWorkers} AND o.id=? AND p.id=? AND o.version=? AND g.version=?`

export async function staffingRecoveryWorkers(env: Bindings) {
 return (await env.DB.prepare(`SELECT o.id, json_extract(p.data,'$.name') AS name, o.display_name AS displayName
  ${eligibleWorkers} ORDER BY name,o.id`).all<{id:string;name:string;displayName:string}>()).results
}

async function staffingRecoveryBooking(env: Bindings, a: Actor, input: Value) {
 const booking = await get(env, 'staffing', text(input.bookingId, 'Booking'))
 const engagement = await get(env, 'engagements', booking.value.engagementId)
 need(canLeadStaffingRecovery(a, engagement), 'Only the project lead or owner can approve staffing recovery', 403)
 need(booking.revision === input.bookingRevision, 'Staffing booking changed; review the current version', 409)
 return { booking, engagement }
}

async function staffingRecoveryTerms(env: Bindings, a: Actor, input: Value, tx?: Transaction) {
 need(a.session.kind === 'native' && (a.role === 'owner' || a.role === 'lead'), 'A native project lead or owner must approve staffing recovery', 403)
 const { booking, engagement } = await staffingRecoveryBooking(env, a, input)
 if (tx) tx.observe('engagements', engagement)
 const workerId = text(input.workerId, 'Replacement worker')
 const worker = await env.DB.prepare(`SELECT p.id AS personId, json_extract(p.data,'$.name') AS workerName,
  o.version AS workerVersion, g.version AS workerGrantVersion ${eligibleWorkers} AND o.id=?`)
  .bind(workerId).first<{personId:string;workerName:string;workerVersion:number;workerGrantVersion:number}>()
 need(worker, 'Choose a worker with active native access', 409)
 const open = await env.DB.prepare("SELECT 1 FROM g_staffingRecoveries WHERE booking_id=? AND status IN ('offered','confirmed')").bind(booking.id).first()
 need(!open, 'Resolve the current staffing recovery offer first', 409)
 tx?.guard("NOT EXISTS(SELECT 1 FROM g_staffingRecoveries WHERE booking_id=? AND status IN ('offered','confirmed'))", booking.id)
 const { workerName, ...recipient } = worker
 const timezone = engagement.value.timezone, asOf = workDate(Date.now(), timezone)
 const { basis, previous } = await staffingReplacement(env, booking, recipient.personId, asOf, tx)
 const value = {
  bookingId: booking.id, bookingRevision: booking.revision, engagementId: engagement.id,
  engagementName: engagement.value.name, workerId, ...recipient, asOf, timezone,
  from: booking.value.from, to: booking.value.to, dailySeconds: booking.value.dailySeconds,
  service: booking.value.service ?? 'Unspecified',
  previousId: previous?.id ?? null, basis,
 }
 const fingerprint = sha256(canonicalJson(value))
 return { value, fingerprint, workerName }
}

export async function staffingRecoveryPreview(env: Bindings, a: Actor, input: Value) {
 const { value, fingerprint, workerName } = await staffingRecoveryTerms(env, a, input)
 await fence(env, a)
 const { bookingId, bookingRevision, engagementName, workerId, timezone, from, to, dailySeconds, service, previousId } = value
 return { bookingId, bookingRevision, engagementName, workerId, workerName, timezone, from, to, dailySeconds, service, previousId, fingerprint }
}

async function staffingRecoveryCommand(env: Bindings, a: Actor, tx: Transaction, action: string, input: Value) {
 need(a.session.kind === 'native' && ['owner','finance','lead','staff'].includes(a.role), 'Staffing recovery requires native access', 403)
 if (action === 'recovery:staffing-offer') {
  const { value, fingerprint } = await staffingRecoveryTerms(env, a, input, tx)
  need(input.fingerprint === fingerprint, 'Staffing recovery changed; review and approve a new preview', 409)
  tx.guard(`EXISTS(${exactRecipient})`,
   value.workerId, value.personId, value.workerVersion, value.workerGrantVersion)
  return tx.record('staffingRecoveries', { ...value, status: 'offered', offeredBy: a.session.operator.id, offeredAt: Date.now() })
 }
 const offer = await get(env, 'staffingRecoveries', text(input.id, 'Staffing recovery offer')), v = offer.value
 if (action === 'recovery:staffing-respond') {
  need(isStaffingRecoveryWorker(a, v) && a.session.operator.version === v.workerVersion &&
   a.grantVersion === v.workerGrantVersion, 'Only the named worker with current access can answer this offer', 403)
  need(offer.revision === input.revision && v.status === 'offered', 'Staffing recovery offer changed; review the current version', 409)
  need(v.from > workDate(Date.now(), v.timezone), 'The offer expired when its first date began', 409)
  const booking = await get(env, 'staffing', v.bookingId)
  need(booking.revision === v.bookingRevision, 'The booking changed since this offer', 409)
  tx.observe('staffing', booking)
  tx.guard(`EXISTS(${exactRecipient})`, v.workerId, v.personId, v.workerVersion, v.workerGrantVersion)
  need(input.outcome === 'confirmed' || input.outcome === 'refused', 'Confirm or refuse the exact offered hours')
  const reason = input.outcome === 'refused' ? text(input.reason, 'Refusal reason') : null
  return tx.record('staffingRecoveries', { ...v, status: input.outcome, reason, respondedAt: Date.now() }, offer, undefined, action)
 }
 const engagement = await get(env, 'engagements', v.engagementId)
 need(canLeadStaffingRecovery(a, engagement), 'Only the project lead or owner can decide staffing recovery', 403)
 need(offer.revision === input.revision, 'Staffing recovery offer changed; review the current version', 409)
 if (action === 'recovery:staffing-withdraw') {
  need(v.status === 'offered' || v.status === 'confirmed', 'Only an open offer can be withdrawn', 409)
  tx.observe('engagements', engagement)
  return tx.record('staffingRecoveries', { ...v, status: 'withdrawn', withdrawnBy: a.session.operator.id,
   withdrawnAt: Date.now(), withdrawalReason: text(input.reason, 'Withdrawal reason') }, offer, undefined, action)
 }
 need(action === 'recovery:staffing-apply', 'Unknown staffing recovery action')
 need(v.status === 'confirmed', 'The named worker must confirm this exact offer first', 409)
 const asOf = workDate(Date.now(), v.timezone)
 need(v.from > asOf, 'The offer expired when its first date began', 409)
 const { booking, engagement: currentProject } = await staffingRecoveryBooking(env, a, v)
 const { basis } = await staffingReplacement(env, booking, v.personId, asOf, tx)
 need(basis === v.basis, 'Staffing recovery inputs changed; withdraw this offer and review a new preview', 409)
 const recipientStillActive = env.DB.prepare(exactRecipient)
  .bind(v.workerId, v.personId, v.workerVersion, v.workerGrantVersion)
 need(await recipientStillActive.first(), 'The named worker’s current access changed; withdraw this offer', 409)
 tx.guard(`EXISTS(${exactRecipient})`,
  v.workerId, v.personId, v.workerVersion, v.workerGrantVersion)
 // Preserve the original allocation's pricing, provenance and request link.
 const effect = await tx.record('staffing', { ...booking.value, personId: v.personId }, booking, undefined, action)
 const members = currentProject.value.members ?? []
 if (currentProject.value.leadId !== v.personId && !members.includes(v.personId))
  await tx.record('engagements', { ...currentProject.value, members: [...members, v.personId] }, currentProject, undefined, action)
 return tx.record('staffingRecoveries', { ...v, status: 'applied', appliedBy: a.session.operator.id,
  appliedAt: Date.now(), staffingRevision: effect.revision }, offer, undefined, action)
}
