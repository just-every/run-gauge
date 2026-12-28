import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { chromium } from '@playwright/test'
import { harness } from './gauge-harness.mjs'

// BOUNDARY-001 / INVOICE-002. The accountant receives only the selected packets.
export async function handoffProjectsJourney(h, browser) {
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
 const visit=async (path,cookie,check)=>{
  const context=await browser.newContext({ignoreHTTPSErrors:true})
  try{
   await context.addCookies(cookie.split('; ').map(part=>{const at=part.indexOf('=');return {name:part.slice(0,at),value:part.slice(at+1),url:h.origin}}))
   const page=await context.newPage()
   for(const width of [1440,390]){
    await page.setViewportSize({width,height:900})
    await page.goto(h.origin+'/app/'+path)
    await check(page,row=>page.locator('#handoff-'+row.id))
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1 &&
     [...document.querySelectorAll('.g-handoff')].every(el=>el.scrollWidth<=el.clientWidth+1)),path+' fits '+width)
   }
  }finally{await context.close()}
 }
 async function checkDownload(page,link){
  assert.equal(await link.getAttribute('href'),'/api/gauge/handoffs/'+handoff.id)
  const [file]=await Promise.all([page.waitForEvent('download'),link.click()])
  assert.equal(await readFile(await file.path(),'utf8'),artifact)
 }
 await visit('review',accountant.cookie,async (page,card)=>{
  assert.equal(await card(handoff).locator('.g-handoff-advice').count(),0)
  await checkDownload(page,card(handoff).getByRole('link',{name:new RegExp(handoff.id)}))
 })
 const subtotal=await prepare([second])
 const isolated = parse(await download(subtotal))
 assert.deepEqual(isolated.map(r => [r.engagementId, r.amountMinor]), [[other.id, '-4500']])
 assert.equal(await download(handoff), artifact)
 const after = (await state()).data
 assert.deepEqual(after.packets, before.packets)
 assert.deepEqual(after.time, before.time)
 const stored = after.specialistHandoffs.find(r => r.id === handoff.id).value
 assert.deepEqual(stored.controlTotals.map(t => [t.category, t.currency, t.amountMinor]), [['revenue-input', 'USD', 55500]])
 assert.deepEqual(stored.lines.map(l => l.engagementId), rows.map(r => r.engagementId))

 // Restore a separate header-attributed CSV as if it arrived last, even by
 // preparation time. Neither ordering nor a receiver result identifies a fix.
 const old={id:randomUUID(),revision:randomUUID()}, priorExport=structuredClone(stored)
 priorExport.approvedAt+=60000
 for(const line of priorExport.lines)line.engagementId=primary.id
 priorExport.artifact=artifact.replaceAll(handoff.id,old.id).replaceAll(other.id,primary.id)
 priorExport.artifactHash=createHash('sha256').update(priorExport.artifact).digest('hex')
 await h.db.prepare('INSERT INTO g_specialistHandoffs(id,revision,data) VALUES(?,?,?)').bind(old.id,old.revision,JSON.stringify(priorExport)).run()
 assert.equal(await download(old),priorExport.artifact)
 const result={handoffId:old.id,artifactHash:priorExport.artifactHash,lines:priorExport.lines.map(({id,currency,amountMinor,durationSeconds})=>
  ({id,currency,amountMinor,durationSeconds,status:'accepted'}))}
 await cmd('handoff:record-result',{...old,result})
 await cmd('handoff:record-result',{...handoff,result},owner,409)

 // Same recipient, title and nominal total, separate approved work and companies.
 const separate=[]
 for(const currency of ['USD','CAD']){
  const customer=await cmd('save:clients',{name:'Print studio '+currency,billingCurrency:currency})
  const job=await cmd('save:engagements',{name:'Packaging',clientId:customer.id,leadId:worker.id,members:[worker.id],scope:'Print',timezone})
  const cost=await cmd('expense:approve',await cmd('expense:submit',await cmd('expense:save',{
   engagementId:job.id,personId:worker.id,date:'2026-10-06',description:'Print samples',amountMinor:55500,reimbursable:true})))
  const source=await cmd('packet:approve',await cmd('packet:create',{engagementId:job.id,title:'Weekly design',sources:['expenses:'+cost.id]}))
  separate.push({currency,source,file:await prepare([source])})
 }
 const payroll=await cmd('handoff:prepare',{purpose:'payroll',recipient:stored.recipient,reason:'Separate purpose',sources:stored.sources})
 for(const [path,cookie] of [['billing',owner],['review',accountant.cookie]]){
  await visit(path,cookie,async (page,card)=>{
    assert.match(await card(old).innerText(),/Original · Do not import/)
    assert.match(await card(old).innerText(),/all inputs accepted/)
    assert.match(await card(handoff).innerText(),/Already imported the original/)
    assert.match(await card(handoff).innerText(),/\$405\.00/)
    assert.match(await card(handoff).innerText(),/\$150\.00/)
    assert.equal(await card(handoff).locator('a[href="#handoff-'+old.id+'"]').count(),1)
    await card(old).locator('a[href="#handoff-'+handoff.id+'"]').click()
    await checkDownload(page,page.getByRole('link',{name:/Download corrected CSV/}))
    assert.equal(await card(payroll).count(),path==='billing'?1:0)
    assert.equal(await card(payroll).locator('.g-handoff-advice').count(),0)
    if(path==='review')assert(!(await page.content()).includes(payroll.id))
    else assert.equal(await card(payroll).locator('details a[href="#handoff-'+handoff.id+'"]').count(),3)
    assert.equal(await card(subtotal).locator('.g-handoff-advice').count(),0)
    for(const {currency,source,file} of separate){
     assert.equal(await card(file).locator('.g-handoff-advice').count(),0)
     assert.equal(await card(file).locator('details a').count(),0)
     await card(file).locator('summary').click()
     const text=await card(file).innerText()
     for(const field of [file.id,source.id,source.revision,currency])assert(text.includes(field))
    }
  })
 }
 assert.equal(await download(old),priorExport.artifact)
 assert.equal(await download(handoff),artifact)
 const copy=await prepare([second])
 const repeat=await prepare([second,packet,first])
 const review=await (await request('/app/review',accountant.cookie)).text()
 assert(review.includes('Same approved inputs')&&review.includes('#handoff-'+copy.id),'Identical preparations have no preferred order')
 assert(review.includes('#handoff-'+repeat.id),'Reordering the same selection produces another eligible copy')
 console.log('PASS original and corrected handoffs, receiver recovery, separate companies, currencies and adjustment subtotal at 1440 and 390')

 // Another $555 on the same projects. The $525 cutoff and the standalone
 // +$30 are disjoint, even though each is included in the mixed handoff.
 const layout=await time(other,'15:00','18:00'), design=await time(primary,'18:00','18:54')
 const weekly=await cmd('packet:approve',await cmd('packet:create',{engagementId:primary.id,consolidate:true,title:'Weekly design',
  sources:['time:'+layout.id,'time:'+design.id]}))
 const discount=await adjust(weekly,layout,39000), extraFee=await adjust(discount,design,16500)
 const cutoff=await prepare([weekly,discount]), standalone=await prepare([extraFee])
 const packetsOnly=await prepare([extraFee,weekly,discount])
 const mixedSources=[weekly,discount,extraFee].map(({id,revision})=>({kind:'packets',id,revision}))
 const labor={kind:'time',id:layout.id,revision:layout.revision}
 const mixedFile=recipient=>cmd('handoff:prepare',{purpose:'accounting',recipient,reason:'Approved billing preparation',sources:[labor,...mixedSources]})
 const mixed=await mixedFile(stored.recipient), renamed=await mixedFile('Bookkeeper')
 const laborOnly=await cmd('handoff:prepare',{purpose:'accounting',recipient:stored.recipient,reason:'Labor only',sources:[labor]})
 const bytes=await download(mixed)
 assert.deepEqual(parse(bytes).filter(r=>r.category==='revenue-input').map(r=>Number(r.amountMinor)),[45000,13500,-6000,3000])
 for(const [path,cookie] of [['billing',owner],['review',accountant.cookie]]){
  await visit(path,cookie,async (page,card)=>{
   for(const file of [mixed,renamed,packetsOnly,cutoff,standalone]){
    const text=await card(file).innerText()
    assert.match(text,/in other handoffs.*avoid importing the same work twice/)
    assert.doesNotMatch(text,/Replacement|Original ·|Same approved inputs/)
    await card(file).locator('summary').click()
   }
   assert.match(await card(cutoff).innerText(),/\$525\.00/)
   assert.match(await card(mixed).innerText(),/Approved labor/)
   assert.match(await card(mixed).innerText(),/\$555\.00/)
   assert.match(await card(mixed).innerText(),/3 packet revisions/)
   assert.match(await card(mixed).innerText(),/\$390\.00/)
   assert.match(await card(mixed).innerText(),/\$165\.00/)
   assert.match(await card(mixed).locator('li').filter({hasText:discount.id}).innerText(),/−\$60\.00/)
   assert.match(await card(mixed).locator('li').filter({hasText:extraFee.id}).innerText(),/\+\$30\.00/)
   assert.equal(await card(laborOnly).locator('details a').count(),0)
   async function compare(file,source,peers){
    const item=card(file).locator('details li').filter({hasText:source.id})
    assert((await item.innerText()).includes(source.revision))
    assert.deepEqual((await item.locator('a').allTextContents()).sort(),peers.map(p=>p.id).sort())
   }
   await compare(mixed,labor,[])
   await compare(mixed,weekly,[cutoff,packetsOnly,renamed])
   await compare(mixed,discount,[cutoff,packetsOnly,renamed])
   await compare(mixed,extraFee,[standalone,packetsOnly,renamed])
   await compare(cutoff,discount,[mixed,packetsOnly,renamed])
   await compare(standalone,extraFee,[mixed,packetsOnly,renamed])
   await card(standalone).locator('a[href="#handoff-'+mixed.id+'"]').click()
   assert.equal(new URL(page.url()).hash,'#handoff-'+mixed.id)
  })
 }
 assert.equal(await download(mixed),bytes)
 console.log('PASS mixed, reordered, relabeled and standalone packet overlaps in Billing and Accountant')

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
 let browser
 try {
  browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,args:['--no-sandbox']})
  await handoffProjectsJourney(h,browser)
 } finally { await browser?.close(); await h.dispose() }
}
