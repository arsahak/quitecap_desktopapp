import {
  app, BrowserWindow, clipboard, ClipboardItem, dialog, globalShortcut, ipcMain, Menu, nativeImage, nativeTheme,
  Notification, powerSaveBlocker, screen, session, shell, Tray,
} from 'electron'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { Engine } from './engine.js'
import { Library } from './lib/library.js'
import { bringAlong, DEFAULTS, SettingsStore } from './lib/settings.js'
import { APP_FOLDER, defaultName, resolveSaveDir, uniquePath } from './lib/save-paths.js'
import { handleScheme, registerScheme } from './media-protocol.js'
import { cleanEdit, defaultWebcam, ProjectStore, RecordingState } from './recording.js'
import { Thumbs } from './lib/thumbs.js'
import { Updates } from './updates.js'
import { listScreens, listWindows, openPermissionSettings, permissions, requestPermission, screenSource } from './sources.js'
import * as windows from './windows.js'

const isMac = process.platform === 'darwin'
const root = path.join(import.meta.dirname, '..')
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

// Lets the automated tests run without screen permission or real devices. Never active in a packaged app.
const test = !app.isPackaged && process.env.SR_TEST_DIR ? { dir: process.env.SR_TEST_DIR, win: null } : null
if (test) {
  app.setPath('userData', path.join(test.dir, 'userData'))
  app.setPath('downloads', path.join(test.dir, 'Downloads'))
}

registerScheme()
if (!app.requestSingleInstanceLock()) app.exit(0)

const [everyone, own] = [app.getPath('appData'), app.getPath('userData')]
if (path.dirname(own) === everyone) { // not when another data folder was asked for
  try {
    bringAlong(path.join(everyone, 'QuiteCapture'), own)
  } catch (error) {
    console.error('The data of the earlier version stays where it is', error)
  }
}

const ffmpegPath = app.isPackaged
  ? path.join(process.resourcesPath, 'ffmpeg', isMac ? 'ffmpeg' : 'ffmpeg.exe')
  : createRequire(import.meta.url)('ffmpeg-static')

const settings = new SettingsStore(path.join(app.getPath('userData'), 'settings.json'))
const library = new Library(path.join(app.getPath('userData'), 'library.json'))
const projects = new ProjectStore(path.join(app.getPath('userData'), 'projects'), ffmpegPath)
const thumbs = new Thumbs(path.join(app.getPath('userData'), 'thumbs'), ffmpegPath)
const recording = new RecordingState()
const engine = new Engine()

let main = null
let tray = null
let trayTimer = null
let bar = null
let areaFrame = null
let bubble = null
let shortcutErrors = []
let quitting = false
let capturing = false // a screenshot is being taken
let updates = null

// ---------- talking to the windows ----------

function send(event, data) {
  for (const win of [main, bar, bubble]) if (win && !win.isDestroyed()) win.webContents.send(event, data)
}
const notice = (type, text, itemId) => send('notice', { type, text, itemId })

function showMain() {
  if (!main || main.isDestroyed()) {
    main = windows.createMainWindow()
    main.on('closed', () => {
      main = null
      setBubble(false)
    })
  } else {
    if (main.isMinimized()) main.restore()
    main.show()
    main.focus()
  }
  updates?.check()
  return main
}

/** Drives the interface's colours as well as native dialogs and the title bar. */
function applyTheme() {
  nativeTheme.themeSource = settings.get().theme
  if (main && !main.isDestroyed()) main.setBackgroundColor(windows.windowColor())
}

function dialogParent() {
  return main && !main.isDestroyed() && main.isVisible() ? main : null
}
function messageBox(options) {
  const parent = dialogParent()
  return parent ? dialog.showMessageBox(parent, options) : dialog.showMessageBox(options)
}

/** Tells the user something finished: in the window if it is visible, otherwise as a notification. */
function announce(text, item) {
  if (dialogParent()) return notice('ok', text, item?.id)
  if (!Notification.isSupported()) return
  const n = new Notification({ title: text, body: item ? path.basename(item.path) : '' })
  n.on('click', () => item && openItem(item.id))
  n.show()
}

