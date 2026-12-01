import type { Bindings } from '../auth.server'
import { type Row, type Value, need, text, date, integer, workDate } from './model'
import { type Actor, type Transaction, authority, finance, fence, get } from './store'
import { activeClient } from './clients'
import { currencies } from './agency'
import { owed, settledMinor } from './invoices'

// INVOICE-006. Finance records money received from a client once, under one unique external reference, and
// allocates it to one or more of that client's invoices (same currency, each allocation an exact g_payments
// row naming the receipt). What is not allocated stays the receipt's unapplied balance. Finance also records a
// dispute against an invoice's open amount. Nothing here is bank or processor verified, and a dispute changes
// no amount, aging bucket or expected-cash month (INVOICE-007 and FINANCE-007 inherit dispute holds by name).
export const receiptVerification = 'finance recorded; not bank or processor verified'
export const disputeOutcomes = ['rejected', 'withdrawn', 'credited']
export const bankStatementSource = 'bank-statement'
export const bankPaymentMethods = ['check', 'ACH', 'wire', 'card']
const statementAllocation = "SELECT 1 FROM g_payments WHERE json_extract(data,'$.receiptId')=?"
const statementReversal = "SELECT 1 FROM g_payments WHERE json_extract(data,'$.reversesPaymentId')=?"
const datedCapacity = `NOT EXISTS(SELECT 1 FROM g_invoice_settlement_running s
 WHERE s.invoice_id=?1 AND (s.day>=?2 OR s.day=(SELECT MAX(day) FROM g_invoice_settlement_days WHERE invoice_id=?1 AND day<=?2))
 AND s.amount_minor>(SELECT total_minor FROM g_invoices WHERE id=?1)-?3)`
const unusedReference = `NOT EXISTS(SELECT 1 FROM g_clientReceipts WHERE reference=?)
 AND NOT EXISTS(SELECT 1 FROM g_payments WHERE reference=? AND
  (json_extract(data,'$.receiptId') IS NULL OR json_extract(data,'$.reversesPaymentId') IS NOT NULL))`

async function observeUnusedReference(env: Bindings, tx: Transaction, reference: string) {
 need((await env.DB.prepare(`SELECT (${unusedReference}) AS available`).bind(reference, reference).first<{available: number}>())?.available,
  'This external reference is already recorded', 409)
 tx.guard(unusedReference, reference, reference)
}

async function reverseBankMatch(env: Bindings, a: Actor, tx: Transaction, action: string, input: Value) {
 const payment = await get(env, 'payments', text(input.id, 'Bank allocation'))
 const p = payment.value
 need(payment.revision === input.revision, 'Bank allocation changed; reload before reversing', 409)
 need(p.source === bankStatementSource && p.amountMinor > 0 && p.receiptId, 'Choose a confirmed bank allocation')
 const receipt = await get(env, 'clientReceipts', p.receiptId)
 tx.observe('payments', payment); tx.observe('clientReceipts', receipt)
 const on = date(input.date), reference = text(input.reference, 'Unique bank reversal reference', 200)
 const reason = text(input.reason, 'Reversal reason')
 need(on >= p.date, 'Reversal date precedes the allocation date')
 need(on <= workDate(Date.now(), a.timezone), 'Reversal date must be on or before today')
 need(!await env.DB.prepare(statementReversal).bind(payment.id).first(), 'This bank payment has already been reversed', 409)
 tx.guard(`NOT EXISTS(${statementReversal})`, payment.id)
 await observeUnusedReference(env, tx, reference)
 return tx.record('payments', {
  invoiceId: p.invoiceId, engagementId: p.engagementId, currency: p.currency, amountMinor: -p.amountMinor,
  date: on, reference, receiptId: receipt.id, reversesPaymentId: payment.id, reason,
  recordedBy: a.session.operator.id, recordedAt: Date.now(), source: bankStatementSource, verification: receiptVerification,
 }, undefined, undefined, action)
}

export async function allocatedMinor(env: Bindings, receiptId: string) {
 return (await env.DB.prepare("SELECT COALESCE(SUM(amount_minor),0) AS total FROM g_payments WHERE json_extract(data,'$.receiptId')=?").bind(receiptId).first<{total: number}>())?.total ?? 0
}

