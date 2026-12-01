import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, net, powerMonitor, safeStorage, shell, Tray } from 'electron'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DesktopTimer } from './client.mjs'

const panelUrl = new URL('./panel.html', import.meta.url)
const mac = process.platform === 'darwin'
let timer, tray, window, busy = false, status = ''

function openPanel() {
 if (window) {
  window.show()
  window.focus()
  return
 }
 window = new BrowserWindow({
  title: 'Gauge Timer', width: 480, height: 680, minWidth: 380, minHeight: 460,
  show: false, autoHideMenuBar: true, backgroundColor: '#f5f7f4',
  webPreferences: { preload: fileURLToPath(new URL('./preload.cjs', import.meta.url)), sandbox: true, contextIsolation: true },
 })
 window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
 window.webContents.on('will-navigate', event => event.preventDefault())
 window.once('ready-to-show', () => window?.show())
 window.once('closed', () => { window = undefined })
 void window.loadFile(fileURLToPath(panelUrl))
}

function render() {
 const view = timer.view()
 const label = view.queued ? 'Stop awaiting sync' : view.idle ? 'Idle time to review' : view.timer ? 'Timer running' : 'Timer ready'
 tray.setToolTip(`Gauge · ${label}`)
 if (mac) tray.setTitle(view.queued ? 'Pending' : view.idle ? 'Review' : view.timer ? 'Running' : '')
 const shortcutMenu = view.shortcuts.map(shortcut => ({
  label: `${shortcut.projectName} / ${shortcut.taskName} · ${shortcut.service}`,
  click: () => void run(() => timer.start(shortcut), true),
 }))
 tray.setContextMenu(Menu.buildFromTemplate([
  { label, enabled: false },
  { label: view.queued ? 'Review queued stop…' : view.timer ? 'Review and stop timer…' : view.origin ? 'Start timer…' : 'Connect to Gauge…', click: openPanel },
  ...(shortcutMenu.length ? [{label: 'Start shortcut', submenu: shortcutMenu, enabled: !busy && !view.timer && !view.queued}] : []),
  { label: 'Sync with Gauge', enabled: !busy && !!view.origin, click: () => void run(() => timer.sync({retry:true}), true) },
  { label: 'Open Gauge Time', enabled: !!view.origin, click: () => void shell.openExternal(view.origin + '/app/time') },
  { type: 'separator' },
  { role: 'quit', label: 'Quit Gauge Timer' },
 ]))
 window?.webContents.send('gauge:state', { ...view, status, busy })
}

async function run(action, revealError = false) {
 if (busy) return { error: 'A Gauge request is in progress.' }
 busy = true
 status = ''
 try {
  return { value: await action() }
 } catch (error) {
  status = error.message
  if (revealError) openPanel()
  return { error: status }
 } finally {
  busy = false
  render()
 }
}

function checkIdle(seconds = powerMonitor.getSystemIdleTime()) {
 try {
  if (!timer.detectIdle(seconds)) return
 } catch (error) {
  if (status === error.message) return
  status = error.message
 }
 render()
 openPanel()
}

function startApp() {
 const statePath = join(app.getPath('userData'), 'timer.encrypted')
 const encrypted = () => {
  if (!safeStorage.isEncryptionAvailable() || (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')) {
   throw new Error('Unlock your system credential store before saving the Gauge connection.')
  }
 }
 const save = state => {
  encrypted()
  const staged = statePath + '.new'
  writeFileSync(staged, safeStorage.encryptString(JSON.stringify(state)), {mode:0o600})
  renameSync(staged, statePath)
 }
 let state
 try {
  const stored = readFileSync(statePath)
  encrypted()
  state = JSON.parse(safeStorage.decryptString(stored))
 } catch (error) {
  if (error.code !== 'ENOENT') {
   dialog.showErrorBox('Gauge Timer', 'Gauge could not open its saved timer data. Unlock the system credential store and reopen Gauge Timer.')
   app.quit()
   return
  }
 }
 timer = new DesktopTimer({ state, save, fetch: (url, options) => net.fetch(url, options) })
 const icon = nativeImage.createFromPath(fileURLToPath(new URL(mac ? './timerTemplate.png' : './timer.png', import.meta.url)))
 if (mac) icon.setTemplateImage(true)
 tray = new Tray(icon)
 if (!mac) tray.on('click', () => tray.popUpContextMenu())
 render()
 if (!state?.connection || state.pending || state.idle) openPanel()
 void run(() => timer.sync())
 setInterval(() => { if (!busy) void run(() => timer.sync()) }, 45000)
 setInterval(checkIdle, 15000)
 let suspendedAt
 powerMonitor.on('suspend', () => { suspendedAt = Date.now() })
 powerMonitor.on('resume', () => {
  const slept = suspendedAt ? Math.floor((Date.now() - suspendedAt) / 1000) : 0
  checkIdle(Math.max(slept, powerMonitor.getSystemIdleTime()))
  if (!busy) void run(() => timer.sync())
  suspendedAt = undefined
 })
}

const handlers = {
 state: () => ({ value: { ...timer.view(), status, busy } }),
 connect: (origin, credential) => run(() => timer.connect(origin, credential)),
 projects: () => run(() => timer.projects()),
 tasks: project => run(() => timer.tasks(project)),
 start: selection => run(() => timer.start(selection)),
 stop: confirmation => run(() => timer.stop(confirmation)),
 sync: () => run(() => timer.sync({ retry: true })),
 dismiss: () => run(() => timer.dismissStop()),
 saveShortcut: selection => run(() => timer.saveShortcut(selection)),
 removeShortcut: id => run(() => timer.removeShortcut(id)),
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
 for (const [action, handler] of Object.entries(handlers)) {
  ipcMain.handle(`gauge:${action}`, (event, ...args) => {
   if (event.sender !== window?.webContents || event.senderFrame?.url !== panelUrl.href || event.senderFrame.parent) {
    return { error: 'Only the Gauge Timer window can use this action.' }
   }
   return handler(...args)
  })
 }
 app.on('window-all-closed', () => {})
 app.on('second-instance', openPanel)
 app.on('activate', openPanel)
 void app.whenReady().then(() => {
  if (mac) app.dock.hide()
  return startApp()
 })
}
