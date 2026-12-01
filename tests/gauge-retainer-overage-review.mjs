import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {chromium} from '@playwright/test'
import {harness} from './gauge-harness.mjs'
import {restoreInstallation} from './fixtures/installation-portability.mjs'

const h=await harness({currency:'USD',timezone:'UTC',now:'2026-12-02T12:00:00Z'})
let browser
try {
 const {cmd,owner,post,request,state}=h
 const lead=await cmd('save:people',{name:'Retainer lead',timezone:'UTC'})
 const worker=await cmd('save:people',{name:'Retainer worker',timezone:'UTC'})
 const financePerson=await cmd('save:people',{name:'Retainer finance',timezone:'UTC'})
 const leadLogin=await h.invite('overage-lead'),workerLogin=await h.invite('overage-worker'),finance=await h.invite('overage-finance')
 const sponsor=await h.invite('overage-sponsor'),otherSponsor=await h.invite('overage-other'),collaborator=await h.invite('overage-collaborator')
 await cmd('grant',{operatorId:leadLogin.id,personId:lead.id,role:'lead',enabled:true})
 await cmd('grant',{operatorId:workerLogin.id,personId:worker.id,role:'staff',enabled:true})
 await cmd('grant',{operatorId:finance.id,personId:financePerson.id,role:'finance',enabled:true})
 const client=await cmd('save:clients',{name:'Service subscription client'})
 const otherClient=await cmd('save:clients',{name:'Separate client'})
 const projectInput={leadId:lead.id,members:[worker.id],timezone:'UTC',scope:'Agreed support services'}
 const project=await cmd('save:engagements',{...projectInput,name:'November support',clientId:client.id})
 const other=await cmd('save:engagements',{...projectInput,name:'Separate scope',clientId:otherClient.id})
 const budget=await cmd('save:budgets',{engagementId:project.id,mode:'hourly',amountMinor:100000,effortSeconds:36000,roundingSeconds:60,reason:'Approved support budget'})
 await cmd('budget:approve',budget)
 const task=await cmd('save:tasks',{engagementId:project.id,name:'Support work',remainingSeconds:3600})
 const invite=(contact,engagementId,role='sponsor')=>cmd('client:invite-project',{engagementId,contact:contact+'@example.test',days:30,clientRole:role,reviewEnabled:role==='sponsor'?'yes':'no',reason:'Confirmed portal contact'})
 let invitation=await invite('overage-sponsor',project.id)
 const otherInvitation=await invite('overage-other',project.id)
 await invite('overage-other',other.id)
 await invite('overage-collaborator',project.id,'collaborator')
 const terms={name:'Hourly support',frequency:'monthly',unit:'hours',allowance:3600,services:['Support'],consumes:'billable',proration:'calendar',start:'2026-11-01',end:null,renewal:'automatic',noticeDays:0,rules:{carryCap:0,carryPeriods:0,deficit:false,overage:'bill',overageRate:30000}}
 const preview=await cmd('retainer:preview',{engagementId:project.id,operation:'terms',terms})
 const retainer=await cmd('retainer:approve',{...preview.input,fingerprint:preview.fingerprint,reason:'One included hour then USD 300 per hour'})
 const period=(await state()).data.retainerPeriods.find(p=>p.value.retainerId===retainer.id)
 const periodInput={id:period.id,revision:period.revision,engagementId:project.id}
 const time=async(day,end)=>{
  const row=await cmd('time:save',{engagementId:project.id,taskId:task.id,personId:worker.id,service:'Support',timezone:'UTC',start:day+'T09:00:00Z',end:day+'T'+end+':00:00Z',billable:true,notes:'Internal evidence, private to the agency'},workerLogin.cookie)
  return cmd('time:submit',row,workerLogin.cookie)
 }
 const approve=row=>cmd('time:approve',row,leadLogin.cookie)
 await approve(await time('2026-11-03','11'))
 const pending=await time('2026-11-04','10')
 const financePath=`/app/engagements?edit=${project.id}#retainer-overage-review`
 const clientPath=`/app/client-projects/${project.id}`,clientApi=`/api/gauge/client-projects/${project.id}`
 const clientRead=async(cookie=sponsor.cookie,path=clientApi)=>{
  const r=await request(path,cookie)
  assert.equal(r.status,200,await r.clone().text())
  return r.json()
 }
 const sourcePackets=async()=>(await state()).data.packets.filter(p=>p.value.lines.some(l=>l.kind==='retainerPeriods'&&l.sourceId===period.id))
 const financeCommand=(action,input={},expected=200)=>cmd(action,{...periodInput,...input},finance.cookie,expected)
 const financeDraft=(reviewRevision,expected=200)=>financeCommand('retainer:draft-overage',{reviewRevision},expected)
 const reviewState=async()=>(await state()).data.retainerOverageReviews.find(r=>r.value.periodId===period.id)
 const decide=(quote,cookie=sponsor.cookie,path=clientApi)=>post(path,{key:randomUUID(),id:quote.id,revision:quote.revision,reviewRevision:quote.reviewRevision},cookie)

 browser=await chromium.launch({headless:true,args:['--use-mock-keychain','--password-store=basic']})
 const context=await browser.newContext({ignoreHTTPSErrors:true}),page=await context.newPage()
 const open=async(cookie,path)=>{
  await page.goto('about:blank')
  await context.clearCookies()
  await context.addCookies(cookie.split('; ').map(pair=>{const at=pair.indexOf('=');return {name:pair.slice(0,at),value:pair.slice(at+1),url:h.origin}}))
  assert.equal((await page.goto(h.origin+path)).status(),200)
 }
 const queue=page.locator('#retainer-overage-review')
 await open(finance.cookie,financePath)
 assert.match(await queue.innerText(),/Pending time needs approval/)
 assert.match(await queue.locator(`a[href*="${pending.id}"]`).innerText(),/2026-11-04.*Support.*1 h 0 min.*submitted/)
 assert.equal(await queue.getByRole('button',{name:'Prepare invoice draft'}).count(),0)
 assert.equal(await queue.getByText('Assign blocker',{exact:true}).count(),0)
 assert.match((await financeDraft('',409)).error,/Pending time needs approval/)
 await cmd('packet:create',{engagementId:project.id,title:'Bypass client decision',sources:[`retainerPeriods:${period.id}`]},finance.cookie,409)
 assert.equal((await sourcePackets()).length,0)

 const caseInput={ownerId:lead.id,nextAction:'Review the submitted support time',dueAt:'2026-12-03T12:00:00Z',reason:'Pending hours affect the commercial total'}
 await financeCommand('retainer:assign-blocker',caseInput,403)
 await open(owner,financePath)
 await queue.locator('summary').getByText('Assign blocker',{exact:true}).click()
 const blocker=queue.locator('form').filter({has:page.locator('[name=action][value="retainer:assign-blocker"]')})
 await blocker.getByLabel('Responsible person').selectOption(lead.id)
 await blocker.getByLabel('Next action').fill('Review the submitted support time')
 await blocker.getByLabel('Assignment reason').fill('Pending hours affect the commercial total')
 await blocker.getByRole('button',{name:'Assign blocker'}).click()
 await page.waitForURL('**#retainer-overage-review')
 assert.match(await queue.innerText(),/Assigned to Retainer lead/)
 const owned=(await state()).data.operationalCases.find(c=>c.value.source.id===period.id)
 assert.deepEqual(owned.value.source,{kind:'retainerPeriods',id:period.id,revision:period.revision})
 assert.equal(owned.value.ownerId,lead.id)
 await cmd('case:preview-close',owned,owner,409)
 await cmd('case:reassign',{...owned,reason:'No general finance case authority'},finance.cookie,403)

 await approve(pending)
 await cmd('client:revoke-project',{...invitation,reason:'Invitation was withdrawn before a review was released'})
 await cmd('client:configure-role',{...otherInvitation,clientRole:'sponsor',reviewEnabled:'no',reason:'This sponsor has read-only project access'})
 const ordinary=await cmd('packet:create',{engagementId:project.id,title:'Existing overage billing without a review-capable sponsor',sources:[`retainerPeriods:${period.id}`]},finance.cookie)
 await cmd('packet:cancel',ordinary,finance.cookie)
 invitation=await invite('overage-sponsor',project.id)
 await invite('overage-other',project.id)
 await open(finance.cookie,financePath)
 const release=async()=>{
  await queue.getByLabel('Project sponsor').selectOption({label:'overage-sponsor@example.test'})
  await queue.getByRole('button',{name:'Request approval in client portal'}).click()
  await page.waitForURL('**#retainer-overage-review')
  assert.match(await queue.innerText(),/Awaiting client overage approval/)
 }
 await release()
 assert.deepEqual((await state(workerLogin.cookie)).data.retainerOverageReviews,[])
 let quote=(await clientRead()).overageReviews[0]
 assert.equal(quote.durationSeconds,7200)
 assert.equal(quote.billRateMinor,30000)
 assert.equal(quote.amountMinor,60000)
 assert.deepEqual((await clientRead(otherSponsor.cookie)).overageReviews,[])
 assert.deepEqual((await clientRead(collaborator.cookie)).overageReviews,[])
 assert.equal((await request(clientApi,owner)).status,403)
 assert.equal((await decide(quote,otherSponsor.cookie)).status,403)
 assert.equal((await decide(quote,collaborator.cookie)).status,403)
 assert.equal((await decide(quote,otherSponsor.cookie,`/api/gauge/client-projects/${other.id}`)).status,403)
 const crossOrigin=await request(clientApi,sponsor.cookie,{method:'POST',headers:{origin:'https://elsewhere.example.test','content-type':'application/json'},body:'{}'})
 assert.equal(crossOrigin.status,403)
 assert.match((await financeDraft((await reviewState()).revision,409)).error,/Current client overage approval/)
 const clientDocument=JSON.stringify(await clientRead())
 for(const privateText of ['Internal evidence','Retainer worker','retainerFingerprint','requestedBy','ownerId'])assert(!clientDocument.includes(privateText))
 assert.equal((await decide(quote)).status,200)

 const latePending=await time('2026-11-05','10')
 assert.match((await financeDraft((await reviewState()).revision,409)).error,/Pending time needs approval/)
 await approve(latePending)
 assert.equal((await clientRead()).overageReviews[0].status,'stale')
 assert.match((await financeDraft((await reviewState()).revision,409)).error,/request a new client decision/)
 assert.equal((await sourcePackets()).filter(p=>p.value.status!=='cancelled').length,0)
 const schedule=await cmd('retainer:schedule',{retainerId:retainer.id,basis:'advance',from:'2026-12-01',enabled:true,reason:'Ordinary period scheduling'})
 await cmd('retainer:run',{...schedule,asOf:'2026-12-01'})
 assert.equal((await sourcePackets()).filter(p=>p.value.status!=='cancelled').length,0,'The recurring schedule cannot bypass the review')
 await open(finance.cookie,financePath)
 assert.match(await queue.innerText(),/Client review is stale/)
 await release()

 quote=(await clientRead()).overageReviews[0]
 assert.deepEqual([quote.durationSeconds,quote.billRateMinor,quote.amountMinor],[10800,30000,90000])
 await open(sponsor.cookie,clientPath)
 const decision=page.locator('#retainer-overage-decisions')
 assert.match(await decision.innerText(),/\$300\.00\/hr.*\$900\.00 USD/)
 for(const width of [1440,390]){
  await page.setViewportSize({width,height:1000})
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),`Client decision fits at ${width}px`)
 }
 await decision.getByRole('button',{name:'Approve exact overage'}).click()
 await page.waitForURL('**#retainer-overage-decisions')
 assert.match(await decision.innerText(),/Overage approved/)
 assert.equal((await clientRead()).overageReviews[0].status,'approved')

 await open(finance.cookie,financePath)
 for(const width of [1440,390]){
  await page.setViewportSize({width,height:1000})
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),`Finance queue fits at ${width}px`)
 }
 const draftForm=queue.locator('form').filter({has:page.locator('[name=action][value="retainer:draft-overage"]')})
 const submitted=await draftForm.evaluate(el=>Object.fromEntries(new FormData(el)))
 await draftForm.getByRole('button',{name:'Prepare invoice draft'}).click()
 await page.waitForURL('**#retainer-overage-review')
 assert.match(await queue.innerText(),/Billing packet draft/)
 const [packet]=(await sourcePackets()).filter(p=>p.value.status!=='cancelled')
 assert.equal(packet.value.status,'draft')
 assert.equal(packet.value.lines.length,1)
 assert.equal(packet.value.totalMinor,90000)
 assert.deepEqual(packet.value.lines.map(l=>[l.durationSeconds,l.billRateMinor,l.amountMinor,l.currency]),[[10800,30000,90000,'USD']])
 const retry=await post('/api/gauge/command',submitted,finance.cookie)
 assert.equal(retry.status,200,await retry.clone().text())
 assert.equal((await retry.json()).id,packet.id)
 const approvalRevision=(await reviewState()).revision
 for(const replay of await Promise.all([financeDraft(approvalRevision),financeDraft(approvalRevision)]))assert.equal(replay.id,packet.id)
 assert.equal((await sourcePackets()).filter(p=>p.value.status!=='cancelled').length,1)
 assert.equal((await state()).data.invoices.length,0)
 await cmd('client:revoke-project',{...invitation,reason:'Withdraw portal access'})
 assert.equal((await request(clientApi,sponsor.cookie)).status,403)
 assert.match((await cmd('packet:approve',packet,finance.cookie,409)).error,/invitation changed/)
 assert.equal((await sourcePackets()).find(p=>p.id===packet.id).value.status,'draft')
 await cmd('packet:cancel',packet,finance.cookie)
 await invite('overage-sponsor',project.id)
 await open(finance.cookie,financePath)
 await release()
 assert.equal((await decide((await clientRead()).overageReviews[0])).status,200)
 const currentRevision=(await reviewState()).revision
 const competing=await Promise.all([financeDraft(currentRevision),financeDraft(currentRevision)])
 assert.equal(competing[0].id,competing[1].id,'Concurrent requests reserve one exact draft')
 const approvedPacket=await cmd('packet:approve',competing[0],finance.cookie)
 const frozen=(await sourcePackets()).find(p=>p.id===approvedPacket.id)
 assert.equal(frozen.value.totalMinor,90000)
 const review=await reviewState()
 const history=async db=>(await db.prepare("SELECT revision,data FROM g_history WHERE kind='retainerOverageReviews' AND record_id=? ORDER BY revision").bind(review.id).all()).results
 const historyBefore=await history(h.db)
 assert(historyBefore.length>=4,'Prior requests and approvals are retained')
 const issue={...approvedPacket,issueDate:'2026-12-02',dueDate:'2027-01-01',billTo:'Service subscription client',remitTo:'Agency',reference:'November support'}
 const workOrder=(await h.db.prepare('SELECT id FROM g_time ORDER BY rowid').all()).results.map(r=>r.id)

 await restoreInstallation(h,async restored=>{
  const restoredState=await restored.state()
  assert.deepEqual(restoredState.data.retainerOverageReviews.find(r=>r.id===review.id),review)
  assert.deepEqual(restoredState.data.packets.find(p=>p.id===frozen.id),frozen)
  assert.deepEqual(restoredState.data.operationalCases.find(c=>c.id===owned.id),owned)
  assert.deepEqual(await history(restored.db),historyBefore)
  assert.equal((await restored.db.prepare('SELECT count(*) AS n FROM g_client_portal_authority').first()).n,0)
  assert.notEqual((await restored.request(clientApi,sponsor.cookie)).status,200)
  // Ensure physical row order differs even when the randomly assigned IDs happen
  // to export in insertion order. All business fields and revisions stay intact.
  await restored.db.batch(workOrder.map((id,index)=>restored.db.prepare('UPDATE g_time SET rowid=? WHERE id=?').bind(-index-1,id)))
  const issued=await restored.cmd('invoice:issue',issue)
  const invoice=(await restored.state()).data.invoices.find(r=>r.id===issued.id)
  assert.deepEqual([invoice.value.clientId,invoice.value.currency,invoice.value.totalMinor],[client.id,'USD',90000])
 },{closeSource:false})

 // A later client merge must not repurpose the original company's consent.
 await cmd('client:merge',{survivorId:otherClient.id,survivorRevision:otherClient.revision,duplicateId:client.id,duplicateRevision:client.revision,reason:'Consolidate client workspace'})
 assert.match((await cmd('invoice:issue',{...issue,billTo:'Separate client'},finance.cookie,409)).error,/approved retainer overage belongs to a different client/)
 assert.equal((await state()).data.invoices.length,0)
 assert.equal((await request(clientApi,sponsor.cookie)).status,403)
 assert.deepEqual((await clientRead(otherSponsor.cookie,`/api/gauge/client-projects/${other.id}`)).overageReviews,[])

 console.log('PASS RECOVER-004: exact scoped sponsor approval, pending and stale holds, owner case assignment, one USD 900 draft across concurrent retries, and exact issuance after restore with client-merge refusal')
} finally {
 await browser?.close()
 await h.dispose()
}
