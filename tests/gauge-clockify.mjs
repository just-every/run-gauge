import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { chromium } from '@playwright/test'
import { harness } from './gauge-harness.mjs'
import { sourceRestore } from './fixtures/scoro-restore.mjs'

const fixture = new URL('./fixtures/clockify-detailed.csv', import.meta.url)
const csv = await readFile(fixture, 'utf8')
// Clockify reports can carry a UTF-8 BOM and Windows line endings.
const bytes = Buffer.from('\uFEFF' + csv.replaceAll('\n', '\r\n'))
const source = {
 workspace: 'cafe-production', timezone: 'America/New_York', dateFormat: 'MM/DD/YYYY',
 leadEmail: 'zoe@example.test', filename: 'Clockify_Detailed_Report.csv', base64: bytes.toString('base64'),
 from: '2026-10-14', to: '2026-10-20', administrator: true, unfiltered: true,
 entryCount: 13, worked: '08:16:05', billableDuration: '06:55:05',
}
const h = await harness({ currency: 'USD', timezone: source.timezone })
const { cmd, owner, request, state } = h
const preview = packageInput => cmd('import:clockify:preview', { package: packageInput })
const apply = (packageInput, fingerprint, key = randomUUID()) => cmd('import:clockify:create', { package: packageInput, fingerprint, key })
const download = (id, cookie = owner) => request('/api/gauge/imports/' + id, cookie)
const rawDownload = (id, cookie = owner) => request('/api/gauge/imports/' + id + '?format=clockify-csv', cookie)
const advance = (action, job, key = randomUUID(), expected = 200) => cmd('import:clockify:' + action, { id: job.id, revision: job.fence, key }, owner, expected)
async function finish(job) {
 for (let i = 0; job.state === 'applying' && i < 10; i++) job = await advance('resume', job)
 assert.equal(job.state, 'completed', job.error)
 return job
}

