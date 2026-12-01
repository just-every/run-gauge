import type { Bindings } from '../auth.server'
import { canonicalJson, sha256 } from '../modules/import-kit/src/d1/index'
import { csv, date, decode, need, sum, workDate, type RecordRow, type Row } from './model'
import { finance, fence, type Actor } from './store'
import { invoiceStanding } from './invoice-standing'

const bucketNames = ['current', '1–30', '31–60', '61–90', '91+'] as const
const overdueBucket = (days: number) => bucketNames[days <= 0 ? 0 : days <= 30 ? 1 : days <= 60 ? 2 : days <= 90 ? 3 : 4]

export function receivableInvoices(invoices: Row[], receipts: Row[], corrections: Row[], disputes: Row[], asOf: string, { posted = false } = {}) {
 // Collection uses the posted balance. Statements keep their historical cutoff.
 const balanceAsOf = posted ? null : asOf
 const byInvoice = new Map<string, Row[]>()
 for (const r of receipts) {
  if (balanceAsOf !== null && r.value.date > balanceAsOf) continue
  const group = byInvoice.get(r.value.invoiceId) ?? []
  group.push(r)
  byInvoice.set(r.value.invoiceId, group)
 }
 const standingDisputes = new Map<string, Row>()
 for (const r of disputes) {
  if ((posted || r.value.openedDate <= asOf) && (r.value.status === 'open' || r.value.resolvedDate > asOf)) standingDisputes.set(r.value.invoiceId, r)
 }
 return invoiceStanding({ invoices, invoiceCorrections: corrections }, asOf, balanceAsOf).map(standing => {
  const r = standing.invoice, v = r.value
  const payments = (byInvoice.get(r.id) ?? []).map(p => ({
   id: p.id, revision: p.revision, date: p.value.date as string, reference: p.value.reference as string,
   amountMinor: p.value.amountMinor as number, receiptId: (p.value.receiptId ?? null) as string | null,
   reversesPaymentId: (p.value.reversesPaymentId ?? null) as string | null, reversalReason: (p.value.reason ?? null) as string | null,
  }))
  const mine = standing.corrections.map(c => ({ id: c.id, revision: c.revision, type: c.value.type as string, number: (c.value.number ?? null) as string | null, date: c.value.date as string, reason: c.value.reason as string, amountMinor: c.value.amountMinor as number }))
  const creditedMinor = standing.creditedMinor, voidedMinor = (standing.voided?.value.amountMinor ?? 0) as number
  const paidMinor = sum(payments.map(p => p.amountMinor)), openMinor = sum([v.totalMinor, -paidMinor, -creditedMinor, -voidedMinor])
  const held = standingDisputes.get(r.id)
  const dispute = held ? { id: held.id, revision: held.revision, openedDate: held.value.openedDate as string, reason: held.value.reason as string, amountMinor: held.value.amountMinor as number } : null
  const disputedMinor = dispute ? Math.min(dispute.amountMinor, Math.max(0, openMinor)) : 0
  const daysOverdue = Math.max(0, Math.round((Date.parse(`${asOf}T00:00:00Z`) - Date.parse(`${v.dueDate}T00:00:00Z`)) / 86400000))
  const opening = v.harvestOpening ? { openingBalanceMinor: v.totalMinor as number, harvestOpening: v.harvestOpening } : {}
  return { id: r.id, revision: r.revision, clientId: v.clientId as string, client: (v.clientSnapshot.value.legalName || v.clientSnapshot.value.name) as string, engagementId: v.engagementId as string, number: v.number as string, issueDate: v.issueDate as string, dueDate: v.dueDate as string, currency: v.currency as string, invoicedMinor: v.harvestOpening ? 0 : v.totalMinor as number, ...opening, paidMinor, creditedMinor, voidedMinor, openMinor, disputedMinor, dispute, daysOverdue, agingBucket: overdueBucket(daysOverdue), payments, corrections: mine, reissueOf: (v.reissueOf ?? null) as string | null }
 })
}

/** INVOICE-006: one database snapshot of issued documents and their dated
 * allocations. A statement is internal preparation, never proof of sending.
 * INVOICE-004 credit notes and voids issued through the as-of day reduce what each invoice still owes. */