function openItem(id) {
  const existed = main && !main.isDestroyed()
  const win = showMain()
  const go = () => win.webContents.send('open-item', id)
  if (existed) go()
  else win.webContents.once('did-finish-load', () => setTimeout(go, 200))
}

// ---------- where files go ----------

/** Picks the output path. Returns { path } or null if the user cancelled the save dialog. */
async function choosePath(kind, ext, date = new Date(), suffix = '') {
  const s = settings.get()
  const { dir, fellBack } = resolveSaveDir(s.folders[kind], app.getPath('downloads'))
  const file = uniquePath(dir, defaultName(kind, date) + suffix, ext)
  if (fellBack) notice('warn', `Your ${kind} folder is not available, so files go to ${dir} for now.`)
  if (!s.askEveryTime) return { path: file }
  const options = { defaultPath: file, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] }
  const parent = dialogParent()
  const res = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options)
  if (res.canceled || !res.filePath) return null
  return { path: path.extname(res.filePath).toLowerCase() === `.${ext}` ? res.filePath : `${res.filePath}.${ext}` }
}

function addToLibrary(item) {
  const saved = library.add({ id: randomUUID(), createdAt: Date.now(), ...item })
  if (saved.kind !== 'audio') thumbs.picture(saved).catch(() => {}) // ready before the library is opened
  send('library')
  return saved
}

/** From here on the recording counts as saved; until then it is tried again at the next start. */
function addRecording(project, edit, file) {
  const item = addToLibrary({
    kind: project.kind, path: file, duration: edit.end - edit.start,
    width: project.video?.width, height: project.video?.height, projectId: project.id,
  })
  projects.write({ ...project, edit, unsaved: undefined })
  return item
}

// ---------- permissions ----------

async function ensurePermission(kind, what) {
  if (test || permissions()[kind] === 'granted') return true
  const now = await requestPermission(kind)
  if (now[kind] === 'granted') return true
  showMain()
  const { response } = await messageBox({
    type: 'warning',
    message: `Quitecap needs permission to ${what}`,
    detail:
      'Turn it on in System Settings > Privacy & Security.' +
      (kind === 'screen' ? ' macOS may ask you to reopen the app afterwards.' : ''),
    buttons: ['Open Settings', 'Cancel'],
    defaultId: 0,
    cancelId: 1,
  })
  if (response === 0) openPermissionSettings(kind)
  return false
}

// ---------- capture targets ----------

/** Turns a mode chosen by the user into { source, display, region, crop } or null if cancelled. */
async function resolveTarget({ mode, sourceId, sourceName, displayId }, purpose) {
  const displays = screen.getAllDisplays()
  if (mode === 'window') {
    if (typeof sourceId !== 'string' || !sourceId.startsWith('window:')) throw new Error('Choose a window first')
    return { source: { id: sourceId, name: String(sourceName ?? '') }, display: windows.displayUnderCursor(), region: null, crop: null }
  }
  let display = displays.find((d) => d.id === displayId) ?? windows.displayUnderCursor()
  let rect = null
  if (mode === 'area') {
    const picked = await windows.selectArea(purpose)
    if (!picked) return null
    display = displays.find((d) => d.id === picked.displayId) ?? display
    rect = picked.rect
    if (rect.width >= display.size.width && rect.height >= display.size.height) rect = null
  }
  const source = test ? null : await screenSource(display.id)
  const region = rect
    ? { ...rect, x: rect.x + display.bounds.x, y: rect.y + display.bounds.y }
    : { ...display.bounds }
  const crop = rect && { ...rect, baseWidth: display.size.width, baseHeight: display.size.height }
  return { source, display, region, crop }
}

function captureGrant(source, audio) {
  if (test) return { video: test.win.webContents.mainFrame, ...(audio ? { audio: test.win.webContents.mainFrame } : {}) }
  return { video: source, ...(audio ? { audio: 'loopback' } : {}) }
}

function hideMain() {
  const visible = Boolean(main && !main.isDestroyed() && main.isVisible())
  if (visible) main.hide()
  return visible
}

// ---------- screenshots ----------

