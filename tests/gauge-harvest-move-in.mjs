import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { chromium } from '@playwright/test'
import { harness } from './gauge-harness.mjs'

const directory = new URL('./fixtures/harvest-api-v2/', import.meta.url)
const manifest = JSON.parse(await readFile(new URL('manifest.json', directory), 'utf8'))
const filenames = (await readdir(directory, { recursive: true })).filter(name => name.endsWith('.json') && name !== 'manifest.json').sort()
const files = Object.fromEntries(await Promise.all(filenames.map(async name => [name, await readFile(new URL(name, directory), 'utf8')])))
const pack = { manifest, files }
const h = await harness({ currency: 'USD', timezone: manifest.timezone })
let browser
try {
 const { cmd, state, request, owner, db } = h
 const recipient = await h.invite('Rehearsal customer', 'member', 'contact-0@example.com')
 const before = { mail: h.mails.length, network: h.providerRequests.length }
 const contract = {
  clients: [6, 6, 0, 0], users: [24, 24, 0, 0], contacts: [8, 8, 0, 0], projects: [12, 12, 0, 0],
  tasks: [5, 0, 5, 0], user_assignments: [48, 47, 1, 0], task_assignments: [36, 36, 0, 0],
  time_entries: [361, 359, 0, 2], expenses: [3, 0, 3, 0], estimates: [1, 0, 1, 0], invoices: [1, 0, 1, 0],
  invoice_payments: [1, 0, 1, 0],
 }
 const beforeState = await state()
 for (const kind of ['clients', 'people', 'engagements', 'tasks', 'time', 'archives']) assert.equal(beforeState.data[kind].length, 0)
 const missing = structuredClone(pack)
 delete missing.files['time_entries.3.json']
 const incomplete = await cmd('import:preview', { package: missing })
 assert.equal(incomplete.canApply, false)
 assert(incomplete.findings.some(f => f.kind === 'time_entries' && /next link/.test(f.reason)))
 assert(incomplete.findings.some(f => f.kind === 'time_entries' && /time controls/.test(f.reason)))
 const countsWrong = structuredClone(pack)
 countsWrong.manifest.counts.clients++
 const incompleteCounts = await cmd('import:preview', { package: countsWrong })
 assert.equal(incompleteCounts.canApply, false)
 assert(incompleteCounts.findings.some(f => f.kind === 'clients' && /count/.test(f.reason)))
 await cmd('import:create', { package: countsWrong, fingerprint: incompleteCounts.fingerprint }, owner, 400)
 const start = performance.now()
 const preview = await cmd('import:preview', { package: pack })
 const previewMs = Math.round(performance.now() - start)
 assert.equal(preview.canApply, true, JSON.stringify(preview.findings))
 assert.deepEqual(Object.fromEntries(Object.entries(preview.entityCounts).map(([kind, t]) => [kind, [t.input, t.carried, t.evidenceOnly, t.notCarried]])), contract)
 assert(preview.omissions.some(r => r.kind === 'time_entries' && r.sourceId === '1359' && /Running/.test(r.reason)))
 assert(preview.omissions.some(r => r.kind === 'time_entries' && r.sourceId === '1232' && /Repeated source ID/.test(r.reason)))
 assert(preview.omissions.some(r => r.kind === 'expenses' && r.sourceId === '950' && /Receipt metadata/.test(r.reason)))
 assert(preview.omissions.some(r => r.kind === 'time_entries' && r.sourceId === '1000' && /External reference/.test(r.reason)))
 assert.equal((await state()).data.time.length, 0)
 assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM ik_jobs').first('n'), 0)

 const key = 'rehearse-harvest-' + preview.fingerprint
 const begin = () => cmd('import:create', { package: pack, fingerprint: preview.fingerprint, key })
 const applyStart = performance.now()
 let job = await begin()
 const firstBatch = job.checkpoint
 assert(firstBatch > 0 && firstBatch < job.total)
 while (job.state === 'applying' || job.state === 'queued') {
  const next = await cmd('import:resume', { id: job.id })
  assert(next.checkpoint > job.checkpoint && next.checkpoint <= job.total)
  job = next
 }
 assert.equal(job.state, 'completed')
 const applyMs = Math.round(performance.now() - applyStart)

 const { data } = await state()
 assert.deepEqual(Object.fromEntries(['clients', 'people', 'engagements', 'tasks', 'time', 'archives'].map(k => [k, data[k].length])),
  { clients: 6, people: 24, engagements: 12, tasks: 36, time: 359, archives: 68 })
 assert.equal(data.clients.flatMap(r => r.value.contacts).length, 8)
 assert.equal(data.engagements.flatMap(r => r.value.members).length, 47)
 assert.equal(data.people.filter(r => r.value.source.active).length, 22)
 assert.equal(data.time.some(r => r.value.source.externalId === '1359'), false)
 assert.equal(data.time.filter(r => r.value.source.externalId === '1000').length, 1)
 const get = (kind, id) => data[kind].find(r => r.value.source.externalId === id)
 const client = get('clients', '200'), person = get('people', '101'), project = get('engagements', '400')
 const task = get('tasks', '700'), time = get('time', '1000')
 const timeOriginal = Object.entries(files).filter(([name]) => name.startsWith('time_entries.')).flatMap(([, text]) => JSON.parse(text).time_entries).find(t => t.id === 1000)
 assert.deepEqual([client.value.name, client.value.billingCurrency, client.value.source.active, client.value.contacts[0]], [
  'München & Co.', 'USD', true, { name: 'Inès Hale', email: 'contact-0@example.com', phone: '+1 202 555 0110', role: 'billing' },
 ])
 assert.deepEqual([person.value.name, person.value.timezone, person.value.contractor, person.value.source.active], ['王 嘉怡', 'Asia/Tokyo', false, true])
 assert.deepEqual([project.value.name, project.value.clientId, project.value.scope, project.value.currency, project.value.source.code, project.value.source.startsOn],
  ['Signalétique « Nord »', client.id, 'Café signage, phase « Nòrd ».\nApproved client brief 🧭', 'USD', 'ST-00', '2026-01-05'])
 assert.deepEqual([task.value.name, task.value.engagementId, task.value.status, task.value.source.taskId, task.value.source.active, task.value.billable],
  ['Création & QA', project.id, 'todo', '500', true, true])
 assert.deepEqual([time.value.notes, time.value.personId, time.value.engagementId, time.value.taskId, time.value.workDate, time.value.timezone,
  time.value.start, time.value.end, time.value.durationSeconds, time.value.billable, time.value.status], [
  timeOriginal.notes, get('people', '100').id, project.id, task.id, '2026-10-01', 'America/New_York', null, null, 7596, true, 'draft',
 ])
 assert.deepEqual([time.value.source.billingSeconds, time.value.source.approved, time.value.source.locked, time.value.source.invoiceId,
  time.value.source.billed, time.value.source.costMinor, time.value.source.billMinor], [8100, true, true, '800', true, 12660, 27000])
 assert(time.value.notes.length > 3000)
 assert.equal(data.clients.filter(r => r.value.name === 'Aster Studio').length, 2)
 assert.equal(data.people.filter(r => r.value.name === 'María Núñez').length, 2)
 const nonbillable = get('engagements', '402'), historicTask = get('tasks', '706')
 assert.equal(nonbillable.value.source.billable, false)
 assert.equal(historicTask.value.billable, true)
 await cmd('timer:start', { personId: person.id, engagementId: nonbillable.id, taskId: historicTask.id, service: historicTask.value.name, billable: true, timezone: person.value.timezone }, owner, 409)
 const archived = get('engagements', '411'), archivedTask = get('tasks', '735')
 await cmd('timer:start', { personId: person.id, engagementId: archived.id, taskId: archivedTask.id, service: 'Création & QA', billable: true, timezone: person.value.timezone }, owner, 409)
 const retained = await (await request('/api/gauge/imports/' + job.id, owner)).json()
 for (const [name, contents] of Object.entries(files)) {
  assert.equal(Buffer.from(retained.find(r => r.name === name).original.base64, 'base64').toString('utf8'), contents, name)
 }
 const invoiceArchive = data.archives.find(r => r.value.name === 'Harvest invoices 800')
 const invoiceDownload = await request('/api/gauge/archives/' + invoiceArchive.id, owner)
 assert.equal(invoiceDownload.status, 200)
 const invoiceRow = await invoiceDownload.text()
 assert.deepEqual(JSON.parse(invoiceRow), JSON.parse(files['invoices.1.json']).invoices[0], 'row download preserves Harvest JSON types')
 assert(files['invoices.1.json'].includes(invoiceRow), 'row download preserves original number spelling')
 const savedReceipt = JSON.parse(Buffer.from(retained.find(r => r.name === 'harvest-receipt.json').original.base64, 'base64'))
 assert.deepEqual(savedReceipt.entityCounts, preview.entityCounts)
 assert.deepEqual(savedReceipt.omissions, preview.omissions)
 const replayStart = performance.now()
 assert.deepEqual(await begin(), job)
 assert.deepEqual((await state()).data, data)
 assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM ik_jobs').first('n'), 1)
 const replayMs = Math.round(performance.now() - replayStart)

 assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM oa_operators").first('n'), 2, 'source did not create auth identities')
 const userRows = JSON.parse(files['users.1.json']).users
 const reviewed = data.people.filter(p => p.value.source.active && p.value.source.externalId !== '100').map(p => ({
  id: p.id, revision: p.revision, email: userRows.find(u => String(u.id) === p.value.source.externalId).email, role: 'staff',
 }))
 const enrollment = { reason: 'Fictional owner reviewed the active source roster and assigned ordinary staff access' }
 await cmd('harvest-access:activate', { ...enrollment, people: [reviewed[0]] }, recipient.cookie, 403)
 await cmd('harvest-access:activate', { ...enrollment, people: [{ ...reviewed[0], email: 'other@example.com' }] }, owner, 409)
 await cmd('harvest-access:activate', { ...enrollment, people: [{ id: get('people', '123').id, revision: get('people', '123').revision, email: userRows.at(-1).email, role: 'staff' }] }, owner, 409)
 const importedOwner = get('people', '100')
 const ownerReview = await cmd('harvest-access:activate', { ...enrollment, people: [{ id: importedOwner.id, revision: importedOwner.revision, email: h.vars.OWNER_EMAIL, role: 'staff' }] })
 assert.deepEqual([ownerReview.activated, ownerReview.alreadyActive], [[], [importedOwner.id]])
 const authStart = performance.now()
 for (let i = 0; i < reviewed.length; i += 20) {
  const people = reviewed.slice(i, i + 20)
  const accepted = await cmd('harvest-access:activate', { ...enrollment, people })
  assert.equal(accepted.activated.length, people.length)
 }
 const repeatedAccess = await cmd('harvest-access:activate', { ...enrollment, people: [reviewed[0]] })
 assert.deepEqual([repeatedAccess.activated, repeatedAccess.alreadyActive], [[], [reviewed[0].id]])
 assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM oa_operators WHERE role='member' AND status='active'").first('n'), 22)
 assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM g_grants WHERE enabled=1").first('n'), 21)
 const accessMs = Math.round(performance.now() - authStart)

 await cmd('client:invite-project', { engagementId: project.id, contact: 'contact-0@example.com', reason: 'Owner reviewed the synthetic customer’s one project', clientRole: 'collaborator' })
 const projection = await (await request('/api/gauge/client-projects/' + project.id, recipient.cookie)).json()
 assert.deepEqual([projection.name, projection.client, projection.scope, projection.clientRole], [project.value.name, client.value.name, project.value.scope, 'collaborator'])
 assert.deepEqual(projection.tasks.find(t => t.id === task.id), { id: task.id, name: task.value.name, status: 'todo' })
 for (const kind of ['people', 'time', 'archives']) assert.equal(projection[kind], undefined)
 assert.equal((await request('/api/gauge/client-projects/' + get('engagements', '401').id, recipient.cookie)).status, 403)
 assert.equal((await request('/api/gauge/client-projects/' + project.id)).status, 401)
 assert.equal((await request('/api/gauge/imports/' + job.id, recipient.cookie)).status, 403)
 assert.deepEqual({ mail: h.mails.length, network: h.providerRequests.length }, before, 'no mail or outside requests during move-in or access adoption')

 // Authentication after migration uses the ordinary sign-in flow and the local mail sink.
 assert.equal((await h.post('/auth/magic-link', { email: reviewed[0].email })).status, 202)
 assert.equal(h.mails.length, before.mail + 1)
 const signIn = new URL(h.mails.at(-1).text.match(/https:\/\/\S+\/auth\/confirm\?token=\S+/)[0])
 const confirmed = await h.post('/auth/confirm', { token: signIn.searchParams.get('token') })
 assert.equal(confirmed.status, 303)
 const staffCookie = confirmed.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')
 const staff = await state(staffCookie)
 assert(staff.data.people.some(p => p.id === reviewed[0].id))
 assert.equal(staff.data.archives.length, 0)
 assert(staff.data.people.every(p => !p.value.source?.emailHash))
 assert.equal((await request('/api/gauge/imports/' + job.id, staffCookie)).status, 403)
 await cmd('harvest-access:activate', { ...enrollment, people: [reviewed[0]] }, staffCookie, 403)

 browser = await chromium.launch({ headless: true, args: ['--use-mock-keychain', '--password-store=basic'] })
 const sessionPage = async cookie => {
  const context = await browser.newContext({ ignoreHTTPSErrors: true })
  await context.addCookies(cookie.split('; ').map(part => {
   const separator = part.indexOf('=')
   return { name: part.slice(0, separator), value: part.slice(separator + 1), url: h.origin }
  }))
  return context.newPage()
 }
 const ownerPage = await sessionPage(owner)
 await ownerPage.goto(h.origin + '/app/imports')
 assert(await ownerPage.getByText('Harvest expenses 950', { exact: true }).isVisible())
 await ownerPage.goto(h.origin + '/app/access')
 assert(await ownerPage.getByRole('heading', { name: 'Current grants' }).locator('..').getByText('王 嘉怡', { exact: false }).first().isVisible())
 await ownerPage.goto(h.origin + '/app/time?from=2026-10-01&to=2026-10-31')
 assert(await ownerPage.getByText(/Harvest source:.*800/).first().isVisible())
 const customerPage = await sessionPage(recipient.cookie)
 await customerPage.goto(h.origin + '/app/client-projects/' + project.id)
 assert(await customerPage.getByRole('heading', { name: project.value.name }).isVisible())
 assert(await customerPage.getByText('Café signage, phase « Nòrd ». Approved client brief 🧭').isVisible())
 assert(await customerPage.getByText('Création & QA · todo', { exact: true }).isVisible())
 assert.equal(await customerPage.getByText('王 嘉怡', { exact: true }).count(), 0)
 console.log('PASS Harvest API v2 local move-in', JSON.stringify({ counts: preview.entityCounts, previewMs, applyMs, firstBatch, replayMs, accessMs, importId: job.id }))
} finally {
 await browser?.close()
 await h.dispose()
}
