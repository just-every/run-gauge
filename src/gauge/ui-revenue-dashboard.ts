import type { Report } from './ui-describe'
import { escape as e } from './ui-forms'
import { hours, money, nameOf } from './ui-format'
import { revenueMeasures } from './revenue-dashboard'

/** Reuses the approved Review table/card language; no new page or visual system. */
export function revenueDashboardSection(report: Report) {
 const dashboard = report.revenueDashboard
 if (!dashboard) return ''
 const link = (id: string, value: number | null, currency: string, label = money(value,currency)) => `<a href="?${e(new URLSearchParams({from:report.from,to:report.to,asOf:dashboard.asOf,calculation:id}).toString())}#report-evidence">${e(label)}</a>`
 const {reporting} = dashboard
 const reportingCells = (Object.keys(revenueMeasures) as (keyof typeof revenueMeasures)[]).map(key => {
  const total = reporting[key]
  return `<td data-label="${e(revenueMeasures[key].label)}">${link(`revenueConverted:${reporting.currency}:${key}`,total.minor,reporting.currency,total.complete ? undefined : 'Incomplete')}${total.complete ? '' : `<br><small>Known subtotal ${money(total.knownMinor,reporting.currency)}</small>`}</td>`
 }).join('')
 const rows = dashboard.wip.map(w => {
  const p = report.pipeline.find(p => p.currency === w.currency)
  return `<tr><th scope="row">${e(w.currency)}</th><td data-label="Weighted open pipeline">${link(`pipeline:${w.currency}:weightedMinor`,p?.weightedMinor??0,w.currency)}</td><td data-label="Signed backlog">${link(`pipeline:${w.currency}:backlogMinor`,p?.backlogMinor??0,w.currency)}</td><td data-label="Hourly WIP and expenses">${link(`revenue:${w.currency}:wipMinor`,w.amountMinor,w.currency)}${w.amountMinor===null?`<br><small>Known subtotal ${money(w.knownMinor,w.currency)}</small>`:''}</td><td data-label="Issued open">${link(`revenue:${w.currency}:openMinor`,w.openMinor,w.currency)}</td><td data-label="Recorded receipts">${link(`revenue:${w.currency}:paidMinor`,w.paidMinor,w.currency)}</td></tr>`
 }).join('')
 const balances = report.retainerBalances.map(b => {
  const period = report.data.retainerPeriods.find(p => p.id === b.periodId)!
  const value = b.unit === 'hours' ? hours(b.remaining) : money(b.remaining,b.currency)
  return `<li><a href="/app/engagements?${e(new URLSearchParams({edit:b.engagementId,calculation:`retainer:${b.periodId}:remaining`}).toString())}#report-evidence">${e(nameOf(report.data.engagements,b.engagementId))} · ${e(report.data.retainers.find(r=>r.id===b.retainerId)!.value.terms.name)} · ${e(period.value.periodStart)} → ${e(period.value.periodEnd)} · ${value}</a>${b.closed?' · Closed snapshot':''}</li>`
 }).join('')
 return `<section class="g-block" id="revenue-dashboard"><h2>Pipeline to cash</h2><p class="g-lede">Snapshot ${e(report.asOf)}; WIP through ${e(dashboard.asOf)}. Signed backlog is approved or won value less billed amounts. Select a reporting total to see its date basis and approved exchange rates. Hourly WIP is approved, not source-billed hourly work outside retainers plus reimbursable expenses, including work in billing packets until invoiced. Issued sources leave WIP once; open balances reflect dated receipts and credits. Recorded receipts are manual records, not verified processor settlement. Fixed fees and retainer allowances are excluded from hourly WIP. These overlapping measures are not additive.</p>${rows?`<section class="g-card g-card--table"><div class="g-table"><table><thead><tr><th>Currency</th><th>Weighted open pipeline</th><th>Signed backlog</th><th>Hourly WIP and expenses · pre-tax</th><th>Issued open · pre-tax</th><th>Recorded receipts</th></tr></thead><tbody><tr id="revenue-reporting-total"><th scope="row">Reporting total · ${e(reporting.currency)}</th>${reportingCells}</tr>${rows}</tbody></table></div></section>`:'<p>No pipeline or engagement records yet.</p>'}<section class="g-card"><h3>Retainer balances</h3><p>Current saved-period statements, including approved work and linked adjustments; pending work affects only their provisional projection. These balances are not cash.</p>${balances?`<ul>${balances}</ul>`:'<p>No opened retainer periods.</p>'}</section><section class="g-card"><h3>Accounting and collection state</h3><ul><li>${e(dashboard.invoiceState)}</li><li>${e(dashboard.collectionState)}</li><li>${e(dashboard.connectorState)}</li>${dashboard.reconciliation.map(x=>`<li>${e(x)}</li>`).join('')}</ul><p>${report.cash?.months.length?'<a href="#cash-forecast">Expected invoices and cash by month</a> · ':''}<a href="/app/engagements#pipeline-title">Opportunity sources</a> · <a href="/app/billing">Billing preparation</a></p></section></section>`
}
