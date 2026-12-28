import { createEngineWindow } from './windows.js'

/** Talks to the hidden capture page. Calls run with a user gesture because getDisplayMedia needs one. */
export class Engine {
  constructor() {
    this.win = null
    this.nextCapture = null
    this.onGone = null
  }
  async ready() {
    if (!this.win || this.win.isDestroyed()) {
      this.win = await createEngineWindow()
      this.win.webContents.on('render-process-gone', () => {
        this.win?.destroy()
        this.win = null
        this.onGone?.()
      })
    }
    return this.win
  }
  isSender(sender) {
    return Boolean(this.win && !this.win.isDestroyed() && this.win.webContents === sender)
  }
  async call(method, config, capture = null) {
    const win = await this.ready()
    this.nextCapture = capture
    const result = await win.webContents.executeJavaScript(`window.engine.call(${JSON.stringify(method)}, ${JSON.stringify(config ?? null)})`, true)
    if (result?.error) throw new Error(result.error)
    return result?.value
  }
}
