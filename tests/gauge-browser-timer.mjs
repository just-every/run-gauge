import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {chromium, expect} from '@playwright/test'
import {unzipSync} from 'fflate'
import {harness} from './gauge-harness.mjs'

const issueHost = 'gauge-jira.example.invalid'
const issueUrl = `https://${issueHost}/browse/GAUGE-124`
const unrelatedUrl = `https://${issueHost}/projects/GAUGE`
const outsideUrl = 'https://other-jira.example.invalid/browse/GAUGE-124'
const api = '/api/gauge/v1/browser-timer'

async function addSession(context, origin, cookie) {
 await context.addCookies(cookie.split('; ').map(part => {
  const i = part.indexOf('=')
  return {name:part.slice(0,i),value:part.slice(i+1),url:origin}
 }))
}

async function openPopup(browser, page, id) {
 await page.bringToFront()
 const {targetInfos} = await browser.send('Target.getTargets',{filter:[{type:'tab'},{exclude:true}]})
 const tab = targetInfos.find(info => info.url === page.url())
 await browser.send('Extensions.triggerAction',{id,targetId:tab.targetId})
 let popup
 await expect.poll(async () => {
  popup = (await browser.send('Target.getTargets')).targetInfos.find(info => info.url === `chrome-extension://${id}/popup.html`)
  return Boolean(popup)
 }).toBe(true)
 // Chromium exposes the toolbar popup as a DevTools target outside Playwright's tab list.
 const {sessionId} = await browser.send('Target.attachToTarget',{targetId:popup.targetId,flatten:false})
 let messageId = 0
 return {
  close: () => browser.send('Target.closeTarget',{targetId:popup.targetId}),
  async evaluate(fn, arg) {
   const id = ++messageId
   let receive
   const answer = new Promise(resolve => {
    receive = event => {
     if (event.sessionId !== sessionId) return
     const message = JSON.parse(event.message)
     if (message.id === id) resolve(message.result)
    }
    browser.on('Target.receivedMessageFromTarget',receive)
   })
   const timeout = new AbortController()
   try {
    const expression = `(async () => {
     if (document.readyState === 'loading') {
      await new Promise(resolve => document.addEventListener('DOMContentLoaded',resolve,{once:true}))
     }
     return (${fn})(${JSON.stringify(arg)})
    })()`
    await browser.send('Target.sendMessageToTarget',{sessionId,message:JSON.stringify({
     id,method:'Runtime.evaluate',params:{expression,awaitPromise:true,returnByValue:true,userGesture:true},
    })})
    const result = await Promise.race([answer,delay(5000,null,{signal:timeout.signal})])
    assert(result && !result.exceptionDetails,'Popup interaction completed')
    return result.result.value
   } finally {
    timeout.abort()
    browser.off('Target.receivedMessageFromTarget',receive)
   }
  },
 }
}

