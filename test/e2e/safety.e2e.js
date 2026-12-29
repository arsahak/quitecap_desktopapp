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

  test('starts in light mode, and the theme chosen in the menu is remembered', async () => {
    const look = (t) => t.main.evaluate(() => [getComputedStyle(document.body).backgroundColor, getComputedStyle(document.body).color].join(' '))
    const light = 'rgb(243, 245, 249) rgb(27, 31, 42)'
    const dark = 'rgb(16, 17, 20) rgb(240, 241, 244)'
    const shots = process.env.SR_SHOTS
    const first = await launch()
    try {
      assert.equal(await look(first), light)
      assert.equal(await first.main.evaluate(() => document.activeElement.tagName), 'BODY', 'nothing is focused at the start')
      if (shots) await first.main.screenshot({ path: `${shots}/light.png` })
      await first.main.getByRole('button', { name: 'Dark mode' }).click()
      await first.until(async () => (await look(first)) === dark, 3000, 'dark colours')
      if (shots) await first.main.screenshot({ path: `${shots}/dark.png` })
      await first.open('Settings')
      if (shots) await first.main.screenshot({ path: `${shots}/dark-settings.png` })
    } finally {
      await first.app.close()
    }
    const second = await launch({ dir: first.dir })
    try {
      assert.equal(await look(second), dark)
      await second.main.getByRole('button', { name: 'Light mode' }).click()
      await second.until(async () => (await look(second)) === light, 3000, 'light colours')
      const theme = second.main.getByRole('button', { name: 'Dark mode' })
      const name = await theme.locator('.label').evaluate((e) => [getComputedStyle(e).opacity, e.getBoundingClientRect().right < document.querySelector('.sidebar').getBoundingClientRect().right])
      assert.deepEqual(name, ['1', true], 'the name stands next to the icon, inside the menu')
      const colors = () => theme.evaluate((e) => [e, e.querySelector('svg'), e.querySelector('.label')].map((part) => getComputedStyle(part).color))
      await second.main.mouse.move(500, 5) // it still rests on the button after the click
      await sleep(400)
      const [resting] = await colors()
      // The real mouse may take the hover away again, so it is tried until it has answered.
      const [button, icon, text] = await second.until(async () => {
        await second.main.mouse.move(500, 5)
        await theme.hover()
        await sleep(300)
        const now = await colors()
        return now[0] !== resting && now
      }, 5000, 'the button to answer the mouse')
      assert.deepEqual([icon, text], [button, button], 'icon and text get their colour together')
      assert.equal(await second.main.getByText('Sign in').count(), 0, 'the first version has no accounts')
      assert.deepEqual([...first.errors, ...second.errors], [])
    } finally {
      await second.app.close()
    }
  })

  test('nothing is cut off at any window size, and the menu shrinks to icons', async () => {
    const t = await launch()
    try {
      await t.invoke('settings:set', { ...quiet, webcam: true, mic: true })
      await t.invoke('rec:start', { mode: 'screen' })
      await sleep(800)
      await t.invoke('rec:stop')
      await t.invoke('settings:set', { webcam: true })
      const outside = () =>
        t.main.evaluate(() =>
          [...document.querySelectorAll('main *')]
            .filter((e) => !e.closest('svg, .cam, .timeline, .desk') && e.getBoundingClientRect().width)
            .filter((e) => {
              const r = e.getBoundingClientRect()
              return r.right > innerWidth + 0.5 || (!e.closest('.scroll') && r.bottom > innerHeight + 0.5) || (e.matches('button, select') && e.scrollWidth > e.clientWidth + 1)
            })
            .map((e) => `${e.tagName}.${e.className} ${e.textContent.slice(0, 20)}`),
        )
      for (const [width, height, menu] of [[640, 480, 72], [860, 600, 72], [861, 600, 236], [1300, 800, 248], [1700, 900, 264]]) {
        await t.app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('/index.html')).setContentSize(...size), [width, height])
        await t.until(() => t.main.evaluate((w) => innerWidth === w, width), 3000, `width ${width}`)
        assert.equal(await t.main.evaluate(() => document.querySelector('.sidebar').offsetWidth), menu)
        const squeezed = await t.main.evaluate(() => [...document.querySelectorAll('.sidebar button')].filter((e) => e.offsetHeight !== 38 || e.getBoundingClientRect().bottom > innerHeight).map((e) => e.textContent))
        assert.deepEqual(squeezed, [], `the menu at ${width} × ${height}`)
        const lines = await t.main.evaluate((icons) => [...new Set([...document.querySelectorAll(icons)].map((e) => e.getBoundingClientRect().x))], '.sidebar button svg')
        assert.equal(lines.length, 1, `the icons stand in one line at ${width} × ${height}: ${lines}`)
        for (const view of ['Video', 'Screenshot', 'Voice', 'Settings', 'Library', 'editor']) {
          if (view === 'editor') await t.main.locator('.items .open').first().click()
          else await t.open(view)
          await sleep(120)
          assert.deepEqual(await outside(), [], `${view} at ${width} × ${height}`)
          const slid = await t.main.evaluate(() => {
            const parts = [...document.querySelectorAll('html, body, #root, .app, main, .page, .stage')]
            for (const e of parts) e.scrollTo(999, 999)
            return parts.filter((e) => e.scrollLeft || e.scrollTop).map((e) => `${e.tagName}.${e.className} ${e.scrollLeft} ${e.scrollTop}`)
          })
          assert.deepEqual(slid, [], `${view} at ${width} × ${height} slides away`)
        }
      }
      assert.deepEqual(t.errors, [])
    } finally {
      await t.app.close()
    }
  })

  test('choosing Full screen, Window or Area moves nothing else on the page', async () => {
    const t = await launch()
    try {
      // Many windows, and slow to arrive, as on a real computer.
      await t.app.evaluate(({ ipcMain }) => {
        ipcMain.removeHandler('sources:windows')
        ipcMain.handle('sources:windows', async () => {
          await new Promise((r) => setTimeout(r, 300))
          return Array.from({ length: 14 }, (_, i) => ({ id: `window:${i}:0`, name: `Window ${i}`, thumb: null, icon: null }))
        })
      })
      await t.main.reload()
      for (const view of ['Video', 'Screenshot']) {
        await t.open(view)
        await sleep(400) // the page has faded in
        const moves = await t.main.evaluate(async () => {
          const found = []
          const parts = [...document.querySelectorAll('.head, .tabs button, .stage, .option, .actionbar')]
          const where = () => parts.map((e) => JSON.stringify(e.getBoundingClientRect()))
          let before = where()
          for (const mode of ['Window', 'Full screen', 'Area', 'Window', 'Area', 'Full screen']) {
            const tab = parts.find((e) => e.textContent === mode)
            tab.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
            const start = performance.now()
            while (performance.now() - start < 500) {
              await new Promise(requestAnimationFrame)
              if (tab.getAttribute('aria-checked') !== 'true') found.push(`${mode} is not chosen at once`)
              const now = where()
              now.forEach((r, i) => r !== before[i] && found.push(`${mode}: ${parts[i].className} ${before[i]} -> ${r}`))
              before = now
            }
          }
          return found
        })
        assert.deepEqual(moves, [], view)
      }
      await t.main.getByRole('radio', { name: 'Window', exact: true }).click()
      await t.main.getByRole('radio', { name: 'Window 13' }).click()
      assert.equal(await t.main.getByRole('button', { name: 'Take screenshot' }).isEnabled(), true)
      assert.deepEqual(t.errors, [])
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
        ipcMain.removeHandler('sources:windows')
        ipcMain.handle('sources:windows', () => {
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
