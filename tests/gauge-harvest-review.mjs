import assert from 'node:assert/strict'
import { before, after, test } from 'node:test'
import { readFile } from 'node:fs/promises'
import { chromium } from '@playwright/test'
import { harness } from './gauge-harness.mjs'

const fixture = new URL('./fixtures/harvest-api-v2/', import.meta.url)
const manifest = JSON.parse(await readFile(new URL('manifest.json', fixture)))
const files = {}
for (const endpoint of Object.keys(manifest.counts)) {
 const pages = 1 + (manifest.pageRequests[endpoint]?.length ?? 0)
 for (let i = 1; i <= pages; i++) {
  const name = endpoint + '.' + i + '.json'
  files[name] = await readFile(new URL(name, fixture), 'utf8')
 }
}
const capture = () => structuredClone({ manifest, files })
const edit = (pack, filename, change) => {
 const page = JSON.parse(pack.files[filename])
 change(page)
 pack.files[filename] = JSON.stringify(page)
}
let h
before(async () => { h = await harness({ currency: 'USD' }) })
after(async () => { await h?.dispose() })
const preview = pack => h.cmd('import:preview', { package: pack })
async function blocked(pack, kind, id) {
 const result = await preview(pack)
 assert.equal(result.canApply, false)
 assert(result.findings.some(f => f.kind === kind && (id === undefined || f.sourceId === id)), JSON.stringify(result.findings))
 await h.cmd('import:create', { package: pack, fingerprint: result.fingerprint }, h.owner, 400)
 assert.equal(await h.db.prepare('SELECT COUNT(*) FROM ik_jobs').first('COUNT(*)'), 0)
}

test('documented cursor next links with ref and unnumbered middle pages reconcile', async () => {
 const pack = capture()
 const link = 'https://api.harvestapp.com/v2/time_entries?cursor=after1000&per_page=125&ref=next_cursor'
 edit(pack, 'time_entries.1.json', p => { p.links.next = link })
 edit(pack, 'time_entries.2.json', p => { p.page = null })
 pack.manifest.pageRequests.time_entries[0] = link
 assert.equal((await preview(pack)).canApply, true)
})

test('a single filtered response cannot attest full collection coverage', async () => {
 const pack = capture()
 edit(pack, 'users.1.json', p => { p.links.first += '&is_active=true' })
 const response = await h.post('/api/gauge/command', { action: 'import:preview', package: pack }, h.owner)
 if (response.status === 200) assert.equal((await response.json()).canApply, false)
 else assert.equal(response.status, 400)
})

test('duplicate physical rows cannot replace missing source identities in independent counts', async () => {
 const pack = capture()
 edit(pack, 'tasks.1.json', p => { p.tasks[p.tasks.length - 1] = p.tasks[0] })
 await blocked(pack, 'tasks')
})

test('invoices reconcile documented amount and due against independent payment records', async () => {
 const pack = capture()
 edit(pack, 'invoices.1.json', p => { delete p.invoices[0].paid_amount })
 const result = await preview(pack)
 assert.equal(result.canApply, true, JSON.stringify(result.findings))
 assert.deepEqual(result.financialControls['invoices/200/2026-10/USD'], { count: 1, amountMinor: 27000, dueMinor: 17000, paidMinor: 10000 })
 edit(pack, 'invoices/800/payments.1.json', p => { p.invoice_payments[0].amount = 99 })
 await blocked(pack, 'invoices', '800')
})

test('an invoice reference on allegedly unbilled time blocks apply even when time totals match', async () => {
 const pack = capture()
 edit(pack, 'time_entries.1.json', p => {
  p.time_entries.find(t => t.is_billed === false && t.client.id === 200).invoice = { id: 800 }
 })
 await blocked(pack, 'time_entries')
})

test('financial records must resolve to the same project client and invoice currency', async () => {
 const pack = capture()
 edit(pack, 'expenses.1.json', p => { p.expenses[0].project.id = 401 })
 await blocked(pack, 'expenses', '950')
})

