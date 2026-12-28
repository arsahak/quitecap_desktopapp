import { BrowserWindow } from 'electron'
import path from 'node:path'

/** Stand-in for a screen: four solid corners, a flash with a beep every second, and a steady tone. */
export async function createTestWindow() {
  const win = new BrowserWindow({
    width: 1280, height: 720, useContentSize: true, show: true, x: 0, y: 0, frame: false, focusable: false,
    webPreferences: { backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required' },
  })
  await win.loadFile(path.join(import.meta.dirname, 'pattern.html'))
  win.webContents.setAudioMuted(true) // the capture still hears it, the speakers do not
  return win
}
