import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { unzipSync } from 'fflate'
import { DesktopTimer } from '../src/gauge/desktop/client.mjs'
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
 const downloadPath = '/app/time/desktop-timer.zip'
 assert.equal((await request(downloadPath)).status,303)
 const download = await request(downloadPath,staff.cookie)
 assert.equal(download.status,200)
 assert.equal(download.headers.get('content-type'),'application/zip')
 const packageFiles = unzipSync(new Uint8Array(await download.arrayBuffer()))
 const file = name => packageFiles['gauge-desktop-timer/'+name]
 const manifest = JSON.parse(new TextDecoder().decode(file('package.json')))
 assert.equal(manifest.main,'main.mjs')
 assert.equal(manifest.scripts.start,'electron .')
 for (const name of ['main.mjs','client.mjs','preload.cjs','panel.html','panel.js','panel.css','timer.png','timerTemplate.png','timerTemplate@2x.png','package-lock.json','LICENSE','README.md']) {
  assert(file(name)?.length,`The desktop download includes ${name}`)
 }
 assert.equal(new TextDecoder().decode(file('LICENSE')),await readFile(new URL('../LICENSE',import.meta.url),'utf8'))
 assert.equal((await app(draft)).status,403)
 assert.equal((await app(desktop,undefined,'/api/gauge/v1/time')).status,403)
 assert.deepEqual((await ok(await app(desktop,undefined,`/api/gauge/v1/projects/${project.id}/tasks`))).tasks.map(row=>row.id),[task.id])
 assert.equal((await ok(await app(desktop))).timer,null)

 let persisted, clientClock, lostReplies, connection = 'online'
 const observedStops = []
 const transport = async (url, options) => {
  assert.equal(new URL(url).origin,h.origin)
  assert.equal(options.redirect,'manual')
  const stopping = JSON.parse(options.body ?? '{}').action === 'timer:stop'
  if (connection === 'offline') throw new Error('Disconnected')
  const send = () => request(new URL(url).pathname + new URL(url).search,'',options)
  if (stopping) {
   observedStops.push(options.body)
   if (connection === 'lost-reply') {
    const replies = await Promise.all([send(),send()])
    lostReplies = await Promise.all(replies.map(async reply => ({status:reply.status,body:await reply.json()})))
    throw new Error('Disconnected after the Worker reply')
   }
   if (connection === 'invalid-reply') {
    await ok(await send())
    return Response.json({saved:true,id:'unrelated-entry',revision:'unrelated-revision'})
   }
  }
  return send()
 }
 const restart = () => new DesktopTimer({state:persisted,save:state=>{persisted=structuredClone(state)},fetch:transport,now:()=>clientClock??Date.now()})
 let mac = restart()
 await mac.connect(h.origin,desktop.token)
 const [choice] = await mac.projects()
 assert.equal(choice.id,project.id)
 const [work] = await mac.tasks(choice.id)
 assert.equal(work.id,task.id)
 const selection = {engagementId:choice.id,projectName:choice.name,taskId:work.id,taskName:work.name,service:'Delivery',timezone:choice.timezone,billable:false}
 mac.saveShortcut(selection)
 assert.equal(mac.view().shortcuts[0].taskId,task.id)
 mac = restart()
 const start = {action:'timer:start',key:randomUUID(),...selection}
 assert.equal((await app(draft,start)).status,403)
 await mac.start(mac.view().shortcuts[0])
 const started = mac.view().timer
 const {timer} = await ok(await app(secondDevice))
 assert.equal(timer.id,started.id)
 assert.equal(timer.revision,started.revision)
 assert.equal(timer.projectId,project.id)
 assert.equal(timer.taskId,task.id)
 const web = await request('/app/time',staff.cookie)
 assert.equal(web.status,200)
 const html = await web.text()
 assert.match(html,/Desktop task/)
 assert.match(html,/Timer running/)
 assert(html.includes(downloadPath))
 await cmd('timer:start',{...start,key:randomUUID(),personId:person.id},staff.cookie,409)
 assert.equal((await app(secondDevice,{...start,key:randomUUID()})).status,409)

 const end = timer.start+1000
 const invalid = {action:'timer:stop',key:randomUUID(),id:timer.id,revision:timer.revision,confirmed:false,decision:'trim-idle',end}
 assert.equal((await app(desktop,invalid)).status,400)
 assert.equal((await app(desktop,{...invalid,confirmed:true,revision:randomUUID()})).status,409)
 await delay(1500)
 // Power monitor and the network failure are external inputs; timer state and
 // both stop attempts still go through the built Gauge Worker.
 connection = 'offline'
 clientClock = end+300000-mac.view().offset
 assert.equal(mac.detectIdle(300),true)
 assert.equal(mac.view().idle.since,end)
 mac = restart()
 assert.equal(mac.view().idle.since,end,'Restart preserves the idle time awaiting worker confirmation')
 assert.equal(observedStops.length,0,'An idle observation sends no stop')
 assert.equal((await ok(await app(secondDevice))).timer.id,timer.id)
 await mac.stop({id:timer.id,revision:timer.revision,decision:'trim-idle',end})
 assert.equal(mac.view().queued.end,end)
 assert.equal(observedStops.length,0)
 clientClock = undefined
 mac = restart()
 connection = 'lost-reply'
 await mac.sync()
 assert.equal(mac.view().queued.end,end,'A lost reply preserves the queued stop')
 assert.deepEqual(lostReplies.map(reply=>reply.status),[200,200])
 assert.deepEqual(lostReplies[0].body,lostReplies[1].body,'Concurrent deliveries share one stop receipt')
 assert.equal((await ok(await app(secondDevice))).timer,null)
 connection = 'invalid-reply'
 await mac.sync()
 assert.equal(mac.view().queued.end,end,'An unrelated acknowledgement cannot clear the queued correction')
 mac = restart()
 connection = 'online'
 await mac.sync()
 assert.equal(mac.view().queued,null)
 assert.equal(observedStops.length,3)
 assert(observedStops.every(body=>body===observedStops[0]),'Each retry sends the exact confirmed request')
 const stop = JSON.parse(observedStops[0])
 const saved = await ok(await app(desktop,stop))
 assert.equal((await app(desktop,{...stop,end:end+500})).status,409)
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

 const other = await cmd('save:engagements',{name:'Outside desktop scope',clientId:client.id,leadId:person.id,members:[person.id],scope:'Web only',timezone})
 const otherTask = await cmd('save:tasks',{engagementId:other.id,name:'Web only task',remainingSeconds:0})
 const webStarted = await cmd('timer:start',{...start,key:randomUUID(),engagementId:other.id,taskId:otherTask.id,personId:person.id},staff.cookie)
 assert.equal((await ok(await app(desktop))).timer,null)
 assert.equal((await app(desktop,{...start,key:randomUUID()})).status,409,'A hidden timer still excludes a second start')
 assert.equal((await app(desktop,{...stop,...webStarted,key:randomUUID()})).status,404,'A hidden timer cannot be stopped')
 await cmd('timer:stop',webStarted,staff.cookie)
 const sameProject = await cmd('timer:start',{...start,key:randomUUID(),personId:person.id},staff.cookie)
 await mac.sync()
 assert.equal(mac.view().timer.id,sameProject.id,'A web start appears on desktop too')
 await delay(700)
 connection = 'offline'
 await mac.stop({...sameProject,decision:'stop',end:mac.serverNow()})
 await cmd('timer:stop',sameProject,staff.cookie)
 connection = 'online'
 await mac.sync()
 assert.match(mac.view().queued.error,/conflicting timer or a changed revision/)
 assert.equal(mac.view().timer,null,'An offline stop cannot overwrite a newer web revision')

 const colleague = await h.invite('desktop-colleague')
 const colleaguePerson = await cmd('save:people',{name:'Desktop colleague',timezone})
 await cmd('grant',{operatorId:colleague.id,personId:colleaguePerson.id,role:'staff',enabled:true})
 const engagement = (await h.state()).data.engagements.find(row=>row.id===project.id)
 const sharedProject = await cmd('save:engagements',{...engagement.value,id:project.id,revision:engagement.revision,members:[person.id,colleaguePerson.id]})
 const colleagueCredential = await cmd('appkey:create',{label:'Colleague timer',operatorId:colleague.id,expiryDays:30,engagementIds:[project.id],scope:desktopScope})
 const activeTimer = await cmd('timer:start',{...start,key:randomUUID(),personId:person.id},staff.cookie)
 assert.equal((await ok(await app(colleagueCredential))).timer,null,'Project membership cannot expose another person’s timer')
 assert.equal((await app(colleagueCredential,{...stop,...activeTimer,key:randomUUID()})).status,404)
 assert.equal((await app(colleagueCredential,{...start,key:randomUUID(),personId:person.id})).status,403)
 await cmd('save:engagements',{...engagement.value,...sharedProject,members:[colleaguePerson.id]})
 assert.equal((await ok(await app(desktop))).timer,null,'Removed membership hides a previously visible timer')
 assert.deepEqual((await ok(await app(desktop,undefined,'/api/gauge/v1/projects'))).projects,[])
 assert.equal((await app(desktop,{...stop,...activeTimer,key:randomUUID()})).status,403)
 await cmd('timer:stop',activeTimer)

 const otherCompany = await harness()
 try {
  const foreign = await otherCompany.request('/api/gauge/v1/timer','',{headers:{authorization:`Bearer ${secondDevice.token}`}})
  assert.equal(foreign.status,401,'A desktop credential has no authority in another installation')
 } finally {
  await otherCompany.dispose()
 }
 await cmd('appkey:revoke',{id:desktop.id})
 assert.equal((await app(desktop,stop)).status,401)
 console.log('PASS MOBILE-003 scoped timer routes share web state and replay one exact corrected draft')
} finally {
 await h.dispose()
}
