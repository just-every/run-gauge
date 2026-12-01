import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {chromium} from '@playwright/test'
import {createPortability,readArchive} from '@runeditrun/rer/modules/portability'
import {getPlatformProxy} from 'wrangler'
import {portabilityPolicy} from '../scripts/installer/portability-policy.mjs'
import {harness, recordMilestoneAcceptance} from './gauge-harness.mjs'

const h=await harness({currency:'USD',timezone:'America/New_York',now:'2026-12-12T16:00:00Z'})
let browser
try {
 const {cmd,request,post,owner}=h
 const person=await cmd('save:people',{name:'Agency finance',timezone:'America/New_York'})
 const reviewer=await h.invite('finance-reviewer')
 await cmd('grant',{operatorId:reviewer.id,personId:person.id,role:'finance',enabled:true})
 const sponsorA=await h.invite('alder-sponsor')
 const sponsorB=await h.invite('birch-sponsor')
 const colleague=await h.invite('alder-colleague')
 const clients=await Promise.all(['Alder','Birch'].map(name=>cmd('save:clients',{name})))
 const project=async(client,name)=>{
  const engagement=await cmd('save:engagements',{name,clientId:client.id,leadId:person.id,members:[person.id],scope:'Delivery and handover',timezone:'America/New_York'})
  await cmd('budget:approve',await cmd('save:budgets',{engagementId:engagement.id,mode:'fixed',amountMinor:100000,effortSeconds:36000,roundingSeconds:60,reason:'Agreed project terms'}))
  return engagement
 }
 const alder=await project(clients[0],'Alder launch'),birch=await project(clients[1],'Birch launch')
 const privateProject=await project(clients[0],'Alder separate engagement')
 const invite=(engagementId,contact)=>cmd('client:invite-project',{engagementId,contact,days:14,reason:'Client sponsor access'})
 const alderGrant=await invite(alder.id,'alder-sponsor@example.test')
 await invite(alder.id,'alder-colleague@example.test')
 await invite(birch.id,'birch-sponsor@example.test')

 const issue=async(project,name,amountMinor)=>{
  const milestone=await cmd('milestone:approve',await cmd('save:milestones',{engagementId:project.id,name,due:'2026-12-02',amountMinor}))
  await recordMilestoneAcceptance(h,milestone.id)
  const packet=await cmd('packet:approve',await cmd('packet:create',{engagementId:project.id,title:name,sources:[`milestones:${milestone.id}`]}))
  return cmd('invoice:issue',{...packet,issueDate:'2026-12-03',dueDate:'2027-01-02',billTo:name,remitTo:'Gauge agency',reference:name})
 }
 const first=await issue(alder,'Alder delivered work',10000),second=await issue(birch,'Birch delivered work',72000)
 const unreleased=await issue(alder,'Unreleased milestone',13000)
 const separate=await issue(privateProject,'Separate engagement delivery',24000)
 const release=(invoice,contact)=>cmd('invoice:release',{...invoice,contact,days:7,reason:'Release retained original to sponsor'})
 const releaseA=await release(first,'alder-sponsor@example.test'),releaseB=await release(second,'birch-sponsor@example.test')
 await release(first,'alder-colleague@example.test')
 const separateRelease=await release(separate,'alder-sponsor@example.test')
 await cmd('invoice:credit',{...first,type:'credit',lines:[{line:0,amountMinor:1000}],date:'2026-12-04',reason:'Agreed allowance'})
 const receipt=await cmd('receipt:record',{clientId:clients[0].id,currency:'USD',amountMinor:3500,date:'2026-12-05',reference:'PRIVATE-BANK-REF'})
 await cmd('receipt:allocate',{...receipt,invoiceId:first.id,date:'2026-12-05',amountMinor:2500})
 const portal=project=>`/api/gauge/client-projects/${project.id}`
 const financials=async(project,cookie)=>{
  const r=await request(portal(project),cookie)
  assert.equal(r.status,200)
  return (await r.json()).financials
 }
 const itemsA=await financials(alder,sponsorA.cookie),itemsB=await financials(birch,sponsorB.cookie)
 assert.deepEqual(itemsA.map(x=>x.accessId),[releaseA.id],'Only an exact release for the invited project appears')
 assert.deepEqual(itemsB.map(x=>x.accessId),[releaseB.id])
 const [item]=itemsA
 assert.deepEqual([item.totalMinor,item.creditedMinor,item.receivedMinor,item.openMinor],[10000,1000,2500,6500])
 assert.equal(item.latestClientDispute,null)
 assert(!JSON.stringify(item).includes('PRIVATE-BANK-REF'))
 assert(!JSON.stringify(itemsA).includes(unreleased.revision))
 assert.equal((await request(portal(birch),sponsorA.cookie)).status,403)
 assert.equal((await request(itemsB[0].pdfHref,sponsorA.cookie)).status,403)
 assert.equal((await request(`/app/client-invoices/${separateRelease.id}?project=${alder.id}&format=pdf`,sponsorA.cookie)).status,403)
 const redirect=await request(item.pdfHref)
 assert.equal(redirect.status,303)
 assert.equal(new URL(redirect.headers.get('location'),h.origin).searchParams.get('returnTo'),item.pdfHref)
 const pdf=await request(item.pdfHref,sponsorA.cookie)
 assert.equal(pdf.status,200)
 assert.equal(pdf.headers.get('content-type'),'application/pdf')
 const pdfBytes=Buffer.from(await pdf.arrayBuffer())
 assert.equal(pdfBytes.subarray(0,4).toString(),'%PDF')

 const reason='Please review the rush charge on the handover'
 const body={key:randomUUID(),accessId:item.accessId,accessRevision:item.accessRevision,revision:item.revision,amountMinor:1500,reason}
 const submit=(input,cookie=sponsorA.cookie,project=alder)=>post(portal(project)+'/disputes',input,cookie)
 assert.equal((await submit(body,sponsorB.cookie)).status,403)
 assert.equal((await submit(body,sponsorA.cookie,birch)).status,403)
 assert.equal((await submit({...body,accessId:releaseB.id,accessRevision:releaseB.revision,revision:second.revision})).status,403)
 assert.equal((await submit({...body,accessRevision:randomUUID()})).status,403)
 assert.equal((await submit({...body,revision:randomUUID()})).status,409)
 assert.equal((await submit({...body,amountMinor:6501})).status,409)
 assert.equal((await request(portal(alder)+'/disputes',sponsorA.cookie,{method:'POST',headers:{origin:'https://outside.example.test','content-type':'application/json'},body:JSON.stringify(body)})).status,403)

 browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),args:['--no-sandbox']})
 const context=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:390,height:950}})
 await context.addCookies(sponsorA.cookie.split('; ').map(part=>{const at=part.indexOf('=');return {name:part.slice(0,at),value:part.slice(at+1),url:h.origin}}))
 const page=await context.newPage(),projectPath=`/app/client-projects/${alder.id}`
 await page.goto(h.origin+projectPath)
 const section=page.locator('#financials')
 assert.match(await section.innerText(),/Outstanding\s+\$65\.00/)
 assert.equal(await section.getByRole('link',{name:'Download invoice PDF'}).getAttribute('href'),item.pdfHref)
 const [download]=await Promise.all([page.waitForEvent('download'),section.getByRole('link',{name:'Download invoice PDF'}).click()])
 const downloaded=[]
 for await(const chunk of await download.createReadStream())downloaded.push(chunk)
 assert.deepEqual(Buffer.concat(downloaded),pdfBytes)
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Financials fits the phone viewport')
 await section.getByText('Raise a dispute',{exact:true}).click()
 const form=section.locator('form')
 await form.getByLabel('Disputed amount (USD)').fill('15.00')
 await form.getByLabel('Dispute reason').fill(reason)
 body.key=await form.locator('[name=key]').inputValue()
 const [submission]=await Promise.all([
  page.waitForResponse(r=>r.url()===h.origin+projectPath+'/disputes'&&r.request().method()==='POST'),
  form.getByRole('button',{name:'Send dispute to finance'}).click(),
 ])
 assert.equal(submission.status(),303,submission.status()===303?'':await page.locator('main').innerText())
 await page.waitForURL(h.origin+projectPath+'#financials')
 assert.match(await section.innerText(),/Your dispute for \$15\.00.*Finance review pending/)

 const retry=await submit(body);assert.equal(retry.status,200)
 const ack=await retry.json()
 const again=await submit(body);assert.equal(again.status,200);assert.deepEqual(await again.json(),ack)
 assert.equal((await submit({...body,reason:'Changed reason'})).status,409)
 assert.equal((await submit({...body,key:randomUUID()})).status,409,'A second key cannot open a duplicate dispute')
 const financeState=await h.state(reviewer.cookie)
 const disputes=financeState.data.invoiceDisputes
 assert.equal(disputes.length,1)
 assert.deepEqual([disputes[0].id,disputes[0].value.invoiceId,disputes[0].value.recordedBy,disputes[0].value.amountMinor],[ack.id,first.id,sponsorA.id,1500])
 const billing=await request('/app/billing',reviewer.cookie)
 assert.equal(billing.status,200)
 const billingHtml=await billing.text()
 assert.match(billingHtml,/Submitted by client/)
 assert.match(billingHtml,/Please review the rush charge on the handover/)
 assert.match(billingHtml,/Resolve dispute/)
 const [pending]=await financials(alder,sponsorA.cookie)
 assert.equal(pending.openMinor,6500,'A dispute does not change the balance')
 assert.deepEqual(pending.latestClientDispute,{amountMinor:1500,openedDate:'2026-12-12',status:'open',resolvedDate:null,outcome:null})
 assert.equal((await request(`/api/gauge/history/invoiceDisputes/${ack.id}`,sponsorA.cookie)).status,403)

 const credit=await cmd('invoice:credit',{...first,type:'credit',lines:[{line:0,amountMinor:1500}],date:'2026-12-12',reason:'Agreed disputed charge credit'},reviewer.cookie)
 const resolution='Internal review memo for finance'
 await cmd('invoice:dispute-resolve',{...ack,outcome:'credited',date:'2026-12-12',creditId:credit.id,resolution},reviewer.cookie)
 const [resolved]=await financials(alder,sponsorA.cookie)
 assert.equal(resolved.openMinor,5000,'The issued credit reduces the balance')
 assert.equal(resolved.hasOpenDispute,false)
 assert.deepEqual(resolved.latestClientDispute,{amountMinor:1500,openedDate:'2026-12-12',status:'resolved',resolvedDate:'2026-12-12',outcome:'credited'})
 assert(!JSON.stringify(resolved).includes(resolution))
 assert.equal((await financials(alder,colleague.cookie))[0].latestClientDispute,null,'A second authorized recipient cannot see the submitter’s dispute summary')
 assert.equal((await financials(birch,sponsorB.cookie))[0].latestClientDispute,null)
 await page.reload()
 const resolvedText=await section.innerText()
 assert.match(resolvedText,/Your dispute for \$15\.00.*Credited on 2026-12-12/)
 assert.match(resolvedText,/Outstanding\s+\$50\.00/)
 assert(!resolvedText.includes(resolution))
 await context.close()

 const birchItem=itemsB[0]
 const birchBody={key:randomUUID(),accessId:birchItem.accessId,accessRevision:birchItem.accessRevision,revision:birchItem.revision,amountMinor:2000,reason:'Wrong billing address'}
 const concurrent=await Promise.all([submit(birchBody,sponsorB.cookie,birch),submit(birchBody,sponsorB.cookie,birch)])
 assert.deepEqual(concurrent.map(r=>r.status),[200,200])
 const [birchDispute,birchRetry]=await Promise.all(concurrent.map(r=>r.json()))
 assert.deepEqual(birchDispute,birchRetry)
 await cmd('invoice:void',{...second,date:'2026-12-12',reason:'Reissue with the correct billing address',reissue:[{line:0,amountMinor:72000}]},reviewer.cookie)
 const [voided]=await financials(birch,sponsorB.cookie)
 assert.deepEqual([voided.voided,voided.openMinor,voided.latestClientDispute.status],[true,0,'open'])
 assert.equal((await submit({...birchBody,key:randomUUID()},sponsorB.cookie,birch)).status,409)
 const financeContext=await browser.newContext({ignoreHTTPSErrors:true})
 await financeContext.addCookies(reviewer.cookie.split('; ').map(part=>{const at=part.indexOf('=');return {name:part.slice(0,at),value:part.slice(at+1),url:h.origin}}))
 const financePage=await financeContext.newPage()
 await financePage.goto(h.origin+'/app/billing')
 const invoiceCard=financePage.locator(`#invoice-${second.id}`)
 await invoiceCard.locator('summary').filter({hasText:'Resolve dispute'}).click()
 const resolveForm=invoiceCard.locator('form').filter({has:financePage.locator('[name=action][value="invoice:dispute-resolve"]')})
 await resolveForm.getByLabel('Outcome').selectOption('withdrawn')
 await resolveForm.getByLabel('Resolution note').fill('Client withdrew the dispute after receiving the corrected invoice')
 await resolveForm.getByRole('button',{name:'Resolve dispute'}).click()
 await financePage.waitForURL('**/app/billing?saved=1')
 await financeContext.close()
 const [voidResolved]=await financials(birch,sponsorB.cookie)
 assert.deepEqual([voidResolved.openMinor,voidResolved.latestClientDispute.outcome],[0,'withdrawn'])
 await verifyFinancialsRestore(h.db)

 await cmd('invoice:revoke-access',{...releaseA,reason:'Withdraw invoice release'},owner)
 assert.deepEqual(await financials(alder,sponsorA.cookie),[])
 assert.equal((await request(item.pdfHref,sponsorA.cookie)).status,403)
 assert.equal((await submit(body)).status,403,'A revoked release cannot replay a successful dispute')
 const renewed=await release(first,'alder-sponsor@example.test')
 const [renewedItem]=await financials(alder,sponsorA.cookie)
 assert.equal(renewedItem.accessId,renewed.id)
 const deliveryOnly=await cmd('client:configure-role',{...alderGrant,clientRole:'collaborator',reviewEnabled:'no',reason:'Limit access to delivery'})
 assert.equal(await financials(alder,sponsorA.cookie),undefined)
 assert.equal((await request(renewedItem.pdfHref,sponsorA.cookie)).status,403)
 assert.equal((await submit({...body,accessId:renewed.id,accessRevision:renewed.revision})).status,403)
 const sponsorAgain=await cmd('client:configure-role',{...deliveryOnly,clientRole:'sponsor',reviewEnabled:'no',reason:'Restore sponsor role'})
 await cmd('client:revoke-project',{...sponsorAgain,reason:'End project access'})
 assert.equal((await request(portal(alder),sponsorA.cookie)).status,403)
 assert.equal((await request(renewedItem.pdfHref,sponsorA.cookie)).status,403)
 assert.equal((await submit({...body,accessId:renewed.id,accessRevision:renewed.revision})).status,403)
 assert.equal((await request(itemsB[0].pdfHref,sponsorB.cookie)).status,200,'The other sponsor keeps independent access')
 console.log('PASS CLIENT-003 sponsor financials: released balances and downloads, dispute retries and private outcomes after credit or void, cross-client and revocation denials, and authority-free restore')
} finally {
 await browser?.close()
 await h.dispose()
}