let browser
try {
 const p = await preview(source)
 assert(p.canApply, JSON.stringify(p.findings))
 assert.deepEqual(p.counts, { rows: 14, clients: 3, people: 2, engagements: 4, tasks: 11, time: 13 })
 assert.deepEqual(p.duplicates, [15])
 assert.deepEqual(p.totals, { entries: 13, workedSeconds: 29765, billableSeconds: 24905 })
 assert.deepEqual(p.evidenceColumns, ['Group', 'Email', 'Tags', 'Start Time', 'End Date', 'End Time', 'Duration (decimal)', 'Billable Rate (USD)', 'Billable Amount (USD)'])
 assert.equal(p.leadName, 'Zoë Nowak')
 assert.equal(p.projects.find(r => r.client === 'Café Rivière, LLC').seconds, 12905)
 assert.equal((await state()).data.time.length, 0, 'preview leaves Gauge empty')
 assert.equal((await h.db.prepare('SELECT COUNT(*) AS n FROM ik_jobs').first()).n, 0)
 const incomplete = await preview({ ...source, administrator: false, unfiltered: false, from: '2026-10-15', entryCount: 14 })
 assert.equal(incomplete.canApply, false)
 assert.match(incomplete.findings.join('\n'), /outside the declared report window[\s\S]+administrator access[\s\S]+includes all entries[\s\S]+entry count differs[\s\S]+worked duration differs[\s\S]+billable duration differs/)
 const changedTag = { ...source, base64: Buffer.from(csv.replace(/"design,review"(?=[^\n]*\n$)/, '"review"')).toString('base64') }
 const tagPreview = await preview(changedTag)
 assert.equal(tagPreview.canApply, false)
 assert.match(tagPreview.findings.join('\n'), /same person and interval/)

 const conflictingRow = csv.split('\n').find(line => line.includes('Reviewed brand kit'))
 const bad = { ...source, base64: Buffer.from(csv.replace('"01:20:05"', '"01:20"') + conflictingRow.replace('Reviewed brand kit', 'Revised brand kit') + '\n').toString('base64') }
 const findings = await preview(bad)
 assert.equal(findings.canApply, false)
 assert.match(findings.findings.join('\n'), /CSV record 2: Duration \(h\)/)
 assert.match(findings.findings.join('\n'), /same person and interval/)
 await cmd('import:clockify:create', { package: bad, fingerprint: findings.fingerprint }, owner, 400)
 await cmd('import:clockify:create', { package: { ...source, timezone: 'Europe/Paris' }, fingerprint: p.fingerprint }, owner, 409)

 browser = await chromium.launch({ headless: true, args: ['--use-mock-keychain', '--password-store=basic'] })
 const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 } })
 await context.addCookies(owner.split('; ').map(part => {
  const index = part.indexOf('=')
  return { name: part.slice(0, index), value: part.slice(index + 1), url: h.origin }
 }))
 const page = await context.newPage()
 await page.goto(h.origin + '/app/imports')
 const section = page.locator('#clockify-import')
 await section.getByLabel('Clockify Detailed Report CSV').setInputFiles({ name: source.filename, mimeType: 'text/csv', buffer: bytes })
 await section.getByLabel('Clockify workspace ID').fill(source.workspace)
 await section.getByLabel('Report timezone (IANA)').fill(source.timezone)
 await section.getByLabel('Report date format').selectOption(source.dateFormat)
 await section.getByLabel('Responsible lead’s Clockify email').fill(source.leadEmail)
 await section.getByLabel('Report start date').fill(source.from)
 await section.getByLabel('Report end date').fill(source.to)
 await section.getByLabel('Clockify entry count').fill(String(source.entryCount))
 await section.getByLabel('Clockify worked duration (HH:MM:SS)').fill(source.worked)
 await section.getByLabel('Clockify billable duration (HH:MM:SS)').fill(source.billableDuration)
 await section.getByLabel('I exported with Clockify administrator access').check()
 await section.getByLabel('The export includes all entries for these dates').check()
 await section.getByRole('button', { name: 'Preview Clockify import' }).click()
 await section.getByText('Skipped identical CSV records 15.').waitFor()
 await section.getByText(/Original CSV fields retained as evidence:.*Tags/).waitFor()
 await section.getByRole('button', { name: 'Apply first Clockify batch' }).click()
 await section.getByText('10 of 33 records', { exact: false }).waitFor()
 const path = await section.getByRole('link', { name: 'Download Clockify original and settings' }).getAttribute('href')
 const id = path.split('/').at(-1)
 for (let i = 0; i < 3; i++) await section.getByRole('button', { name: 'Continue Clockify import' }).click()
 await section.getByRole('heading', { name: 'Clockify import · completed' }).waitFor()
 const originals = await (await download(id)).json()
 assert.deepEqual(Buffer.from(originals.find(a => a.name === source.filename).original.base64, 'base64'), bytes)
 const raw = await rawDownload(id)
 assert.equal(raw.status, 200)
 assert.equal(raw.headers.get('content-type'), 'text/csv; charset=utf-8')
 assert.deepEqual(Buffer.from(await raw.arrayBuffer()), bytes)
 assert.deepEqual(JSON.parse(Buffer.from(originals.find(a => a.name === 'clockify-settings.json').original.base64, 'base64')).controls,
  { entryCount: 13, workedSeconds: 29765, billableSeconds: 24905 })

 const imported = (await state()).data
 const { clients, people, engagements, tasks, time } = imported
 assert.equal(time.length, 13)
 assert.deepEqual(clients.map(row => row.value.name).sort(), ['Café Rivière, LLC', 'No client in Clockify', 'Nord Studio'])
 const person = people.find(row => row.value.name === 'Zoë Nowak')
 const design = time.find(row => row.value.notes === 'Reviewed "hero", navigation, and footer')
 const project = engagements.find(row => row.id === design.value.engagementId)
 assert.equal(project.value.leadId, person.id)
 assert.deepEqual(project.value.members, [])
 assert.equal(clients.find(row => row.id === project.value.clientId).value.name, 'Café Rivière, LLC')
 assert.equal(engagements.filter(row => row.value.name === project.value.name).length, 2)
 assert.equal(tasks.find(row => row.id === design.value.taskId).value.name, 'Design')
 assert.equal(design.value.personId, person.id)
 assert.equal(design.value.durationSeconds, 4805)
 assert.equal(design.value.workDate, '2026-10-14')
 assert.equal(design.value.billable, true)
 assert.equal(design.value.start, null)
 assert.equal(design.value.end, null)
 assert.equal(design.value.source.billingStatus, 'unknown')
 assert(time.every(row => row.value.status === 'draft'))
 assert(time.some(row => row.value.notes === 'Edited release notes:\r\nincl. café menu'))
 const overnight = time.find(row => row.value.notes === 'Production handoff')
 assert.equal(overnight.value.workDate, '2026-10-15')
 assert.equal(overnight.value.durationSeconds, 1200)
 assert(engagements.some(row => row.value.name === 'Unassigned Clockify work'))
 assert(tasks.some(row => row.value.name === 'No task in Clockify'))
 assert.equal((await h.db.prepare('SELECT COUNT(*) AS n FROM g_grants').first()).n, 0)

 const createKey = randomUUID(), resumeKey = randomUUID()
 const [first, firstRetry] = await Promise.all([apply(source, p.fingerprint, createKey), apply(source, p.fingerprint, createKey)])
 assert.equal(first.checkpoint, 10)
 assert.deepEqual(firstRetry, first, 'concurrent create retries share the first batch receipt')
 assert.deepEqual(await apply(source, p.fingerprint, createKey), first, 'create retry returns the first batch receipt')
 const [second, retry] = await Promise.all([advance('resume', first, resumeKey), advance('resume', first, resumeKey)])
 assert.equal(second.checkpoint, 20)
 assert.deepEqual(retry, second, 'simultaneous retries advance the checkpoint once')
 await advance('resume', first, randomUUID(), 409)
 await advance('rollback', first, resumeKey, 409)
 await finish(second)
 assert.deepEqual(await apply(source, p.fingerprint, createKey), first, 'later progress preserves the original receipt')
 assert.deepEqual(await advance('resume', first, resumeKey), second)
 assert.equal((await preview(source)).previouslyImported.length, 13)
 const revisedSource = { ...source, base64: Buffer.from(csv.replace('Reviewed brand kit', 'Updated brand kit')).toString('base64') }
 const revised = await preview(revisedSource)
 assert.equal(revised.canApply, false)
 assert.match(revised.findings.join('\n'), /Clockify time mapping differs from an earlier import/)
 const revisedEvidence = await preview({ ...source, base64: Buffer.from(bytes.toString().replaceAll('design,review', 'review')).toString('base64') })
 assert.equal(revisedEvidence.canApply, false)
 assert.match(revisedEvidence.findings.join('\n'), /Clockify time mapping differs from an earlier import/)
 const separateWindow = {
  ...source, from: '2026-10-21', to: '2026-10-21', entryCount: 1, worked: '02:00:00', billableDuration: '02:00:00',
  base64: Buffer.from([csv.split('\n')[0], conflictingRow.replaceAll('10/15/2026', '10/21/2026')].join('\n')).toString('base64'),
 }
 const priorLead = await preview(separateWindow)
 assert.equal(priorLead.canApply, true, JSON.stringify(priorLead.findings))
 assert.equal(priorLead.leadName, 'Zoë Nowak')
 const unrelatedLead = await preview({ ...separateWindow, workspace: 'another-workspace' })
 assert.equal(unrelatedLead.canApply, false)
 assert.match(unrelatedLead.findings.join('\n'), /already imported from this Clockify workspace/)
 const changingDateFormat = {
  ...source, dateFormat: 'DD/MM/YYYY',
  base64: Buffer.from(csv.replace(/"10\/(\d{2})\/2026"/g, '"$1/10/2026"').replaceAll('\n', '\r\n')).toString('base64'),
 }
 await finish(await apply(changingDateFormat, (await preview(changingDateFormat)).fingerprint))
 assert.deepEqual((await state()).data.time, time, 'replays preserve every native ID and revision')

 const otherSource = { ...source, workspace: 'other-agency' }
 const otherPreview = await preview(otherSource)
 await cmd('import:clockify:create', { package: otherSource, fingerprint: otherPreview.fingerprint, key: resumeKey }, owner, 409)
 assert.equal((await h.db.prepare("SELECT count(*) AS n FROM ik_jobs WHERE namespace='clockify:other-agency'").first()).n, 0)
 const other = await finish(await apply(otherSource, otherPreview.fingerprint))
 const both = (await state()).data
 const fromOther = row => row.value.source?.namespace === 'clockify:other-agency'
 assert.equal(both.time.filter(fromOther).length, 13)
 for (const row of both.time.filter(fromOther)) {
  assert(both.people.some(person => person.id === row.value.personId && fromOther(person)))
  assert(both.engagements.some(project => project.id === row.value.engagementId && fromOther(project)))
  assert(both.tasks.some(task => task.id === row.value.taskId && fromOther(task)))
 }
 const otherOperator = await h.invite('other-agency-person')
 const otherPerson = both.people.find(row => fromOther(row) && row.value.name === 'Zoë Nowak')
 const otherProject = both.engagements.find(row => fromOther(row) && row.value.name === project.value.name)
 await cmd('save:engagements', { ...otherProject.value, id: otherProject.id, revision: otherProject.revision, members: [otherPerson.id] })
 await cmd('grant', { operatorId: otherOperator.id, personId: otherPerson.id, role: 'staff', enabled: true })
 const otherTime = (await state(otherOperator.cookie)).data.time
 assert(otherTime.length > 0 && otherTime.every(fromOther), 'staff see work in their assigned records only')
 await cmd('import:clockify:read', { id }, otherOperator.cookie, 403)
 assert.equal((await download(id, otherOperator.cookie)).status, 403)
 assert.equal((await rawDownload(id, otherOperator.cookie)).status, 403)
 assert.equal((await download(id, '')).status, 401)
 assert.notEqual(other.id, id)

 const rollbackSource = { ...source, workspace: 'rollback-agency' }
 let partial = await apply(rollbackSource, (await preview(rollbackSource)).fingerprint)
 assert.equal(partial.state, 'applying')
 const rollbackKey = randomUUID(), initial = partial
 partial = await advance('rollback', partial, rollbackKey)
 assert.deepEqual(await advance('rollback', initial, rollbackKey), partial)
 for (let i = 0; i < 10 && partial.state === 'rolling_back'; i++) partial = await advance('rollback', partial)
 assert.equal(partial.state, 'rolled_back', partial.error)
 assert.deepEqual((await state()).data.time, both.time)

 const undoSource = { ...source, workspace: 'undo-agency' }
 const completed = await finish(await apply(undoSource, (await preview(undoSource)).fingerprint))
 let undone = await advance('undo', completed)
 for (let i = 0; i < 10 && undone.state === 'undoing'; i++) undone = await advance('undo', undone)
 assert.equal(undone.state, 'undone', undone.error)
 assert.deepEqual((await state()).data.time, both.time)
 assert.deepEqual(Buffer.from(await (await rawDownload(undone.id)).arrayBuffer()), bytes)

 await cmd('budget:approve', await cmd('save:budgets', { engagementId: project.id, mode: 'hourly', amountMinor: 200000, effortSeconds: 72000, roundingSeconds: 60, reason: 'Reviewed native terms' }))
 await cmd('save:rates', { personId: person.id, service: 'Design', effective: '2026-01-01', costMinor: 5000, billMinor: 12500 })
 await cmd('time:approve', await cmd('time:submit', { id: design.id, revision: design.revision }))
 assert.equal((await state()).data.time.find(row => row.id === design.id).value.status, 'approved')
 const refuse = await cmd('packet:create', { engagementId: project.id, title: 'Clockify historical work', sources: ['time:' + design.id] }, owner, 400)
 assert.match(refuse.error, /must be unbilled/)
 const afterEdit = await preview(source)
 assert.equal(afterEdit.canApply, false)
 assert.match(afterEdit.findings.join('\n'), /earlier Clockify time record has native changes/)
 assert.deepEqual(await apply(source, p.fingerprint, createKey), first, 'native edits preserve the acknowledged original operation')
 await sourceRestore(h, 'clockify')
 console.log('PASS Clockify CSV import, exact originals, historical billing hold, request replay, reversal, workspace isolation and archive restore')
} finally {
 await browser?.close()
 await h.dispose()
}
