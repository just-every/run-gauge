import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {chromium, expect} from '@playwright/test'
import {harness} from './gauge-harness.mjs'

// CLIENT-002: the built Worker serves both the native forms and the client API.
const h = await harness({currency:'USD',timezone:'UTC'})
const {cmd, owner, request, post} = h
let browser
try {
 const lead = await h.invite('weekly-lead'), worker = await h.invite('weekly-worker')
 const sponsor = await h.invite('weekly-sponsor'), collaborator = await h.invite('weekly-collaborator')
 const otherClient = await h.invite('weekly-other-client')
 const person = name => cmd('save:people',{name,timezone:'UTC'})
 const [leadPerson, workerPerson, otherLead] = await Promise.all([person('Delivery lead'),person('Private staff name'),person('Other delivery lead')])
 await cmd('grant',{operatorId:lead.id,personId:leadPerson.id,role:'lead',enabled:true})
 await cmd('grant',{operatorId:worker.id,personId:workerPerson.id,role:'staff',enabled:true})
 const client = await cmd('save:clients',{name:'Shelf Studio'})
 const secondClient = await cmd('save:clients',{name:'Ridge Studio'})
 const engagement = (name, clientId, leadId) => cmd('save:engagements',{
  name,clientId,leadId,members:[workerPerson.id],scope:'Deliver the agreed brand assets',timezone:'UTC',
 })
 const project = await engagement('Shelf design',client.id,leadPerson.id)
 const other = await engagement('Ridge design',secondClient.id,otherLead.id)
 const milestone = await cmd('save:milestones',{engagementId:project.id,name:'Design handoff',due:'2026-10-18',amountMinor:0})
 const otherMilestone = await cmd('save:milestones',{engagementId:other.id,name:'Private Ridge milestone',due:'2026-10-20',amountMinor:0})
 const task = await cmd('save:tasks',{engagementId:project.id,name:'Design concepts',remainingSeconds:7200})
 await cmd('budget:approve',await cmd('save:budgets',{
  engagementId:project.id,mode:'hourly',amountMinor:500000,effortSeconds:14400,roundingSeconds:60,reason:'Signed design budget',
 }))
 await cmd('save:rates',{personId:workerPerson.id,service:'Design',effective:'2026-01-01',costMinor:764321,billMinor:15000})
 const terms = {name:'Design retainer',frequency:'monthly',unit:'value',allowance:93000,services:['Design'],consumes:'billable',
  proration:'calendar',start:'2026-10-02',end:null,renewal:'automatic',noticeDays:0,
  rules:{carryCap:0,carryPeriods:0,deficit:false,overage:'bill',overageRate:12500}}
 const preview = await cmd('retainer:preview',{engagementId:project.id,operation:'terms',terms,from:'2026-10-01',to:'2026-10-31'})
 await cmd('retainer:approve',{...preview.input,fingerprint:preview.fingerprint,reason:'Approved design allowance'})
 const approvedTime = async (from,to) => {
  const time = await cmd('time:save',{personId:workerPerson.id,engagementId:project.id,taskId:task.id,service:'Design',
   timezone:'UTC',notes:'Private source notes',billable:true,start:`2026-10-06T${from}:00Z`,end:`2026-10-06T${to}:00Z`},worker.cookie)
  return cmd('time:approve',await cmd('time:submit',time,worker.cookie),lead.cookie)
 }
 const privateTime = await approvedTime('09:00','10:00')
 const invite = (p, contact, clientRole) => cmd('client:invite-project',{
  engagementId:p.id,contact:`${contact}@example.test`,days:7,clientRole,reviewEnabled:'no',reason:'Confirmed client project access',
 })
 let grant = await invite(project,'weekly-sponsor','sponsor')
 await invite(project,'weekly-collaborator','collaborator')
 await invite(other,'weekly-other-client','sponsor')
 const share = (shareBurn, shareValue) => cmd('client:share-money',{
  ...grant,shareBurn,shareValue,shareBudget:'no',shareRemaining:'no',shareFields:'no',reason:'Finance reviewed weekly sharing',
 })
 const content = {reportDate:'2026-10-09',delivered:'Concepts delivered <for review>',remaining:'Handoff package',
  forecastDate:'2026-10-21',risks:'Client signoff could delay the handoff',decisions:'Choose the final concept'}
 const scope = p => ({engagementId:p.id,engagementRevision:p.revision})
 await cmd('client:publish-status',{...scope(project),...content},worker.cookie,403)
 await cmd('client:publish-status',{...scope(project),...content},sponsor.cookie,403)
 await cmd('client:publish-status',{...scope(other),...content},lead.cookie,403)
 await cmd('client:publish-status',{...scope(project),...content,engagementRevision:'stale'},lead.cookie,409)
 await cmd('client:publish-status',{...scope(project),...content,forecasts:[
  {milestoneId:otherMilestone.id,milestoneRevision:otherMilestone.revision,forecastDate:'2026-10-21'},
 ]},lead.cookie,403)
 const separate = await cmd('client:publish-status',{...scope(other),...content,delivered:'Ridge confidential launch'},owner)

 browser = await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
  ? {executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH}:{}),args:['--no-sandbox','--use-mock-keychain','--password-store=basic']})
 const context = await browser.newContext({ignoreHTTPSErrors:true}), page = await context.newPage()
 const login = async cookie => {
  await context.clearCookies()
  await context.addCookies(cookie.split('; ').map(part=>{
   const at=part.indexOf('=');return {name:part.slice(0,at),value:part.slice(at+1),url:h.origin}
  }))
 }
 const staffPath = `/app/engagements?edit=${project.id}`
 const projectPath = `/api/gauge/client-projects/${project.id}`
 const portalPath = `/app/client-projects/${project.id}`
 const detailPath = (id, base=projectPath) => `${base}/status-reports/${id}`
 const read = async (path,cookie=sponsor.cookie) => {
  const r = await request(path,cookie);assert.equal(r.status,200,await r.clone().text());return r.json()
 }
 const reportList = async () => (await read(projectPath)).statusReports
 await login(lead.cookie)
 await page.goto(h.origin+staffPath)
 const publish = page.locator('form').filter({has:page.locator('[name=action][value="client:publish-status"]')})
 await publish.getByLabel('Week ending').fill(content.reportDate)
 await publish.getByLabel('Delivered work').fill(content.delivered)
 await publish.getByLabel('Remaining work').fill(content.remaining)
 await publish.getByLabel('Project forecast date').fill(content.forecastDate)
 await publish.getByText('Milestone forecast dates',{exact:true}).click()
 await publish.getByLabel('Forecast for Design handoff').fill('2026-10-18')
 await publish.getByLabel('Risks').fill(content.risks)
 await publish.getByLabel('Next decisions').fill(content.decisions)
 await publish.getByRole('button',{name:'Publish weekly report'}).click()
 await expect(page.getByRole('status').filter({hasText:'Saved.'})).toBeVisible()
 const [first] = await reportList()
 assert.equal(first.version,1)
 assert.equal(first.reportDate,content.reportDate)
 const firstApi = detailPath(first.id)
 const firstDoc = await read(firstApi)
 assert.equal(firstDoc.delivered,content.delivered)
 assert.equal(firstDoc.risks,content.risks)
 assert.equal(firstDoc.decisions,content.decisions)
 assert.equal(firstDoc.forecastDate,content.forecastDate)
 assert.deepEqual(firstDoc.forecasts,[{milestoneId:milestone.id,name:'Design handoff',forecastDate:'2026-10-18'}])
 assert.equal(firstDoc.burn,null)
 assert.deepEqual(firstDoc.balances,[])
 await cmd('client:publish-status',{...scope(project),...content},lead.cookie,409)

 await context.clearCookies()
 await page.goto(h.origin+detailPath(first.id,portalPath))
 assert.equal(new URL(page.url()).pathname,'/signin')
 await expect(page.locator('input[name=returnTo]').first()).toHaveValue(detailPath(first.id,portalPath))
 await login(sponsor.cookie)
 await page.setViewportSize({width:390,height:900})
 await page.goto(h.origin+portalPath)
 await page.locator('#weekly-status').getByRole('link',{name:/Version 1/}).click()
 await expect(page.getByText(content.delivered,{exact:true})).toBeVisible()
 await expect(page.getByRole('heading',{name:'Budget burn at publication'})).toHaveCount(0)
 await expect(page.getByRole('heading',{name:'Retainer balances at publication'})).toHaveCount(0)
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Report fits a 390px viewport')
 const question = 'Can the Design handoff move to Oct 20? <Please confirm.>'
 await page.getByText('Ask about a milestone',{exact:true}).click()
 await page.locator('[name=milestoneId]').selectOption(milestone.id)
 await page.getByLabel('Milestone question').fill(question)
 await page.getByRole('button',{name:'Send question'}).click()
 await expect(page.getByRole('status').filter({hasText:'Response saved.'})).toBeVisible()
 await expect(page.getByText(question,{exact:true})).toBeVisible()
 const [savedQuestion] = (await read(firstApi)).replies
 assert.equal(savedQuestion.message,question)
 assert.equal(savedQuestion.milestoneId,milestone.id)
 assert.equal(savedQuestion.outcome,'question')
 assert.deepEqual((await read(firstApi,collaborator.cookie)).replies,[])
 const ack = {key:randomUUID(),revision:first.revision,outcome:'acknowledged'}
 const accept = async () => {
  const r=await post(firstApi,ack,sponsor.cookie);assert.equal(r.status,200,await r.clone().text());return r.json()
 }
 assert.deepEqual(await accept(),await accept(),'Replay returns the original acknowledgement receipt')
 assert.equal((await post(firstApi,{...ack,key:randomUUID()},sponsor.cookie)).status,409)
 const comment = {key:randomUUID(),revision:first.revision,outcome:'comment',message:'Review is underway'}
 assert.equal((await post(firstApi,comment,collaborator.cookie)).status,200)
 assert.equal((await post(firstApi,{...comment,key:randomUUID(),revision:'stale'},collaborator.cookie)).status,409)
 assert.equal((await post(firstApi,{...comment,key:randomUUID(),outcome:'question',milestoneId:otherMilestone.id},collaborator.cookie)).status,400)
 assert.equal((await request(firstApi,sponsor.cookie,{method:'POST',headers:{origin:'https://other.example.test','content-type':'application/json'},body:JSON.stringify(comment)})).status,403)

 // The lead can see the question, then revise the same dated publication after new work is approved.
 await approvedTime('10:00','11:00')
 await login(lead.cookie)
 await page.setViewportSize({width:1440,height:1000})
 await page.goto(h.origin+staffPath)
 await expect(page.getByText(question,{exact:true})).toBeVisible()
 await expect(page.getByText(comment.message,{exact:true})).toBeVisible()
 await expect(page.getByRole('heading',{name:'Budget burn at publication'})).toHaveCount(0)
 await page.getByRole('link',{name:'Revise this week'}).click()
 await expect(publish.getByLabel('Delivered work')).toHaveValue(content.delivered)
 await publish.getByLabel('Remaining work').fill('Handoff on October 20 after signoff')
 await publish.getByLabel('Forecast for Design handoff').fill('2026-10-20')
 await publish.getByRole('button',{name:'Publish revision'}).click()
 await expect(page.getByRole('status').filter({hasText:'Saved.'})).toBeVisible()
 const [second, unchanged] = await reportList()
 assert.deepEqual(unchanged,first)
 assert.equal(second.version,2)
 assert.equal(second.reportDate,first.reportDate)
 const secondApi = detailPath(second.id)
 assert.deepEqual((await read(secondApi)).replies,[])
 assert.equal((await read(secondApi)).forecasts[0].forecastDate,'2026-10-20')
 assert.equal((await read(firstApi)).forecasts[0].forecastDate,'2026-10-18')
 assert.equal((await read(firstApi)).remaining,content.remaining)
 assert.equal((await read(firstApi)).replies.find(r=>r.id===savedQuestion.id).message,question)
 await cmd('client:publish-status',{...scope(project),...content,id:first.id,revision:first.revision},lead.cookie,409)

 grant = await share('yes','no')
 const burnOnly = await read(firstApi)
 assert.equal(burnOnly.burn.hourlyValueMinor,15000)
 assert.deepEqual(burnOnly.balances,[])
 grant = await share('yes','yes')
 const [sharedFirst,sharedSecond] = await Promise.all([read(firstApi),read(secondApi)])
 assert.equal(sharedSecond.burn.hourlyValueMinor,30000)
 assert.equal(sharedFirst.burn.approvedSeconds,3600)
 assert.equal(sharedSecond.burn.approvedSeconds,7200)
 assert.equal(sharedFirst.balances[0].remaining,75000)
 assert.equal(sharedSecond.balances[0].remaining,60000)
 for (const document of [sharedFirst,sharedSecond]) {
  const wire = JSON.stringify(document)
  for (const secret of ['Private source notes','Private staff name','"costMinor"','"billMinor"',privateTime.id])
   assert(!wire.includes(secret),`Client document excludes ${secret}`)
  assert.doesNotMatch(wire,/[:,]764321[,}]/)
 }
 assert.equal((await read(secondApi,collaborator.cookie)).burn,null)
 assert.deepEqual((await read(secondApi,collaborator.cookie)).balances,[])

 await login(sponsor.cookie)
 await page.goto(h.origin+portalPath)
 const reports = page.locator('#weekly-status')
 await reports.getByRole('link',{name:/Version 2/}).click()
 await expect(page.getByText('Handoff on October 20 after signoff',{exact:true})).toBeVisible()
 await expect(page.getByText(/Approved hourly work value \$300\.00/)).toBeVisible()
 await expect(page.getByText(/Remaining \$600\.00/)).toBeVisible()
 await page.getByRole('link',{name:/All reports for Shelf design/}).click()
 await reports.getByRole('link',{name:/Version 1/}).click()
 await expect(page.getByText(question,{exact:true})).toBeVisible()
 await expect(page.getByText(content.remaining,{exact:true})).toBeVisible()
 assert.doesNotMatch(await page.locator('main').innerText(),/Private source notes|Private staff name|7,643\.21/)
 const beforeRetainer = await cmd('client:publish-status',{...scope(project),...content,reportDate:'2026-10-01'},lead.cookie)
 assert.deepEqual((await read(detailPath(beforeRetainer.id))).balances,[],'A prorated period does not cover dates before the agreement starts')
 grant = await share('no','no')
 await page.reload()
 await expect(page.getByRole('heading',{name:'Budget burn at publication'})).toHaveCount(0)
 await expect(page.getByRole('heading',{name:'Retainer balances at publication'})).toHaveCount(0)
 assert.equal((await read(firstApi)).burn,null)
 assert.deepEqual((await read(secondApi)).balances,[])

 const otherPath = `/api/gauge/client-projects/${other.id}`
 assert.deepEqual((await read(otherPath,otherClient.cookie)).statusReports.map(r=>r.id),[separate.id])
 for (const path of [detailPath(separate.id,otherPath),firstApi.replace('/api/gauge/', '/app/')]) {
  const cookie = path.startsWith('/api/') ? sponsor.cookie : otherClient.cookie
  assert.equal((await request(path,cookie)).status,403)
 }
 assert.equal((await request(detailPath(separate.id),sponsor.cookie)).status,404)
 assert.equal((await post(detailPath(separate.id,otherPath),ack,sponsor.cookie)).status,403)
 assert.equal((await request(firstApi)).status,401)
 assert.equal((await request(`/api/gauge/history/time/${privateTime.id}`,sponsor.cookie)).status,403)
 const denied = await page.goto(h.origin+detailPath(separate.id,`/app/client-projects/${other.id}`))
 assert.equal(denied.status(),403)
 await expect(page.getByText('Ridge confidential launch',{exact:true})).toHaveCount(0)
 await cmd('client:revoke-project',{...grant,reason:'End sponsor access'})
 assert.equal((await request(firstApi,sponsor.cookie)).status,403)
 assert.equal((await post(firstApi,ack,sponsor.cookie)).status,403,'Revoked access refuses even an exact replay')
 await cmd('grant',{operatorId:sponsor.id,personId:(await person('New finance person')).id,role:'finance',enabled:true})
 const replay = await post('/api/gauge/command',{
  ...ack,action:'client:reply-status',milestoneId:null,message:null,engagementId:project.id,id:first.id,
 },sponsor.cookie)
 assert.equal(replay.status,403,'A later native grant cannot replay a client response through the staff command endpoint')

 // Reassignment stops the original invitation and scopes publications to their original client.
 const otherProject = (await h.state()).data.engagements.find(row=>row.id===other.id)
 const reassigned = await cmd('save:engagements',{...otherProject.value,id:other.id,revision:otherProject.revision,clientId:client.id})
 assert.equal((await request(detailPath(separate.id,otherPath),otherClient.cookie)).status,403)
 await invite(other,'weekly-collaborator','collaborator')
 assert.deepEqual((await read(otherPath,collaborator.cookie)).statusReports,[])
 assert.equal((await request(detailPath(separate.id,otherPath),collaborator.cookie)).status,404)
 const newClientReport = await cmd('client:publish-status',{...scope(reassigned),...content},owner)
 assert.equal((await read(detailPath(newClientReport.id,otherPath),collaborator.cookie)).version,1)
 console.log('PASS CLIENT-002 weekly client status reports: native publication and revision, client milestone question and API replies, immutable versions and scoped finance sharing')
} finally {
 await browser?.close()
 await h.dispose()
}