export async function receivablesRead(env: Bindings, a: Actor, asOfInput: string | null, clientId: string | null) {
 need(finance(a), 'Finance access required', 403)
 const asOf = date(asOfInput ?? workDate(Date.now(), a.timezone))
 // D1 batch reads share a transaction: a receipt cannot appear in only one
 // part of this report. Recheck current authority after reading it as well.
 const result = await env.DB.batch<RecordRow>([
  env.DB.prepare("SELECT id,revision,data FROM g_invoices WHERE json_extract(data,'$.issueDate')<=? AND (? IS NULL OR client_id=?) ORDER BY json_extract(data,'$.issueDate'),number,id").bind(asOf, clientId, clientId),
  env.DB.prepare("SELECT p.id,p.revision,p.data FROM g_payments p JOIN g_invoices i ON i.id=p.invoice_id WHERE json_extract(i.data,'$.issueDate')<=? AND json_extract(p.data,'$.date')<=? AND (? IS NULL OR i.client_id=?) ORDER BY json_extract(p.data,'$.date'),p.id").bind(asOf, asOf, clientId, clientId),
  env.DB.prepare("SELECT c.id,c.revision,c.data FROM g_invoiceCorrections c JOIN g_invoices i ON i.id=c.invoice_id WHERE c.status='issued' AND json_extract(i.data,'$.issueDate')<=? AND json_extract(c.data,'$.date')<=? AND (? IS NULL OR i.client_id=?) ORDER BY json_extract(c.data,'$.date'),c.id").bind(asOf, asOf, clientId, clientId),
  env.DB.prepare("SELECT id,revision,data FROM g_clientReceipts WHERE json_extract(data,'$.date')<=? AND (? IS NULL OR client_id=?) ORDER BY json_extract(data,'$.date'),id").bind(asOf, clientId, clientId),
  env.DB.prepare("SELECT d.id,d.revision,d.data FROM g_invoiceDisputes d JOIN g_invoices i ON i.id=d.invoice_id WHERE json_extract(d.data,'$.openedDate')<=? AND (? IS NULL OR i.client_id=?) ORDER BY json_extract(d.data,'$.openedDate'),d.id").bind(asOf, clientId, clientId),
 ])
 const receipts = result[1].results.map(decode), corrections = result[2].results.map(decode), clientReceipts = result[3].results.map(decode), disputes = result[4].results.map(decode)
 const invoices = receivableInvoices(result[0].results.map(decode), receipts, corrections, disputes, asOf)
 const number = new Map(invoices.map(i => [i.id, i.number]))
 const received = clientReceipts.map(r => {
  const linked = receipts.filter(p => p.value.receiptId === r.id)
  const reversal = linked.find(p => p.value.reversesPaymentId)
  const allocations = linked.map(p => ({ id: p.id, invoiceId: p.value.invoiceId as string, invoiceNumber: number.get(p.value.invoiceId) ?? null, date: p.value.date as string, amountMinor: p.value.amountMinor as number }))
  const allocatedMinor = sum(allocations.map(x => x.amountMinor))
  const amountMinor = r.value.amountMinor as number, receivedMinor = reversal ? 0 : amountMinor
  return { id: r.id, revision: r.revision, clientId: r.value.clientId as string, client: r.value.clientName as string, currency: r.value.currency as string, date: r.value.date as string, reference: r.value.reference as string, amountMinor, receivedMinor, allocatedMinor, unappliedMinor: receivedMinor - allocatedMinor, allocations,
   source: (r.value.source ?? null) as string | null, method: (r.value.method ?? null) as string | null,
   ...(reversal ? { reversal: { id: reversal.id, date: reversal.value.date as string, reference: reversal.value.reference as string, reason: reversal.value.reason as string, reversesPaymentId: reversal.value.reversesPaymentId as string } } : {}),
  }
 })
 const aggregate = (rows: typeof invoices, held: typeof received) => [...new Set([...rows.map(r => r.currency), ...held.map(r => r.currency)])].sort().map(currency => {
  const group = rows.filter(r => r.currency === currency), mine = held.filter(r => r.currency === currency)
  const openingBalanceMinor = sum(group.map(r => r.openingBalanceMinor ?? 0))
  return { currency, receivedMinor: sum(mine.map(r => r.receivedMinor)), unappliedMinor: sum(mine.map(r => r.unappliedMinor)), disputedMinor: sum(group.map(r => r.disputedMinor)), invoicedMinor: sum(group.map(r => r.invoicedMinor)), ...(openingBalanceMinor ? { openingBalanceMinor } : {}), paidMinor: sum(group.map(r => r.paidMinor)), creditedMinor: sum(group.map(r => r.creditedMinor)), voidedMinor: sum(group.map(r => r.voidedMinor)), openMinor: sum(group.map(r => r.openMinor)), aging: bucketNames.map(bucket => ({ bucket, amountMinor: sum(group.filter(r => r.agingBucket === bucket).map(r => r.openMinor)) })) }
 })
 const report = {
  asOf, clientId, invoices, receipts: received, totals: aggregate(invoices, received),
  clients: [...new Set([...invoices.map(r => r.clientId), ...received.map(r => r.clientId)])].sort().map(id => ({ clientId: id, totals: aggregate(invoices.filter(r => r.clientId === id), received.filter(r => r.clientId === id)) })),
  basis: 'Native invoices, adopted Harvest opening balances, manual receipt allocations, dated bank matches and returns, dated Stripe settlement and reversal entries, and issued credit notes and voids through the inclusive as-of date (invoiced + opening balances = paid + credited + voided + open; a reissue is its own invoice). For a client receipt, net received = net allocated + unapplied. A full bank return removes the receipt from net received and clears its unapplied balance on the return date. Unapplied money affects the client net position only. A dispute flags up to the open amount from its date until its resolution and changes no amount, aging bucket or cash expectation. Due today is current; aging uses whole calendar days after the frozen due date; currencies remain separate and unconverted.',
  verification: 'Manual receipts and bank statement entries are finance-recorded. Stripe entries have canonical processor readback. Statements are prepared for internal use.',
  unavailable: ['Accounting and independent bank reconciliation', 'Automated collection cadence and delivery'],
 }
 await fence(env, a)
 return { ...report, fingerprint: sha256(canonicalJson(report)) }
}

