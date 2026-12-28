// Draws the app and tray icons. Run with: npm run icons
import { app, BrowserWindow } from 'electron'
import fs from 'node:fs'
import path from 'node:path'

const root = path.join(import.meta.dirname, '..')
const APP = (s) => `
  const g = ctx.createLinearGradient(0, 0, 0, ${s}); g.addColorStop(0, '#2b303b'); g.addColorStop(1, '#14161b')
  ctx.fillStyle = g; ctx.beginPath(); ctx.roundRect(${s * 0.09}, ${s * 0.09}, ${s * 0.82}, ${s * 0.82}, ${s * 0.185}); ctx.fill()
  ctx.strokeStyle = '#f2f3f5'; ctx.lineWidth = ${s * 0.035}; ctx.lineCap = 'round'; ctx.lineJoin = 'round'
  for (const [cx, cy, dx, dy] of [[.27,.27,1,1],[.73,.27,-1,1],[.27,.73,1,-1],[.73,.73,-1,-1]]) {
    ctx.beginPath(); ctx.moveTo((cx + dx * .1) * ${s}, cy * ${s}); ctx.lineTo(cx * ${s}, cy * ${s}); ctx.lineTo(cx * ${s}, (cy + dy * .1) * ${s}); ctx.stroke() }
  ctx.fillStyle = '#e5484d'; ctx.beginPath(); ctx.arc(${s / 2}, ${s / 2}, ${s * 0.135}, 0, 7); ctx.fill()`
const TRAY = (s, color, dot) => `
  ctx.strokeStyle = '${color}'; ctx.lineWidth = ${s * 0.09}
  ctx.beginPath(); ctx.arc(${s / 2}, ${s / 2}, ${s * 0.38}, 0, 7); ctx.stroke()
  ctx.fillStyle = '${dot}'; ctx.beginPath(); ctx.arc(${s / 2}, ${s / 2}, ${s * 0.19}, 0, 7); ctx.fill()`
const jobs = [
  ['build/icon.png', 1024, APP(1024)],
  ['electron/assets/trayTemplate.png', 18, TRAY(18, '#000', '#000')],
  ['electron/assets/trayTemplate@2x.png', 36, TRAY(36, '#000', '#000')],
  ['electron/assets/tray.png', 16, TRAY(16, '#fff', '#e5484d')],
  ['electron/assets/tray@2x.png', 32, TRAY(32, '#fff', '#e5484d')],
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
