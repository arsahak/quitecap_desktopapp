import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { barPositionOutside, normalizeRect, webcamLayout, webcamPixels, DEFAULT_WEBCAM } from '../electron/lib/geometry.js'
import { bringAlong, DEFAULTS, mergeSettings, SettingsStore } from '../electron/lib/settings.js'
import { APP_FOLDER, defaultName, resolveSaveDir, uniquePath } from '../electron/lib/save-paths.js'
import { canCopyVideo } from '../electron/lib/ffmpeg.js'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sr-unit-'))

test('rectangles are normalised and clipped to the screen', () => {
  assert.deepEqual(normalizeRect({ x: 100, y: 100, width: -50, height: -20 }, { width: 800, height: 600 }), { x: 50, y: 80, width: 50, height: 20 })
  assert.deepEqual(normalizeRect({ x: -10, y: 590, width: 100, height: 100 }, { width: 800, height: 600 }), { x: 0, y: 590, width: 90, height: 10 })
})

test('the control bar never overlaps the recorded area', () => {
  const bar = { width: 268, height: 52 }
  const work = { x: 0, y: 25, width: 1920, height: 1030 }
  const area = { x: 200, y: 200, width: 600, height: 400 }
  assert.ok(barPositionOutside(area, bar, work).y >= 600)
  const low = { x: 0, y: 500, width: 600, height: 540 }
  const pos = barPositionOutside(low, bar, work)
  assert.ok(pos.y + bar.height <= 500 && pos.x >= 0)
  assert.equal(barPositionOutside({ x: 0, y: 30, width: 1920, height: 1020 }, bar, work), null)
})

test('the webcam keeps the place of its preview, or falls back to the corner', () => {
  const region = { x: 1000, y: 100, width: 1000, height: 500 }
  assert.deepEqual(webcamLayout({ x: 1100, y: 150, width: 200, height: 200 }, region), { x: 0.1, y: 0.1, w: 0.2 })
  assert.deepEqual(webcamLayout({ x: 0, y: 0, width: 200, height: 200 }, region), DEFAULT_WEBCAM)
  assert.deepEqual(webcamLayout({ x: 0, y: 0, width: 200, height: 200 }, null), DEFAULT_WEBCAM)
})

test('webcam pixels stay inside the video and are even', () => {
  for (const video of [{ width: 1920, height: 1080 }, { width: 1920, height: 100 }, { width: 100, height: 1000 }]) {
    for (const shape of ['circle', 'rect']) {
      const r = webcamPixels({ x: 0.95, y: 0.95, w: 0.4 }, shape, video)
      assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.width <= video.width && r.y + r.height <= video.height, JSON.stringify([video, shape, r]))
      assert.ok(r.width % 2 === 0 && r.height % 2 === 0)
    }
  }
})

test('settings ignore bad values and survive a corrupt file', () => {
  const s = mergeSettings(DEFAULTS, { fps: 999, countdown: 5, folders: { video: 'relative', image: path.resolve('/x') }, evil: 1, mic: 'yes', shortcuts: { record: 'F9' } })
  assert.equal(s.fps, 30)
  assert.equal(s.countdown, 5)
  assert.equal(s.folders.video, null)
  assert.equal(s.folders.image, path.resolve('/x'))
  assert.equal(s.mic, true)
  assert.equal(s.evil, undefined)
  assert.equal(s.shortcuts.record, 'F9')
  assert.equal(s.shortcuts.pause, DEFAULTS.shortcuts.pause)

  const file = path.join(tmp(), 'settings.json')
  fs.writeFileSync(file, '{broken')
  const store = new SettingsStore(file)
  assert.deepEqual(store.get(), DEFAULTS)
  store.set({ countdown: 10 })
  assert.equal(new SettingsStore(file).get().countdown, 10)
  assert.ok(fs.existsSync(`${file}.broken`))
})

test('settings and library follow the app to its new name, once, and never replace newer ones', () => {
  const [from, to] = [tmp(), path.join(tmp(), 'new')]
  const read = (dir, file) => fs.readFileSync(path.join(dir, file), 'utf8')
  fs.mkdirSync(path.join(from, 'projects', 'one'), { recursive: true })
  fs.writeFileSync(path.join(from, 'projects', 'one', 'project.json'), 'recording')
  fs.writeFileSync(path.join(from, 'library.json'), 'library')
  fs.writeFileSync(path.join(from, 'settings.json'), 'settings')
  fs.writeFileSync(path.join(from, 'Cookies'), 'not ours')
  bringAlong(from, to)
  assert.deepEqual(fs.readdirSync(to).sort(), ['library.json', 'projects', 'settings.json'])
  assert.equal(read(to, 'projects/one/project.json'), 'recording')
  assert.deepEqual(fs.readdirSync(from), ['Cookies'])

  fs.writeFileSync(path.join(from, 'library.json'), 'older')
  bringAlong(from, to)
  assert.equal(read(to, 'library.json'), 'library')
  bringAlong(path.join(from, 'never existed'), to)
})

test('files go to Downloads by default, to the chosen folder if set, and back if it disappears', () => {
  const downloads = tmp()
  const chosen = tmp()
  const standard = path.join(downloads, APP_FOLDER)
  assert.deepEqual(resolveSaveDir(null, downloads), { dir: standard, fellBack: false })
  assert.ok(fs.existsSync(standard))
  assert.deepEqual(resolveSaveDir(chosen, downloads), { dir: chosen, fellBack: false })
  fs.rmdirSync(chosen)
  assert.deepEqual(resolveSaveDir(chosen, downloads), { dir: standard, fellBack: true })
})

test('file names carry the date and never overwrite', () => {
  const dir = tmp()
  const name = defaultName('video', new Date(2026, 11, 28, 22, 30, 15))
  assert.equal(name, 'Recording 2026-12-28 22-30-15')
  fs.writeFileSync(uniquePath(dir, name, 'mp4'), '')
  assert.equal(path.basename(uniquePath(dir, name, 'mp4')), `${name} (2).mp4`)
})

test('video is copied untouched only when nothing about it changes', () => {
  const p = { duration: 10, sizeChanged: false, video: { codec: 'h264' }, files: { screen: 's', webcam: 'w' } }
  const e = { start: 0, end: 10, webcam: { visible: false } }
  assert.equal(canCopyVideo(p, e), true)
  assert.equal(canCopyVideo(p, { ...e, webcam: { visible: true } }), false)
  assert.equal(canCopyVideo(p, { ...e, start: 1 }), false)
  assert.equal(canCopyVideo({ ...p, sizeChanged: true }, e), false)
  assert.equal(canCopyVideo({ ...p, video: { codec: 'vp8' } }, e), false)
})
