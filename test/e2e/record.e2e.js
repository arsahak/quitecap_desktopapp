import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { probe } from '../../electron/lib/ffmpeg.js'
import { launch, sleep } from '../support/app.js'
import { brightness, ffmpeg, loudness, near, pixelAt, rises } from '../support/media.js'

let t
before(async () => {
  t = await launch()
  await t.invoke('settings:set', { countdown: 0 })
})
after(() => t?.app.close())
const band = (f) => `bandpass=f=${f}:width_type=h:w=80`
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length

test('records the full screen with microphone, system sound and webcam', async () => {
  await t.invoke('settings:set', { webcam: true, mic: true, systemAudio: true })
  await t.page('bubble')
  await sleep(500)
  await t.main.getByRole('button', { name: 'Start recording' }).click()
  await t.state('recording')
  await sleep(5000)
  await t.invoke('rec:stop')
  await t.state('idle')
  const [file] = t.saved()
  assert.match(file, /Recording \d{4}-\d\d-\d\d \d\d-\d\d-\d\d\.mp4$/)
  const info = await probe(ffmpeg, file)
  assert.equal(info.video.codec, 'h264')
  assert.ok(info.video.width >= 1280 && Math.abs(info.video.width / info.video.height - 16 / 9) < 0.01, JSON.stringify(info.video))
  assert.ok(info.duration > 4.7 && info.duration < 6, `duration ${info.duration}`)
  assert.ok(near(pixelAt(file, 2, 0.016, 0.028), [255, 0, 0]), 'top left')
  assert.ok(near(pixelAt(file, 2, 0.984, 0.028), [0, 255, 0]), 'top right')
  assert.ok(near(pixelAt(file, 2, 0.016, 0.972), [0, 0, 255]), 'bottom left')

  const items = await t.invoke('library:list')
  const project = await t.invoke('library:project', items[0].id)
  assert.deepEqual([...project.tracks].sort(), ['mic', 'screen', 'system', 'webcam'])
  const cam = project.edit.webcam
  const at = (fx) => pixelAt(file, 2, cam.x + cam.w * fx, cam.y + (cam.w * 0.5 * 16) / 9)
  assert.ok(near(at(0.25), [0, 255, 255]), `mirrored webcam, left ${at(0.25)}`)
  assert.ok(near(at(0.75), [255, 0, 255]), `mirrored webcam, right ${at(0.75)}`)

  assert.ok(mean(loudness(file, 100, band(440))) > 0.02, 'microphone is audible')
  assert.ok(Math.max(...loudness(file, 100, band(1000))) > 0.05, 'system sound is audible')

  const flashes = rises(brightness(file, 100, 'iw*0.08:ih*0.08:iw*0.44:ih*0.45'), 128).map((i) => i * 10)
  const beeps = rises(loudness(file, 10, `${band(1000)},${band(1000)}`), 0.06).map((i) => i * 10)
  assert.ok(flashes.length >= 4, `flashes ${flashes}`)
  const offsets = flashes.map((f) => beeps.reduce((best, b) => (Math.abs(b - f) < Math.abs(best) ? b - f : best), 9999))
  console.log('sound minus picture, ms:', offsets.join(' '))
  assert.ok(offsets.filter((o) => Math.abs(o) <= 120).length >= flashes.length - 1, `offsets ${offsets}`)
})

test('pausing leaves the paused time out and keeps sound in step', async () => {
  const count = t.saved().length
  await t.invoke('settings:set', { webcam: false, mic: false })
  await t.invoke('rec:start', { mode: 'screen' })
  await sleep(2000)
  await t.invoke('rec:pause')
  await t.state('paused')
  await sleep(2500)
  await t.invoke('rec:pause')
  await sleep(2500)
  await t.invoke('rec:stop')
  assert.equal(t.saved().length, count + 1)
  const item = (await t.invoke('library:list'))[0]
  const info = await probe(ffmpeg, item.path)
  assert.ok(info.duration > 4 && info.duration < 5.4, `duration ${info.duration}`)
  const flashes = rises(brightness(item.path, 100, 'iw*0.08:ih*0.08:iw*0.44:ih*0.45'), 128).map((i) => i * 10)
  const beeps = rises(loudness(item.path, 10, `${band(1000)},${band(1000)}`), 0.06).map((i) => i * 10)
  const last = flashes.filter((f) => f < info.duration * 1000 - 300).at(-1) // the file can end before the sound of a later one
  const off = Math.min(...beeps.map((b) => Math.abs(b - last)))
  console.log('after pause, ms:', off)
  assert.ok(off <= 150, `after the pause sound is ${off} ms off (${flashes} / ${beeps})`)
})

test('a screen that stands still is recorded in full, up to its still ending', async () => {
  await t.invoke('settings:set', { webcam: false, mic: false, systemAudio: false })
  const screen = (fn, arg) => t.app.evaluate(async ({ BrowserWindow }, [src, arg]) => {
    const win = BrowserWindow.getAllWindows().find((w) => /pattern|still/.test(w.webContents.getURL()))
    await new Function('win', 'arg', `return (${src})(win, arg)`)(win, arg)
  }, [fn.toString(), arg])
  const record = async (during) => {
    await t.invoke('rec:start', { mode: 'screen' })
    const start = Date.now()
    await during()
    const waited = (Date.now() - start) / 1000
    await t.invoke('rec:stop')
    const { path: file } = (await t.invoke('library:list'))[0]
    const { duration } = await probe(ffmpeg, file)
    assert.ok(Math.abs(duration - waited) < 0.4, `waited ${waited} s, file has ${duration} s`)
    return file
  }
  await screen((win) => win.loadURL('data:text/html,<title>still</title><body style="background:red">'))
  await record(() => sleep(3000))
  await record(() => sleep(700))
  const file = await record(async () => {
    await sleep(1000)
    await screen((win) => win.webContents.executeJavaScript('document.body.style.background = "blue"'))
    await sleep(2500)
  })
  assert.ok(near(pixelAt(file, 0.5, 0.5, 0.5), [255, 0, 0]), 'before the only change')
  assert.ok(near(pixelAt(file, 2.8, 0.5, 0.5), [0, 0, 255]), 'after it')
  assert.deepEqual(t.errors, [])
})