/** Puts a PNG or JPG on the clipboard, always as PNG because every app can paste that. */
async function copyImage(data) {
  const png = nativeImage.createFromBuffer(data).toPNG()
  if (!png.length) throw new Error('The image could not be read')
  await clipboard.write([new ClipboardItem({ 'image/png': new Blob([png], { type: 'image/png' }) })])
}

async function takeScreenshot(options) {
  if (capturing || recording.data.state === 'preparing') return null
  capturing = true
  let wasVisible = false
  let hidden = null
  const showBubble = () => hidden && !hidden.isDestroyed() && hidden.showInactive()
  try {
    if (!(await ensurePermission('screen', 'capture the screen'))) return null
    wasVisible = hideMain()
    const target = await resolveTarget(options, 'shot')
    if (!target) return null
    if (bubble && !bubble.isDestroyed() && bubble.isVisible()) {
      hidden = bubble
      hidden.hide()
    }
    await wait(250) // let our own windows leave the screen
    const { imageFormat, copyScreenshot } = settings.get()
    const shot = await engine.call('grab', { crop: target.crop, format: imageFormat }, captureGrant(target.source, false))
    showBubble()
    const data = Buffer.from(shot.base64, 'base64')
    if (wasVisible) showMain()
    const dest = await choosePath('image', imageFormat)
    if (!dest) return null
    await fs.promises.writeFile(dest.path, data)
    const item = addToLibrary({ kind: 'image', path: dest.path, width: shot.width, height: shot.height })
    // The file is safe by now, so a clipboard problem costs nothing but the copy.
    if (copyScreenshot) {
      await copyImage(data).catch((error) => {
        console.error(error)
        notice('warn', 'The screenshot is saved, but it could not be copied to the clipboard.', item.id)
      })
    }
    if (wasVisible) openItem(item.id)
    else announce('Screenshot saved', item)
    return item.id
  } finally {
    capturing = false
    showBubble()
    if (wasVisible && !quitting) showMain()
  }
}

// ---------- recording ----------

const closeWindow = (win) => win && !win.isDestroyed() && win.destroy()

function clearRecordingWindows() {
  closeWindow(bar)
  closeWindow(areaFrame)
  bar = null
  areaFrame = null
}

async function startRecording(options) {
  if (recording.data.state !== 'idle' || capturing) return false
  const s = settings.get()
  const mode = ['screen', 'window', 'area', 'audio'].includes(options.mode) ? options.mode : 'screen'
  const useWebcam = s.webcam && mode !== 'audio'
  if (mode === 'audio' && !s.mic && !s.systemAudio) throw new Error('Turn on the microphone or system sound first')

  recording.set({ state: 'preparing', mode })
  let wasVisible = false
  let project = null
  let clock = null
  let started = false
  try {
    if ((mode !== 'audio' || s.systemAudio) && !(await ensurePermission('screen', 'record the screen and its sound'))) return false
    if (s.mic && !(await ensurePermission('microphone', 'use the microphone'))) return false
    if (useWebcam && !(await ensurePermission('camera', 'use the camera'))) return false

    if (mode !== 'audio') wasVisible = hideMain()
    const target =
      mode === 'audio'
        ? { source: test || !s.systemAudio ? null : await screenSource(screen.getPrimaryDisplay().id), display: windows.displayUnderCursor(), region: null, crop: null }
        : await resolveTarget({ ...options, mode }, 'record')
    if (!target) return false

    const { display } = target
    // Shown right away: getting the capture ready takes half a second, which would look like nothing happened.
    clock = windows.countdown(display, s.countdown)
    const ready = await engine.call(
      'prepare',
      {
        video: mode !== 'audio',
        crop: target.crop,
        fps: s.fps,
        max: mode === 'window' ? null : { width: Math.round(display.size.width * display.scaleFactor), height: Math.round(display.size.height * display.scaleFactor) },
        mic: s.mic ? s.micId : null,
        system: s.systemAudio,
        webcam: useWebcam ? s.cameraId : null,
      },
      captureGrant(target.source, s.systemAudio),
    )

    if (ready.problems.length) {
      clock.close()
      const nothingLeft = mode === 'audio' && !ready.tracks.length
      showMain()
      const { response } = await messageBox({
        type: 'warning',
        message: nothingLeft ? 'No sound can be recorded' : 'Something will be missing from this recording',
        detail: ready.problems.map((p) => PROBLEMS[p]).join('\n\n'),
        buttons: nothingLeft ? ['Cancel', 'Open Settings'] : ['Record anyway', 'Cancel', 'Open Settings'],
        defaultId: 0,
        cancelId: nothingLeft ? 0 : 1,
      })
      const choice = nothingLeft ? response + 1 : response
      if (choice === 2) openPermissionSettings(ready.problems[0])
      if (choice !== 0) return false
      if (mode !== 'audio') main?.hide()
      clock = windows.countdown(display, s.countdown)
    }

    // Read the webcam position before hiding it; macOS would otherwise record the bubble twice.
    const bubbleBounds = bubble && !bubble.isDestroyed() ? bubble.getBounds() : null
    const layout = defaultWebcam(s, bubbleBounds, target.region)
    if (!(await clock.done)) return false
    if (bubble && isMac && mode !== 'window') bubble.hide()
    if (mode === 'area' && target.crop) areaFrame = windows.createAreaFrame(target.region)
    bar = windows.createBar(display, target.region, target.crop ? 'area' : mode)
    await wait(200)

    project = projects.create({ kind: mode === 'audio' ? 'audio' : 'video', fps: s.fps, webcam: layout, sizeChanged: true })
    await engine.call('begin', { projectId: project.id })
    started = true
    recording.begin({ mode, projectId: project.id, barHidden: !bar })
    return true
  } finally {
    if (!started) {
      clock?.close()
      await engine.call('abort').catch(() => {})
      if (project) projects.remove(project.id)
      clearRecordingWindows()
      if (bubble && !bubble.isDestroyed()) bubble.showInactive()
      recording.reset()
      if (wasVisible && !quitting) showMain()
    }
  }
}

