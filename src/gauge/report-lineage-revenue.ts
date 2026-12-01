import { Lineage } from './report-lineage-shared'
import { revenueMeasures } from './revenue-dashboard'

export function revenueLineage(c: Lineage) {
 const dashboard = c.report.revenueDashboard
 if (!dashboard) return
 for (const w of dashboard.wip) {
  const evidence = c.evidence()
  for (const source of w.sources) {
   const row = c.row(evidence,source.kind,source.id)
   if(row){c.row(evidence,'engagements',row.value.engagementId);if(source.kind==='time')c.timeEvidence(evidence,row)}
  }
  evidence.unknown.push(...w.unknownSources)
  c.add(`revenue:${w.currency}:wipMinor`,'Hourly WIP and reimbursable expenses',w.amountMinor,'minor',`SUM(frozen approved hourly bill values outside retainers, excluding source-billed and natively issued work) + SUM(approved client-billable expense recovery, including frozen allowed markup), work date through ${dashboard.asOf}. Billing packets are preparation, not issued invoices; no packet deduction. Issued invoice sources are deducted once. Fixed fees and retainer allowances excluded. Pre-tax; no implicit FX.`,evidence,w.currency,w.knownMinor)
  const issued = c.evidence()
  for (const id of w.invoiceIds) { const invoice=c.row(issued,'invoices',id);if(invoice){c.row(issued,'packets',invoice.value.packetId);c.row(issued,'clients',invoice.value.clientId);for(const line of invoice.value.lines)c.row(issued,line.kind,line.sourceId)} }
  for (const id of w.paymentIds) c.row(issued,'payments',id)
  const credited = c.evidence()
  for (const id of w.creditIds ?? []) { const credit=c.row(credited,'invoiceCorrections',id);if(credit){c.row(issued,'invoiceCorrections',id);c.row(credited,'invoices',credit.value.invoiceId);for(const line of credit.value.lines)c.row(credited,line.kind,line.sourceId)} }
  for (const id of w.voidIds ?? []) { c.row(issued,'invoiceCorrections',id); c.row(credited,'invoiceCorrections',id) }
  c.add(`revenue:${w.currency}:openMinor`,'Issued open receivables',w.openMinor,'minor',`SUM(live native invoices issued through ${dashboard.asOf}) − SUM(their credit notes issued through that day) − SUM(user-recorded receipts dated through that day). An invoice voided by then is excluded and its reissue counts once. Pre-tax, no provider reconciliation or FX conversion.`,issued,w.currency)
  c.add(`revenue:${w.currency}:creditedMinor`,'Issued credit notes',w.creditedMinor,'minor',`SUM(immutable credit notes, approved discounts and write-offs issued through ${dashboard.asOf} against live native invoices). Each names its invoice lines and sources; voids are listed as sources, not credits. Pre-tax: no tax reversal.`,credited,w.currency)
  c.add(`revenue:${w.currency}:paidMinor`,'Recorded invoice receipts',w.paidMinor,'minor',`SUM(immutable manual receipts dated through ${dashboard.asOf}, allocated once to native issued invoices). User-recorded, not provider-verified settlement.`,issued,w.currency)
 }
 const {reporting} = dashboard
 for (const key of Object.keys(revenueMeasures) as (keyof typeof revenueMeasures)[]) {
  const {label, basis} = revenueMeasures[key], total = reporting[key], evidence = c.evidence()
  evidence.unknown.push(...total.unknownSources)
  for (const p of total.placements) {
   const row = c.row(evidence,p.kind,p.id)
   c.row(evidence,'fxRates',p.rateId)
   if (row && p.kind === 'time') c.timeEvidence(evidence,row)
   if (row && key === 'openMinor') {
    for (const payment of c.rows('payments').filter(r => r.value.invoiceId === row.id && r.value.date <= dashboard.asOf)) c.row(evidence,'payments',payment.id)
    for (const credit of c.rows('invoiceCorrections').filter(r => r.value.invoiceId === row.id && r.value.status === 'issued' && r.value.date <= dashboard.asOf)) c.row(evidence,'invoiceCorrections',credit.id)
   }
  }
  c.add(`revenueConverted:${reporting.currency}:${key}`,`${label} in ${reporting.currency}`,total.minor,'minor',`${basis} Foreign amounts use the owner-approved rate effective on that date and round half up per source. Uses current commercial terms and opportunities and includes dated work, invoices and receipts through ${dashboard.asOf}.`,evidence,reporting.currency,total.knownMinor)
 }
}