export async function receiptCommand(env: Bindings, a: Actor, tx: Transaction, action: string, input: Value): Promise<Row | null> {
 if (action === 'invoice:client-dispute') {
  need(a.role === 'client' && a.session.kind === 'native' && a.clientPortal && a.clientInvoice, 'An exact sponsor invoice release is required', 403)
  await fence(env, a)
  const release = await get(env, 'invoiceAccess', a.clientInvoice.id)
  tx.observe('invoiceAccess', release)
  return recordInvoiceDispute(env, a, tx, action, {...input,id:release.value.invoiceId})
 }
 if (!['receipt:record', 'receipt:allocate', 'receipt:bank-record', 'receipt:bank-match', 'receipt:bank-reverse', 'invoice:dispute', 'invoice:dispute-resolve'].includes(action)) return null
 need(finance(a), 'Finance access required', 403)
 await fence(env, a)
 const privileged = authority(a, true)
 tx.guard(privileged.sql, ...privileged.params)
 if (action === 'receipt:bank-reverse') return reverseBankMatch(env, a, tx, action, input)
 if (action === 'receipt:record' || action === 'receipt:bank-record') {
  const client = await activeClient(env, text(input.clientId, 'Client'))
  tx.observe('clients', client)
  const currency = text(input.currency, 'Currency', 3)
  need(/^[A-Z]{3}$/.test(currency), 'Use a three-letter ISO 4217 currency code')
  const reference = text(input.reference, 'Unique bank receipt reference', 200)
  await observeUnusedReference(env, tx, reference)
  const method = action === 'receipt:bank-record' ? text(input.method, 'Payment method') : null
  need(method === null || bankPaymentMethods.includes(method), 'Choose check, ACH, wire or card')
  const on = date(input.date)
  if (method) {
   need(currencies.some(code => code === currency), 'Choose a supported billing currency')
   need(on <= workDate(Date.now(), a.timezone), 'Statement date must be on or before today')
  }
  return tx.record('clientReceipts', {
   clientId: client.id, clientName: client.value.legalName || client.value.name, currency, amountMinor: integer(input.amountMinor, 'Receipt amount', 1, Number.MAX_SAFE_INTEGER),
   date: on, reference, recordedBy: a.session.operator.id, recordedAt: Date.now(), verification: receiptVerification,
   ...(method ? { source: bankStatementSource, method } : { source: 'manual-bank-receipt' }),
  }, undefined, undefined, action)
 }
 if (action === 'receipt:allocate' || action === 'receipt:bank-match') {
  const receipt = await get(env, 'clientReceipts', text(input.id, 'Receipt'))
  need(receipt.revision === input.revision, 'Receipt revision changed; reload before allocating', 409)
  const bankMatch = action === 'receipt:bank-match'
  need(bankMatch === (receipt.value.source === bankStatementSource), 'Use the matching command for this receipt type', 409)
  const invoice = await get(env, 'invoices', text(input.invoiceId, 'Invoice'))
  tx.observe('clientReceipts', receipt); tx.observe('invoices', invoice)
  need(invoice.value.clientId === receipt.value.clientId, 'A receipt allocates only to its own client\'s invoices')
  need(invoice.value.currency === receipt.value.currency, 'Receipt and invoice currencies differ; no implicit FX')
  need(!invoice.value.harvestOpening || receipt.value.date >= invoice.value.harvestOpening.cutoverDate, 'Receipt predates the Harvest cutover')
  const on = date(input.date), amountMinor = integer(input.amountMinor, 'Allocated amount', 1, Number.MAX_SAFE_INTEGER)
  need(on >= receipt.value.date && on >= invoice.value.issueDate, 'Allocation date precedes the receipt or the invoice issue date')
  const openMinor = invoice.value.totalMinor - await settledMinor(env, invoice.id)
  if (bankMatch) {
   need(on <= workDate(Date.now(), a.timezone), 'Allocation date must be on or before today')
   const reviewedOpenMinor = integer(input.reviewedOpenMinor, 'Reviewed open balance', 1, Number.MAX_SAFE_INTEGER)
   need(invoice.revision === input.invoiceRevision && reviewedOpenMinor === openMinor, 'Invoice or open balance changed; review the match again', 409)
   need(amountMinor <= receipt.value.amountMinor, 'Allocation exceeds the bank payment', 409)
   need(!await env.DB.prepare(statementAllocation).bind(receipt.id).first(), 'This bank payment is already matched', 409)
   tx.guard(`NOT EXISTS(${statementAllocation})`, receipt.id)
   tx.guard('COALESCE((SELECT SUM(amount_minor) FROM g_invoice_settlement_days WHERE invoice_id=?),0)=?', invoice.id, invoice.value.totalMinor - reviewedOpenMinor)
   const dated = await env.DB.prepare(`SELECT (${datedCapacity}) AS available`).bind(invoice.id, on, amountMinor).first<{available: number}>()
   need(dated?.available, 'The invoice cannot accept this amount on the allocation date. Review the invoice history and choose a valid date.', 409)
  } else {
   need(amountMinor <= receipt.value.amountMinor - await allocatedMinor(env, receipt.id), 'Allocation exceeds the receipt\'s unapplied balance', 409)
   tx.guard("COALESCE((SELECT SUM(amount_minor) FROM g_payments WHERE json_extract(data,'$.receiptId')=?),0)+?<=(SELECT amount_minor FROM g_clientReceipts WHERE id=?)", receipt.id, amountMinor, receipt.id)
  }
  need(amountMinor <= openMinor, 'Allocation exceeds the invoice outstanding amount', 409)
  need(!await env.DB.prepare('SELECT 1 FROM g_payments WHERE invoice_id=? AND reference=?').bind(invoice.id, receipt.value.reference).first(), 'This receipt is already allocated to the invoice', 409)
  tx.guard(owed, invoice.id, invoice.id, amountMinor, invoice.id, invoice.id)
  tx.guard('NOT EXISTS(SELECT 1 FROM g_payments WHERE invoice_id=? AND reference=?)', invoice.id, receipt.value.reference)
  return tx.record('payments', {
   invoiceId: invoice.id, engagementId: invoice.value.engagementId, currency: invoice.value.currency, amountMinor, date: on, reference: receipt.value.reference,
   receiptId: receipt.id, recordedBy: a.session.operator.id, recordedAt: Date.now(), source: bankMatch ? bankStatementSource : 'manual-bank-receipt', verification: receiptVerification,
  }, undefined, undefined, action)
 }
 if (action === 'invoice:dispute') return recordInvoiceDispute(env, a, tx, action, input)
 const dispute = await get(env, 'invoiceDisputes', text(input.id, 'Dispute'))
 need(dispute.revision === input.revision && dispute.value.status === 'open', 'Dispute is no longer open; reload', 409)
 tx.observe('invoiceDisputes', dispute)
 const outcome = text(input.outcome, 'Outcome'), on = date(input.date)
 need(disputeOutcomes.includes(outcome), 'Outcome must be rejected, withdrawn or credited')
 need(on >= dispute.value.openedDate, 'Resolution date precedes the dispute date')
 let creditId: string | null = null
 if (outcome === 'credited') {
  creditId = text(input.creditId, 'Credit note')
  need(await env.DB.prepare("SELECT 1 FROM g_invoiceCorrections WHERE id=? AND invoice_id=? AND kind<>'void' AND status='issued'").bind(creditId, dispute.value.invoiceId).first(), 'Choose an issued credit note of this invoice', 409)
 }
 return tx.record('invoiceDisputes', { ...dispute.value, status: 'resolved', outcome, resolvedDate: on, resolution: text(input.resolution, 'Resolution note'), creditId, resolvedBy: a.session.operator.id, resolvedAt: Date.now() }, dispute, undefined, action)
}