const PROBLEMS = {
  systemAudio: isMac
    ? 'System sound is blocked. Allow Quitecap under Privacy & Security > Screen & System Audio Recording. It needs macOS 14.2 or newer.'
    : 'System sound could not be captured.',
  microphone: 'The microphone could not be opened. Check that it is connected and allowed.',
  camera: 'The camera could not be opened. Check that it is connected, allowed and not used by another app.',
}

async function togglePause() {
  if (recording.data.state === 'recording') {
    await engine.call('pause')
    recording.pause()
  } else if (recording.data.state === 'paused') {
    await engine.call('resume')
    recording.resume()
  }
}

let stopping = null
function stopRecording(reason) {
  if (!['recording', 'paused'].includes(recording.data.state)) return stopping
  stopping ??= finishRecording(reason).finally(() => (stopping = null))
  return stopping
}

async function finishRecording(reason) {
  const { projectId } = recording.data
  recording.set({ state: 'saving', elapsed: recording.elapsed(), since: null })
  clearRecordingWindows()
  setBubble(false)
  settings.set({ webcam: false })
  send('settings', settings.get())
  try {
    const result = await engine.call('stop').catch(() => null) // null when the capture page died: keep what is on disk
    await projects.closeFiles(projectId)
    const project = projects.read(projectId)
    project.sizeChanged = result ? result.sizeChanged : true
    if (!quitting) showMain()
    const item = await finalizeAndSave(project)
    if (reason === 'error') notice('warn', 'The recording stopped early because of an error. Everything up to that point was saved.')
    if (reason === 'source-ended') notice('warn', 'The window or screen was closed, so the recording stopped.')
    if (item && !quitting) openItem(item.id)
  } catch (error) {
    notice('error', `Could not save the recording: ${error.message}. The original data is kept and will be retried next time the app starts.`)
  } finally {
    recording.reset()
  }
}

