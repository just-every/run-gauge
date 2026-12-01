import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chromium } from '@playwright/test'
import { harness } from './gauge-harness.mjs'

const today = '2026-11-03', tomorrow = '2026-11-04', timezone = 'America/New_York'
const h = await harness({ currency: 'USD', timezone, now: '2026-11-04T04:30:00Z' })
const { cmd, owner, request, post, state } = h
const cardId = invoice => 'invoice-follow-up-' + invoice.id
const commandPath = '/api/gauge/command'
let browser, restarted
try {
 const initialReview = await request('/app/review', owner)
 assert.equal(initialReview.status, 200)
 assert.match(await initialReview.text(), /No overdue invoices with an open balance/)
 const person = await cmd('save:people', { name: 'Reminder test lead', timezone })
 const client = await cmd('save:clients', { name: 'Reminder test client', billingCurrency: 'USD', paymentTermsDays: 15 })
 const project = await cmd('save:engagements', { name: 'Reminder test project', clientId: client.id, leadId: person.id, members: [person.id], scope: 'Invoiced work', timezone })
 const issue = async (issueDate = '2026-10-18', dueDate = '2026-11-02') => {
  const expense = await cmd('expense:approve', await cmd('expense:submit', await cmd('expense:save', {
   engagementId: project.id, personId: person.id, date: issueDate, description: 'Client-approved expense', amountMinor: 10000, reimbursable: true,
  })))
  const packet = await cmd('packet:approve', await cmd('packet:create', { engagementId: project.id, title: 'Reminder test packet', sources: ['expenses:' + expense.id] }))
  return cmd('invoice:issue', { ...packet, issueDate, dueDate, billTo: 'Reminder test client', remitTo: 'Agency billing', reference: 'Reminder test' })
 }
 const paid = await issue(), credited = await issue(), voided = await issue(), disputed = await issue(), promised = await issue()
 const datedPaid = await issue(), datedCredited = await issue(), datedVoided = await issue(), datedDispute = await issue()
 const dueToday = await issue('2026-10-19', today)
 const financeUser = await h.invite('reminder-finance')
 const financePerson = await cmd('save:people', { name: 'Reminder test finance', timezone })
 await cmd('grant', { operatorId: financeUser.id, personId: financePerson.id, role: 'finance', enabled: true })
 // Later edits to terms do not change the reminder corresponding to an issued due date.
 await cmd('save:clients', { ...client, name: 'Reminder test client', paymentTermsDays: 60 })

 browser = await chromium.launch({ ...(process.env.GAUGE_CHROMIUM ? { executablePath: process.env.GAUGE_CHROMIUM } : {}), args: ['--no-sandbox'] })
 const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 1000 } })
 await context.addCookies(financeUser.cookie.split('; ').map(part => {
  const at = part.indexOf('=')
  return { name: part.slice(0, at), value: part.slice(at + 1), url: h.origin }
 }))
 const page = await context.newPage()
 const review = () => page.goto(h.origin + '/app/review')
 const card = invoice => page.locator('#' + cardId(invoice))
 const prepare = invoice => card(invoice).getByRole('button', { name: 'Prepare reminder draft' })
 const payload = async invoice => ({
  action: 'invoice:reminder-draft', key: randomUUID(), ...invoice,
  fingerprint: await card(invoice).locator('input[name=fingerprint]').inputValue(),
 })
 const save = body => post(commandPath, body, financeUser.cookie)
 const awaitPending = invoice => card(invoice).getByText('Awaiting finance approval', { exact: true }).waitFor()
 await review()
 await page.getByRole('heading', { name: 'Overdue invoice follow-up' }).waitFor()
 assert.equal(await card(dueToday).count(), 0, 'Due today in the agency timezone is current')
 assert.match(await card(paid).innerText(), /Invoice due Nov\s2,\s2026[\s\S]*Reminder due Nov\s3,\s2026/)
 assert.equal(await card(paid).getByRole('link').getAttribute('href'), '/app/billing#invoice-' + paid.id)
 const savedBefore = await state()
 const networkBefore = h.providerRequests.length
 const originalDisputeForm = await payload(disputed)
 const originalPaidForm = await payload(paid)
 const datedPaidForm = await payload(datedPaid)
 assert.equal((await save({ ...originalPaidForm, ...credited })).status, 409, 'One invoice cannot reuse another invoice’s form')
 assert.equal((await post(commandPath, originalPaidForm)).status, 401)
 await prepare(paid).click()
 await page.waitForURL('**/app/review?saved=1#invoice-follow-up')
 await awaitPending(paid)
 await card(paid).getByText('View reminder draft', { exact: true }).click()
 assert.match(await card(paid).innerText(), /Payment reminder for invoice INV-[0-9]+[\s\S]*outstanding balance is \$100\.00 USD/)
 for (const invoice of [credited, voided, promised, datedPaid, datedCredited, datedVoided, datedDispute]) {
  const response = await save(invoice === datedPaid ? datedPaidForm : await payload(invoice))
  assert.equal(response.status, 200, await response.text())
 }
 const results = await Promise.all([save(originalDisputeForm), save({ ...originalDisputeForm, key: randomUUID() })])
 assert.deepEqual(results.map(r => r.status).sort(), [200, 409], 'Concurrent preparation leaves one draft')
 const saved = await results.find(r => r.ok).json()
 const draftRow = (await state()).data.invoiceReminderDrafts.find(r => r.id === saved.id)
 assert.equal(draftRow.value.preparedBy, financeUser.id)
 assert.equal(draftRow.value.openMinor, 10000)
 assert.equal(draftRow.value.invoiceId, disputed.id)
 const audit = await request('/api/gauge/audit?' + new URLSearchParams({ kind: 'invoiceReminderDrafts', recordId: saved.id }), owner)
 assert.equal(audit.status, 200)
 const [auditRow] = (await audit.json()).entries
 assert.equal(auditRow.action, 'invoice:reminder-draft')
 for (const invoice of [paid, credited, voided, disputed, promised]) {
  assert.equal((await state()).data.invoiceReminderDrafts.filter(r => r.value.invoiceId === invoice.id).length, 1)
 }
 assert.deepEqual((await state()).data.invoices, savedBefore.data.invoices)
 assert.deepEqual((await state()).data.payments, savedBefore.data.payments)
 assert.equal(h.providerRequests.length, networkBefore, 'Preparation never calls a delivery provider')

 // The live collection queue respects the posted ledger, even when a record
 // carries a later accounting date. Dated receivables still use their as-of day.
 await cmd('payment:record', { ...datedPaid, date: tomorrow, amountMinor: 2500, reference: 'Posted partial receipt with a later ledger date' })
 await cmd('invoice:credit', { ...datedCredited, type: 'credit', lines: [{ line: 0, amountMinor: 10000 }], date: tomorrow, reason: 'Posted full credit with a later ledger date' })
 await cmd('invoice:void', { ...datedVoided, date: tomorrow, reissue: [], reason: 'Posted void with a later ledger date' })
 await cmd('invoice:dispute', { ...datedDispute, date: tomorrow, amountMinor: 1, reason: 'Recorded dispute with a later ledger date' })
 await review()
 for (const invoice of [datedCredited, datedVoided]) assert.equal(await card(invoice).count(), 0, 'A posted closure clears Review ahead of its ledger date')
 assert.match(await card(datedDispute).innerText(), /Paused for dispute/)
 assert.equal(await prepare(datedDispute).count(), 0)
 assert.equal(await card(datedDispute).getByText('View reminder draft').count(), 0)
 assert.match(await card(datedPaid).innerText(), /\$75\.00 open/)
 assert.equal(await card(datedPaid).getByText('View reminder draft').count(), 0)
 assert.equal((await save({ ...datedPaidForm, key: randomUUID() })).status, 409)
 assert.equal((await save(await payload(datedPaid))).status, 200)
 await cmd('payment:record', { ...datedPaid, date: tomorrow, amountMinor: 7500, reference: 'Posted remaining receipt with a later ledger date' })
 await review()
 assert.equal(await card(datedPaid).count(), 0)
 const statement = await request('/api/gauge/receivables?asOf=' + today, owner)
 assert.equal(statement.status, 200)
 const { invoices: datedStatement } = await statement.json()
 for (const invoice of [datedPaid, datedCredited, datedVoided, datedDispute]) {
  const historical = datedStatement.find(row => row.id === invoice.id)
  assert.equal(historical.openMinor, 10000)
  assert.equal(historical.dispute, null)
 }

 const dispute = await cmd('invoice:dispute', { ...disputed, date: today, amountMinor: 1, reason: 'Client disputes one cent' })
 await cmd('invoice:promise', { ...promised, date: today, amountMinor: 2500, reference: 'Client promised part of the balance today' })
 await review()
 assert.match(await card(disputed).innerText(), /Paused for dispute/)
 assert.match(await card(promised).innerText(), /Paused for payment promise[\s\S]*Reminder due Nov\s4,\s2026/)
 for (const invoice of [disputed, promised]) {
  assert.equal(await prepare(invoice).count(), 0)
  assert.equal(await card(invoice).getByText('View reminder draft').count(), 0)
 }
 const staleDispute = { ...originalDisputeForm, key: randomUUID() }
 assert.equal((await save(staleDispute)).status, 409)
 await cmd('invoice:dispute-resolve', { ...dispute, date: today, outcome: 'withdrawn', resolution: 'Client confirmed the full amount' })
 await review()
 assert.equal(await prepare(disputed).count(), 1)
 assert.equal(await card(disputed).getByText('View reminder draft').count(), 0, 'Resolution does not revive the earlier draft')
 assert.equal((await save(staleDispute)).status, 409, 'Resolving a dispute still leaves the old basis stale')
 const refreshedDispute = await payload(disputed)
 const newDraft = await save(refreshedDispute)
 assert.equal(newDraft.status, 200)
 assert.deepEqual(await (await save(refreshedDispute)).json(), await newDraft.json(), 'An exact request replays its original acknowledgement')

 await cmd('payment:record', { ...paid, date: today, amountMinor: 10000, reference: 'Paid before the next reminder' })
 await cmd('invoice:credit', { ...credited, type: 'credit', lines: [{ line: 0, amountMinor: 10000 }], date: today, reason: 'Full credit' })
 await cmd('invoice:void', { ...voided, date: today, reissue: [], reason: 'Invoice canceled' })
 await review()
 for (const invoice of [paid, credited, voided]) assert.equal(await card(invoice).count(), 0, 'Closed invoice and its draft leave the queue immediately')
 assert.equal((await save({ ...originalPaidForm, key: randomUUID() })).status, 409)
 await awaitPending(disputed)
 for (const width of [1440, 390]) {
  await page.setViewportSize({ width, height: 1000 })
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'Review fits width ' + width)
 }

 await cmd('grant', { operatorId: financeUser.id, personId: financePerson.id, role: 'staff', enabled: true })
 const staffReview = await request('/app/review', financeUser.cookie)
 assert.equal(staffReview.status, 200)
 assert.doesNotMatch(await staffReview.text(), /Overdue invoice follow-up|View reminder draft/)
 assert.deepEqual((await state(financeUser.cookie)).data.invoiceReminderDrafts, [])
 assert.equal((await request('/api/gauge/history/invoiceReminderDrafts/' + saved.id, financeUser.cookie)).status, 403)
 assert.equal((await save(refreshedDispute)).status, 403, 'Revoked finance authority refuses replay')
 assert.equal((await request('/api/gauge/history/invoiceReminderDrafts/' + saved.id, owner)).status, 200, 'Cleared drafts remain audit evidence')
 const recipient = await h.invite('reminder-client')
 const release = await cmd('invoice:release', { ...dueToday, contact: 'reminder-client@example.test', days: 7, reason: 'Hosted invoice access for the client' })
 const hostedInvoice = await request('/app/client-invoices/' + release.id, recipient.cookie)
 assert.equal(hostedInvoice.status, 200)
 assert.doesNotMatch(await hostedInvoice.text(), /Overdue invoice follow-up|View reminder draft/)
 assert.equal((await request('/app/review', recipient.cookie)).status, 403)
 assert.equal((await request('/api/gauge/history/invoiceReminderDrafts/' + saved.id, recipient.cookie)).status, 403)
 assert.equal((await post(commandPath, refreshedDispute, recipient.cookie)).status, 403)

 await browser.close()
 browser = undefined
 await h.close()
 restarted = await harness({ persistenceDirectory: h.directory, now: '2026-11-05T04:30:00Z' })
 const nextReview = await restarted.request('/app/review', restarted.owner)
 assert.equal(nextReview.status, 200)
 const html = await nextReview.text()
 for (const invoice of [paid, credited, voided, datedPaid, datedCredited, datedVoided]) assert(!html.includes(cardId(invoice)), 'Closed invoice stays out on the next day')
 const promisedCard = html.split('id="' + cardId(promised) + '"')[1].split('</article>')[0]
 assert.match(promisedCard, /Reminder due Nov\s4,\s2026/)
 assert.match(promisedCard, /Prepare reminder draft/)
 assert.doesNotMatch(promisedCard, /View reminder draft|Paused for payment promise/)
 assert(html.includes(cardId(dueToday)), `The previously current invoice enters Review on ${tomorrow}`)
 console.log('PASS INVOICE-007 Review reminder drafts, dispute and promise holds, payment, full credit and void clearing, next-day eligibility, and native finance scope')
} finally {
 await browser?.close()
 await restarted?.dispose()
 await h.dispose()
}
