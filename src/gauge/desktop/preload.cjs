const { contextBridge, ipcRenderer } = require('electron')

const timer = {}
for (const action of ['state', 'connect', 'projects', 'tasks', 'start', 'stop', 'sync', 'dismiss', 'saveShortcut', 'removeShortcut']) {
 timer[action] = (...args) => ipcRenderer.invoke(`gauge:${action}`, ...args)
}
timer.onState = callback => ipcRenderer.on('gauge:state', (_event, state) => callback(state))
contextBridge.exposeInMainWorld('gaugeTimer', timer)