async function finalizeAndSave(project) {
  if (project.status !== 'ready') await projects.finalize(project)
  const kind = project.kind
  const ext = kind === 'audio' ? 'mp3' : 'mp4'
  let dest = quitting ? null : await choosePath(kind, ext, new Date(project.createdAt))
  if (!dest) {
    if (!quitting) {
      const { response } = await messageBox({
        type: 'question',
        message: 'Discard this recording?',
        buttons: ['Keep in default folder', 'Discard'],
        defaultId: 0,
        cancelId: 0,
      })
      if (response === 1) {
        projects.remove(project.id)
        return null
      }
    }
    const { dir } = resolveSaveDir(settings.get().folders[kind], app.getPath('downloads'))
    dest = { path: uniquePath(dir, defaultName(kind, new Date(project.createdAt)), ext) }
  }
  await projects.render(project, project.edit, dest.path, (p) => send('progress', { id: project.id, value: p }))
  return addRecording(project, project.edit, dest.path)
}

async function discardRecording() {
  if (!['recording', 'paused'].includes(recording.data.state)) return
  const wasRecording = recording.data.state === 'recording'
  if (wasRecording) await togglePause()
  const { response } = await messageBox({
    type: 'warning',
    message: 'Discard this recording?',
    detail: 'What you recorded so far will be deleted.',
    buttons: ['Keep recording', 'Discard'],
    defaultId: 0,
    cancelId: 0,
  })
  if (response !== 1) {
    if (wasRecording) await togglePause()
    return
  }
  const { projectId } = recording.data
  await engine.call('abort').catch(() => {})
  await projects.closeFiles(projectId)
  projects.remove(projectId)
  clearRecordingWindows()
  setBubble(false)
  settings.set({ webcam: false })
  send('settings', settings.get())
  recording.reset()
  showMain()
}

/** Saves recordings that were cut off by a crash or power loss, or that could not be saved last time. */
async function recoverUnfinished() {
  for (const project of projects.unfinished()) {
    try {
      const { dir } = resolveSaveDir(settings.get().folders[project.kind], app.getPath('downloads'))
      await projects.finalize(project)
      const out = uniquePath(dir, `${defaultName(project.kind, new Date(project.createdAt))} recovered`, project.kind === 'audio' ? 'mp3' : 'mp4')
      await projects.render(project, project.edit, out)
      const item = addRecording(project, project.edit, out)
      notice('ok', 'A recording that was interrupted last time has been recovered.', item.id)
    } catch (error) {
      if (error.message === 'Nothing was recorded') projects.remove(project.id)
      else console.error('Recovery failed', project.id, error)
    }
  }
}

// ---------- webcam bubble ----------

function setBubble(on) {
  if (on && !bubble) {
    bubble = windows.createBubble(settings.get().webcamShape)
    bubble.on('closed', () => (bubble = null))
  } else if (!on) {
    closeWindow(bubble)
    bubble = null
  }
}

function resizeBubble(width) {
  if (!bubble || bubble.isDestroyed()) return
  const b = bubble.getBounds()
  const w = Math.round(Math.min(Math.max(width, 120), 640))
  const h = settings.get().webcamShape === 'circle' ? w : Math.round(w * 0.75)
  bubble.setBounds({ x: Math.round(b.x + (b.width - w) / 2), y: Math.round(b.y + (b.height - h) / 2), width: w, height: h })
}

// ---------- tray and shortcuts ----------

