// Home: Week in review. The week's exceptions, each linked to its source; agent
// proposals to decide; and each engagement's approved hours on its estimate.
import type { Bindings } from '../auth.server'
import { type Actor, finance } from './store'
import { escape as e, input as i } from './ui-forms'
import { elapsed, money, chip, period } from './ui-format'
import { effortMeasures } from './effort'
import { meter } from './ui-meter'
import { type Report, describeException, engagementPath, unbilledByEngagement } from './ui-describe'
import { periodCloseSection } from './ui-period-close'
import type { Value } from './model'
import { budgetAlertSection } from './ui-budget-phases'
import { timeReviewSection } from './ui-time-policy'
import { proposalSection } from './ui-proposals'
import { forecastSection } from './ui-forecast'
import { marginSection } from './ui-margin'
import { cashSection } from './ui-cash'
import { revenueDashboardSection } from './ui-revenue-dashboard'
import { portfolioSection } from './ui-portfolio'
import { demandSection } from './ui-demand'
import { companyWorkspace } from './company-page'

type Economics = Report['economics'][number]

export function estimateBalance(seconds: number) {
 return seconds < 0 ? `${elapsed(-seconds)} over estimate` : `${elapsed(seconds)} left on estimate`
}

function workComparison(report: Report, x: Economics) {
 const {current, previous} = x.comparison
 const prior = `/app/review?from=${previous.from}&to=${previous.to}`
 const rows = (Object.keys(effortMeasures) as (keyof typeof effortMeasures)[]).map(field => {
  const change = current[field] - previous[field]
  const cell = (key: string, label: string, seconds: number) =>
   `<td class="g-num" data-label="${label}"><a href="${e(engagementPath(report,x.engagementId,key+':'+field))}">${key==='change' && seconds>0 ? '+' : ''}${elapsed(seconds)}</a></td>`
  return `<tr><th scope="row">${effortMeasures[field]}</th>${cell('current','Selected',current[field])}${cell('previous','Previous',previous[field])}${cell('change','Change',change)}</tr>`
 })
 return `<div class="g-table g-effort"><table>
  <caption>${period(current.from,current.to)} <span class="g-note">compared with <a href="${e(prior)}">${period(previous.from,previous.to)}</a></span></caption>
  <thead><tr><th scope="col">Work dates</th><th scope="col" class="g-num">Selected</th><th scope="col" class="g-num">Previous</th><th scope="col" class="g-num">Change</th></tr></thead>
  <tbody>${rows.join('')}</tbody></table></div>`
}

export function economicsCard(report: Report, a: Actor, x: Economics, title = true) {
 const path = (field?: string) => e(engagementPath(report,x.engagementId,field))
 const label = `${elapsed(x.approvedSeconds)} approved${x.estimateSeconds === null ? '' : ' of ' + elapsed(x.estimateSeconds)}`
 const internal = report.data.engagements.find(r => r.id === x.engagementId)?.value.type === 'internal'
 const balance = x.estimateBalanceSeconds === null ? (internal ? 'Internal work' : 'No approved estimate visible')
  : `<a href="${path('estimateBalanceSeconds')}">${estimateBalance(x.estimateBalanceSeconds)}</a>`
 // On fixed-fee terms the client pays the fee, so hours at bill rates are a comparison, not what is billable.
 const fixed = report.data.budgets.find(b => b.id === x.budgetId)?.value.mode === 'fixed'
 const billable = finance(a) && 'billableMinor' in x ? `<p class="g-aside g-num">${fixed ? 'Time at bill rates' : 'Billable'} ${x.billableMinor===null?`Unknown · known subtotal ${money(x.knownBillableMinor, x.currency)}`:money(x.billableMinor as number, x.currency)}</p>` : ''
 const scale = !x.estimateSeconds ? '' : meter(x.approvedSeconds, x.estimateSeconds, label)
 return `<article class="g-card g-econ">${title ? `<header class="g-card-head"><h3><a href="${path()}">${e(x.name)}</a></h3>${billable}</header>` : billable}
  <p><strong>${balance}</strong> · All work dates</p>
  <p class="g-reading-line g-num"><a href="${path('approvedSeconds')}">${e(label)}</a></p>${scale}
  <p class="g-note"><a href="${path('recordedSeconds')}">${elapsed(x.recordedSeconds)} recorded</a> · <a href="${path('approvedBillableSeconds')}">${elapsed(x.approvedBillableSeconds)} approved billable</a></p>
  ${workComparison(report,x)}
  <a class="g-link" href="${path(finance(a) ? 'costMinor' : 'approvedSeconds')}">Calculation and sources</a></article>`
}

export async function reviewSection(env: Bindings, a: Actor, report: Report,options:Value={}) {
 const d = report.data
 const head = `<div class="g-titlebar"><h1>Week in review</h1><form class="g-period" method="get">${i('from', 'From', report.from, 'date')}${i('to', 'Through', report.to, 'date')}<button class="g-btn g-btn--secondary">Review period</button></form></div>`
 const workspace = ['owner','finance','lead','staff'].includes(a.role) ? await companyWorkspace(env) : ''
 const nothing = !d.engagements.length && !d.proposals.length && !report.exceptions.length
 if (nothing) return head + workspace + revenueDashboardSection(report) + `<section class="g-card g-empty-state"><img src="/brand/mark.svg" alt="" width="40" height="40"><h2>No agent proposals${a.role === 'agent' ? ' prepared by you' : ' for you to decide'}.</h2><p>Create an engagement and approved terms to begin.</p>${a.role === 'agent' ? '' : '<p><a class="g-btn g-btn--primary" href="/app/engagements">Engagements</a></p>'}</section>`
 // Each exception keeps its own row and link, except unbilled approved work: one row per engagement, its lines listed on Billing.
 const unbilled = report.exceptions.filter(x => x.type === 'unbilled approved work')
 const rows = [...report.exceptions.filter(x => x.type !== 'unbilled approved work').map(x => describeException(report, x)), ...unbilledByEngagement(report, unbilled)]
 const exceptions = `<section class="g-block"><h2>Decisions and exceptions</h2><p class="g-note">Open decisions can include work outside the selected period. Check the work date before reviewing time.</p>${rows.length ? `<ul class="g-card g-exceptions">${rows.map(x => `<li>${chip(x.type)}<a href="${e(x.href)}">${e(x.text.replaceAll(' · ', '\u00a0· '))}</a></li>`).join('')}</ul>` : '<p class="g-empty">No exceptions in the selected period. Missing calendars mean expected time is unknown.</p>'}</section>`
 const economics = `<section class="g-block"><h2>Engagement economics</h2><p class="g-lede">The estimate covers all work dates. The comparison uses the latest visible version of each stopped entry, grouped by start work date. Approved hours include nonbillable work. Billable hours here are actual time before rounding.</p>${report.economics.length ? `<div class="g-econ-grid">${report.economics.map(x => economicsCard(report, a, x)).join('')}</div>` : '<p class="g-empty">Create an engagement and approved terms to begin.</p>'}</section>`
 return head + workspace + `<div class="g-review">${await proposalSection(env, a, report)}${exceptions}</div>${economics}${timeReviewSection(report)}${periodCloseSection(a,report,options.closePreview)}${budgetAlertSection(report)}${revenueDashboardSection(report)}${portfolioSection(report)}${forecastSection(report)}${marginSection(report)}${cashSection(report)}${demandSection(report, a.role === 'owner')}<p class="g-footnote">Operational economics are not accounting revenue.</p>`
}
