import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { harness } from './gauge-harness.mjs'

const filename = 'Toggl_time_entries_2026-10-01_to_2026-10-04.csv'
const original = await readFile(new URL('fixtures/toggl/' + filename, import.meta.url))
const pkg = {
 account: '23841073',
 leadEmail: 'maya.chen@example.test',
 timezone: 'America/New_York',
 filename,
 base64: original.toString('base64')
}
const action = (verb) => 'import:toggl:' + verb
const create = (h, data, preview) => h.cmd(action('create'), { package: data, fingerprint: preview.fingerprint })
async function finish(h, job, state = 'completed') {
 for (let batches = 0; job.state !== state && batches < 10; batches++) job = await h.cmd(action('resume'), { id: job.id })
 assert.equal(job.state, state)
 return job
}

const h = await harness({ currency: 'USD', timezone: 'America/New_York' })
try {
 const owner = h.owner
 const existing = await h.cmd('save:clients', { name: 'Atelier Lumen, Inc.', legalName: 'A distinct native client' })
 const badDate = original.toString().replace('2026-10-02,23:40:00', '2026-02-30,23:40:00')
 const bad = await h.cmd(action('preview'), { package: { ...pkg, base64: Buffer.from(badDate).toString('base64') } }, owner, 400)
 assert.match(bad.error, /CSV line 9.*valid YYYY-MM-DD/)
 const unterminated = Buffer.concat([original, Buffer.from('"broken')]).toString('base64')
 const badQuote = await h.cmd(action('preview'), { package: { ...pkg, base64: unterminated } }, owner, 400)
 assert.match(badQuote.error, /CSV line 17.*unclosed quote/)

 const preview = await h.cmd(action('preview'), { package: pkg })
 assert.equal(preview.canApply, true)
 assert.equal(preview.rows, 14)
 assert.equal(preview.totalSeconds, 30985)
 assert.deepEqual(preview.duplicates, [16])
 assert.deepEqual(preview.evidenceColumns, ['End date', 'End time', 'Tags', 'Amount (USD)'])
 assert.deepEqual(preview.counts, { clients: 2, people: 3, engagements: 5, tasks: 9, time: 13 })
 const alternateCsv = '\uFEFF' + original.toString().replace('User,', 'Member,').replaceAll('09:03:14', '9:03:14 AM').replaceAll('\n', '\r\n')
 const alternate = await h.cmd(action('preview'), { package: { ...pkg, base64: Buffer.from(alternateCsv).toString('base64') } })
 assert.equal(alternate.totalSeconds, preview.totalSeconds)
 assert.deepEqual(alternate.duplicates, preview.duplicates)
 assert.equal((await h.state()).data.time.length, 0)
 assert.equal((await h.db.prepare('SELECT COUNT(*) AS count FROM ik_jobs').first()).count, 0)
 await h.cmd(action('create'), { package: { ...pkg, account: 'different' }, fingerprint: preview.fingerprint }, owner, 409)

 const form = new FormData()
 for (const name of ['account', 'leadEmail', 'timezone']) form.set(name, pkg[name])
 form.set('action', action('preview'))
 form.set('togglCsv', new File([original], filename, { type: 'text/csv' }))
 const upload = await h.request('/app/action', owner, { method: 'POST', headers: { origin: h.origin }, body: form })
 assert.equal(upload.status, 200)
 const html = await upload.text()
 assert.match(html, /Toggl Track preview/)
 assert.match(html, /Duplicate entries counted once\. CSV lines 16/)
 assert.match(html, new RegExp(preview.fingerprint))
 const confirm = new FormData()
 confirm.set('action', action('create'))
 confirm.set('key', randomUUID())
 confirm.set('fingerprint', preview.fingerprint)
 confirm.set('package', JSON.stringify(preview.package))
 const applying = await h.request('/app/action', owner, { method: 'POST', headers: { origin: h.origin }, body: confirm })
 assert.equal(applying.status, 303)
 assert.equal(applying.headers.get('location'), '/app/imports?saved=1#toggl-import')
 const pending = await h.db.prepare("SELECT id FROM ik_jobs WHERE destination='gauge-toggl'").first()
 const firstBatch = await h.cmd(action('read'), pending)
 assert.equal(firstBatch.state, 'applying')
 assert.equal(firstBatch.checkpoint, 10)
 const job = await finish(h, firstBatch)
 const originals = await (await h.request('/api/gauge/imports/' + job.id, owner)).json()
 assert.equal(originals.find(file => file.name === filename).original.base64, pkg.base64)

 const { data } = await h.state()
 assert.equal(data.clients.length, 3)
 assert.equal(data.clients.find(row => row.id === existing.id).revision, existing.revision)
 const time = data.time.find(row => row.value.notes === 'Reviewed "fall, winter" interview notes').value
 const engagement = data.engagements.find(row => row.id === time.engagementId).value
 const client = data.clients.find(row => row.id === engagement.clientId)
 const person = data.people.find(row => row.id === time.personId)
 const task = data.tasks.find(row => row.id === time.taskId).value
 assert.notEqual(client.id, existing.id)
 assert.equal(client.value.name, 'Atelier Lumen, Inc.')
 assert.equal(engagement.name, 'Launch')
 assert.equal(engagement.leadId, person.id)
 assert.deepEqual(engagement.members, [])
 assert.equal(person.value.name, 'Maya Chen')
 assert.equal(task.engagementId, time.engagementId)
 assert.equal(task.name, 'Research')
 assert.equal(time.durationSeconds, 4505)
 assert.equal(time.billable, true)
 assert.equal(time.source.billingStatus, 'unknown')
 assert.equal(time.source.localStartTime, '09:03:14')
 assert.equal(time.start, null)
 assert.equal(data.engagements.filter(row => row.value.name === 'Launch').length, 2)
 assert(data.engagements.some(row => row.value.type === 'internal' && row.value.name === 'Studio operations'))
 assert(data.people.some(row => row.value.name === 'Lúcia Nunes'))
 assert(data.time.some(row => row.value.notes === 'Hero variants\nSecond review with Anaïs'))
 assert(data.time.some(row => row.value.notes === '' && row.value.service === 'Unspecified task'))
 const overnight = data.time.find(row => row.value.notes.startsWith('Release checks')).value
 assert.equal(overnight.workDate, '2026-10-02')
 assert.equal(overnight.durationSeconds, 2400)
 assert(data.time.every(row => row.value.status === 'draft'))
 assert.equal((await h.db.prepare('SELECT COUNT(*) AS count FROM g_grants').first()).count, 0)

 await finish(h, await create(h, pkg, preview))
 const selected = ({ clients, people, engagements, tasks, time }) => ({ clients, people, engagements, tasks, time })
 assert.deepEqual(selected((await h.state()).data), selected(data), 'reimporting the file creates no duplicate native records')

 const otherLine = original.toString().split('\n')[2]
 const subset = { ...pkg, filename: 'Toggl_time_entries_subset.csv', base64: Buffer.from(original.toString().split('\n')[0] + '\n' + otherLine + '\n').toString('base64') }
 await finish(h, await create(h, subset, await h.cmd(action('preview'), { package: subset })))
 const otherAccount = { ...subset, account: '78130214' }
 const missingLead = await h.cmd(action('preview'), { package: otherAccount }, owner, 400)
 assert.match(missingLead.error, /already imported from this workspace/)
 const secondFile = { ...otherAccount, leadEmail: 'lucia.nunes@example.test' }
 const otherJob = await finish(h, await create(h, secondFile, await h.cmd(action('preview'), { package: secondFile })))
 const shared = (await h.state()).data
 const otherTime = shared.time.find(row => row.value.source.namespace === 'toggl:78130214').value
 assert.notEqual(otherTime.engagementId, time.engagementId)
 assert.notEqual(shared.engagements.find(row => row.id === otherTime.engagementId).value.clientId, client.id)
 assert.notEqual(otherTime.personId, data.people.find(row => row.value.name === 'Lúcia Nunes').id)
 await finish(h, await h.cmd(action('undo'), { id: otherJob.id }), 'undone')
 assert.deepEqual(selected((await h.state()).data), selected(data))

 const unrelated = await h.invite('other-company')
 const unrelatedPerson = await h.cmd('save:people', { name: 'Other company staff', timezone: 'America/New_York' })
 await h.cmd('grant', { operatorId: unrelated.id, personId: unrelatedPerson.id, role: 'staff', enabled: true })
 assert.equal((await h.state(unrelated.cookie)).data.time.length, 0)
 assert.equal((await h.request('/api/gauge/imports/' + job.id, unrelated.cookie)).status, 403)
 await h.cmd(action('resume'), { id: job.id }, unrelated.cookie, 403)

 const isolated = await harness({ currency: 'USD' })
 try {
  assert.equal((await isolated.state()).data.time.length, 0)
  assert.equal((await isolated.request('/api/gauge/imports/' + job.id, isolated.owner)).status, 404)
  const isolatedPreview = await isolated.cmd(action('preview'), { package: pkg })
  assert.equal(isolatedPreview.rows, 14)
  await isolated.cmd(action('create'), { package: pkg, fingerprint: preview.fingerprint }, isolated.owner, 409)
  assert.equal((await isolated.state()).data.time.length, 0)
 } finally {
  await isolated.dispose()
 }

 // Native approval can recognize the hours without asserting they are safe to charge.
 const budget = await h.cmd('save:budgets', { engagementId: time.engagementId, mode: 'hourly', amountMinor: 200000, effortSeconds: 72000, roundingSeconds: 60, reason: 'Reviewed hourly terms' })
 await h.cmd('budget:approve', budget)
 await h.cmd('save:rates', { personId: person.id, service: 'Research', effective: '2026-01-01', costMinor: 5000, billMinor: 15000 })
 const draft = data.time.find(row => row.value.notes === time.notes)
 const timePage = await (await h.request('/app/time?edit=' + draft.id, owner)).text()
 assert.match(timePage, /name="durationSeconds" type="number" value="4505"/)
 assert.match(timePage, /Billing held · source invoice status unknown/)
 await h.cmd('time:approve', await h.cmd('time:submit', draft))
 const packet = await h.cmd('packet:create', { engagementId: time.engagementId, title: 'Existing source time', sources: ['time:' + draft.id] }, owner, 400)
 assert.match(packet.error, /must be unbilled/)
 const agent = await h.invite('toggl-billing-agent')
 await h.cmd('grant', { operatorId: agent.id, role: 'agent', enabled: true, purpose: 'billing', engagementIds: [time.engagementId] })
 const proposal = await h.cmd('proposal:prepare', { kind: 'billing', engagementId: time.engagementId, plan: { title: 'Imported work', sources: ['time:' + draft.id] }, evidence: [{ source: 'Owner reconciliation', summary: 'Imported hours' }] }, agent.cookie, 400)
 assert.match(proposal.error, /is held from billing/)
 console.log('Toggl Track CSV import, replay, original custody, workspace isolation and billing hold passed')
} finally {
 await h.dispose()
}