const formatTime = (ms) => {
  const s = Math.floor(ms / 1000)
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

const report = (promise) =>
  Promise.resolve(promise).catch((error) => {
    console.error(error)
    showMain()
    messageBox({ type: 'error', message: 'That did not work', detail: error.message, buttons: ['OK'] })
  })

const actions = {
  shotScreen: () => report(takeScreenshot({ mode: 'screen' })),
  shotArea: () => report(takeScreenshot({ mode: 'area' })),
  record: () => report(recording.data.state === 'idle' ? startRecording({ mode: 'screen' }) : stopRecording()),
  pause: () => report(togglePause()),
}

function registerShortcuts() {
  globalShortcut.unregisterAll()
  shortcutErrors = []
  for (const [name, accelerator] of Object.entries(settings.get().shortcuts)) {
    if (!accelerator) continue
    let ok = false
    try {
      ok = globalShortcut.register(accelerator, actions[name])
    } catch {}
    if (!ok) shortcutErrors.push(name)
  }
}

function updateTray() {
  if (!tray) return
  const { state } = recording.data
  const active = state === 'recording' || state === 'paused'
  const keys = settings.get().shortcuts
  const item = (label, name) => ({ label, accelerator: keys[name] || undefined, registerAccelerator: false, click: actions[name] })
  tray.setContextMenu(
    Menu.buildFromTemplate([
      ...(active
        ? [
            item('Stop and save', 'record'),
            item(state === 'paused' ? 'Resume' : 'Pause', 'pause'),
            { label: 'Discard…', click: () => report(discardRecording()) },
          ]
        : [
            { ...item('Record screen', 'record'), enabled: state === 'idle' },
            { label: 'Record area…', enabled: state === 'idle', click: () => report(startRecording({ mode: 'area' })) },
          ]),
      { type: 'separator' },
      item('Screenshot of screen', 'shotScreen'),
      item('Screenshot of area…', 'shotArea'),
      { type: 'separator' },
      { label: 'Open Quitecap', click: showMain },
      { label: 'Quit', click: () => app.quit() },
    ]),
  )
  clearInterval(trayTimer)
  const tick = () => {
    const text = `${state === 'paused' ? 'Paused ' : ''}${formatTime(recording.elapsed())}`
    if (isMac) tray.setTitle(active ? ` ${text}` : '', { fontType: 'monospacedDigit' })
    tray.setToolTip(active ? `Recording ${text}` : 'Quitecap')
  }
  tick()
  if (state === 'recording') trayTimer = setInterval(tick, 1000)
}

// ---------- IPC ----------

function handle(channel, fn) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!windows.isAppUrl(event.senderFrame?.url ?? '')) throw new Error('Not allowed')
    return fn(event, ...args)
  })
}

const publicState = () => ({ ...recording.data, now: Date.now() })
const itemOrThrow = (id) => {
  const item = library.get(id)
  if (!item) throw new Error('This item is no longer in the library')
  return item
}

