import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { harness } from './gauge-harness.mjs'

// BOUNDARY-001 / INVOICE-002. The accountant receives only the selected packets.
export async function handoffProjectsJourney(h) {
 const {cmd, owner, request, state} = h
 const timezone = 'America/New_York'
 const worker = await cmd('save:people', {name:'Studio designer', timezone})
 const accountant = await h.invite('packet-bookkeeper')
 await cmd('grant', {operatorId:accountant.id, personId:worker.id, role:'accountant', enabled:true})
 const client = await cmd('save:clients', {name:'Paper studio'})
 await cmd('save:rates', {personId:worker.id, service:'Layout', effective:'2026-01-01', billMinor:15000})
 async function project(name, roundingSeconds) {
  const {id} = await cmd('save:engagements', {name, clientId:client.id, leadId:worker.id, members:[worker.id], scope:'Weekly design', timezone})
  const task = await cmd('save:tasks', {engagementId:id, name:'Layout', remainingSeconds:36000})
  const budget = await cmd('budget:approve', await cmd('save:budgets', {engagementId:id, mode:'hourly', amountMinor:500000, effortSeconds:36000, roundingSeconds, reason:'Reviewed design terms'}))
  return {id, task, budget}
 }
 async function time(job, start, end) {
  const draft = await cmd('time:save', {engagementId:job.id, taskId:job.task.id, personId:worker.id, service:'Layout', timezone, billable:true,
   start:`2026-10-06T${start}:00-04:00`, end:`2026-10-06T${end}:00-04:00`})
  return cmd('time:approve', await cmd('time:submit', draft))
 }
 const primary = await project('Packaging', 60), other = await project('Typesetting', 900)
 const typesetting = await time(other, '09:00', '11:52'), packaging = await time(primary, '13:00', '13:50')
 const packet = await cmd('packet:approve', await cmd('packet:create', {engagementId:primary.id, consolidate:true, title:'Weekly design',
  sources:[`time:${typesetting.id}`, `time:${packaging.id}`]}))
 const adjust = async (parent, entry, correctedAmountMinor, sourceKind = 'time') => cmd('packet:approve', await cmd('packet:adjust', {
  ...parent, sourceKind, sourceId:entry.id, correctedAmountMinor, reason:'Reviewed project fee'}))
 const first = await adjust(packet, packaging, 15000)
 // The second adjustment targets an original line absent from its immediate parent.
 const second = await adjust(first, typesetting, 40500)
 const before = (await state()).data
 const prepare = (packets, status = 200) => cmd('handoff:prepare', {
  purpose:'accounting', recipient:'Studio accountant', reason:'Approved billing preparation',
  sources:packets.map(({id, revision}) => ({kind:'packets', id, revision}))}, owner, status)
 async function download(handoff) {
  const response = await request('/api/gauge/handoffs/' + handoff.id, accountant.cookie)
  assert.equal(response.status, 200)
  const bytes = await response.text()
  assert.equal(response.headers.get('x-gauge-artifact-sha256'), createHash('sha256').update(bytes).digest('hex'))
  return bytes
 }
 const parse = bytes => JSON.parse(execFileSync('python3', ['-c', 'import csv,json,sys; print(json.dumps(list(csv.DictReader(sys.stdin))))'], {input:bytes, encoding:'utf8'}))
 const handoff = await prepare([packet, first, second])
 const artifact = await download(handoff), rows = parse(artifact)
 const net = job => rows.filter(r => r.engagementId === job.id).reduce((total, r) => total + Number(r.amountMinor), 0)
 assert.deepEqual([net(other), net(primary)], [40500, 15000], 'Group billing inputs by exported project without a labor export')
 const expected = [
  [packet, typesetting, other, 45000, 10320, 10800, null],
  [packet, packaging, primary, 12500, 3000, 3000, null],
  [first, packaging, primary, 2500, 3000, 3000, packet.id],
  [second, typesetting, other, -4500, 10320, 10800, first.id],
 ]
 assert.equal(rows.length, expected.length)
 for (const [i, [source, entry, job, amount, actual, rounded, parent]] of expected.entries()) {
  const row = rows[i], details = JSON.parse(row.details)
  const approved = before.packets.find(p => p.id === source.id).value
  assert.equal(approved.engagementId, primary.id)
  assert.deepEqual([row.approvedBy, Number(row.approvedAt)], [approved.approvedBy, approved.approvedAt])
  assert.deepEqual([row.category, row.sourceKind, row.sourceId, row.sourceRevision, row.engagementId], ['revenue-input', 'packets', source.id, source.revision, job.id])
  assert.deepEqual([details.kind, details.sourceId, details.sourceRevision, details.correctsPacketId], ['time', entry.id, entry.revision, parent])
  assert.deepEqual([row.currency, Number(row.amountMinor), Number(row.durationSeconds), details.roundedBillingSeconds], ['USD', amount, actual, rounded])
 }
 const isolated = parse(await download(await prepare([second])))
 assert.deepEqual(isolated.map(r => [r.engagementId, r.amountMinor]), [[other.id, '-4500']])
 assert.equal(await download(handoff), artifact)
 const after = (await state()).data
 assert.deepEqual(after.packets, before.packets)
 assert.deepEqual(after.time, before.time)
 const stored = after.specialistHandoffs.find(r => r.id === handoff.id).value
 assert.deepEqual(stored.controlTotals.map(t => [t.category, t.currency, t.amountMinor]), [['revenue-input', 'USD', 55500]])
 assert.deepEqual(stored.lines.map(l => l.engagementId), rows.map(r => r.engagementId))

 // Partial packets carry only a packet-level project and keep their exact portion price.
 const extra = await time(other, '14:00', '15:00')
 const partial = await cmd('packet:approve', await cmd('packet:partial', {engagementId:other.id, title:'First portion',
  budgetId:other.budget.id, budgetRevision:other.budget.revision, sourceId:extra.id, sourceRevision:extra.revision, durationSeconds:1205}))
 const portion = parse(await download(await prepare([partial])))
 assert.deepEqual(portion.map(r => [r.engagementId, r.amountMinor, r.durationSeconds]), [[other.id, '5021', '1205']])

 // Recreate a pre-consolidation draft in the disposable store, then use normal approvals.
 const expense = await cmd('expense:approve', await cmd('expense:submit', await cmd('expense:save', {
  engagementId:other.id, personId:worker.id, date:'2026-10-06', description:'Paper samples', amountMinor:1250, reimbursable:true})))
 const prior = await cmd('packet:create', {engagementId:other.id, title:'Prior samples', sources:[`expenses:${expense.id}`]})
 const legacyDraft = await h.db.prepare(`UPDATE g_packets SET data=json_remove(data,'$.engagementIds','$.clientId','$.lines[0].engagementId','$.lines[0].projectName')
  WHERE id=? AND status='draft'`).bind(prior.id).run()
 assert.equal(legacyDraft.meta.changes, 1)
 const legacy = await cmd('packet:approve', prior)
 const credit = await adjust(legacy, expense, 1200, 'expenses')
 const samples = parse(await download(await prepare([legacy, credit])))
 assert.deepEqual(samples.map(r => [r.engagementId, r.amountMinor]), [[other.id, '1250'], [other.id, '-50']])

 // Seed malformed copies separately. Never edit an approved packet.
 const inputs = async () => {
  const response = await request('/api/gauge/accountant', accountant.cookie)
  assert.equal(response.status, 200)
  return (await response.json()).handoffs
 }
 const reviewed = await inputs()
 const original = before.packets.find(p => p.id === packet.id).value
 for (const patch of [{engagementId:undefined}, {engagementId:'outside-packet'}, {sourceId:undefined}, {sourceRevision:undefined}]) {
  const invalid = {id:randomUUID(), revision:randomUUID()}, value = structuredClone(original)
  Object.assign(value.lines[0], patch)
  await h.db.prepare('INSERT INTO g_packets(id,revision,data) VALUES(?,?,?)').bind(invalid.id, invalid.revision, JSON.stringify(value)).run()
  const refusal = await prepare([packet, invalid], 409)
  assert.match(refusal.error, /project|source identity/i)
 }
 assert.deepEqual(await inputs(), reviewed, 'Ambiguous sources leave no partially prepared handoff')
 console.log('PASS packet-only accountant CSV with project amounts, linked adjustments, partial time, legacy expenses and ambiguous history')
}

if (import.meta.main) {
 const h = await harness({currency:'USD', timezone:'America/New_York'})
 try { await handoffProjectsJourney(h) } finally { await h.dispose() }
}