async function recordInvoiceDispute(env: Bindings, a: Actor, tx: Transaction, action: string, input: Value) {
 const fromPortal = action === 'invoice:client-dispute'
 const invoice = await get(env, 'invoices', text(input.id, 'Invoice'))
 need(invoice.revision === input.revision, 'Invoice revision changed; reload before recording a dispute', 409)
 tx.observe('invoices', invoice)
 const on = fromPortal ? workDate(Date.now(), a.timezone) : date(input.date)
 const amountMinor = integer(input.amountMinor, 'Disputed amount', 1, Number.MAX_SAFE_INTEGER)
 need(on >= invoice.value.issueDate, 'Dispute date precedes invoice issue date')
 need(amountMinor <= invoice.value.totalMinor - await settledMinor(env, invoice.id), 'Disputed amount exceeds the invoice outstanding amount', 409)
 // Client submissions check uniqueness in the batch so concurrent retries can recover the saved receipt.
 if (!fromPortal) need(!await env.DB.prepare("SELECT 1 FROM g_invoiceDisputes WHERE invoice_id=? AND status='open'").bind(invoice.id).first(), 'This invoice already has an open dispute; resolve it first', 409)
 tx.guard("NOT EXISTS(SELECT 1 FROM g_invoiceDisputes WHERE invoice_id=? AND status='open')", invoice.id)
 tx.guard(owed, invoice.id, invoice.id, amountMinor, invoice.id, invoice.id)
 return tx.record('invoiceDisputes', {
  invoiceId: invoice.id, invoiceNumber: invoice.value.number, engagementId: invoice.value.engagementId, clientId: invoice.value.clientId, currency: invoice.value.currency,
  amountMinor, openedDate: on, reason: text(input.reason, 'Dispute reason'), status: 'open', recordedBy: a.session.operator.id, recordedAt: Date.now(),
  ...(fromPortal ? {source:'client-portal',invoiceAccessId:a.clientInvoice!.id} : {}),
 }, undefined, undefined, action)
}