function registerIpc() {
  handle('app:state', () => publicState())
  handle('app:info', () => ({
    version: app.getVersion(),
    home: app.getPath('home'),
    defaultFolder: path.join(app.getPath('downloads'), APP_FOLDER),
    shortcutErrors,
    defaults: DEFAULTS,
  }))

  handle('settings:get', () => settings.get())
  handle('settings:set', (_e, patch) => {
    const before = settings.get()
    const after = settings.set(patch)
    if (JSON.stringify(before.shortcuts) !== JSON.stringify(after.shortcuts)) {
      registerShortcuts()
      updateTray()
    }
    if (before.theme !== after.theme) applyTheme()
    if (recording.data.state === 'idle') {
      if (before.webcam !== after.webcam) setBubble(after.webcam)
      if (before.webcamShape !== after.webcamShape && bubble) resizeBubble(bubble.getBounds().width)
    }
    send('settings', after)
    return after
  })
  handle('settings:pickFolder', async (_e, kind) => {
    if (!(kind in DEFAULTS.folders)) throw new Error('Bad folder kind')
    const res = await dialog.showOpenDialog(main, { properties: ['openDirectory', 'createDirectory'] })
    if (res.canceled) return settings.get()
    const next = settings.set({ folders: { [kind]: res.filePaths[0] } })
    send('settings', next)
    return next
  })
  handle('settings:openFolder', (_e, kind) => {
    if (!(kind in DEFAULTS.folders)) throw new Error('Bad folder kind')
    return shell.openPath(resolveSaveDir(settings.get().folders[kind], app.getPath('downloads')).dir)
  })
  handle('settings:suspendShortcuts', (_e, on) => (on ? globalShortcut.unregisterAll() : registerShortcuts()))

  handle('perms:get', () => (test ? { screen: 'granted', microphone: 'granted', camera: 'granted' } : permissions()))
  handle('perms:request', (_e, kind) => requestPermission(kind))
  handle('perms:open', (_e, kind) => openPermissionSettings(kind))
  handle('sources:screens', () => listScreens())
  handle('sources:windows', () => {
    if (test) return [{ id: 'window:1:0', name: 'Test window', thumb: null, icon: null }]
    return listWindows(BrowserWindow.getAllWindows().map((w) => w.getMediaSourceId()))
  })

  handle('shot:take', (_e, options) => takeScreenshot(options ?? {}))
  handle('rec:start', (_e, options) => startRecording(options ?? {}))
  handle('rec:pause', () => togglePause())
  handle('rec:stop', () => stopRecording())
  handle('rec:discard', () => discardRecording())

  handle('overlay:done', (event, rect) => {
    const valid = rect && ['x', 'y', 'width', 'height'].every((k) => Number.isFinite(rect[k])) && rect.width >= 2 && rect.height >= 2
    windows.overlayResult(event.sender, valid ? rect : null)
  })
  handle('bubble:resize', (_e, factor) => bubble && resizeBubble(bubble.getBounds().width * Number(factor)))

  handle('engine:chunk', async (event, projectId, track, data) => {
    if (!engine.isSender(event.sender) || projectId !== recording.data.projectId) throw new Error('No such recording')
    await projects.append(projectId, track, Buffer.from(data))
  })
  handle('engine:ended', (event, reason) => {
    if (engine.isSender(event.sender)) stopRecording(reason === 'error' ? 'error' : 'source-ended')
  })

  handle('update:get', () => updates?.data ?? { state: 'none' })
  handle('update:check', () => updates?.check(true) ?? false)
  handle('update:start', () => updates?.start())
  handle('update:install', () => {
    if (recording.data.state !== 'idle' || capturing) throw new Error('Stop the recording first.')
    updates?.install()
  })

  handle('library:list', () => library.list(projects.dir))
  handle('library:open', async (_e, id) => {
    const error = await shell.openPath(itemOrThrow(id).path)
    if (error) throw new Error(error)
  })
  handle('library:reveal', (_e, id) => shell.showItemInFolder(itemOrThrow(id).path))
  handle('library:copyData', (_e, data) => copyImage(Buffer.from(data)))
  handle('library:remove', async (_e, id) => {
    const item = itemOrThrow(id)
    const missing = !fs.existsSync(item.path)
    const { response } = await messageBox({
      type: 'warning',
      message: missing ? 'Remove this item from the library?' : `Move “${path.basename(item.path)}” to the ${isMac ? 'Trash' : 'Recycle Bin'}?`,
      buttons: ['Cancel', missing ? 'Remove' : 'Move'],
      defaultId: 1,
      cancelId: 0,
    })
    if (response !== 1) return false
    if (!missing) await shell.trashItem(item.path)
    library.remove(id)
    thumbs.remove(id)
    // Exports of the same recording share its originals, so only delete them with the last one.
    if (item.projectId && !library.items.some((i) => i.projectId === item.projectId)) {
      projects.remove(item.projectId)
      thumbs.remove(item.projectId)
    }
    send('library')
    return true
  })
  handle('library:project', (_e, id) => {
    const item = itemOrThrow(id)
    const project = item.projectId && projects.read(item.projectId)
    if (!project || project.status !== 'ready') return null
    const { duration, video, files, edit, kind, fps } = project
    return { id: project.id, duration, video, kind, fps, edit, tracks: Object.keys(files) }
  })
  handle('library:peaks', (_e, id) => thumbs.peaks(itemOrThrow(id)))
  handle('library:trackPeaks', async (_e, id, track) => {
    const project = projects.read(itemOrThrow(id).projectId)
    const file = projects.resolved(project).files[track]
    return ['mic', 'system'].includes(track) && file ? thumbs.peaks({ ...project, path: file }, track) : []
  })
  handle('library:export', async (_e, id, edit) => {
    const item = itemOrThrow(id)
    const project = item.projectId && projects.read(item.projectId)
    if (!project) throw new Error('The original recording is no longer available')
    const clean = cleanEdit(edit, project)
    const dest = await choosePath(project.kind, project.kind === 'audio' ? 'mp3' : 'mp4', new Date(project.createdAt), ' edited')
    if (!dest) return null
    await projects.render(project, clean, dest.path, (p) => send('progress', { id: project.id, value: p }))
    return addRecording(project, clean, dest.path).id
  })
  handle('library:saveImage', async (_e, id, data, size) => {
    const item = itemOrThrow(id)
    const ext = path.extname(item.path).slice(1).toLowerCase() === 'jpg' ? 'jpg' : 'png'
    const dest = await choosePath('image', ext, new Date(item.createdAt), ' edited')
    if (!dest) return null
    await fs.promises.writeFile(dest.path, Buffer.from(data))
    return addToLibrary({ kind: 'image', path: dest.path, width: size?.width, height: size?.height }).id
  })
}

