import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chromium } from '@playwright/test'
import { harness } from './gauge-harness.mjs'

const zone='America/New_York'
const h=await harness({currency:'USD',timezone:zone,now:'2026-12-01T17:00:00Z'})
let browser
try {
 const {cmd,request,state,owner}=h
 const worker=await cmd('save:people',{name:'Sam Reyes',timezone:zone})
 const lead=await cmd('save:people',{name:'Owen Park',timezone:zone})
 const staff=await h.invite('calendar-worker'),peer=await h.invite('calendar-peer'),manager=await h.invite('calendar-lead')
 for(const [user,person,role] of [[staff,worker,'staff'],[peer,worker,'staff'],[manager,lead,'lead']]){
  await cmd('grant',{operatorId:user.id,personId:person.id,role,enabled:true})
 }
 const projects=[]
 for(const name of ['Pacific Trail','Capitol Grain']){
  const client=await cmd('save:clients',{name})
  const project=await cmd('save:engagements',{name:`${name} checkout`,clientId:client.id,leadId:lead.id,members:[worker.id],scope:'Checkout design',timezone:zone})
  const task=await cmd('save:tasks',{engagementId:project.id,name:'Checkout review',assigneeId:worker.id,remainingSeconds:7200})
  projects.push({project,task})
 }
 const [{project,task},{task:otherTask}]=projects

 const filename='private-workweek.ics',title='Checkout sync with Pacific Trail and Capitol Grain'
 const unusedTitle='Unused <b>private hold</b>'
 const dismissedTitle='Canceled work planning'
 const file=[
  'BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Gauge//Synthetic calendar test//EN',
  'BEGIN:VEVENT','UID:ambiguous@example.test','DTSTART:20261006T013000Z','DTEND:20261006T030000Z',
  'SUMMARY:Checkout sync with Pacific Trail and','  Capitol Grain','DESCRIPTION:Private calendar description',
  'BEGIN:VALARM','SUMMARY:Alarm text','END:VALARM','END:VEVENT',
  'BEGIN:VEVENT','UID:unused@example.test','DTSTART;X-NOTE="sample;TZID=UTC";TZID="America/New_York":20261005T130000','DURATION:+PT42M10S',`SUMMARY:${unusedTitle}`,'END:VEVENT',
  'BEGIN:VEVENT','UID:dismissed@example.test','DTSTART:20261005T190000Z','DURATION:PT30M',`SUMMARY:${dismissedTitle}`,'END:VEVENT',
  'BEGIN:VEVENT','UID:all-day@example.test','DTSTART;VALUE=DATE:20261006','DTEND;VALUE=DATE:20261007','SUMMARY:All-day event','END:VEVENT',
  'BEGIN:VEVENT','UID:repeating@example.test','DTSTART:20261007T160000Z','DTEND:20261007T170000Z','RRULE:FREQ=WEEKLY','SUMMARY:Recurring event','END:VEVENT',
  'BEGIN:VEVENT','UID:fold@example.test','DTSTART;TZID=America/New_York:20261101T011500','DTEND;TZID=America/New_York:20261101T014500','SUMMARY:Ambiguous DST event','END:VEVENT',
  'BEGIN:VEVENT','UID:conflict@example.test','DTSTART:20261005T150000Z','DURATION:PT30M','SUMMARY:Event with a conflicting copy','END:VEVENT',
  'BEGIN:VEVENT','UID:conflict@example.test','DTSTART:20261005T150000Z','DURATION:PT30M','STATUS:CANCELLED','END:VEVENT',
  'END:VCALENDAR','',
 ].join('\r\n')

 browser=await chromium.launch({headless:true,args:['--use-mock-keychain','--password-store=basic']})
 const context=await browser.newContext({ignoreHTTPSErrors:true}),page=await context.newPage()
 await context.addCookies(staff.cookie.split('; ').map(part=>{const i=part.indexOf('=');return {name:part.slice(0,i),value:part.slice(i+1),url:h.origin}}))
 await page.goto(`${h.origin}/app/time?sheetFrom=2026-10-05`)
 const inbox=page.locator('#calendar-evidence')
 await inbox.getByLabel('Calendar file (.ics)').setInputFiles({name:filename,mimeType:'text/calendar',buffer:Buffer.from(file)})
 await inbox.getByRole('button',{name:'Add to inbox'}).click()
 assert.equal(await inbox.getByRole('heading',{name:filename}).count(),1)
 assert.equal(await inbox.getByText(title,{exact:true}).count(),1)
 assert.equal(await inbox.getByText('Multiple possible engagements: Pacific Trail checkout, Capitol Grain checkout.').count(),1)
 assert.equal(await inbox.getByText('Skipped 5 calendar events',{exact:false}).count(),1)
 assert.equal(await inbox.getByText('Event with a conflicting copy',{exact:true}).count(),0)
 assert.equal(await inbox.getByText(unusedTitle,{exact:true}).count(),1,'Calendar markup remains literal text')
 assert.equal(await inbox.locator('b').count(),0)
 assert(!(await inbox.innerText()).includes('Private calendar description'))
 assert.equal((await state(staff.cookie)).data.time.length,0,'Upload creates suggestions only')
 const review=async title=>{
  await inbox.getByRole('listitem').filter({hasText:title}).getByRole('link',{name:'Review suggestion'}).click()
  return inbox.locator('form').filter({has:page.locator('[name=action][value="calendarEvidence:confirm"]')})
 }
 const fields=async form=>Object.fromEntries(await Promise.all(['id','revision','suggestionId','suggestedStart','workTimezone'].map(async name=>[name,await form.locator(`[name=${name}]`).inputValue()])))
 const form=await review(title), evidence=await fields(form)
 for(const name of ['engagementId','taskId','billable'])assert.equal(await form.locator(`[name=${name}]`).inputValue(),'')
 assert.equal(await form.getByLabel('Actual duration (seconds)').inputValue(),'5400')
 const confirm={...evidence,engagementId:project.id,taskId:task.id,service:'Design',actualDurationSeconds:2705,billable:false}
 for(const cookie of [owner,manager.cookie,peer.cookie]){
  const response=await request(`/app/time?sheetPerson=${worker.id}&calendarSuggestion=${evidence.suggestionId}`,cookie)
  assert.equal(response.status,200)
  const html=await response.text()
  assert(!html.includes(filename)&&!html.includes(title),'Other operators never see the source even when viewing the worker')
  await cmd('calendarEvidence:confirm',confirm,cookie,cookie===owner?403:404)
 }
 await cmd('calendarEvidence:withdraw',evidence,peer.cookie,404)
 await cmd('calendarEvidence:confirm',{...confirm,billable:undefined},staff.cookie,400)
 await cmd('calendarEvidence:confirm',{...confirm,engagementId:undefined},staff.cookie,400)
 await cmd('calendarEvidence:confirm',{...confirm,actualDurationSeconds:undefined},staff.cookie,400)
 await cmd('calendarEvidence:confirm',{...confirm,taskId:otherTask.id},staff.cookie,400)
 await cmd('calendarEvidence:confirm',{...confirm,workTimezone:'UTC'},staff.cookie,409)
 const lock=await cmd('time:policy',{lockThrough:'2026-10-05',reason:'Close the worker’s October 5 timesheet'})
 await cmd('calendarEvidence:confirm',confirm,staff.cookie,409)
 assert.equal((await state(staff.cookie)).data.time.length,0,'Unresolved and incomplete choices never save an entry')
 await cmd('time:policy',{...lock,lockThrough:null,reason:'Allow the worker to complete the test timesheet'})

 await form.locator('[name=engagementId]').selectOption(project.id)
 await form.locator('[name=taskId]').selectOption(task.id)
 await form.getByLabel('Service',{exact:true}).fill('Design')
 await form.getByLabel('Actual duration (seconds)').fill('2705')
 await form.locator('[name=billable]').selectOption('false')
 const [confirmation]=await Promise.all([
  page.waitForResponse(r=>r.url()===`${h.origin}/app/action`&&r.request().method()==='POST'),
  form.getByRole('button',{name:'Confirm and save draft'}).click(),
 ])
 assert.equal(confirmation.status(),303,await page.getByRole('alert').allTextContents())
 const [draft]=(await state(staff.cookie)).data.time
 assert.deepEqual(draft.value.source,{type:'calendar-evidence',sourceId:evidence.id,suggestionId:evidence.suggestionId})
 assert.equal(draft.value.start,Date.parse('2026-10-06T01:30:00Z'))
 assert.equal(draft.value.timezone,zone)
 assert.equal(draft.value.workDate,'2026-10-05','UTC events use the worker’s timesheet date')
 assert.equal(draft.value.personId,worker.id)
 assert.equal(draft.value.engagementId,project.id)
 assert.equal(draft.value.taskId,task.id)
 assert.equal(draft.value.durationSeconds,2705)
 assert.equal(draft.value.billable,false)
 assert.equal(draft.value.status,'draft')
 assert.equal(draft.value.economics,undefined)
 assert.equal(await inbox.getByText(title,{exact:true}).count(),0,'The confirmed suggestion is consumed')
 await cmd('calendarEvidence:confirm',confirm,staff.cookie,409)

 const dismissForm=await review(dismissedTitle), dismissed=await fields(dismissForm)
 await cmd('calendarEvidence:dismiss',dismissed,peer.cookie,404)
 await inbox.getByRole('listitem').filter({hasText:dismissedTitle}).getByRole('button',{name:'Dismiss suggestion'}).click()
 assert.equal(await inbox.getByText(dismissedTitle,{exact:true}).count(),0)
 assert.equal(await inbox.getByText(unusedTitle,{exact:true}).count(),1,'Dismissing affects just one suggestion')
 assert.deepEqual((await state(staff.cookie)).data.time,[draft],'Dismissing records no time')
 await cmd('calendarEvidence:dismiss',dismissed,staff.cookie,409)

 await cmd('time:save',{personId:worker.id,engagementId:project.id,taskId:task.id,service:'Design',timezone:zone,billable:false,start:'2026-10-05T17:00:00Z',end:'2026-10-05T17:10:00Z'},staff.cookie)
 const unused=await review(unusedTitle), withdrawn=await fields(unused)
 assert.equal(await unused.getByLabel('Actual duration (seconds)').inputValue(),'1930','The inbox suggests the unrecorded portion of the event')
 assert.equal(Number(withdrawn.suggestedStart),Date.parse('2026-10-05T17:10:00Z'))
 await cmd('calendarEvidence:confirm',{...confirm,...dismissed,revision:withdrawn.revision},staff.cookie,409)
 await page.setViewportSize({width:390,height:900})
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'The inbox fits the mobile viewport')
 await inbox.getByRole('button',{name:'Withdraw source'}).click()
 assert.equal(await inbox.getByRole('heading',{name:filename}).count(),0)
 assert.equal(await inbox.getByText(unusedTitle,{exact:true}).count(),0)
 await cmd('calendarEvidence:confirm',{...confirm,...withdrawn},staff.cookie,404)
 const saved=(await state(staff.cookie)).data.time.filter(t=>t.value.source?.type==='calendar-evidence')
 assert.deepEqual(saved,[draft],'Withdrawal blocks unused suggestions and keeps the confirmed draft')
 for(const path of ['/api/gauge/audit/export','/api/gauge/state','/app/time']){
  const response=await request(path,owner), body=await response.text()
  assert.equal(response.status,200)
  assert(!body.includes(filename)&&!body.includes(title)&&!body.includes(unusedTitle)&&!body.includes(dismissedTitle),'Business reads hold no calendar content')
 }
 console.log('PASS TIME-005: private calendar upload, explicit ambiguous-event confirmation, individual dismissal, unrecorded intervals and source withdrawal')
}finally{await browser?.close();await h.dispose()}