async function verifyFinancialsRestore(db) {
 const source=await createPortability({db,policy:portabilityPolicy}),exportId=await source.exports.create()
 while((await source.exports.advance(exportId,{maxParts:16})).phase==='building'){}
 const records=[]
 for await(const record of readArchive(await source.exports.download(exportId)))records.push(record)
 await source.exports.abort(exportId)
 const authorities=['oa_sessions','g_client_portal_authority','g_invoice_access_authority']
 for(const table of authorities){
  assert((await db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).first()).count>0,`${table} is live before export`)
  assert(!records[0].tables.some(entry=>entry.name===table),`${table} stays out of the archive`)
 }
 const destination=await mkdtemp(join(tmpdir(),'gauge-financials-restore-'))
 let proxy
 try{
  const configPath=resolve('wrangler.jsonc')
  execFileSync(process.execPath,['node_modules/wrangler/bin/wrangler.js','d1','migrations','apply','DB','--local','--persist-to',destination,'--config',configPath],{stdio:'pipe',maxBuffer:8*1024*1024,env:{...process.env,CI:'true',WRANGLER_SEND_METRICS:'false'}})
  proxy=await getPlatformProxy({configPath,persist:{path:join(destination,'v3')},remoteBindings:false})
  const restored=await createPortability({db:proxy.env.DB,policy:portabilityPolicy}),importId=await restored.imports.create(records[0])
  const parts=records.filter(record=>record.kind==='part')
  for(const part of parts)await restored.imports.uploadPart(importId,part.index,part)
  await restored.imports.finalize(importId,records.at(-1))
  for(const table of authorities)assert.equal((await proxy.env.DB.prepare(`SELECT COUNT(*) AS count FROM ${table}`).first()).count,0)

  const tables=['g_invoices','g_invoiceCorrections','g_clientReceipts','g_payments','g_invoiceAccess','g_invoiceViews','g_invoiceDisputes','g_history','g_audit','g_receipts']
  for(const table of tables){
   const expected=parts.flatMap(part=>part.items).filter(item=>item.table===table).map(item=>item.row)
   assert(expected.length>0,`${table} was exported`)
   const keys=Object.keys(expected[0]).sort()
   const ordered=rows=>rows.map(row=>JSON.stringify(keys.map(key=>row[key]))).sort()
   for(const database of [db,proxy.env.DB]){
    const {results}=await database.prepare(`SELECT * FROM ${table}`).all()
    assert.deepEqual(ordered(results),ordered(expected),`${table} round-trips every exported field`)
   }
  }
 }finally{
  await proxy?.dispose()
  await rm(destination,{recursive:true,force:true})
 }
}
