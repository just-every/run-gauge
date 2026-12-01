// Home: Week in review. The week's exceptions, each linked to its source; agent
// proposals to decide; and each engagement's approved hours on its estimate.
import type { Bindings } from '../auth.server'
import { type Actor, finance } from './store'
import { escape as e, input as i, form, select, check, decision } from './ui-forms'
import { hours, money, chip, nameOf, day } from './ui-format'
import { meter } from './ui-meter'
import { type Report, describeException, unbilledByEngagement } from './ui-describe'
import { periodCloseSection } from './ui-period-close'
import { type Row, type Value, workDate } from './model'
import { budgetAlertSection } from './ui-budget-phases'
import { type BudgetRiskMetric, budgetRiskLimits, budgetRiskMetrics, canManageBudgetRisk, liveBudgetRiskApprovals } from './budget-risk-rules'
import { latestBudget } from './budget-caps'
import { timeReviewSection, timesheetReminderSection } from './ui-time-policy'
import { proposalSection } from './ui-proposals'
import { forecastSection } from './ui-forecast'
import { marginSection } from './ui-margin'
import { cashSection } from './ui-cash'
import { revenueDashboardSection } from './ui-revenue-dashboard'
import { portfolioSection } from './ui-portfolio'
import { demandSection } from './ui-demand'
import { invoiceReminderQueue } from './invoice-reminders'
import { deliveryDrift, deliveryPlansFor } from './delivery-drift'

/** The latest approved estimate per engagement (lead and finance see terms). */
export const estimateOf = (report: Report, budgetId: string | null) => report.data.budgets.find(b => b.id === budgetId)?.value.effortSeconds ?? null

export function economicsCard(report: Report, a: Actor, x: Report['economics'][number], title = true) {
 const estimate = estimateOf(report, x.budgetId), label = estimate === null ? `${hours(x.approvedSeconds)} approved` : `${hours(x.approvedSeconds)} approved of ${hours(estimate)}`
 // On fixed-fee terms the client pays the fee, so hours at bill rates are a comparison, not what is billable.
 const fixed = report.data.budgets.find(b => b.id === x.budgetId)?.value.mode === 'fixed'
 const billable = finance(a) && 'billableMinor' in x ? `<p class="g-aside g-num">${fixed ? 'Time at bill rates' : 'Billable'} ${x.billableMinor===null?`Unknown · known subtotal ${money(x.knownBillableMinor, x.currency)}`:money(x.billableMinor as number, x.currency)}</p>` : ''
 const scale = estimate === null ? '' : meter(x.approvedSeconds, estimate, label)
 return `<article class="g-card g-econ">${title ? `<header class="g-card-head"><h3><a href="/app/engagements?edit=${e(x.engagementId)}">${e(x.name)}</a></h3>${billable}</header>` : billable}<p class="g-reading-line g-num">${e(label)}</p>${scale}<a class="g-link" href="/app/engagements?edit=${e(x.engagementId)}&amp;calculation=${e(`economics:${x.engagementId}:${finance(a)?'costMinor':'approvedSeconds'}`)}#report-evidence">Calculation and sources</a></article>`
}

