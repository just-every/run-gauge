import { type Row, sum, workDate } from './model'
import { retainerCovers } from './retainer-eligibility'
import { invoiceStanding } from './invoice-standing'
import { convertDated } from './fx-rates'
import type { pipeline } from './pipeline'

export const revenueMeasures = {
 weightedMinor: { label: 'Weighted open pipeline', basis: 'Convert each probability-weighted open opportunity on its last recorded update date.' },
 backlogMinor: { label: 'Signed backlog', basis: 'Convert approved terms on their approval date or won opportunities on their last recorded update date. Deduct live invoices for those engagements on their issue dates and add back their issued credit notes on their credit dates.' },
 wipMinor: { label: 'Hourly WIP and expenses', basis: 'Convert uninvoiced approved hourly work on its work date and client-billable expenses on their expense dates.' },
 openMinor: { label: 'Issued open receivables', basis: 'Subtract dated receipts and credits from each live invoice in its original currency, then convert the remaining balance on the invoice issue date.' },
 paidMinor: { label: 'Recorded invoice receipts', basis: 'Convert each user-recorded invoice receipt on its receipt date.' },
} as const

interface DatedAmount {
 kind: string
 id: string
 currency: string
 day: string | null
 amountMinor: number
}

function reportingTotal(rates: Row[], currency: string, amounts: DatedAmount[], unknownSources: string[] = []) {
 const missing = [...unknownSources]
 const placements = amounts.filter(a => a.amountMinor !== 0).map(amount => {
  const { day, amountMinor, kind, id } = amount
  if (amount.currency === currency) return { ...amount, convertedMinor: amountMinor, rateId: null }
  if (day) {
   // Backlog deductions can be negative. Round their magnitudes to cents before applying the sign.
   const conversion = convertDated(rates, amount.currency, [{day, minor: Math.abs(amountMinor)}]).conversions[0]
   if (conversion) return { ...amount, convertedMinor: Math.sign(amountMinor) * conversion.convertedMinor, rateId: conversion.rateId }
  }
  missing.push(`${amount.currency} ${kind}:${id}: ${day ? `no approved exchange rate on ${day}` : 'transaction date unavailable'}`)
  return { ...amount, convertedMinor: null, rateId: null }
 })
 const knownMinor = sum(placements.map(p => p.convertedMinor ?? 0)), complete = missing.length === 0
 return { minor: complete ? knownMinor : null, knownMinor, complete, unknownSources: missing, placements }
}

