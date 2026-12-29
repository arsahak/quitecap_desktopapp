import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import electronPath from 'electron'
import { _electron } from 'playwright-core'

const root = path.join(import.meta.dirname, '..', '..')

/** A microphone with a steady 440 Hz tone and a camera whose left half is magenta and right half cyan. */
function fakeDevices() {
  navigator.mediaDevices.enumerateDevices = async () => [
    { kind: 'audioinput', deviceId: 'mic-1', label: 'MacBook Pro Microphone' },
    { kind: 'audioinput', deviceId: 'mic-2', label: 'USB Audio Device' },
    { kind: 'videoinput', deviceId: 'cam-1', label: 'FaceTime HD Camera' },
  ]
  navigator.mediaDevices.getUserMedia = async ({ audio, video }) => {
    const tracks = []
    if (audio) {
      const ac = new AudioContext()
      const osc = ac.createOscillator()
      const gain = ac.createGain()
      const out = ac.createMediaStreamDestination()
      osc.frequency.value = 440
      gain.gain.value = 0.3
      osc.connect(gain).connect(out)
      osc.start()
      tracks.push(...out.stream.getTracks())
    }
    if (video) {
      const c = document.createElement('canvas')
      c.width = 1280
      c.height = 720
      const x = c.getContext('2d')
      const paint = () => {
        x.fillStyle = '#ff00ff'
        x.fillRect(0, 0, 640, 720)
        x.fillStyle = '#00ffff'
        x.fillRect(640, 0, 640, 720)
      }
      paint()
      setInterval(paint, 33)
      tracks.push(...c.captureStream(30).getTracks())
    }
    return new MediaStream(tracks)
  }
}

/** Starts the real app with its own data folder, a test pattern instead of the screen, and fake devices. */
export async function launch({ dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-e2e-')), devices = true, env = {} } = {}) {
  fs.mkdirSync(path.join(dir, 'Downloads'), { recursive: true })
  fs.mkdirSync(path.join(dir, 'userData'), { recursive: true })
  const app = await _electron.launch({
    executablePath: electronPath,
    args: [root],
    colorScheme: null, // otherwise Playwright forces the light theme on every page
    env: { ...process.env, SR_TEST_DIR: dir, ...env },
  })
  if (devices) await app.context().addInitScript(fakeDevices)
  const page = async (name) => {
    for (let i = 0; i < 100; i++) {
      const found = app.windows().find((w) => w.url().includes(`/${name}.html`))
      if (found) return found
      await new Promise((r) => setTimeout(r, 100))
    }
    throw new Error(`Window ${name} did not open`)
  }
  const main = await page('index')
  const errors = []
  main.on('pageerror', (e) => errors.push(e))
  main.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  await main.getByRole('button', { name: 'Video', exact: true }).waitFor()
  /** The area overlay, deaf to the real mouse so that moving it cannot disturb a test. */
  const overlay = async () => {
    const win = await page('overlay')
    await win.locator('#hint').waitFor()
    await app.evaluate(({ BrowserWindow }) => {
      for (const w of BrowserWindow.getAllWindows()) if (w.webContents.getURL().includes('/overlay.html')) w.setIgnoreMouseEvents(true)
    })
    return win
  }
  /** Opens a page from the menu. */
  const open = (name) => main.getByRole('button', { name, exact: true }).click()
  const invoke = (channel, ...args) => main.evaluate(([c, a]) => window.api.invoke(c, ...a), [channel, args])
  const saved = (d = path.join(dir, 'Downloads', 'Quitecap')) => (fs.existsSync(d) ? fs.readdirSync(d).map((f) => path.join(d, f)) : [])
  const until = async (fn, ms = 20000, what = 'condition') => {
    const end = Date.now() + ms
    for (;;) {
      const v = await fn()
      if (v) return v
      if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`)
      await new Promise((r) => setTimeout(r, 100))
    }
  }
  const state = async (name, ms) => until(async () => (await invoke('app:state')).state === name, ms, `state ${name}`)
  return { app, dir, main, page, overlay, open, invoke, saved, until, state, errors }
}
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
