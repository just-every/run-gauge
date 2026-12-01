import { cashAssumptionFor } from './cash-assumptions'
// FINANCE-002 on Week in review: committed revenue, expected invoices and expected cash by month, with the
// historical-timing range, nothing issued and no payments recorded shown as such.
import { escape as e, form, input } from './ui-forms'
import { money } from './ui-format'
import { conversionLines } from './ui-conversion'
import type { Report } from './ui-describe'

export function cashSection(report: Report) {
 const c = report.cash
 if (!c || !c.months.length) return ''
 const link = (r: (typeof c.months)[number], field: 'invoicesMinor' | 'expectedMinor' | 'historicalExpectedMinor') => {
  const query = new URLSearchParams({from: report.from, to: report.to, asOf: c.asOf, calculation: `cash:${r.currency}:${r.month}:${field}`})
  return `<a href="?${e(query.toString())}#report-evidence">${money(r[field], r.currency)}</a>`
 }
 const td = (label: string, html: string) => `<td data-label="${e(label)}" class="g-num">${html}</td>`
 const rows = c.months.map(r => `<tr><th scope="row">${e(r.month)}${r.complete ? '' : ' <span class="g-chip g-chip--warn">Incomplete</span>'}</th>${td('Committed revenue', money(r.revenueMinor, r.currency))}${td('+ tentative', r.tentativeMinor ? `+ ${money(r.tentativeMinor, r.currency)}` : '—')}${td('+ weighted pipeline', r.pipelineMinor ? `+ ${money(r.pipelineMinor, r.currency)}` : '—')}${td('Expected invoices', link(r, 'invoicesMinor'))}${td('Expected cash on terms', `${link(r, 'expectedMinor')}${r.openMinor !== r.expectedMinor ? `<br><small>of ${money(r.openMinor, r.currency)} open</small>` : ''}${r.pastDueMinor ? `<br><small>${money(r.pastDueMinor, r.currency)} past due</small>` : ''}`)}${td('Historical timing', link(r, 'historicalExpectedMinor'))}${td('Range', r.rangeLowMinor === r.rangeHighMinor ? money(r.rangeLowMinor, r.currency) : `${money(r.rangeLowMinor, r.currency)} – ${money(r.rangeHighMinor, r.currency)}`)}</tr>`).join('')
 const clients = c.engagements.map(x => `<li>${e(x.name)}: ${e(x.termsLabel)}${x.daysLate === null ? '' : ` · ${x.daysLate} days late, historical timing`} · ${x.collectionPercent}% collection · booked ${money(x.bookedRevenueMinor, x.currency)} · backlog ${money(x.backlogMinor, x.currency)}</li>`).join('')
 const seen = new Set<string>()
 const sourceRows = c.engagements.flatMap(project => project.items.map(item => {
  const basis = item.probabilityBasis, saved = cashAssumptionFor(report.data.cashAssumptions,project.engagementId,basis.key)
  const id = basis.key.startsWith('invoices:') ? basis.key : project.engagementId+':'+basis.key
  const fields = {engagementId:project.engagementId, sourceKey:basis.key, fingerprint:basis.fingerprint, from:report.from, to:report.to, asOf:c.asOf}
  const hidden = Object.entries(fields).map(([k,v]) => `<input type="hidden" name="${e(k)}" value="${e(v)}">`).join('')
  const editor = seen.has(id) ? '' : `<details><summary>Review collection probability</summary>${form('cash:approve',item.issued?'Approve this issued invoice':'Approve this scheduled source',hidden+(item.issued?`<p class="g-field--wide">This approval applies to every line and project share of ${e(item.invoiceSnapshot!.value.number)}.</p>`:'')+input('collectionPercent','Collection percentage (0–100; blank uses client)',saved?.value.collectionPercent??'','number',false)+input('reason','Approval reason'),saved,'Approve probability','g-bare')}</details>`
  seen.add(id)
  const snapshot = item.assumptionSnapshot
  const [sourceKind, sourceId, periodStart] = (item.issued && item.inheritedBasis ? item.inheritedBasis.key : item.source).split(':')
  const sourceRow = report.data[sourceKind as keyof typeof report.data]?.find(r => r.id === sourceId)
  const sourceName = item.projectedPeriodStart ? `Unopened retainer period ${item.projectedPeriodStart}`
   : sourceKind === 'cycle' ? `Monthly fees ${item.revenueMonth}`
   : sourceKind === 'retainerPeriods' ? `Retainer period ${sourceRow?.value.periodStart ?? item.invoiceDate}`
   : sourceKind === 'retainerProjection' ? `Retainer period ${periodStart}`
   : sourceRow?.value.name ?? ''
  const timing = project.daysLate === null ? '' : `<p>Historical timing: ${project.daysLate} days late · finance approver ${e(project.daysLateApprovedBy ?? 'not recorded')} · client assumption revision ${e(report.data.clients.find(r => r.id === project.clientId)?.revision ?? 'unavailable')}. Finance-recorded assumption; settled-history qualification pending.</p>`
  return `<li class="g-wrap" data-cash-source="${e(item.source)}"><h3>${e(project.name)} · ${e(item.invoiceSnapshot?.value.number ?? item.invoiceDate)}${sourceName?` · ${e(sourceName)}`:''}${item.promised?' · promised portion':''}</h3>${item.projectedPeriodStart ? `<p>${e(item.assumption ?? '')}</p>` : ''}<p>${money(item.openMinor,project.currency)} collectible open · ${item.collectionPercent}% · ${money(item.expectedMinor,project.currency)} expected. On terms ${e(item.receiptDate)}; historical timing ${e(item.historicalDate??item.receiptDate)}.</p>${item.disputedMinor?`<p>${money(item.disputedMinor,project.currency)} ${item.issued ? 'disputed on this invoice' : 'held or disputed on this scheduled source'}; excluded from expected cash.</p>`:''}${item.collectibleOpenMinor!==item.openMinor?`<p>Full source collectible open: ${money(item.collectibleOpenMinor,project.currency)}; ${money(item.openMinor,project.currency)} is placed by this portion.</p>`:''}${timing}<p>${e(item.probabilitySource)} · ${e(item.probabilityApprovedByName??(item.probabilityApprovedBy?'Recorded finance approver':'No recorded approver'))}${item.probabilityApprovedBy?` (${e(item.probabilityApprovedBy)})`:''} · assumption revision ${e(item.probabilityRevision??'default')}${snapshot?` · <a href="/api/gauge/history/cashAssumptions/${e(snapshot.id)}">Approval history</a>`:''}</p>${item.staleAssumption?'<p role="status">Source inputs changed. Renew approval; client fallback applies.</p>':''}${editor}</li>`
 })).join('')
 const sourceDetails = `<details class="g-card" id="cash-sources"><summary>Invoice collection assumptions</summary><p>Each approval applies to this exact invoice or scheduled source. Blank restores the client fallback. Changed scheduled inputs need renewed approval. Approvals change forecasts only.</p><ul>${sourceRows}</ul></details>`
 const converted = (report.cashConverted ?? []).map(m => {
  const query = (field: string) => e(new URLSearchParams({from: report.from, to: report.to, asOf: c.asOf, calculation: `cashConverted:${m.reportingCurrency}:${m.month}:${field}`}).toString())
  const amount = (curve: typeof m | typeof m.historical, field: string) => {
   return `<a href="?${query(field)}#report-evidence">${e(money(curve.minor ?? curve.knownMinor, m.reportingCurrency))}${curve.minor === null ? ' known' : ''}</a>${curve.missingRates.length ? `; waits for an approved ${e(curve.missingRates.join(' and '))} rate` : ''}${curve.unknownCurrencies.length ? '; forecast incomplete' : ''}`
  }
  const bound = (field: 'rangeLowMinor' | 'rangeHighMinor') => `<a href="?${query(field)}#report-evidence">${e(m[field] === null ? 'Incomplete' : money(m[field]!, m.reportingCurrency))}</a>`
  const range = bound('rangeLowMinor') + (m.rangeLowMinor !== m.rangeHighMinor ? ` – ${bound('rangeHighMinor')}` : '')
  return `<li data-cash-converted="${e(m.month)}"><h4>${e(m.month)}</h4><p>On terms: ${amount(m, 'expectedMinor')}</p>${conversionLines(m.buckets, m.reportingCurrency, 'forecast incomplete')}<p>Historical timing: ${amount(m.historical, 'historicalExpectedMinor')}</p>${conversionLines(m.historical.buckets, m.reportingCurrency, 'forecast incomplete')}<p>Range: ${range}</p></li>`
 }).join('')
 const cashInReporting = converted ? `<section class="g-card" id="cash-converted"><h3>Expected cash in ${e(report.cashConverted![0].reportingCurrency)}</h3><p>On terms and historical timing each use the owner-approved rate effective on their own expected receipt date, or the as-of day once past due. The range compares those converted curves; a missing rate or incomplete source withholds the total.</p><ul>${converted}</ul></section>` : ''
 return `<section class="g-block" id="cash-forecast"><h2>Revenue and cash forecast</h2><p class="g-lede">As of ${e(c.asOf)}. Revenue is the committed forecast; tentative work and weighted pipeline are separate additions. Issued invoices use their actual issue and due dates, net of dated recorded receipts. Unissued amounts remain expected invoices, pre-tax: monthly in arrears on the 1st, milestones on their scheduled or later accepted-delivery date, and retainer fees on their saved advance or arrears schedule, with an active-start assumption while unconfigured. The forecast includes unopened contracted retainer fees for the as-of month and the following two months. Expected receipts follow the client's payment terms. Issued receivables: ${e(c.issuedReceivables)}. Pending processor cash: ${e(c.pendingCash)}. Settled processor cash: ${e(c.settledCash)}. Recorded receipts: ${e(c.recordedCash)}. Manual receipts are user-recorded and not verified processor settlement.</p><section class="g-card g-card--table"><div class="g-table"><table><thead><tr><th>Month</th><th>Committed revenue</th><th>+ tentative</th><th>+ weighted pipeline</th><th>Expected invoices</th><th>Expected cash on terms</th><th>Historical timing</th><th>Range</th></tr></thead><tbody>${rows}</tbody></table></div></section>${cashInReporting}${sourceDetails}<details class="g-card"><summary>Terms, collection and backlog by engagement</summary><ul>${clients}</ul></details></section>`
}