// REPORT-003's current native slice. WIP is billing preparation, never an issued
// receivable. Fixed fees and retainer allowances cannot be valued as hourly WIP.
export function revenueDashboard(data: Record<string, Row[]>, asOf: string, pipelineRows: ReturnType<typeof pipeline>, reportingCurrency: string, timezone: string) {
 // Every invoice issued through the day keeps its sources out of WIP, even once voided: a void never makes work billable
 // again. Receivables count live invoices only, less issued credit notes (INVOICE-004); a reissue is its own invoice.
 const invoices = data.invoices.filter(r => r.value.issueDate <= asOf), standings = invoiceStanding(data, asOf), live = standings.filter(s => !s.voided)
 const payments = data.payments.filter(r => r.value.date <= asOf && live.some(s => s.invoice.id === r.value.invoiceId))
 const paymentTotals = new Map<string, number>()
 for (const r of payments) paymentTotals.set(r.value.invoiceId, sum([paymentTotals.get(r.value.invoiceId) ?? 0, r.value.clientRecoveryMinor ?? r.value.amountMinor]))
 const wipAmounts: DatedAmount[] = []
 const issuedSources = new Set(invoices.flatMap(i => i.value.lines.map((l: any) => `${l.kind}:${l.sourceId}`)))
 const currencies = [...new Set([...data.engagements, ...data.opportunities].map(r => r.value.currency))].sort()
 const wip = currencies.map(currency => {
  const engagementIds = new Set(data.engagements.filter(r => r.value.currency === currency && r.value.type !== 'internal').map(r => r.id))
  const time = data.time.filter(r => engagementIds.has(r.value.engagementId) && r.value.status === 'approved' && r.value.workDate <= asOf && r.value.billable && !r.value.source?.billed && !issuedSources.has(`time:${r.id}`) && r.value.economics?.mode === 'hourly' && !retainerCovers(data.retainers, r.value))
  const expenses = data.expenses.filter(r => engagementIds.has(r.value.engagementId) && r.value.status === 'approved' && r.value.date <= asOf && (r.value.clientBillable??r.value.reimbursable) && !r.value.source?.billed && !issuedSources.has(`expenses:${r.id}`))
  const unknownSources = time.filter(r => r.value.economics?.billMinor == null || r.value.economics.currency !== currency).map(r => `time:${r.id}`)
  for (const r of expenses) if(r.value.currency !== currency) unknownSources.push(`expenses:${r.id}`)
  const sliced=new Map<string,number>()
  for(const invoice of invoices.filter(i=>!i.value.reissueOf))for(const l of invoice.value.lines.filter((l:any)=>l.kind==='timeSlices')){const slice=data.timeSlices.find(s=>s.id===l.sourceId);if(slice)sliced.set(slice.value.sourceId,(sliced.get(slice.value.sourceId)??0)+l.amountMinor)}
  const amounts = [
   ...time.filter(r => r.value.economics?.billMinor != null && r.value.economics.currency === currency).map(r => ({kind:'time', id:r.id, currency, day:r.value.workDate, amountMinor:r.value.economics.billMinor-(sliced.get(r.id)??0)})),
   ...expenses.filter(r => r.value.currency === currency).map(r => ({kind:'expenses', id:r.id, currency, day:r.value.date, amountMinor:r.value.clientRecoveryMinor??r.value.amountMinor})),
  ]
  for (const amount of amounts) wipAmounts.push(amount)
  const knownMinor = sum(amounts.map(a => a.amountMinor))
  const issued = live.filter(s => s.invoice.value.currency === currency), receipts = payments.filter(r => r.value.currency === currency)
  const invoicedMinor = sum(issued.map(s => s.invoice.value.totalMinor)), creditedMinor = sum(issued.map(s => s.creditedMinor)), paidMinor = sum(receipts.map(r => r.value.clientRecoveryMinor??r.value.amountMinor))
  const voids = standings.filter(s => s.voided && s.invoice.value.currency === currency)
  return { currency, amountMinor: unknownSources.length ? null : knownMinor, knownMinor, unknownSources, invoicedMinor, creditedMinor, paidMinor, openMinor: sum([invoicedMinor, -creditedMinor, -paidMinor]), invoiceIds: issued.map(s => s.invoice.id), creditIds: issued.flatMap(s => s.credits.map(c => c.id)), voidIds: voids.map(s => s.voided!.id), voidedInvoiceIds: voids.map(s => s.invoice.id), paymentIds: receipts.map(r => r.id), sources: [...time.map(r => ({kind:'time',id:r.id})), ...expenses.map(r => ({kind:'expenses',id:r.id}))] }
 })
 const commercialDay = (kind: string, id: string) => {
  const row = data[kind].find(r => r.id === id)
  const stamp = kind === 'budgets' ? row?.value.approvedAt : row?.value.updatedAt
  return Number.isFinite(stamp) ? workDate(stamp, timezone) : null
 }
 const weighted = pipelineRows.flatMap(p => p.weighted.map(r => ({kind:'opportunities', id:r.id, currency:p.currency, day:commercialDay('opportunities', r.id), amountMinor:r.amountMinor})))
 const backlog = pipelineRows.flatMap(p => [
  ...p.booked.map(r => {
   const [kind, id] = r.source.split(':')
   return {kind, id, currency:p.currency, day:commercialDay(kind, id), amountMinor:r.amountMinor}
  }),
  ...p.billedItems.map(r => ({...r, currency:p.currency})),
 ])
 const open = live.map(({invoice, netMinor}) => ({kind:'invoices', id:invoice.id, currency:invoice.value.currency, day:invoice.value.issueDate, amountMinor:netMinor - (paymentTotals.get(invoice.id) ?? 0)}))
 const paid = payments.map(r => ({kind:'payments', id:r.id, currency:r.value.currency, day:r.value.date, amountMinor:r.value.clientRecoveryMinor ?? r.value.amountMinor}))
 const rates = data.fxRates.filter(r => r.value.to === reportingCurrency)
 const reporting = {
  currency: reportingCurrency,
  weightedMinor: reportingTotal(rates, reportingCurrency, weighted),
  backlogMinor: reportingTotal(rates, reportingCurrency, backlog),
  wipMinor: reportingTotal(rates, reportingCurrency, wipAmounts, wip.flatMap(w => w.unknownSources)),
  openMinor: reportingTotal(rates, reportingCurrency, open),
  paidMinor: reportingTotal(rates, reportingCurrency, paid),
 }
 return { asOf, wip, reporting, connectorState: 'Not connected; accounting freshness unverified', invoiceState: invoices.length ? `${live.length} native pre-tax invoices live${standings.length > live.length ? `, ${standings.length - live.length} void` : ''}; no delivery implied` : 'No invoices issued', collectionState: payments.length ? `${payments.length} user-recorded receipts; provider settlement unverified` : 'No payment records; collections unverified', reconciliation: ['Accounting and processor reconciliation unavailable until their connectors ship; recorded receipts are not provider-verified settlement'] }
}