test('a payment in a conflicting currency cannot settle an invoice', async () => {
 const pack = capture()
 edit(pack, 'invoices/800/payments.1.json', p => { p.invoice_payments[0].currency = 'EUR' })
 const totals = pack.manifest.financialControls
 totals['invoice_payments/200/2026-11/EUR'] = totals['invoice_payments/200/2026-11/USD']
 delete totals['invoice_payments/200/2026-11/USD']
 await blocked(pack, 'invoice_payments', '800:900')
})

test('real project currency controls charges and expenses while cost stays in agency currency', async () => {
 const pack = capture()
 edit(pack, 'projects.1.json', p => {
  for (const project of p.projects.filter(p => p.client.id === 201)) project.currency = 'EUR'
 })
 const time = pack.manifest.timeControls, finance = pack.manifest.financialControls
 time['201/2026-10/EUR'] = time['201/2026-10/USD']
 delete time['201/2026-10/USD']
 finance['expenses/201/2026-10/EUR'] = finance['expenses/201/2026-10/USD']
 delete finance['expenses/201/2026-10/USD']
 const result = await preview(pack)
 assert.equal(result.canApply, true, JSON.stringify(result.findings))
 assert.deepEqual(result.timeControls['201/2026-10/EUR'], time['201/2026-10/EUR'])
 assert.deepEqual(result.financialControls['expenses/201/2026-10/EUR'], finance['expenses/201/2026-10/EUR'])
})

test('an incomplete task billability flag must not enable billable time', async () => {
 const pack = capture()
 edit(pack, 'task_assignments.1.json', p => { delete p.task_assignments[0].billable })
 await blocked(pack, 'task_assignments', '700')
})

test('two active assignment IDs cannot count the same native membership twice', async () => {
 const pack = capture()
 edit(pack, 'user_assignments.1.json', p => {
  p.user_assignments.push({ ...p.user_assignments[0], id: 999 })
  p.total_entries++
 })
 pack.manifest.counts.user_assignments++
 await blocked(pack, 'user_assignments', '999')
})

test('receipt identifies roster capacity and rates that stayed outside native planning', async () => {
 const pack = capture()
 const result = await preview(pack)
 assert.equal(result.canApply, true)
 for (const user of JSON.parse(pack.files['users.1.json']).users) {
  const fields = result.omissions.filter(o => o.kind === 'users' && o.sourceId === String(user.id)).flatMap(o => o.fields ?? [])
  for (const name of ['weekly_capacity', 'default_hourly_rate', 'cost_rate', 'roles']) assert(fields.includes(name))
 }
})

test('owner can review API captures and apply the exact reviewed package through the form', async () => {
 const pack = capture()
 const form = new URLSearchParams({ action: 'import:preview', key: crypto.randomUUID(), package: JSON.stringify(pack) })
 const response = await h.request('/app/action', h.owner, { method: 'POST', headers: { origin: h.origin }, body: form })
 assert.equal(response.status, 200)
 const browser = await chromium.launch()
 try {
  const page = await browser.newPage()
  await page.setContent(await response.text())
  const formValues = await page.locator('form').filter({ has: page.locator('input[name="action"][value="import:create"]') })
   .evaluate(form => Object.fromEntries(new FormData(form)))
  assert.deepEqual(JSON.parse(formValues.package), pack)
  assert.equal(formValues.fingerprint, (await preview(pack)).fingerprint)
  const apply = await h.request('/app/action', h.owner, { method: 'POST', headers: { origin: h.origin }, body: new URLSearchParams(formValues) })
  assert.equal(apply.status, 303)
  const job = await h.db.prepare('SELECT checkpoint,total FROM ik_jobs').first()
  assert(job.checkpoint > 0 && job.checkpoint < job.total)
 } finally { await browser.close() }
})