const h = await harness({databaseBinding:false})
const directory = await mkdtemp(join(tmpdir(),'gauge-browser-timer-'))
let context
try {
 const worker = await h.invite('timer-worker')
 const person = await h.cmd('save:people',{name:'Timer worker',timezone:'America/New_York'})
 await h.cmd('grant',{operatorId:worker.id,personId:person.id,role:'staff',enabled:true})
 const client = await h.cmd('save:clients',{name:'Timer client'})
 const otherClient = await h.cmd('save:clients',{name:'Other client'})
 const otherPerson = await h.cmd('save:people',{name:'Other client’s worker',timezone:'America/Chicago'})
 const projectInput = {clientId:client.id,leadId:person.id,members:[person.id],scope:'Issue delivery',timezone:'America/Chicago'}
 const project = await h.cmd('save:engagements',{...projectInput,name:'Issue roll-out'})
 const outsideProject = await h.cmd('save:engagements',{...projectInput,name:'Outside the credential'})
 const otherProject = await h.cmd('save:engagements',{...projectInput,clientId:otherClient.id,leadId:otherPerson.id,members:[otherPerson.id],name:'Other client’s project'})
 const task = await h.cmd('save:tasks',{engagementId:project.id,name:'Review fixture issue',remainingSeconds:3600,billable:false})
 const otherTask = await h.cmd('save:tasks',{engagementId:otherProject.id,name:'Outside task',remainingSeconds:3600})
 const downloadPath = '/api/gauge/browser-timer.zip'
 assert.equal((await h.request(downloadPath)).status,401)
 const download = await h.request(downloadPath,worker.cookie)
 assert.equal(download.status,200)
 assert.match(download.headers.get('content-disposition'),/attachment.*gauge-browser-timer\.zip/)
 const files = unzipSync(new Uint8Array(await download.arrayBuffer()))
 const extension = join(directory,'gauge-browser-timer')
 await mkdir(extension)
 for (const name of ['manifest.json','popup.html','popup.css','popup.mjs','issue.mjs']) {
  await writeFile(join(extension,name),files['gauge-browser-timer/'+name])
 }
 const manifest = JSON.parse(await readFile(join(extension,'manifest.json'),'utf8'))
 assert.deepEqual(manifest.permissions,['activeTab','storage'])
 assert(!manifest.host_permissions && !manifest.content_scripts)

 const profile = join(directory,'profile')
 const launch = () => chromium.launchPersistentContext(profile,{
  channel:'chromium',headless:true,ignoreHTTPSErrors:true,ignoreDefaultArgs:['--disable-extensions'],
  args:['--enable-unsafe-extension-debugging','--ignore-certificate-errors',`--load-extension=${extension}`,`--disable-extensions-except=${extension}`],
 })
 context = await launch()
 let browser = await context.browser().newBrowserCDPSession()
 const {id} = (await browser.send('Extensions.getExtensions')).extensions.find(item => item.path === extension)
 await context.close()

 // Pre-approve only the Worker host in the disposable Chrome profile. The headless
 // browser cannot interact with Chrome's optional host permission prompt.
 const permission = 'https://127.0.0.1/*'
 const preferenceFile = join(profile,'Default','Preferences')
 const preferences = JSON.parse(await readFile(preferenceFile,'utf8'))
 const chromeSettings = preferences.extensions.settings[id]
 for (const field of ['active_permissions','granted_permissions']) chromeSettings[field].explicit_host.push(permission)
 await writeFile(preferenceFile,JSON.stringify(preferences))
 context = await launch()
 browser = await context.browser().newBrowserCDPSession()
 await context.route('https://**.example.invalid/**',route => route.fulfill({
  contentType:'text/html',body:'<!doctype html><h1>Fixture Jira issue</h1><p>Private issue body</p>',
 }))

 await addSession(context,h.origin,h.owner)
 const page = context.pages()[0]
 await page.goto(h.origin+'/app/access')
 const form = page.locator('form:has(input[value="appkey:create"])')
 await form.getByLabel('App label').fill('Fixture browser timer')
 await form.getByLabel('Staff operator').selectOption(worker.id)
 await form.getByText('Issue roll-out',{exact:true}).click()
 await form.getByLabel('App permissions').selectOption('timer:start')
 await form.getByLabel('Permitted issue hosts (browser timer only)').fill([issueHost,'github.com','linear.app','app.asana.com'].join('\n'))
 await form.getByRole('button',{name:'Create app credential'}).click()
 const credential = await page.locator('[name=createdKey]').inputValue()
 const credentialRow = page.getByRole('row').filter({hasText:'Fixture browser timer'}).filter({hasText:'Issue hosts'})
 const credentialId = await credentialRow.getAttribute('id')
 assert(credentialId)

 const request = (path='',body,token=credential,origin) => h.request(api+path,'',{
  ...(body ? {method:'POST',body:JSON.stringify(body)} : {}),
  headers:{authorization:`Bearer ${token}`,'content-type':'application/json',...(origin?{origin}:{})},
 })
 const input = {key:randomUUID(),issueUrl,engagementId:project.id,projectRevision:project.revision,taskId:task.id,taskRevision:task.revision}
 const legacy = await h.cmd('appkey:create',{label:'Draft writer',operatorId:worker.id,scope:'projects:read time:write',engagementIds:[project.id],expiryDays:1})
 assert.equal((await request('/start',input,legacy.token)).status,403)
 assert.equal((await request('/start',input,credential,'https://unrelated.example.invalid')).status,403)
 for (const url of [unrelatedUrl,outsideUrl,`http://${issueHost}/browse/GAUGE-124`,`https://${issueHost}.example.invalid/browse/GAUGE-124`]) {
  assert.equal((await request('/options',{issueUrl:url})).status,403)
  assert.equal((await request('/start',{...input,issueUrl:url})).status,403)
 }
 for (const url of ['https://github.com/example/repo/issues/124','https://linear.app/example/issue/EX-124/title','https://app.asana.com/1/12/project/34/task/124']) {
  assert.equal((await request('/options',{issueUrl:url})).status,200)
 }
 assert.equal((await request('/options',{issueUrl,engagementId:outsideProject.id})).status,403)
 assert.equal((await request('/options',{issueUrl,engagementId:otherProject.id})).status,403)
 const mismatchedTask = await request('/start',{...input,taskId:otherTask.id,taskRevision:otherTask.revision})
 const missingTask = await request('/start',{...input,taskId:randomUUID(),taskRevision:otherTask.revision})
 assert.equal(mismatchedTask.status,404)
 assert.equal(missingTask.status,404)
 assert.deepEqual(await mismatchedTask.json(),await missingTask.json())
 assert.equal((await request('/start',{...input,projectRevision:'stale'})).status,409)
 assert.equal((await request('/start',{...input,taskRevision:'stale'})).status,409)
 for (const [path,method] of [['projects','GET'],['time','GET'],['time','POST']]) {
  const response = await h.request('/api/gauge/v1/'+path,'',{method,headers:{authorization:`Bearer ${credential}`}})
  assert.equal(response.status,403)
 }

 await context.clearCookies()
 await addSession(context,h.origin,worker.cookie)
 await page.goto(issueUrl+'?discard=private-query#fragment')
 const unconfigured = await openPopup(browser,page,id)
 await expect.poll(() => unconfigured.evaluate(() => !document.querySelector('#configure').hidden)).toBe(true)
 const setupOpened = context.waitForEvent('page')
 // Opening the options tab dismisses the toolbar popup.
 await unconfigured.evaluate(() => { setTimeout(() => document.querySelector('#configure').click(), 100) })
 const setup = await setupOpened
 await expect(setup.getByRole('button',{name:'Connect to Gauge'})).toBeVisible()
 await setup.getByLabel('Gauge address').fill(h.origin)
 await setup.evaluate(value => { document.querySelector('[name=credential]').value = value },credential)
 await setup.getByRole('button',{name:'Connect to Gauge'}).click()
 await expect(setup.getByRole('status')).toHaveText(/Connected\. Open a permitted issue/)
 await setup.close()

 const popup = await openPopup(browser,page,id)
 const status = () => popup.evaluate(() => document.querySelector('#status').textContent)
 const origins = await popup.evaluate(async () => (await chrome.permissions.getAll()).origins)
 assert.deepEqual(origins,[permission])
 await expect.poll(() => popup.evaluate(() => !document.querySelector('#timer').hidden)).toBe(true)
 assert.deepEqual(await popup.evaluate(() => [...document.querySelector('select[name=project]').options].map(option => option.text)),['Choose a project','Issue roll-out'])
 assert.equal(await popup.evaluate(() => document.querySelector('#issue').textContent),issueUrl)
 await popup.evaluate(id => {
  const select = document.querySelector('select[name=project]')
  select.value = id
  select.dispatchEvent(new Event('change'))
 },project.id)
 await expect.poll(() => popup.evaluate(() => [...document.querySelector('select[name=task]').options].map(option => option.text))).toEqual(['Choose a task','Review fixture issue'])
 await popup.evaluate(id => {
  const select = document.querySelector('select[name=task]')
  select.value = id
  select.dispatchEvent(new Event('change'))
  document.querySelector('#timer button').click()
 },task.id)
 await expect.poll(status).toMatch(/^Timer started/)
 assert.equal(await popup.evaluate(() => document.querySelector('#time-page').href),h.origin+'/app/time')
 await popup.close()

 const running = (await h.state(worker.cookie)).data.time
 assert.equal(running.length,1)
 assert.equal(running[0].value.end,null)
 assert.equal((await request('/start',input)).status,409,'Existing native timer prevents another start')
 await page.goto(h.origin+'/app/time')
 await expect(page.getByRole('link',{name:'Download the Chrome and Edge timer extension'})).toHaveAttribute('href',downloadPath)
 const entry = page.getByRole('row').filter({hasText:'Review fixture issue'}).filter({hasText:'Timer running'})
 await expect(entry.getByRole('link',{name:/Linked issue/})).toHaveAttribute('href',issueUrl)
 await delay(1100)
 const timerCard = page.locator('[data-timer-recovery]').filter({hasText:'Review fixture issue'})
 await timerCard.getByRole('button',{name:'Stop timer now',exact:true}).click()
 await expect(page.getByRole('row').filter({hasText:'Review fixture issue'}).getByRole('button',{name:'Submit exact revision'})).toHaveCount(1)
 const [saved,...duplicates] = (await h.state(worker.cookie)).data.time
 assert.equal(duplicates.length,0)
 assert.equal(saved.id,running[0].id)
 assert.equal(saved.value.durationSeconds,Math.round((saved.value.end-saved.value.start)/1000))
 assert(saved.value.durationSeconds>0)
 assert.equal(saved.value.status,'draft')
 assert.equal(saved.value.taskId,task.id)
 assert.equal(saved.value.engagementId,project.id)
 assert.equal(saved.value.personId,person.id)
 assert.equal(saved.value.billable,false)
 assert.equal(saved.value.timezone,'America/New_York')
 assert.deepEqual(saved.value.source,{kind:'browser-timer',issueUrl})
 const {entries} = await (await h.request('/api/gauge/audit?kind=time&recordId='+saved.id,h.owner)).json()
 const starting = entries.find(row => row.action === 'timer:start')
 const keyPrefix = 'app:'+credentialId+':'
 assert(starting.requestKey.startsWith(keyPrefix))
 const replay = {...input,key:starting.requestKey.slice(keyPrefix.length)}
 const replayed = await request('/start',replay)
 assert.equal(replayed.status,200)
 assert.deepEqual(await replayed.json(),{id:saved.id,revision:running[0].revision,saved:true})
 assert.equal((await request('/start',{...replay,issueUrl:`https://${issueHost}/browse/GAUGE-125`})).status,409)

 const uses = async () => (await (await h.request('/api/gauge/audit?kind=appKeys&recordId='+credentialId,h.owner)).json()).entries.length
 const before = await uses()
 for (const url of [unrelatedUrl,outsideUrl]) {
  await page.goto(url)
  const refused = await openPopup(browser,page,id)
  await expect.poll(() => refused.evaluate(() => document.querySelector('#status').textContent)).toMatch(/Open a Jira, Linear, GitHub or Asana issue/)
  assert(await refused.evaluate(() => document.querySelector('#timer').hidden))
  await refused.close()
 }
 assert.equal(await uses(),before,'Unrelated pages send no app request')

 await context.clearCookies()
 await addSession(context,h.origin,h.owner)
 await page.goto(h.origin+'/app/access')
 await page.locator(`tr[id="${credentialId}"]`).getByRole('button',{name:'Revoke app credential'}).click()
 await expect(page.locator(`tr[id="${credentialId}"]`)).toContainText('revoked')
 await page.goto(issueUrl)
 const revoked = await openPopup(browser,page,id)
 await expect.poll(() => revoked.evaluate(() => document.querySelector('#status').textContent)).toMatch(/Gauge refused this credential/)
 await revoked.close()
 assert.equal((await request('/start',replay)).status,401)
 assert.equal((await h.state(worker.cookie)).data.time.length,1)
 console.log('PASS MOBILE-004 downloaded Chromium popup, issue and project consent, one native task-linked interval, unrelated and revoked refusals')
} finally {
 await context?.close()
 await h.dispose()
 await rm(directory,{recursive:true,force:true})
}
