import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { probe } from '../../electron/lib/ffmpeg.js'
import { launch, sleep } from '../support/app.js'
import { ffmpeg, near, pixelAt } from '../support/media.js'

let t
before(async () => {
  t = await launch()
  await t.invoke('settings:set', { copyScreenshot: false, countdown: 0, mic: false, systemAudio: false })
})
after(() => t?.app.close())
const newest = async () => (await t.invoke('library:list'))[0]

test('takes a screenshot of the full screen and saves it in Downloads', async () => {
  await t.main.getByRole('tab', { name: 'Screenshot' }).click()
  await t.main.getByRole('button', { name: 'Take screenshot' }).click()
  await t.until(async () => (await newest())?.kind === 'image')
  const item = await newest()
  assert.equal(path.dirname(item.path), path.join(t.dir, 'Downloads', 'QuiteCapture'))
  assert.ok(item.width >= 1280 && Math.abs(item.width / item.height - 16 / 9) < 0.01, `${item.width}x${item.height}`)
  assert.ok(near(pixelAt(item.path, 0, 0.99, 0.98), [255, 255, 0]))
})

test('takes a screenshot of a dragged area right after release', async () => {
  await t.main.getByRole('button', { name: 'Capture' }).click()
  await t.main.getByRole('tab', { name: 'Screenshot' }).click()
  await t.main.getByRole('radio', { name: 'Area' }).click()
  await t.main.getByRole('button', { name: 'Choose area' }).click()
  const overlay = await t.overlay()
  const { w, h } = await overlay.evaluate(() => ({ w: innerWidth, h: innerHeight }))
  const before = (await newest()).id
  await overlay.mouse.move(w * 0.99, h * 0.99)
  await overlay.mouse.down()
  await overlay.mouse.move(w * 0.8, h * 0.8, { steps: 3 }) // dragging up and left must work too
  await overlay.mouse.up()
  await t.until(async () => (await newest()).id !== before)
  const item = await newest()
  assert.ok([1280, 1920].some((w) => Math.abs(item.width - w * 0.19) < 4) && Math.abs(item.width / item.height - 16 / 9) < 0.05, `${item.width}x${item.height}`)
  assert.ok(near(pixelAt(item.path, 0, 0.02, 0.03), [255, 255, 0]))
})

test('Escape cancels the selection without saving anything', async () => {
  const count = t.saved().length
  const shot = t.invoke('shot:take', { mode: 'area' })
  const overlay = await t.overlay()
  await overlay.locator('#hint').waitFor()
  await overlay.keyboard.press('Escape').catch(() => {})
  assert.equal(await shot, null)
  assert.equal(t.saved().length, count)
})

test('blurring and annotating saves an edited copy and keeps the original', async () => {
  await t.invoke('shot:take', { mode: 'screen' })
  const original = await newest()
  const before = fs.readFileSync(original.path)
  await t.main.getByRole('radio', { name: 'Blur' }).click()
  const box = await t.main.locator('canvas').boundingBox()
  const drag = async (x1, y1, x2, y2) => {
    await t.main.mouse.move(box.x + box.width * x1, box.y + box.height * y1)
    await t.main.mouse.down()
    await t.main.mouse.move(box.x + box.width * x2, box.y + box.height * y2, { steps: 4 })
    await t.main.mouse.up()
  }
  await drag(0.1, 0.1, 0.4, 0.4)
  await t.main.getByRole('radio', { name: 'Arrow' }).click()
  await drag(0.3, 0.8, 0.7, 0.8)
  await t.main.getByRole('radio', { name: 'Text' }).click()
  await t.main.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.6)
  await t.main.getByRole('textbox', { name: 'Text' }).fill('Hello')
  await t.main.keyboard.press('Enter')
  if (process.env.SR_SHOTS) await t.main.screenshot({ path: path.join(process.env.SR_SHOTS, 'image-editor.png') })
  await t.main.getByRole('button', { name: 'Save copy' }).click()
  await t.until(async () => (await newest()).id !== original.id)
  const edited = await newest()
  assert.match(edited.path, / edited\.png$/)
  assert.deepEqual(fs.readFileSync(original.path), before)
  assert.ok(near(pixelAt(edited.path, 0, 0.5, 0.8), [229, 72, 77]), `arrow ${pixelAt(edited.path, 0, 0.5, 0.8)}`)
  assert.ok(!near(pixelAt(edited.path, 0, 0.247, 0.244), pixelAt(original.path, 0, 0.247, 0.244), 10), 'edge of the red corner is blurred')
})

test('saves to a folder the user chose, and falls back when it is gone', async () => {
  const folder = path.join(t.dir, 'My Shots ছবি')
  fs.mkdirSync(folder)
  await t.app.evaluate(({ dialog }, f) => (dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] })), folder)
  await t.main.getByRole('button', { name: 'Settings', exact: true }).click()
  await t.main.locator('.setting', { hasText: 'Screenshots' }).getByRole('button', { name: 'Change' }).click()
  await t.main.getByText(folder).waitFor()
  if (process.env.SR_SHOTS) await t.main.screenshot({ path: path.join(process.env.SR_SHOTS, 'settings.png') })
  await t.invoke('shot:take', { mode: 'screen' })
  assert.equal(path.dirname((await newest()).path), folder)
  fs.rmSync(folder, { recursive: true })
  await t.invoke('shot:take', { mode: 'screen' })
  assert.equal(path.dirname((await newest()).path), path.join(t.dir, 'Downloads', 'QuiteCapture'))
  await t.main.getByText('not available').waitFor()
})

test('"Ask every time" uses the path from the save dialog', async () => {
  const wanted = path.join(t.dir, 'picked')
  await t.app.evaluate(({ dialog }, f) => (dialog.showSaveDialog = async () => ({ canceled: false, filePath: f })), wanted)
  await t.invoke('settings:set', { askEveryTime: true, imageFormat: 'jpg' })
  await t.invoke('shot:take', { mode: 'screen' })
  assert.equal((await newest()).path, `${wanted}.jpg`)
  assert.equal(fs.readFileSync(`${wanted}.jpg`).subarray(0, 2).toString('hex'), 'ffd8')
  await t.invoke('settings:set', { askEveryTime: false, imageFormat: 'png' })
})

test('trimming a recording in the editor saves a shorter copy', async () => {
  await t.invoke('rec:start', { mode: 'screen' })
  await sleep(3500)
  await t.invoke('rec:stop')
  const original = await newest()
  await t.main.getByRole('slider', { name: 'Start' }).fill('1.5')
  await t.main.getByRole('button', { name: 'Play', exact: true }).click()
  await sleep(700)
  assert.ok(await t.main.evaluate(() => document.querySelector('.frame-box > video').currentTime) > 1.6, 'preview plays from the trim point')
  if (process.env.SR_SHOTS) await t.main.screenshot({ path: path.join(process.env.SR_SHOTS, 'video-editor.png') })
  await t.main.getByRole('button', { name: 'Save copy' }).click()
  await t.until(async () => (await newest()).id !== original.id)
  const [a, b] = [await probe(ffmpeg, original.path), await probe(ffmpeg, (await newest()).path)]
  assert.ok(Math.abs(a.duration - 1.5 - b.duration) < 0.2, `${a.duration} -> ${b.duration}`)
  await t.main.getByRole('button', { name: 'Library', exact: true }).click()
  await sleep(600)
  if (process.env.SR_SHOTS) await t.main.screenshot({ path: path.join(process.env.SR_SHOTS, 'library.png') })
  assert.deepEqual(t.errors, [])
})
