// What happens when things go wrong: crashes, quitting, missing devices, closed windows.
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { probe } from '../../electron/lib/ffmpeg.js'
import { launch, sleep } from '../support/app.js'
import { ffmpeg } from '../support/media.js'

const quiet = { countdown: 0, mic: false, systemAudio: true }

// Every test starts its own app, so they can run side by side.
describe('safety', { concurrency: 2 }, () => {
  test('a recording cut off by a crash is recovered at the next start', async () => {
    const first = await launch()
    await first.invoke('settings:set', quiet)
    await first.invoke('rec:start', { mode: 'screen' })
    await sleep(4500)
    first.app.process().kill('SIGKILL')
    await sleep(700)
    const second = await launch({ dir: first.dir })
    try {
      await second.until(() => second.saved().some((f) => f.endsWith('recovered.mp4')), 15000, 'recovered file')
      await second.until(async () => (await second.invoke('library:list')).length === 1)
      const info = await probe(ffmpeg, second.saved()[0])
      assert.ok(info.duration > 2.5, `duration ${info.duration}`)
      assert.ok(info.video && info.audio)
    } finally {
      await second.app.close()
    }
  })

  test('quitting while recording saves the recording first', async () => {
    const t = await launch()
    await t.invoke('settings:set', quiet)
    await t.invoke('rec:start', { mode: 'screen' })
    await sleep(2000)
    const closed = new Promise((r) => t.app.process().once('exit', r))
    await t.app.evaluate(({ app }) => app.quit()).catch(() => {})
    await Promise.race([closed, sleep(15000).then(() => Promise.reject(new Error('the app did not quit')))])
    const [file] = t.saved()
    assert.ok((await probe(ffmpeg, file)).duration > 1.5)
  })

  test('missing devices are reported before recording, not discovered afterwards', async () => {
    const t = await launch({ devices: false })
    try {
      await t.invoke('settings:set', { ...quiet, mic: true, micId: 'does-not-exist' })
      await t.app.evaluate(({ dialog }) => {
        dialog.showMessageBox = async (...a) => {
          globalThis.asked = a.at(-1)
          return { response: 1 }
        }
      })
      assert.equal(await t.invoke('rec:start', { mode: 'screen' }), false)
      const asked = await t.app.evaluate(() => globalThis.asked)
      assert.match(asked.detail, /microphone could not be opened/)
      await t.state('idle')
      assert.deepEqual(t.saved(), [])
    } finally {
      await t.app.close()
    }
  })

  test('the recording is saved when the captured window closes, and discarding deletes it', async () => {
    const t = await launch()
    try {
      await t.invoke('settings:set', quiet)
      await t.app.evaluate(({ dialog }) => (dialog.showMessageBox = async () => ({ response: 1 })))
      await t.invoke('rec:start', { mode: 'screen' })
      await sleep(1000)
      await t.invoke('rec:discard')
      await t.state('idle')
      assert.deepEqual(t.saved(), [])

      await t.invoke('rec:start', { mode: 'window', sourceId: 'window:1:0', sourceName: 'Test window' })
      await sleep(2500)
      await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('pattern')).destroy())
      await t.until(() => t.saved().length === 1, 15000, 'saved file')
      await t.state('idle')
      assert.ok((await probe(ffmpeg, t.saved()[0])).duration > 1.5)
    } finally {
      await t.app.close()
    }
  })

  test('without screen permission the app explains it instead of showing an error', async () => {
    const t = await launch()
    try {
      await t.app.evaluate(({ ipcMain }) => {
        ipcMain.removeHandler('perms:get')
        ipcMain.handle('perms:get', () => ({ screen: 'denied', microphone: 'granted', camera: 'granted' }))
        ipcMain.removeHandler('sources:list')
        ipcMain.handle('sources:list', () => {
          throw new Error('Failed to get sources.')
        })
      })
      await t.main.reload()
      await t.main.getByText('Screen recording is not allowed yet').waitFor()
      await t.main.getByRole('radio', { name: 'Window' }).click()
      await sleep(400)
      assert.equal(await t.main.getByRole('alert').count(), 0)
    } finally {
      await t.app.close()
    }
  })
})
