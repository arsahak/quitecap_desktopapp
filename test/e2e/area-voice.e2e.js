import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { probe } from '../../electron/lib/ffmpeg.js'
import { launch, sleep } from '../support/app.js'
import { ffmpeg, loudness, near, pixelAt } from '../support/media.js'

let t
before(async () => {
  t = await launch()
  await t.invoke('settings:set', { countdown: 0 })
})
after(() => t?.app.close())
const band = (f) => `bandpass=f=${f}:width_type=h:w=80`
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length

test('records only the area dragged on screen, controlled from the bar', async () => {
  await t.invoke('settings:set', { mic: false, systemAudio: false })
  await t.main.getByRole('button', { name: 'Capture' }).click()
  await t.main.getByRole('radio', { name: 'Area' }).click()
  await t.main.getByRole('button', { name: 'Choose area' }).click()
  const overlay = await t.overlay()
  const view = await overlay.evaluate(() => ({ w: innerWidth, h: innerHeight }))
  // The left quarter of the pattern's width and height: solid red.
  await overlay.mouse.move(4, 4)
  await overlay.mouse.down()
  await overlay.mouse.move(view.w * 0.1, view.h * 0.1)
  await overlay.mouse.move(view.w * 0.24, view.h * 0.24)
  await overlay.mouse.up()
  const label = await overlay.locator('#size').textContent()
  assert.match(label, /^\d+ × \d+$/)
  await overlay.getByRole('button', { name: 'Record' }).click()
  await t.state('recording')
  const bar = await t.page('bar')
  await bar.getByRole('button', { name: 'Pause' }).click()
  await t.state('paused')
  await bar.getByRole('button', { name: 'Resume' }).click()
  await sleep(1500)
  await bar.getByRole('button', { name: 'Stop' }).click().catch(() => {}) // the bar closes under the click
  await t.state('idle')
  const item = (await t.invoke('library:list'))[0]
  const info = await probe(ffmpeg, item.path)
  assert.equal(info.audio, null)
  const [lw, lh] = label.split(' × ').map(Number)
  if (info.video.width >= 400) assert.ok(Math.abs(lw - info.video.width) <= 2 && Math.abs(lh - info.video.height) <= 2, `${label} on screen, ${info.video.width} × ${info.video.height} in the file`)
  assert.ok([1280, 1920].some((w) => Math.abs(info.video.width - w * 0.24) < 8), JSON.stringify(info.video))
  assert.ok(Math.abs(info.video.width / info.video.height - 16 / 9) < 0.05, JSON.stringify(info.video))
  for (const [x, y] of [[0.02, 0.02], [0.97, 0.97]]) {
    assert.ok(near(pixelAt(item.path, 0.5, x, y), [255, 0, 0]), `at ${x},${y}: ${pixelAt(item.path, 0.5, x, y)}`)
  }
})

test('records voice only, to MP3', async () => {
  await t.invoke('settings:set', { mic: true, systemAudio: true })
  await t.main.getByRole('button', { name: 'Capture' }).click()
  await t.main.getByRole('tab', { name: 'Voice' }).click()
  await t.main.getByRole('button', { name: 'Start recording' }).click()
  await t.state('recording')
  await sleep(2500)
  await t.main.getByRole('button', { name: 'Stop and save' }).click()
  await t.state('idle')
  const item = (await t.invoke('library:list'))[0]
  assert.match(item.path, /Voice .*\.mp3$/)
  const info = await probe(ffmpeg, item.path)
  assert.equal(info.audio.codec, 'mp3')
  assert.ok(info.duration > 2.2 && info.duration < 4, `duration ${info.duration}`)
  assert.ok(mean(loudness(item.path, 100, band(440))) > 0.02)
  assert.deepEqual(t.errors, [])
})
