import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chromium, expect } from '@playwright/test'
import { harness } from './gauge-harness.mjs'

const timezone = 'America/New_York'
const h = await harness({ currency:'USD', timezone, now:'2026-10-31T23:58:30.375-04:00' })
const { cmd, post, request, state } = h
let browser
try {
 const worker = await cmd('save:people',{name:'Avery Designer',timezone})
 const colleague = await cmd('save:people',{name:'Morgan Designer',timezone})
 const staff = await h.invite('recovery-worker'), other = await h.invite('recovery-colleague')
 for (const [user,person] of [[staff,worker],[other,colleague]]) {
  await cmd('grant',{operatorId:user.id,personId:person.id,role:'staff',enabled:true})
 }
 const client = await cmd('save:clients',{name:'Cascade Studio'})
 const project = await cmd('save:engagements',{name:'Autumn identity',clientId:client.id,leadId:colleague.id,members:[worker.id,colleague.id],scope:'Brand delivery',timezone})
 const task = await cmd('save:tasks',{engagementId:project.id,name:'Creative delivery',assigneeId:worker.id,remainingSeconds:7200})
 const timeUrl = `${h.origin}/app/time`, commandPath = '/api/gauge/command'
 const rows = async () => (await state(staff.cookie)).data.time
 const startInput = {personId:worker.id,engagementId:project.id,taskId:task.id,service:'Design',timezone,notes:'Final design pass',billable:true}
 browser = await chromium.launch({headless:true,args:['--use-mock-keychain','--password-store=basic']})
 const open = async (cookie, options) => {
  const context = await browser.newContext({ignoreHTTPSErrors:true,...options})
  await context.addCookies(cookie.split('; ').map(part=>{
   const at=part.indexOf('=')
   return {name:part.slice(0,at),value:part.slice(at+1),url:h.origin}
  }))
  return {context,page:await context.newPage()}
 }
 // Sign in through native auth again so the phone has its own session.
 assert.equal((await post('/auth/magic-link',{email:'recovery-worker@example.test'})).status,202)
 const link = new URL(h.mails.at(-1).text.match(/https:\/\/\S+\/auth\/confirm\?token=\S+/)[0])
 const login = await post('/auth/confirm',{token:link.searchParams.get('token')})
 assert.equal(login.status,303)
 const phoneCookie = login.headers.getSetCookie().map(line=>line.split(';')[0]).join('; ')
 assert(phoneCookie && phoneCookie!==staff.cookie,'Desktop and phone have independent native sessions')
 const {page:desktop} = await open(staff.cookie,{viewport:{width:1440,height:900}})
 const {page:mobile,context:phone} = await open(phoneCookie,{viewport:{width:390,height:844},isMobile:true,hasTouch:true,timezoneId:'America/Los_Angeles'})

 await desktop.goto(timeUrl)
 const startForm = desktop.locator('form').filter({has:desktop.locator('[name=action][value="timer:start"]')})
 await startForm.getByLabel('Engagement').selectOption(project.id)
 await startForm.getByLabel('Task').selectOption(task.id)
 await startForm.getByLabel('Service',{exact:true}).fill(startInput.service)
 await startForm.getByLabel('Work notes').fill(startInput.notes)
 await startForm.getByRole('button',{name:'Save',exact:true}).click()
 await expect(desktop.getByRole('heading',{name:'Running timer',exact:true})).toBeVisible()
 const [timer] = await rows()
 assert.equal(timer.value.start,Date.parse('2026-11-01T03:58:30.375Z'))

 await mobile.goto(timeUrl)
 const recovery = mobile.locator('[data-timer-recovery]')
 await expect(recovery.getByText('Started 2026-10-31 23:58:30 (America/New_York).')).toBeVisible()
 assert(await mobile.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Recovery fits a mobile viewport')
 await h.setNow('2026-11-01T03:15:40-05:00')
 await mobile.reload()
 await expect(recovery.getByRole('heading',{name:'Review overnight timer'})).toBeVisible()
 await expect(recovery.getByRole('button',{name:'Stop timer now'})).toHaveCount(0)
 const denied = {action:'timer:recover',key:randomUUID(),id:timer.id,revision:timer.revision,mode:'discard'}
 assert.equal((await post(commandPath,denied)).status,401)
 assert.equal((await post(commandPath,denied,other.cookie)).status,403)
 assert(!(await (await request('/app/time',other.cookie)).text()).includes('Review overnight timer'))
 await cmd('timer:stop',{id:timer.id,revision:timer.revision},staff.cookie,409)
 await cmd('timer:recover',{id:timer.id,revision:timer.revision,mode:'keep',end:'2026-11-01T09:00:00Z'},staff.cookie,400)
 await cmd('timer:recover',{id:timer.id,revision:timer.revision,mode:'split',end:'2026-11-01T04:00:00Z'},staff.cookie,400)

 const mode = recovery.getByLabel('How to record the time')
 const stop = recovery.getByLabel('Actual stop date and time')
 const offset = recovery.getByLabel('UTC offset for a repeated clock hour (optional)')
 const confirm = recovery.getByRole('button',{name:'Confirm and save draft time'})
 const status = recovery.locator('[data-timer-status]')
 await mode.selectOption('split')
 await stop.fill('2026-11-01T01:15:19')
 await confirm.click()
 await expect(status).toContainText('clock time occurs twice')
 await offset.fill('-05:00')

 await phone.setOffline(true)
 await confirm.click()
 await expect(status).toContainText('Stop time held in this tab')
 assert.equal((await rows())[0].value.end,null,'Offline confirmation leaves the durable timer running')
 await phone.setOffline(false)
 await mobile.reload()
 await expect(mode).toHaveValue('split')
 await expect(stop).toHaveValue('2026-11-01T01:15:19')
 await expect(offset).toHaveValue('-05:00')
 assert.equal((await rows())[0].value.end,null,'Reconnecting does not confirm on the worker’s behalf')

 const intercepted = []
 const loseFirstReply = async route => {
  const received = await route.fetch()
  intercepted.push({status:received.status(),receipt:await received.json()})
  if (intercepted.length===1) await route.abort('failed')
  else await route.fulfill({response:received})
 }
 await mobile.route(`**${commandPath}`,loseFirstReply)
 await confirm.click()
 await expect(status).toContainText('confirm again')
 await confirm.click()
 await expect(mobile.getByText('Saved.',{exact:true})).toBeVisible()
 assert.equal(intercepted.length,2)
 assert(intercepted.every(r=>r.status===200),'Both the original confirmation and its same-key retry succeed')
 assert.deepEqual(intercepted[1].receipt,intercepted[0].receipt)
 await mobile.unroute(`**${commandPath}`,loseFirstReply)

 const saved = (await rows()).sort((a,b)=>a.value.start-b.value.start)
 assert.equal(saved.length,2)
 assert.equal(saved[0].id,timer.id)
 assert.deepEqual(saved.map(({value:v})=>[new Date(v.start).toISOString(),new Date(v.end).toISOString(),v.workDate,v.durationSeconds,v.status]),[
  ['2026-11-01T03:58:30.375Z','2026-11-01T04:00:00.000Z','2026-10-31',90,'draft'],
  ['2026-11-01T04:00:00.000Z','2026-11-01T06:15:19.000Z','2026-11-01',8119,'draft'],
 ])
 assert(saved.every(({value:v})=>v.personId===worker.id&&v.engagementId===project.id&&v.taskId===task.id&&v.notes===startInput.notes&&v.billable&&!v.economics))
 const history = await (await request(`/api/gauge/history/time/${timer.id}`,staff.cookie)).json()
 assert.equal(history.history.filter(r=>r.action==='timer:recover').length,1)
 await cmd('timer:recover',{id:timer.id,revision:timer.revision,mode:'keep',end:'2026-11-01T06:15:19Z'},staff.cookie,409)
 await desktop.reload()
 await expect(desktop.locator('[data-timer-recovery]')).toHaveCount(0)

 // Editing notes preserves the subsecond start and the actual occurrence of the repeated hour.
 for (const entry of saved) {
  await mobile.goto(`${timeUrl}?edit=${entry.id}`)
  const edit = mobile.locator('form.g-form')
   .filter({has:mobile.locator('[name=action][value="time:save"]')})
   .filter({has:mobile.locator(`[name=id][value="${entry.id}"]`)})
  await edit.getByLabel('Work notes').fill('Reviewed design notes')
  await edit.getByRole('button',{name:'Save',exact:true}).click()
  await expect(mobile.getByText('Saved.',{exact:true})).toBeVisible()
  const corrected = (await rows()).find(r=>r.id===entry.id).value
  assert.deepEqual(
   [corrected.start,corrected.end,corrected.durationSeconds,corrected.notes],
   [entry.value.start,entry.value.end,entry.value.durationSeconds,'Reviewed design notes'],
  )
 }

 // Keep a different overnight timer as one actual interval and discard another.
 await h.setNow('2026-11-01T23:50:00-05:00')
 const kept = await cmd('timer:start',startInput,staff.cookie)
 await h.setNow('2026-11-02T08:00:00-05:00')
 const keep = {action:'timer:recover',key:randomUUID(),id:kept.id,revision:kept.revision,mode:'keep',end:'2026-11-02T00:10:03-05:00'}
 const twins = await Promise.all([post(commandPath,keep,staff.cookie),post(commandPath,keep,phoneCookie)])
 assert(twins.every(r=>r.status===200),'Concurrent sessions share the same confirmation receipt')
 assert.deepEqual(await twins[0].json(),await twins[1].json())
 const whole = (await rows()).find(r=>r.id===kept.id).value
 assert.deepEqual([whole.start,whole.end,whole.workDate,whole.durationSeconds,whole.status],[Date.parse('2026-11-01T23:50:00-05:00'),Date.parse(keep.end),'2026-11-01',1203,'draft'])

 const discarded = await cmd('timer:start',startInput,staff.cookie)
 await h.setNow('2026-11-03T08:00:00-05:00')
 await mobile.goto(timeUrl)
 const discardPanel = mobile.locator('[data-timer-recovery]')
 await discardPanel.getByText('Discard this timer',{exact:true}).click()
 const confirmDiscard = discardPanel.getByRole('button',{name:'Confirm discard'})
 await phone.setOffline(true)
 await confirmDiscard.click()
 await expect(status).toContainText('Discard choice held in this tab')
 await phone.setOffline(false)
 await mobile.reload()
 await expect(confirmDiscard).toBeVisible()
 assert((await rows()).some(r=>r.id===discarded.id&&r.value.end===null),'Reconnection leaves the discard decision to the worker')
 intercepted.length=0
 await mobile.route(`**${commandPath}`,loseFirstReply)
 await confirmDiscard.click()
 await expect(status).toContainText('Confirm discard again')
 await confirmDiscard.click()
 await expect(mobile.getByText('Saved.',{exact:true})).toBeVisible()
 assert.deepEqual(intercepted,Array.from({length:2},()=>({status:200,receipt:{id:discarded.id,revision:null,saved:true}})))
 await mobile.unroute(`**${commandPath}`,loseFirstReply)
 assert.deepEqual((await rows()).map(r=>r.id).sort(),[...saved.map(r=>r.id),kept.id].sort())
 const replacement = await cmd('timer:start',startInput,staff.cookie)
 assert.notEqual(replacement.id,discarded.id,'Discard releases the per-worker running timer slot')
 console.log('PASS TIME-006 desktop and mobile timer recovery, exact drafts and same-key retries')
} finally {
 await browser?.close()
 await h.dispose()
}
