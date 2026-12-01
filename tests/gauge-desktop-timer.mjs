import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { harness } from './gauge-harness.mjs'

const h = await harness()
try {
 const { cmd, request } = h
 const staff = await h.invite('desktop-worker')
 const timezone = 'Australia/Brisbane'
 const person = await cmd('save:people', {name:'Desktop worker',timezone})
 await cmd('grant', {operatorId:staff.id,personId:person.id,role:'staff',enabled:true})
 const client = await cmd('save:clients', {name:'Desktop client'})
 const project = await cmd('save:engagements', {name:'Desktop project',clientId:client.id,leadId:person.id,members:[person.id],scope:'Desktop timer journey',timezone})
 const task = await cmd('save:tasks', {engagementId:project.id,name:'Desktop task',remainingSeconds:0})
 const issue = (scope,label) => cmd('appkey:create',{label,operatorId:staff.id,expiryDays:30,engagementIds:[project.id],scope})
 const desktopScope = 'projects:read timer:read timer:write'
 const desktop = await issue(desktopScope,'macOS timer')
 const secondDevice = await issue(desktopScope,'Windows timer')
 const draft = await issue('projects:read time:read time:write','Existing drafts')
 const app = (credential,input,path='/api/gauge/v1/timer') => request(path,'',{
  ...(input?{method:'POST',body:JSON.stringify(input)}:{}),
  headers:{authorization:`Bearer ${credential.token}`,'content-type':'application/json'},
 })
 const ok = async response => {
  assert.equal(response.status,200,await response.clone().text())
  return response.json()
 }
 const accessPage = await request('/app/access',h.owner)
 assert.match(await accessPage.text(),/Desktop timer on assigned projects/)
 assert.equal((await app(draft)).status,403)
 assert.equal((await app(desktop,undefined,'/api/gauge/v1/time')).status,403)
 assert.deepEqual((await ok(await app(desktop,undefined,`/api/gauge/v1/projects/${project.id}/tasks`))).tasks.map(row=>row.id),[task.id])
 assert.equal((await ok(await app(desktop))).timer,null)

 const start = {action:'timer:start',key:randomUUID(),engagementId:project.id,taskId:task.id,service:'Delivery',timezone,notes:'Started from desktop',billable:false}
 assert.equal((await app(draft,start)).status,403)
 const started = await ok(await app(desktop,start))
 const {timer} = await ok(await app(secondDevice))
 assert.equal(timer.id,started.id)
 assert.equal(timer.revision,started.revision)
 assert.equal(timer.projectId,project.id)
 assert.equal(timer.taskId,task.id)
 const web = await request('/app/time',staff.cookie)
 assert.equal(web.status,200)
 const html = await web.text()
 assert.match(html,/Started from desktop/)
 assert.match(html,/Timer running/)
 await cmd('timer:start',{...start,key:randomUUID(),personId:person.id},staff.cookie,409)
 assert.equal((await app(secondDevice,{...start,key:randomUUID()})).status,409)

 const stop = {action:'timer:stop',key:randomUUID(),id:timer.id,revision:timer.revision,confirmed:true,decision:'trim-idle',end:timer.start+1000}
 assert.equal((await app(desktop,{...stop,confirmed:false})).status,400)
 assert.equal((await app(desktop,{...stop,revision:randomUUID()})).status,409)
 await delay(1500)
 const saved = await ok(await app(desktop,stop))
 assert.deepEqual(await ok(await app(desktop,stop)),saved)
 assert.equal((await app(desktop,{...stop,end:stop.end+500})).status,409)
 assert.equal((await app(secondDevice,stop)).status,409)
 assert.equal((await ok(await app(secondDevice))).timer,null)
 const time = (await h.state(staff.cookie)).data.time
 assert.equal(time.length,1)
 assert.equal(time[0].id,started.id)
 assert.equal(time[0].revision,saved.revision)
 assert.equal(time[0].value.start,timer.start)
 assert.equal(time[0].value.end,stop.end)
 assert.equal(time[0].value.durationSeconds,1)
 assert.equal(time[0].value.status,'draft')
 assert.equal(time[0].value.timerStopDecision,'trim-idle')
 await cmd('appkey:revoke',{id:desktop.id})
 assert.equal((await app(desktop,stop)).status,401)
 console.log('PASS MOBILE-003 scoped timer routes share web state and replay one exact corrected draft')
} finally {
 await h.dispose()
}