async function budgetRiskSection(env:Bindings,a:Actor,report:Report){
 if(!canManageBudgetRisk(a))return ''
 const d=report.data
 const live=await liveBudgetRiskApprovals(env)
 const available=d.people.filter(p=>!p.value.privacyErased&&!d.privacyExits.some(x=>x.value.personId===p.id))
 const metrics=Object.entries(budgetRiskMetrics).map(([id,name])=>({id,revision:'',value:{name}}))
 const fields=(rule?:Row)=>select('metric','Budget metric',metrics,rule?.value.metric??'hours')
  +i('threshold','Threshold percent',rule?.value.threshold??75,'number')
  +select('ownerId','Responsible person',available,rule?.value.ownerId,'Owner')
  +i('reason','Configuration reason')
 const projects=d.engagements.filter(project=>!d.budgetRiskRules.some(rule=>rule.value.engagementId===project.id))
 const create=projects.length?form('budgetRisk:save','Configure a budget-risk rule',select('engagementId','Project',projects)+fields(),undefined,'Save rule'):''
 const rules=d.budgetRiskRules.map(rule=>{
  const {engagementId,ownerId,metric,threshold,status,approval}=rule.value
  const project=d.engagements.find(r=>r.id===engagementId)
  const budget=latestBudget(d.budgets,engagementId)
  const limit=budget?budgetRiskLimits(budget)[metric as BudgetRiskMetric]:0
  const amount=metric==='hours'?hours(limit):money(limit,budget?.value.currency)
  const assigneeAvailable=!ownerId||available.some(person=>person.id===ownerId)
  const active=status==='approved'&&approval?.budgetRevision===budget?.revision&&live.get(rule.id)===rule.revision&&assigneeAvailable
  const opened=d.operationalCases.find(r=>r.value.budgetRisk?.ruleId===rule.id&&r.value.source.revision===budget?.revision)
  const approvalFields=budget&&limit>0&&assigneeAvailable?form('budgetRisk:approve','Approve this budget-risk rule',
   `<input type="hidden" name="budgetId" value="${e(budget.id)}"><input type="hidden" name="budgetRevision" value="${e(budget.revision)}">`
   +check('confirm','Open one assigned case on a future crossing of this approved budget.',false,'approve-budget-risk')
   +i('reason','Approval reason'),rule,'Approve rule'):''
  const pause=status==='approved'?form('budgetRisk:pause','Pause this budget-risk rule',i('reason','Pause reason'),rule,'Pause rule'):''
  return `<section class="g-card"><h3><a href="/app/engagements?edit=${e(engagementId)}">${e(project?.value.name??engagementId)}</a> ${chip(active?'Active':status==='paused'?'Paused':'Needs owner approval')}</h3>
   <p>${e(budgetRiskMetrics[metric as BudgetRiskMetric])} at ${e(threshold)}% · ${e(ownerId?nameOf(d.people,ownerId):'Owner')}</p>
   ${budget&&limit>0?`<p>Current approved budget: ${e(amount)}</p>`:'<p>Approve project terms with a positive budget for this metric.</p>'}
   ${!assigneeAvailable?'<p>Choose an active responsible person before approving.</p>':''}
   ${opened?`<p><a href="#case-${e(opened.id)}">View the case opened for this budget</a></p>`:''}
   ${active?'':approvalFields}${pause}
   <details><summary>Edit rule</summary>${form('budgetRisk:save','Edit the budget-risk rule',fields(rule),rule,'Save changes')}</details>
   <p><a href="/api/gauge/history/budgetRiskRules/${e(rule.id)}">Rule revisions</a></p></section>`
 }).join('')
 return `<section class="g-block" id="budget-risk-rules"><h2>Budget-risk rules</h2>
  <p class="g-note">An approved rule opens one Review case when recorded usage reaches its threshold. New approved terms require fresh owner approval.</p>
  ${create}${rules}</section>`
}

async function invoiceFollowUpSection(env: Bindings, a: Actor) {
 const rows = await invoiceReminderQueue(env, a)
 const cards = rows.map(({ invoice, basis, fingerprint, hold, heldUntil, draft }) => {
  const status = hold === 'dispute' ? 'Paused for dispute' : hold === 'promise' ? 'Paused for payment promise' : draft ? 'Awaiting finance approval' : 'Reminder due'
  const next = hold === 'dispute' ? '<p>Follow-up resumes after the dispute is resolved.</p>'
   : `<p>${hold === 'promise' ? `Payment promised through ${day(heldUntil)}. ` : ''}Reminder due ${day(basis.reminderOn)}.</p>`
  const controls = draft
   ? `<details><summary>View reminder draft</summary><p><strong>${e(draft.value.subject)}</strong></p><p>${e(draft.value.body)}</p></details>`
   : hold ? '' : decision('invoice:reminder-draft', 'Prepare reminder draft', { id: invoice.id, revision: invoice.revision, value: {} }, false, 'secondary',
    `<input type="hidden" name="fingerprint" value="${e(fingerprint)}">`)
  return `<article class="g-card" id="invoice-follow-up-${e(invoice.id)}"><header class="g-card-head"><h3><a href="/app/billing#invoice-${e(invoice.id)}">Invoice ${e(invoice.number)}</a></h3>${chip(status)}</header><p>${e(invoice.client)} · ${money(invoice.openMinor, invoice.currency)} open · Invoice due ${day(invoice.dueDate)}</p>${next}${controls}</article>`
 })
 return `<section class="g-block" id="invoice-follow-up"><h2>Overdue invoice follow-up</h2>${cards.length ? `<div class="g-econ-grid">${cards.join('')}</div>` : '<p class="g-empty">No overdue invoices with an open balance.</p>'}</section>`
}