export function receivablesCsv(report: Awaited<ReturnType<typeof receivablesRead>>) {
 const rows: unknown[][] = [['row', 'as of', 'client id', 'client', 'currency', 'invoice number', 'invoice id', 'invoice revision', 'date', 'due date', 'receipt id', 'reference', 'invoiced minor', 'paid minor', 'open minor', 'days overdue', 'aging bucket', 'verification', 'credited minor', 'voided minor', 'correction', 'disputed minor', 'dispute', 'receipt minor', 'unapplied minor', 'allocation', 'returned minor', 'receipt source', 'payment method']]
 const hasOpenings = report.invoices.some(i => i.harvestOpening)
 if (hasOpenings) rows[0].push('opening balance minor')
 for (const i of report.invoices) {
  rows.push([i.harvestOpening ? 'opening balance' : 'invoice', report.asOf, i.clientId, i.client, i.currency, i.number, i.id, i.revision, i.issueDate, i.dueDate, '', i.harvestOpening?.reference??'', i.invoicedMinor, i.paidMinor, i.openMinor, i.daysOverdue, i.agingBucket, report.verification, i.creditedMinor, i.voidedMinor, '', i.disputedMinor, i.dispute ? i.dispute.reason : '', ...(hasOpenings ? ['', '', '', '', '', '', i.openingBalanceMinor ?? ''] : [])])
  for (const c of i.corrections) rows.push([c.type === 'void' ? 'void' : 'credit', report.asOf, i.clientId, i.client, i.currency, i.number, i.id, i.revision, c.date, '', c.id, c.number ?? '', '', '', '', '', '', report.verification, c.type === 'void' ? '' : c.amountMinor, c.type === 'void' ? c.amountMinor : '', `${c.type}: ${c.reason}`])
  for (const p of i.payments) rows.push(['receipt', report.asOf, i.clientId, i.client, i.currency, i.number, i.id, i.revision, p.date, '', p.id, p.reference, '', p.amountMinor, '', '', '', report.verification, '', '', '', '', '', '', '',
   p.reversesPaymentId ? `reversal of allocation ${p.reversesPaymentId} (${p.reversalReason})` : p.receiptId ? 'allocation of receipt ' + p.receiptId : ''])
 }
 for (const r of report.receipts) rows.push(['client receipt', report.asOf, r.clientId, r.client, r.currency, '', '', r.revision, r.date, '', r.id, r.reference, '', r.allocatedMinor, '', '', '', report.verification, '', '', '', '', '', r.receivedMinor, r.unappliedMinor, r.allocations.map(x => `${x.invoiceNumber ?? x.invoiceId} ${x.amountMinor}`).join('; '), r.amountMinor - r.receivedMinor, r.source ?? '', r.method ?? ''])
 for (const c of report.clients) for (const t of c.totals) {
  rows.push(['client total', report.asOf, c.clientId, '', t.currency, '', '', '', '', '', '', '', t.invoicedMinor, t.paidMinor, t.openMinor, '', '', report.verification, t.creditedMinor, t.voidedMinor, '', t.disputedMinor, '', t.receivedMinor, t.unappliedMinor, ...(hasOpenings ? ['', '', '', '', t.openingBalanceMinor ?? ''] : [])])
  for (const b of t.aging) rows.push(['aging', report.asOf, c.clientId, '', t.currency, '', '', '', '', '', '', '', '', '', b.amountMinor, '', b.bucket, report.verification])
 }
 return csv(rows)
}
