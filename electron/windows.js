import { app, BrowserWindow, nativeTheme, screen, shell } from 'electron'
import path from 'node:path'
import { barPositionOutside } from './lib/geometry.js'

const isMac = process.platform === 'darwin'
const preload = path.join(import.meta.dirname, 'preload.cjs')
// Only while developing: an installed app shows nothing but its own pages.
export const DEV_URL = (!app.isPackaged && process.env.SR_DEV_URL) || null

export function pageUrl(page, query = {}) {
  const qs = new URLSearchParams(query).toString()
  return `${DEV_URL ?? 'app://ui'}/${page}.html${qs ? `?${qs}` : ''}`
}

/** True for pages that belong to this app; everything else is refused IPC and permissions. */
export function isAppUrl(url) {
  return url.startsWith('app://ui/') || Boolean(DEV_URL && url.startsWith(`${DEV_URL}/`))
}

function create(options) {
  const win = new BrowserWindow({
    show: false,
    ...options,
    webPreferences: { preload, contextIsolation: true, sandbox: true, nodeIntegration: false, ...options.webPreferences },
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event, url) => {
    if (!isAppUrl(url)) event.preventDefault()
  })
  return win
}

/** A small frameless window that floats above everything, including full-screen apps. */
function createFloating(options) {
  const win = create({
    frame: false,
    transparent: true,
    hasShadow: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    roundedCorners: false,
    ...(isMac ? { type: 'panel' } : {}),
    ...options,
  })
  win.setAlwaysOnTop(true, 'screen-saver')
  if (isMac) win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
  return win
}

/** Same as --frame in styles.css, so the window does not flash while loading or resizing. */
export const windowColor = () => (nativeTheme.shouldUseDarkColors ? '#101114' : '#f3f5f9')

export function createMainWindow() {
  const { width, height } = screen.getPrimaryDisplay().workAreaSize
  const win = create({
    width: Math.min(1060, width),
    height: Math.min(720, height),
    minWidth: 640,
    minHeight: 480,
    title: 'Quitecap',
    backgroundColor: windowColor(),
    ...(isMac ? { titleBarStyle: 'hiddenInset' } : { autoHideMenuBar: true }),
  })
  win.loadURL(pageUrl('index'))
  win.once('ready-to-show', () => win.show())
  return win
}

/** Invisible page that does all capturing, so closing or hiding visible windows never stops a recording. */
export async function createEngineWindow() {
  const win = create({ width: 320, height: 200, skipTaskbar: true, webPreferences: { backgroundThrottling: false } })
  await win.loadURL(pageUrl('engine'))
  return win
}

export const displayUnderCursor = () => screen.getDisplayNearestPoint(screen.getCursorScreenPoint())

let overlays = []
let finishOverlay = null

/** Lets the user drag a rectangle on any display. Resolves to { displayId, rect } or null if cancelled. */
export function selectArea(purpose) {
  finishOverlay?.(null)
  return new Promise((resolve) => {
    finishOverlay = (result) => {
      finishOverlay = null
      for (const win of overlays) if (!win.isDestroyed()) win.destroy()
      overlays = []
      resolve(result)
    }
    const active = displayUnderCursor()
    overlays = screen.getAllDisplays().map((display) => {
      const win = createFloating({
        ...display.bounds,
        enableLargerThanScreen: true,
        movable: false,
        acceptFirstMouse: true,
      })
      win.displayId = display.id
      win.setBounds(display.bounds)
      win.loadURL(pageUrl('overlay', { purpose, scale: display.scaleFactor }))
      win.once('ready-to-show', () => {
        win.showInactive()
        if (display.id === active.id) win.focus()
      })
      return win
    })
  })
}

export function overlayResult(sender, rect) {
  const win = overlays.find((w) => !w.isDestroyed() && w.webContents === sender)
  if (win) finishOverlay?.(rect ? { displayId: win.displayId, rect } : null)
}

/**
 * Shows 3-2-1 in the middle of a display. done resolves to true at the end, or to
 * false if the user pressed Escape or close() was called.
 */
export function countdown(display, seconds) {
  if (!seconds) return { done: Promise.resolve(true), close() {} }
  const size = 220
  const { x, y, width, height } = display.bounds
  const win = createFloating({
    width: size,
    height: size,
    x: Math.round(x + (width - size) / 2),
    y: Math.round(y + (height - size) / 2),
  })
  let timer
  let resolve
  const done = new Promise((r) => (resolve = r))
  const end = (ok) => {
    clearTimeout(timer)
    if (!win.isDestroyed()) win.destroy()
    resolve(ok)
  }
  win.webContents.on('before-input-event', (_e, input) => input.key === 'Escape' && end(false))
  win.webContents.once('did-finish-load', () => {
    if (win.isDestroyed()) return
    win.show()
    timer = setTimeout(() => end(true), seconds * 1000)
  })
  win.loadURL(pageUrl('countdown', { seconds })).catch(() => {}) // closed before it finished loading
  return { done, close: () => end(false) }
}

export const BAR_SIZE = { width: 268, height: 52 }

/**
 * The control bar. Windows can hide a window from capture; macOS cannot, so
 * there the bar is only shown where it stays out of the video.
 */
export function createBar(display, region, mode) {
  let position = null
  const { workArea } = display
  if (mode === 'area') position = barPositionOutside(region, BAR_SIZE, workArea)
  if (!position && (!isMac || mode === 'window' || mode === 'audio')) {
    position = {
      x: Math.round(workArea.x + (workArea.width - BAR_SIZE.width) / 2),
      y: workArea.y + workArea.height - BAR_SIZE.height - 20,
    }
  }
  if (!position) return null
  const win = createFloating({ ...BAR_SIZE, ...position, focusable: isMac })
  win.setContentProtection(true)
  win.loadURL(pageUrl('bar'))
  win.once('ready-to-show', () => win.showInactive())
  return win
}

/** A click-through outline just outside the recorded area. */
export function createAreaFrame(region) {
  const pad = 4
  const win = createFloating({
    x: region.x - pad,
    y: region.y - pad,
    width: region.width + pad * 2,
    height: region.height + pad * 2,
    enableLargerThanScreen: true,
    focusable: false,
  })
  win.setIgnoreMouseEvents(true)
  win.setContentProtection(true)
  win.loadURL(pageUrl('frame'))
  win.once('ready-to-show', () => win.showInactive())
  return win
}

export function createBubble(shape) {
  const { workArea } = screen.getPrimaryDisplay()
  const width = 240
  const height = shape === 'circle' ? width : width * 0.75
  const win = createFloating({
    width,
    height,
    x: workArea.x + workArea.width - width - 32,
    y: workArea.y + workArea.height - height - 32,
    webPreferences: { backgroundThrottling: false },
  })
  win.setContentProtection(true)
  win.loadURL(pageUrl('bubble'))
  win.once('ready-to-show', () => win.showInactive())
  return win
}
