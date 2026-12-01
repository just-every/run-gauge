import type { Bindings } from '../auth.server'
import { canonicalJson, sha256 } from '../modules/import-kit/src/d1/index'
import { plusDays } from './invoices'
import { decode, need, text, workDate, type RecordRow, type Row, type Value } from './model'
import { receivableInvoices } from './receivables'
import { authority, fence, finance, type Actor, type Transaction } from './store'
import { money } from './ui-format'

const sourceTables = {
 payments: 'invoice_id',
 invoiceCorrections: 'invoice_id',
 invoiceDisputes: 'invoice_id',
 paymentPromises: "json_extract(data,'$.invoiceId')",
} as const
const sourceKinds = ['payments', 'invoiceCorrections', 'invoiceDisputes', 'paymentPromises'] as const
const revisions = (rows: Pick<Row, 'id' | 'revision'>[]) => rows.map(r => [r.id, r.revision]).sort((a, b) => a[0].localeCompare(b[0]))

// Read all inputs for the same agency day in one D1 snapshot. The selected-invoice
// write uses the same projection as the queue instead of trusting form values.
async function reminderSnapshot(env: Bindings, a: Actor, invoiceId: string | null) {
 need(finance(a), 'Finance access required', 403)
 const today = workDate(Date.now(), a.timezone)
 const invoices = "FROM g_invoices WHERE json_extract(data,'$.issueDate')<=? AND json_extract(data,'$.dueDate')<? AND json_type(data,'$.harvestOpening') IS NULL AND (? IS NULL OR id=?)"
 const selected = `(SELECT id ${invoices})`
 const args = [today, today, invoiceId, invoiceId]
 const results = await env.DB.batch<RecordRow>([
  env.DB.prepare(`SELECT id,revision,json_remove(data,'$.pdf','$.detailPdf','$.detailCsv','$.lines','$.document','$.packetSnapshot','$.engagementSnapshot') AS data ${invoices}`).bind(...args),
  ...sourceKinds.map(kind => env.DB.prepare(`SELECT id,revision,data FROM g_${kind} WHERE ${sourceTables[kind]} IN ${selected} ORDER BY rowid`).bind(...args)),
  env.DB.prepare(`SELECT id,revision,data FROM g_invoiceReminderDrafts WHERE invoice_id IN ${selected}`).bind(...args),
 ])
 const [issued, payments, corrections, disputes, promises, drafts] = results.map(r => r.results.map(decode))
 const accounts = receivableInvoices(issued, payments, corrections, disputes, today, { posted: true })
 const activity = new Map<string, { disputes: Row[]; promises: Row[]; drafts: Map<string, Row> }>()
 for (const invoice of accounts) activity.set(invoice.id, { disputes: [], promises: [], drafts: new Map() })
 for (const dispute of disputes) activity.get(dispute.value.invoiceId)?.disputes.push(dispute)
 for (const promise of promises) activity.get(promise.value.invoiceId)?.promises.push(promise)
 for (const draft of drafts) activity.get(draft.value.invoiceId)?.drafts.set(draft.value.fingerprint, draft)

 const rows = accounts.filter(invoice => invoice.openMinor > 0 && !invoice.voidedMinor).map(invoice => {
  const { disputes: disputeHistory, promises: promiseHistory, drafts: saved } = activity.get(invoice.id)!
  const promise = promiseHistory.at(-1)
  const heldUntil = promise && promise.value.date >= today ? promise.value.date as string : null
  const hold = invoice.dispute ? 'dispute' : heldUntil ? 'promise' : null
  const dates = [plusDays(invoice.dueDate, 1), ...disputeHistory.filter(d => d.value.status === 'resolved').map(d => d.value.resolvedDate as string)]
  if (promise) dates.push(plusDays(promise.value.date, 1))
  const reminderOn = invoice.dispute ? null : dates.sort().at(-1)!
  const basis = {
   invoiceId: invoice.id, invoiceRevision: invoice.revision, invoiceNumber: invoice.number, clientId: invoice.clientId,
   dueDate: invoice.dueDate, reminderOn, currency: invoice.currency, openMinor: invoice.openMinor,
   sourceRevisions: {
    payments: revisions(invoice.payments), corrections: revisions(invoice.corrections),
    disputes: revisions(disputeHistory), promises: revisions(promiseHistory),
   },
  }
  const fingerprint = sha256(canonicalJson(basis))
  return { invoice, basis, fingerprint, hold, heldUntil, draft: hold ? null : saved.get(fingerprint) ?? null }
 })
 await fence(env, a)
 return { rows, sources: { payments, invoiceCorrections: corrections, invoiceDisputes: disputes, paymentPromises: promises } }
}

export async function invoiceReminderQueue(env: Bindings, a: Actor) {
 const { rows } = await reminderSnapshot(env, a, null)
 return rows.sort((left, right) => Number(!!left.hold) - Number(!!right.hold)
  || (left.basis.reminderOn ?? '').localeCompare(right.basis.reminderOn ?? '')
  || left.invoice.number.localeCompare(right.invoice.number))
}

export async function invoiceReminderCommand(env: Bindings, a: Actor, tx: Transaction, input: Value) {
 const invoiceId = text(input.id, 'Invoice')
 const { rows: [row], sources } = await reminderSnapshot(env, a, invoiceId)
 need(row && row.invoice.revision === input.revision, 'Choose the exact open overdue invoice from Review', 409)
 need(!row.hold, 'Follow-up is paused for this invoice', 409)
 need(row.fingerprint === text(input.fingerprint, 'Reminder basis'), 'Invoice standing changed; refresh Review before preparing a draft', 409)
 need(!row.draft, 'A reminder draft is already awaiting approval for this invoice', 409)
 const privileged = authority(a, true)
 tx.guard(privileged.sql, ...privileged.params)
 tx.guard('EXISTS(SELECT 1 FROM g_invoices WHERE id=? AND revision=?)', invoiceId, row.invoice.revision)
 for (const kind of sourceKinds) {
  tx.guard(`(SELECT json_group_array(json_array(id,revision)) FROM
   (SELECT id,revision FROM g_${kind} WHERE ${sourceTables[kind]}=? ORDER BY id))=?`, invoiceId, JSON.stringify(revisions(sources[kind])))
 }
 const { invoice, basis, fingerprint } = row
 const subject = `Payment reminder for invoice ${invoice.number}`
 const body = `Invoice ${invoice.number} was due on ${invoice.dueDate}. The outstanding balance is ${money(invoice.openMinor, invoice.currency)} ${invoice.currency}. Please let us know when we can expect payment or if you have any questions.`
 return tx.record('invoiceReminderDrafts', {
  ...basis, fingerprint, subject, body, preparedBy: a.session.operator.id, preparedAt: Date.now(),
 }, undefined, undefined, 'invoice:reminder-draft')
}
