// Draws the app and tray icons. Run with: npm run icons
import { app, BrowserWindow } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { ring, tail } from '../src/logo-shapes.js'

const root = path.join(import.meta.dirname, '..')
// The Q, as wide as `w` in the middle of a square of `s`, with these colours for its ring and its tail.
const Q = (s, w, colors) => `
  ctx.translate(${(s - w) / 2}, ${(s - (w * 615) / 728) / 2}); ctx.scale(${w / 728}, ${w / 728}); ctx.translate(-50, -69)
  for (const [d, line, stops] of ${JSON.stringify([[ring, [150, 620, 640, 180], colors.ring], [tail, [400, 400, 700, 690], colors.tail]])}) {
    const g = ctx.createLinearGradient(...line); stops.forEach((c, i) => g.addColorStop(i / (stops.length - 1), c))
    ctx.fillStyle = g; ctx.fill(new Path2D(d)) }`
const APP = (s) => `
  const ground = ctx.createLinearGradient(0, ${s * 0.09}, 0, ${s * 0.91}); ground.addColorStop(0, '#ffffff'); ground.addColorStop(1, '#e8effd')
  ctx.fillStyle = ground; ctx.beginPath(); ctx.roundRect(${s * 0.09}, ${s * 0.09}, ${s * 0.82}, ${s * 0.82}, ${s * 0.185}); ctx.fill()
  ${Q(s, s * 0.58, { ring: ['#4a80f5', '#2f60e2', '#1d45bd'], tail: ['#2a58d6', '#4a80f5'] })}`
// macOS paints its own colour over this one; on Windows the blue has to stand out from a light and from a dark taskbar.
const MENU_BAR = (s) => Q(s, s * 0.94, { ring: ['#000', '#000'], tail: ['#000', '#000'] })
const TRAY = (s) => Q(s, s, { ring: ['#5c8df8', '#3f74f0'], tail: ['#3f74f0', '#5c8df8'] })
const jobs = [
  ['build/icon.png', 1024, APP(1024)],
  ['electron/assets/trayTemplate.png', 18, MENU_BAR(18)],
  ['electron/assets/trayTemplate@2x.png', 36, MENU_BAR(36)],
  ['electron/assets/tray.png', 16, TRAY(16)],
  ['electron/assets/tray@2x.png', 32, TRAY(32)],
]
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false })
  await win.loadURL('data:text/html,<body></body>')
  for (const [file, size, code] of jobs) {
    const url = await win.webContents.executeJavaScript(
      `(() => { const c = document.createElement('canvas'); c.width = c.height = ${size}; const ctx = c.getContext('2d'); ${code}; return c.toDataURL() })()`)
    const out = path.join(root, file)
    fs.mkdirSync(path.dirname(out), { recursive: true })
    fs.writeFileSync(out, Buffer.from(url.split(',')[1], 'base64'))
  }
  app.exit(0)
})
