import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chromium } from '@playwright/test'

export async function bankMatchingJourney(h) {
 const { cmd, post, request } = h
 const timezone = 'America/New_York'
 const worker = await cmd('save:people', { name: 'Bank matching worker', timezone })
 await cmd('save:rates', { personId: worker.id, service: '*', effective: '2026-01-01', costMinor: 7500, billMinor: 15000 })
 const client = await cmd('save:clients', { name: 'Statement client' })
 const other = await cmd('save:clients', { name: 'Different statement client' })
 async function issue(client, issueDate) {
  const project = await cmd('save:engagements', { name: `Statement ${issueDate}`, clientId: client.id, leadId: worker.id, members: [worker.id], scope: 'Bank match', timezone })
  await cmd('budget:approve', await cmd('save:budgets', { engagementId: project.id, mode: 'hourly', amountMinor: 50000, effortSeconds: 3600, roundingSeconds: 60, reason: 'Statement project' }))
  const task = await cmd('save:tasks', { engagementId: project.id, name: 'Support', remainingSeconds: 0 })
  const entry = await cmd('time:save', { personId: worker.id, engagementId: project.id, taskId: task.id, service: 'Support', notes: 'Support', timezone, billable: true, start: `${issueDate}T09:00:00-04:00`, end: `${issueDate}T10:00:00-04:00` })
  await cmd('time:approve', await cmd('time:submit', entry))
  const packet = await cmd('packet:approve', await cmd('packet:create', { engagementId: project.id, title: 'Delivery', sources: [`time:${entry.id}`] }))
  const dueDate = new Date(Date.parse(issueDate) + 30 * 86400000).toISOString().slice(0, 10)
  return cmd('invoice:issue', { ...packet, issueDate, dueDate, billTo: 'Accounts payable', remitTo: 'Agency', reference: 'Support' })
 }
 const first = await issue(client, '2026-09-08')
 const second = await issue(client, '2026-09-09')
 const foreign = await issue(other, '2026-09-10')
 const finance = await h.invite('bank-finance')
 await cmd('grant', { operatorId: finance.id, personId: worker.id, role: 'finance', enabled: true })
 const read = async (asOf, clientId = client.id, cookie = finance.cookie) => {
  const response = await request('/api/gauge/receivables?' + new URLSearchParams({ asOf, clientId }), cookie)
  assert.equal(response.status, 200)
  return response.json()
 }
 const balances = report => report.invoices.map(i => [i.id, i.paidMinor, i.openMinor])
 const statementBody = { clientId: client.id, method: 'check', currency: 'USD', date: '2026-10-17', amountMinor: 18000, reference: 'CHECK-7290' }
 await cmd('receipt:bank-record', { ...statementBody, currency: 'JPY' }, finance.cookie, 400)
 const replay = async body => {
  const response = await post('/api/gauge/command', body, finance.cookie)
  assert.equal(response.status, 200)
  return response.json()
 }
 const browser = await chromium.launch({ headless: true, args: ['--use-mock-keychain', '--password-store=basic'] })
 let recordBody
 try {
  const context = await browser.newContext({ ignoreHTTPSErrors: true })
  await context.addCookies(finance.cookie.split('; ').map(part => {
   const at = part.indexOf('=')
   return { name: part.slice(0, at), value: part.slice(at + 1), url: h.origin }
  }))
  const page = await context.newPage()
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto(h.origin + '/app/billing')
  await page.getByRole('link', { name: 'Bank payment matching' }).click()
  const bank = page.locator('#bank-statements'), form = bank.locator('form').first()
  const today = await form.getByLabel('Statement date').inputValue()
  const values = async fields => {
   const body = await fields.evaluate(node => Object.fromEntries(new FormData(node)))
   if ('amountDollars' in body) {
    body.amountMinor = Math.round(Number(body.amountDollars) * 100)
    delete body.amountDollars
   }
   return body
  }
  const clientPicker = form.getByLabel('Client')
  assert.equal(await clientPicker.inputValue(), '')
  assert.equal(await clientPicker.evaluate(select => select.validity.valueMissing), true)
  await clientPicker.selectOption(client.id)
  await form.getByLabel('Payment method').selectOption('check')
  await form.getByLabel('Currency').selectOption('USD')
  await form.getByLabel('Statement date').fill(statementBody.date)
  await form.getByLabel('Statement amount').fill('180.00')
  await form.getByLabel('Unique statement reference').fill(statementBody.reference)
  recordBody = await values(form)
  await form.getByRole('button', { name: 'Record statement payment' }).click()
  await page.waitForURL('**/app/billing?saved=1#bank-payment-*')
  const receipt = await replay(recordBody)
  assert.deepEqual(await replay(recordBody), receipt)
  await cmd('receipt:bank-record', statementBody, finance.cookie, 409)

  let report = await read('2026-10-17')
  const [a, b] = report.invoices
  assert.deepEqual(balances(report), [[first.id, 0, 15000], [second.id, 0, 15000]], 'Entering the ambiguous check does not pay either invoice')
  assert.deepEqual(report.receipts.map(r => [r.id, r.allocatedMinor, r.unappliedMinor]), [[receipt.id, 0, 18000]])
  assert.equal((await read('2026-10-17', other.id)).receipts.length, 0)
  const card = bank.locator(`#bank-payment-${receipt.id}`)
  assert.match(await card.innerText(), /Awaiting match[\s\S]*2 possible matches/)
  assert.deepEqual(await card.locator('summary').allInnerTexts(), [
   `Invoice ${a.number} · Open $150.00 · Issued 2026-09-08 · Support`,
   `Invoice ${b.number} · Open $150.00 · Issued 2026-09-09 · Support`,
  ])
  const attempt = { ...receipt, invoiceId: first.id, invoiceRevision: first.revision, reviewedOpenMinor: 15000, date: '2026-10-18', amountMinor: 15000 }
  await cmd('receipt:bank-match', { ...attempt, invoiceId: foreign.id, invoiceRevision: foreign.revision }, finance.cookie, 400)
  const cad = await cmd('receipt:bank-record', { ...statementBody, currency: 'CAD', reference: 'CAD-7290' }, finance.cookie)
  await cmd('receipt:bank-match', { ...attempt, ...cad }, finance.cookie, 400)
  await cmd('receipt:bank-match', { ...attempt, reviewedOpenMinor: 14999 }, finance.cookie, 409)
  await cmd('receipt:allocate', attempt, finance.cookie, 409)

  await page.setViewportSize({ width: 390, height: 1000 })
  const chosen = card.locator('details').filter({ hasText: `Invoice ${a.number}` })
  await chosen.locator('summary').click()
  assert.equal(await chosen.getByLabel('Allocation date').inputValue(), today)
  await chosen.getByLabel('Allocation date').fill(attempt.date)
  assert.equal(await chosen.getByLabel('Allocated amount (USD)').inputValue(), '150.00')
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
  const matchBody = await values(chosen.locator('form'))
  await Promise.all([
   page.waitForResponse(r => r.url().endsWith('/app/action') && r.status() === 303),
   chosen.getByRole('button', { name: 'Confirm match' }).click(),
  ])
  await page.waitForURL('**/app/billing?saved=1#bank-payment-*')
  const matched = await replay(matchBody)
  assert.deepEqual(await replay(matchBody), matched)
  await cmd('receipt:bank-match', { ...attempt, invoiceId: second.id, invoiceRevision: second.revision }, finance.cookie, 409)
  report = await read('2026-10-18')
  assert.deepEqual(balances(report), [[first.id, 15000, 0], [second.id, 0, 15000]])
  const selectedReceipt = r => r.id === receipt.id
  assert.deepEqual(report.receipts.filter(selectedReceipt).map(r => [r.allocatedMinor, r.unappliedMinor, r.allocations.length]), [[15000, 3000, 1]])
  assert.match(await card.innerText(), /Matched · Unapplied \$30\.00/)
  await cmd('payment:record', { ...second, date: '2026-10-19', amountMinor: 15000, reference: 'OTHER-7291' }, finance.cookie)

  await cmd('receipt:bank-reverse', { ...matched, date: '2026-10-17', reference: 'RETURN-7290', reason: 'Returned check' }, finance.cookie, 400)
  await page.reload()
  await card.getByText('Record bank reversal', { exact: true }).click()
  const reversal = card.locator('form')
  await reversal.getByLabel('Reversal date').fill('2026-10-20')
  await reversal.getByLabel('Unique reversal reference').fill('RETURN-7290')
  await reversal.getByLabel('Reversal reason').fill('Returned check')
  const reverseBody = await values(reversal)
  await reversal.getByRole('button', { name: 'Confirm reversal' }).click()
  await page.waitForURL('**/app/billing?saved=1#bank-statements')
  const reversed = await replay(reverseBody)
  assert.deepEqual(await replay(reverseBody), reversed)
  await cmd('receipt:bank-reverse', { ...matched, date: '2026-10-21', reference: 'OTHER-RETURN', reason: 'Repeat return' }, finance.cookie, 409)
  await cmd('payment:record', { ...first, date: '2026-10-19', amountMinor: 1, reference: 'BEFORE-RETURN' }, finance.cookie, 409)
  await cmd('invoice:credit', { ...first, type: 'credit', lines: [{ line: 0, amountMinor: 1 }], date: '2026-10-19', reason: 'Before return' }, finance.cookie, 409)
  assert.match(await card.innerText(), /Reversed · Unapplied \$0\.00[\s\S]*2026-10-20 · RETURN-7290/)
  const before = await read('2026-10-19')
  assert.deepEqual(balances(before), [[first.id, 15000, 0], [second.id, 15000, 0]])
  assert.equal(before.receipts.find(selectedReceipt).unappliedMinor, 3000)
  report = await read('2026-10-20')
  assert.deepEqual(balances(report), [[first.id, 0, 15000], [second.id, 15000, 0]], 'The dated return reopens only the matched invoice')
  const returned = report.receipts.find(selectedReceipt)
  assert.deepEqual([returned.amountMinor, returned.receivedMinor, returned.allocatedMinor, returned.unappliedMinor, returned.reversal.reversesPaymentId], [18000, 0, 0, 0, matched.id])
  assert.deepEqual([returned.source, returned.method], ['bank-statement', 'check'])
  assert.deepEqual(report.invoices[0].payments.map(p => [p.date, p.amountMinor, p.reversesPaymentId]), [['2026-10-18', 15000, null], ['2026-10-20', -15000, matched.id]])
  assert.deepEqual(balances(await read('2026-10-20', other.id)), [[foreign.id, 0, 15000]])
  const csv = await request('/api/gauge/receivables.csv?' + new URLSearchParams({ asOf: report.asOf, clientId: client.id, fingerprint: report.fingerprint }), finance.cookie)
  assert.equal(csv.status, 200)
  const csvText = await csv.text()
  assert.match(csvText, /"RETURN-7290","","-15000"[^\n]*"reversal of allocation [^"]+ \(Returned check\)"/)
  assert.match(csvText, /"client receipt"[^\n]*"CHECK-7290"[^\n]*"18000","bank-statement","check"/)
  const audit = await request('/api/gauge/audit?action=receipt%3Abank-', finance.cookie)
  assert.equal(audit.status, 200)
  assert.match(await audit.text(), /receipt:bank-reverse/)

  const replacement = await cmd('receipt:bank-record', { ...statementBody, method: 'ACH', date: '2026-10-19', amountMinor: 2500, reference: 'REPLACEMENT-7290' }, finance.cookie)
  const replacementMatch = { ...replacement, invoiceId: first.id, invoiceRevision: first.revision, reviewedOpenMinor: 15000, amountMinor: 2500 }
  const backdated = await cmd('receipt:bank-match', { ...replacementMatch, date: '2026-10-19' }, finance.cookie, 409)
  assert.match(backdated.error, /cannot accept this amount on the allocation date/)
  const race = await Promise.all([1, 2].map(() => post('/api/gauge/command', { action: 'receipt:bank-match', key: randomUUID(), ...replacementMatch, date: '2026-10-20' }, finance.cookie)))
  assert.deepEqual(race.map(response => response.status).sort(), [200, 409], 'A replacement can match on the return date, exactly once')
  await cmd('payment:record', { ...first, date: '2026-10-20', amountMinor: 1000, reference: 'SAME-DAY-CASH' }, finance.cookie)
  await cmd('invoice:credit', { ...first, type: 'credit', lines: [{ line: 0, amountMinor: 500 }], date: '2026-10-20', reason: 'Same-day allowance' }, finance.cookie)
  assert.deepEqual(balances(await read('2026-10-19')), [[first.id, 15000, 0], [second.id, 15000, 0]])
  assert.deepEqual(balances(await read('2026-10-20')), [[first.id, 3500, 11000], [second.id, 15000, 0]])

  await cmd('grant', { operatorId: finance.id, personId: worker.id, role: 'staff', enabled: true })
  for (const body of [recordBody, matchBody, reverseBody]) {
   assert.equal((await post('/api/gauge/command', body, finance.cookie)).status, 403)
  }
  assert.equal((await request('/api/gauge/receivables', finance.cookie)).status, 403)
  assert.equal((await request(`/api/gauge/history/clientReceipts/${receipt.id}`, finance.cookie)).status, 403)
  assert.equal((await request('/app/billing', finance.cookie)).status, 404)
 } finally {
  await browser.close()
 }
 console.log('PASS PAYMENT-003 finance Billing review, exact bank match, replay, excess and dated reversal')
}
