const byId = id => document.getElementById(id)
const api = window.gaugeTimer
const connect = byId('connect')
const start = byId('start')
const customStop = byId('custom-stop')
const projectSelect = start.elements.project
const taskSelect = start.elements.task
const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' })
let view, projects = [], tasks = [], listed = '', settingsOpen = false, message = ''

function render(state = view) {
 if (state.timer?.id !== view?.timer?.id || state.timer?.revision !== view?.timer?.revision) customStop.reset()
 view = state
 const { origin, timer, queued, idle, status, busy, shortcuts } = view
 byId('company').textContent = origin ?? ''
 byId('status').textContent = message || status
 byId('connection').hidden = !!origin && !settingsOpen
 byId('work').hidden = !origin || !!timer || !!queued || settingsOpen
 byId('running').hidden = !timer || !!queued
 byId('pending').hidden = !queued
 byId('tools').hidden = !origin
 byId('settings').disabled = !!queued
 byId('settings').setAttribute('aria-expanded', String(settingsOpen))
 byId('trim-idle').hidden = !idle
 if (timer) {
  const work = [timer.projectName, timer.taskName].filter(Boolean).join(' / ')
  byId('started').textContent = `${work} · Started ${dateTime.format(timer.start)}.`
  byId('running-title').textContent = idle ? 'Review idle time' : 'Timer running'
  byId('idle').textContent = idle ? `This device was idle from about ${dateTime.format(idle.since)}. Confirm which time to save.` : ''
 }
 if (queued) {
  byId('pending-end').textContent = `Confirmed end ${dateTime.format(queued.end)}.`
  byId('pending-status').textContent = queued.error ?? 'Gauge Timer will sync this stop when the connection returns.'
 }
 byId('start-timer').disabled = byId('save-shortcut').disabled = busy || !taskSelect.value
 for (const id of ['stop-now', 'trim-idle', 'retry', 'sync']) byId(id).disabled = busy
 const list = byId('shortcuts').querySelector('ul')
 list.replaceChildren(...shortcuts.map(shortcut => {
  const item = document.createElement('li')
  const remove = document.createElement('button')
  remove.type = 'button'
  remove.textContent = 'Remove'
  remove.setAttribute('aria-label', `Remove ${shortcut.projectName} / ${shortcut.taskName}`)
  remove.addEventListener('click', () => void invoke('removeShortcut', shortcut.id))
  item.append(`${shortcut.projectName} / ${shortcut.taskName} · ${shortcut.service}`, remove)
  return item
 }))
 byId('shortcuts').hidden = shortcuts.length === 0
 if (!byId('work').hidden && listed !== origin && !busy) {
  listed = origin
  void loadProjects()
 }
}

async function invoke(action, ...args) {
 message = ''
 const result = await api[action](...args)
 message = result.error ?? ''
 byId('status').textContent = message || view?.status || ''
 return result
}

async function loadProjects() {
 const { value } = await invoke('projects')
 if (!value) return
 projects = value
 projectSelect.replaceChildren(new Option('Choose a project', ''), ...projects.map(project => new Option(project.name, project.id)))
 tasks = []
 taskSelect.replaceChildren(new Option('Choose a project first', ''))
 if (!projects.length) byId('status').textContent = 'No assigned projects are available for this desktop credential.'
 render()
}

projectSelect.addEventListener('change', async () => {
 const selected = projectSelect.value
 tasks = []
 taskSelect.replaceChildren(new Option('Choose a task', ''))
 render()
 if (!selected) return
 const { value } = await invoke('tasks', selected)
 if (!value || selected !== projectSelect.value) return
 tasks = value
 taskSelect.append(...tasks.map(task => new Option(task.name, task.id)))
})

taskSelect.addEventListener('change', () => {
 const project = projects.find(project => project.id === projectSelect.value)
 const task = tasks.find(task => task.id === taskSelect.value)
 start.elements.billable.disabled = !project?.billable || !task?.billable
 start.elements.billable.checked = !start.elements.billable.disabled
 render()
})

function selection() {
 const project = projects.find(project => project.id === projectSelect.value)
 const task = tasks.find(task => task.id === taskSelect.value)
 if (!project || !task || !start.reportValidity()) return
 return {
  engagementId: project.id, projectName: project.name, taskId: task.id, taskName: task.name,
  timezone: project.timezone, service: start.elements.service.value, billable: start.elements.billable.checked,
 }
}

connect.addEventListener('submit', async event => {
 event.preventDefault()
 settingsOpen = true
 const { error } = await invoke('connect', connect.elements.origin.value, connect.elements.credential.value)
 if (error) return
 connect.reset()
 start.reset()
 projects = []
 tasks = []
 projectSelect.replaceChildren()
 taskSelect.replaceChildren()
 listed = ''
 settingsOpen = false
 render()
})
start.addEventListener('submit', event => {
 event.preventDefault()
 const task = selection()
 if (task) void invoke('start', task)
})
byId('save-shortcut').addEventListener('click', async () => {
 const task = selection()
 if (task && !(await invoke('saveShortcut', task)).error) {
  byId('status').textContent = 'Shortcut saved in the tray menu.'
 }
})

function stop(end, decision) {
 const { id, revision } = view.timer
 return invoke('stop', { id, revision, end, decision })
}

byId('stop-now').addEventListener('click', () => void stop(Date.now() + view.offset, view.idle ? 'keep-idle' : 'stop'))
byId('trim-idle').addEventListener('click', () => void stop(view.idle.since, 'trim-idle'))
customStop.addEventListener('submit', event => {
 event.preventDefault()
 const end = Date.parse(event.currentTarget.elements.end.value)
 void stop(end, 'choose-end')
})
byId('retry').addEventListener('click', () => void invoke('sync'))
byId('dismiss').addEventListener('click', () => {
 if (window.confirm('Remove this stop from the device queue? Any stop already saved in Gauge stays saved.')) void invoke('dismiss')
})
byId('sync').addEventListener('click', async () => {
 if (!(await invoke('sync')).error && !byId('work').hidden) await loadProjects()
})
byId('settings').addEventListener('click', () => {
 settingsOpen = !settingsOpen
 connect.elements.origin.value = view.origin
 connect.elements.credential.value = ''
 render()
})
api.onState(render)
void api.state().then(({value}) => { if (!view) render(value) })
