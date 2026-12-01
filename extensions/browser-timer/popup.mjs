import { issueLink } from './issue.mjs'

const status = document.querySelector('#status')
const configure = document.querySelector('#configure')
const connection = document.querySelector('#connection')
const timer = document.querySelector('#timer')
const {project, task} = timer.elements
const start = timer.querySelector('button')
const issueLabel = document.querySelector('#issue')
const timePage = document.querySelector('#time-page')
const disconnect = document.querySelector('#disconnect')
const prefix = '/api/gauge/v1/browser-timer'
const setup = new URLSearchParams(location.search).has('setup')
let settings
let issue
let selectedProject
let tasks = []
let loading = 0

function address(value) {
 const url = URL.parse(value)
 if (!url) throw Error('Enter the Gauge web address.')
 const local = ['localhost','127.0.0.1','[::1]'].includes(url.hostname)
 if (!(url.protocol === 'https:' || (local && url.protocol === 'http:')) ||
     url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
  throw Error('Enter the Gauge web address, using HTTPS or a local loopback address.')
 }
 return {origin:url.origin, permission:`${url.protocol}//${url.hostname}/*`}
}

async function send(config, path = '', body) {
 const response = await fetch(config.origin + prefix + path, {
  method: body === undefined ? 'GET' : 'POST',
  headers: {authorization:`Bearer ${config.credential}`, ...(body === undefined ? {} : {'content-type':'application/json'})},
  body: body === undefined ? undefined : JSON.stringify(body),
  credentials:'omit', redirect:'error', cache:'no-store', referrerPolicy:'no-referrer',
 })
 const data = await response.json().catch(() => null)
 if (!response.ok) {
  const message = response.status === 401 ? 'Gauge refused this credential. Disconnect and connect with a current credential.' : data?.error
  throw Object.assign(Error(message || 'Gauge refused the request.'), {status:response.status})
 }
 if (data === null) throw Error('Gauge returned an unreadable response.')
 return data
}

function setOptions(select, placeholder, rows) {
 select.replaceChildren(new Option(placeholder, ''), ...rows.map(row => new Option(row.name, row.id)))
 select.disabled = rows.length === 0
}

function showError(error) {
 status.textContent = error instanceof TypeError ? 'Could not reach your Gauge address. Check the connection and try again.' : error.message
}

async function showTimer() {
 disconnect.hidden = false
 timer.hidden = true
 timePage.hidden = true
 const [tab] = await chrome.tabs.query({active:true, currentWindow:true})
 issue = issueLink(tab?.url)
 if (!issue || !settings.issueHosts.includes(issue.host)) {
  status.textContent = 'Open a Jira, Linear, GitHub or Asana issue on a site permitted by your Gauge owner, then reopen this popup.'
  return
 }
 status.textContent = 'Loading projects…'
 const {projects} = await send(settings, '/options', {issueUrl:issue.url})
 setOptions(project, 'Choose a project', projects)
 setOptions(task, 'Choose a task', [])
 start.disabled = true
 issueLabel.textContent = issue.url
 timer.hidden = false
 status.textContent = projects.length ? '' : 'There are no assigned projects available to this credential.'
}

connection.addEventListener('submit', async event => {
 event.preventDefault()
 const button = connection.querySelector('button')
 button.disabled = true
 try {
  const config = {...address(connection.elements.address.value.trim()), credential:connection.elements.credential.value.trim()}
  if (!config.credential.startsWith('gauge_app_')) throw Error('Use the browser timer credential issued in Gauge.')
  if (!await chrome.permissions.request({origins:[config.permission]})) throw Error('Allow access to your Gauge address to connect.')
  try {
   const {issueHosts} = await send(config)
   if (!Array.isArray(issueHosts) || !issueHosts.length) throw Error('This address did not return a browser timer configuration.')
   const connected = {...config, issueHosts}
   await chrome.storage.local.set({settings:connected})
   settings = connected
  } catch (error) {
   await chrome.permissions.remove({origins:[config.permission]})
   throw error
  }
  connection.reset()
  showSetup()
 } catch (error) { showError(error) }
 finally { button.disabled = false }
})

project.addEventListener('change', async () => {
 const request = ++loading
 selectedProject = undefined
 start.disabled = true
 setOptions(task, 'Choose a task', [])
 status.textContent = ''
 if (!project.value) return
 try {
  status.textContent = 'Loading tasks…'
  const result = await send(settings, '/options', {issueUrl:issue.url, engagementId:project.value})
  if (request !== loading) return
  selectedProject = result.project
  tasks = result.tasks
  setOptions(task, 'Choose a task', tasks)
  status.textContent = tasks.length ? '' : 'This project has no tasks.'
 } catch (error) { if (request === loading) showError(error) }
})

task.addEventListener('change', () => { start.disabled = !selectedProject || !task.value })

timer.addEventListener('submit', async event => {
 event.preventDefault()
 const selectedTask = tasks.find(row => row.id === task.value)
 if (start.disabled || !selectedProject || !selectedTask) return
 start.disabled = project.disabled = task.disabled = disconnect.disabled = true
 const payload = {
  issueUrl:issue.url, engagementId:selectedProject.id, projectRevision:selectedProject.revision,
  taskId:selectedTask.id, taskRevision:selectedTask.revision,
 }
 const signature = JSON.stringify(payload)
 let started = false
 try {
  const {pendingStart} = await chrome.storage.local.get('pendingStart')
  const key = pendingStart?.signature === signature ? pendingStart.key : crypto.randomUUID()
  await chrome.storage.local.set({pendingStart:{signature,key}})
  status.textContent = 'Starting timer…'
  await send(settings, '/start', {...payload,key})
  started = true
  await chrome.storage.local.remove('pendingStart')
  status.textContent = 'Timer started. Stop it on the Time page in Gauge.'
  timePage.href = settings.origin + '/app/time'
  timePage.hidden = false
  timer.hidden = true
 } catch (error) {
  if (error.status >= 400 && error.status < 500) await chrome.storage.local.remove('pendingStart')
  showError(error)
 } finally {
  disconnect.disabled = false
  if (!started) start.disabled = project.disabled = task.disabled = false
 }
})

disconnect.addEventListener('click', async () => {
 try {
  const {permission} = settings
  await chrome.storage.local.remove(['settings','pendingStart'])
  await chrome.permissions.remove({origins:[permission]})
  location.reload()
 } catch (error) { showError(error) }
})

function showSetup() {
 connection.hidden = Boolean(settings)
 disconnect.hidden = !settings
 status.textContent = settings ? 'Connected. Open a permitted issue and click Gauge Timer in your browser toolbar.' : ''
}

async function open() {
 const saved = await chrome.storage.local.get('settings')
 settings = saved.settings
 if (setup) showSetup()
 else if (settings) await showTimer()
 else configure.hidden = false
}

open().catch(showError)