// ---------- startup ----------

/** After the window is up, because nobody has to wait for this. */
async function lookForUpdates() {
  const source = test ? (await import('../test/support/updater.js')).source() : { updater: (await import('electron-updater')).default.autoUpdater, manual: isMac }
  if (!source) return
  updates = new Updates({ ...source, page: 'https://quitecap.quitesolution.com/#download', open: (page) => shell.openExternal(page) })
  updates.on('change', (data) => send('update', data))
  updates.check()
  setInterval(() => updates.check(), 6 * 3_600_000) // for windows that stay open for days
}

function setupSession() {
  const ses = session.defaultSession
  const allowed = new Set(['media', 'display-capture', 'clipboard-sanitized-write'])
  ses.setPermissionRequestHandler((wc, permission, callback) => callback(allowed.has(permission) && windows.isAppUrl(wc.getURL())))
  ses.setPermissionCheckHandler((_wc, permission, origin) => allowed.has(permission) && windows.isAppUrl(`${origin.replace(/\/$/, '')}/`))
  ses.setDisplayMediaRequestHandler((request, callback) => {
    const grant = engine.isSender(webContentsOf(request.frame)) ? engine.nextCapture : null
    engine.nextCapture = null
    callback(grant)
  })
  const kept = 'max-age=31536000, immutable'
  handleScheme(path.join(root, 'dist'), async ([type, id, track]) => {
    try {
      const item = library.get(id)
      if (type === 'item') return item ? { file: item.path } : null
      if (type === 'thumb') return item ? { file: await thumbs.picture(item), cache: kept } : null
      const project = projects.read(id)
      const files = project ? projects.resolved(project).files : {}
      if (type === 'strip' && files.screen) return { file: await thumbs.strip({ ...project, path: files.screen }), cache: kept }
      return type === 'project' && files[track] ? { file: files[track] } : null
    } catch {
      return null
    }
  })
}

function webContentsOf(frame) {
  return BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.mainFrame === frame)?.webContents ?? null
}

function createTray() {
  const image = nativeImage.createFromPath(path.join(import.meta.dirname, 'assets', isMac ? 'trayTemplate.png' : 'tray.png'))
  tray = new Tray(image)
  if (!isMac) tray.on('click', showMain)
  updateTray()
}

app.on('second-instance', showMain)
app.on('activate', showMain)
app.on('window-all-closed', () => {}) // keep running in the menu bar / tray

app.on('before-quit', (event) => {
  quitting = true
  if (['recording', 'paused', 'saving'].includes(recording.data.state)) {
    event.preventDefault()
    Promise.resolve(stopRecording()).finally(() => app.quit())
  }
})
app.on('will-quit', () => globalShortcut.unregisterAll())

let sleepBlock = null
recording.on('change', (data) => {
  send('state', publicState())
  updateTray()
  const active = data.state === 'recording' || data.state === 'paused'
  if (active && sleepBlock === null) sleepBlock = powerSaveBlocker.start('prevent-display-sleep')
  if (!active && sleepBlock !== null) {
    powerSaveBlocker.stop(sleepBlock)
    sleepBlock = null
  }
})

app.whenReady().then(async () => {
  settings.set({ webcam: false }) // never switch the camera on by itself at launch
  if (isMac && !app.isPackaged) app.dock.setIcon(path.join(root, 'build', 'icon.png')) // an installed app has it by itself
  engine.onGone = () => stopRecording('error')
  applyTheme()
  setupSession()
  registerIpc()
  if (test) {
    const { createTestWindow } = await import('../test/support/test-window.js')
    test.win = await createTestWindow()
  }
  registerShortcuts()
  createTray()
  for (const change of ['display-added', 'display-removed', 'display-metrics-changed']) screen.on(change, () => send('screens', listScreens()))
  showMain()
  lookForUpdates().catch((error) => console.error('Updates are not available', error))
  await recoverUnfinished()
})
