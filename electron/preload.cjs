const { contextBridge, ipcRenderer } = require('electron')

const INVOKE = /^(app|settings|perms|sources|shot|rec|library|overlay|bubble|engine|update):[a-zA-Z]+$/
const EVENTS = ['state', 'progress', 'library', 'notice', 'open-item', 'settings', 'screens', 'update']

contextBridge.exposeInMainWorld('api', {
  platform: process.platform,
  invoke(channel, ...args) {
    if (!INVOKE.test(channel)) throw new Error(`Unknown channel ${channel}`)
    return ipcRenderer.invoke(channel, ...args)
  },
  on(event, handler) {
    if (!EVENTS.includes(event)) throw new Error(`Unknown event ${event}`)
    const listener = (_e, data) => handler(data)
    ipcRenderer.on(event, listener)
    return () => ipcRenderer.removeListener(event, listener)
  },
})