function deliveryWarnings(a: Actor, report: Report) {
 if (a.role !== 'owner' || a.session.kind !== 'native') return ''
 const d = report.data, today = workDate(Date.parse(report.asOf), a.timezone)
 const warnings = d.engagements.filter(p => p.value.type !== 'internal').flatMap(project => {
  const plans = deliveryPlansFor(d.deliveryPlans, project.id)
  return d.milestones.filter(m => m.value.engagementId === project.id).flatMap(milestone => {
   const drift = deliveryDrift(milestone, plans, today)
   if (!drift) return []
   const open = d.operationalCases.find(r => r.value.deliveryDrift?.milestone?.id === milestone.id && r.value.status !== 'closed')
   const action = open ? `<a class="g-link" href="#case-${e(open.id)}">View recovery case</a>` :
    form('case:open-recovery', 'Open recovery case', `<input type="hidden" name="driftFingerprint" value="${e(drift.fingerprint)}">`, milestone, 'Open recovery case', 'g-bare')
   return [`<li>${chip(drift.status)}<a href="/app/engagements?edit=${e(milestone.id)}">${e(project.value.name)} · ${e(milestone.value.name)}</a><p>${e(drift.reasons.join(' '))}</p>${action}</li>`]
  })
 })
 return warnings.length ? `<section class="g-block" id="delivery-drift"><h2>Delivery drift</h2><ul class="g-card g-exceptions">${warnings.join('')}</ul></section>` : ''
}

export async function reviewSection(env: Bindings, a: Actor, report: Report,options:Value={}) {
 const d = report.data
 const head = `<div class="g-titlebar"><h1>Week in review</h1><form class="g-period" method="get">${i('from', 'From', report.from, 'date')}${i('to', 'Through', report.to, 'date')}<button class="g-btn g-btn--secondary">Review period</button></form></div>`
 const followUp = finance(a) ? await invoiceFollowUpSection(env, a) : ''
 const nothing = !d.engagements.length && !d.proposals.length && !report.exceptions.length && !report.timesheetReminders.length
 if (nothing) return head + followUp + revenueDashboardSection(report) + `<section class="g-card g-empty-state"><img src="/brand/mark.svg" alt="" width="40" height="40"><h2>No agent proposals${a.role === 'agent' ? ' prepared by you' : ' for you to decide'}.</h2><p>Create an engagement and approved terms to begin.</p>${a.role === 'agent' ? '' : '<p><a class="g-btn g-btn--primary" href="/app/engagements">Engagements</a></p>'}</section>`
 // Each exception keeps its own row and link, except unbilled approved work: one row per engagement, its lines listed on Billing.
 const unbilled = report.exceptions.filter(x => x.type === 'unbilled approved work')
 const rows = [...report.exceptions.filter(x => x.type !== 'unbilled approved work').map(x => describeException(report, x)), ...unbilledByEngagement(report, unbilled)]
 const exceptions = `<section class="g-block"><h2>Decisions and exceptions</h2>${rows.length ? `<ul class="g-card g-exceptions">${rows.map(x => `<li>${chip(x.type)}<a href="${e(x.href)}">${e(x.text.replaceAll(' · ', '\u00a0· '))}</a></li>`).join('')}</ul>` : '<p class="g-empty">No exceptions in the selected period. Missing calendars mean expected time is unknown.</p>'}</section>`
 const economics = `<section class="g-block"><h2>Engagement economics</h2>${report.economics.length ? `<div class="g-econ-grid">${report.economics.map(x => economicsCard(report, a, x)).join('')}</div>` : '<p class="g-empty">Create an engagement and approved terms to begin.</p>'}</section>`
 return head + deliveryWarnings(a, report) + timesheetReminderSection(report) + `<div class="g-review">${await proposalSection(env, a, report)}${exceptions}</div>${followUp}${periodCloseSection(a,report,options.closePreview)}${budgetAlertSection(report)}${await budgetRiskSection(env,a,report)}${timeReviewSection(report)}${economics}${revenueDashboardSection(report)}${portfolioSection(report)}${forecastSection(report)}${marginSection(report)}${cashSection(report)}${demandSection(report, a.role === 'owner')}<p class="g-footnote">Exceptions come from your approved records. Operational economics are not accounting revenue.</p>`
}
