// Renders real files with ffmpeg and checks the pictures and sound that come out.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { before, test } from 'node:test'
import { cleanEdit, ProjectStore } from '../electron/recording.js'
import { probe } from '../electron/lib/ffmpeg.js'
import { ffmpeg, loudness, near, pixel, run } from './support/media.js'

let store, video, audio, dir
const RED = [255, 0, 0]
const BLUE = [0, 0, 255]

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-render-'))
  store = new ProjectStore(path.join(dir, 'projects'), ffmpeg)
  const raw = (p, name, args) => run([...args, '-y', '-f', 'webm', path.join(store.folder(p.id), `${name}.raw`)])
  const tone = (f, d) => ['-f', 'lavfi', '-i', `sine=frequency=${f}:duration=${d}`, '-c:a', 'libopus']

  video = store.create({ kind: 'video', fps: 30, sizeChanged: false, webcam: { x: 0.5, y: 0.5, w: 0.25, shape: 'circle', mirror: false } })
  raw(video, 'screen', ['-f', 'lavfi', '-i', 'color=red:s=640x360:r=30:d=4', '-c:v', 'libvpx', '-b:v', '1M'])
  raw(video, 'webcam', ['-f', 'lavfi', '-i', 'color=blue:s=320x180:r=30:d=4', '-c:v', 'libvpx', '-b:v', '1M'])
  raw(video, 'mic', tone(440, 4))
  raw(video, 'system', tone(2000, 4))
  await store.finalize(video)

  audio = store.create({ kind: 'audio', fps: 30, sizeChanged: true, webcam: {} })
  raw(audio, 'mic', tone(440, 3))
  await store.finalize(audio)
})

const band = (f) => `bandpass=f=${f}:width_type=h:w=100`
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length

test('webcam circle is placed on the video with transparent corners', async () => {
  const out = path.join(dir, 'circle.mp4')
  await store.render(video, video.edit, out)
  const info = await probe(ffmpeg, out)
  assert.deepEqual(info.video, { codec: 'h264', width: 640, height: 360 })
  assert.equal(info.audio.codec, 'aac')
  assert.ok(Math.abs(info.duration - 4) < 0.15, `duration ${info.duration}`)
  assert.ok(near(pixel(out, 1, 400, 260), BLUE), 'centre of the webcam')
  assert.ok(near(pixel(out, 1, 324, 184), RED), 'corner outside the circle')
  assert.ok(near(pixel(out, 1, 100, 100), RED), 'screen')
})

test('rectangle, trim and volumes are applied', async () => {
  const out = path.join(dir, 'edit.mp4')
  const edit = cleanEdit({ start: 1, end: 3, micVolume: 0, systemVolume: 1, webcam: { visible: true, x: 0, y: 0, w: 0.5, shape: 'rect' } }, video)
  let last = 0
  await store.render(video, edit, out, (p) => (last = p))
  const info = await probe(ffmpeg, out)
  assert.ok(Math.abs(info.duration - 2) < 0.15, `duration ${info.duration}`)
  assert.ok(near(pixel(out, 1, 4, 4), BLUE), 'rectangle has no transparent corner')
  assert.ok(mean(loudness(out, 100, band(440))) < 0.01, 'microphone is muted')
  assert.ok(mean(loudness(out, 100, band(2000))) > 0.03, 'system sound is kept')
  assert.ok(last > 0.5)
})

test('both sounds are mixed', async () => {
  const out = path.join(dir, 'mix.mp4')
  await store.render(video, { ...video.edit, webcam: { ...video.edit.webcam, visible: false } }, out)
  assert.ok(mean(loudness(out, 100, band(440))) > 0.03)
  assert.ok(mean(loudness(out, 100, band(2000))) > 0.03)
})

test('voice recordings become MP3', async () => {
  const out = path.join(dir, 'voice.mp3')
  await store.render(audio, audio.edit, out)
  const info = await probe(ffmpeg, out)
  assert.equal(info.audio.codec, 'mp3')
  assert.equal(info.video, null)
  assert.ok(Math.abs(info.duration - 3) < 0.15)
})

test('a failed render leaves no half-written file', async () => {
  const out = path.join(dir, 'nope.mp4')
  await assert.rejects(store.render({ ...video, files: { screen: 'missing.webm' } }, video.edit, out))
  assert.equal(fs.existsSync(out), false)
  assert.deepEqual(fs.readdirSync(store.folder(video.id)).filter((f) => /render|mask/.test(f)), [])
})

test('a recording that could not be finished is complete at the next try', async () => {
  const p = store.create({ kind: 'video', fps: 30, sizeChanged: false, webcam: {} })
  const folder = store.folder(p.id)
  run(['-f', 'lavfi', '-i', 'color=red:s=320x180:r=30:d=2', '-c:v', 'libvpx', '-y', '-f', 'webm', path.join(folder, 'screen.raw')])
  run(['-f', 'lavfi', '-i', 'sine=duration=2', '-c:a', 'libopus', '-y', '-f', 'webm', path.join(folder, 'mic.raw')])
  fs.mkdirSync(path.join(folder, 'mic.webm')) // the picture can be written, the sound cannot
  await assert.rejects(store.finalize(p))
  fs.rmdirSync(path.join(folder, 'mic.webm'))

  const again = () => store.unfinished().find((u) => u.id === p.id)
  const done = await store.finalize(again())
  assert.deepEqual(Object.keys(done.files).sort(), ['mic', 'screen'])
  assert.ok(Math.abs(done.duration - 2) < 0.15, `duration ${done.duration}`)
  assert.ok(again(), 'tried again as long as no file was saved')
  store.write({ ...done, unsaved: undefined })
  assert.equal(again(), undefined)
})
