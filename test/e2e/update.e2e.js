import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { launch, sleep } from '../support/app.js'

const installer = randomBytes(3_000_000)
const sha512 = createHash('sha512').update(installer).digest('base64')
let site
let url
let version = '99.1.0'
let broken = false

/** A website like the real one, with a slow line so that the progress can be seen. */
before(async () => {
  site = http.createServer(async (req, res) => {
    const file = new URL(req.url, 'http://x').pathname.slice(1)
    const feed = { 'latest.yml': 'win-x64.exe', 'latest-mac.yml': 'mac-arm64.dmg' }[file]
    if (feed) {
      const name = `Quitecap-${version}-${feed}`
      return res.end(`version: ${version}\nfiles:\n  - url: ${name}\n    sha512: ${sha512}\n    size: ${installer.length}\npath: ${name}\nsha512: ${sha512}\nreleaseDate: '2026-12-29T00:00:00.000Z'\n`)
    }
    if (!file.endsWith('.exe')) return res.writeHead(404).end()
    res.writeHead(200, { 'content-length': installer.length })
    const data = broken ? randomBytes(installer.length) : installer
    for (let i = 0; i < data.length; i += 300_000) {
      res.write(data.subarray(i, i + 300_000))
      await sleep(120)
    }
    res.end()
  })
  await new Promise((r) => site.listen(0, '127.0.0.1', r))
  url = `http://127.0.0.1:${site.address().port}`
})
after(() => site?.close())

const start = async (system, at = url) => {
  const t = await launch({ env: { SR_TEST_UPDATES: at, SR_TEST_SYSTEM: system } })
  t.main.setDefaultTimeout(8000)
  return t
}
const card = (t) => t.main.getByRole('region', { name: 'Update' })
const installed = (t) => {
  const file = path.join(t.dir, 'installed.json')
  return fs.existsSync(file) && JSON.parse(fs.readFileSync(file))
}

test('Windows: says that there is an update when the app opens, and one press brings it in', async () => {
  const t = await start('win32')
  const closed = new Promise((r) => t.app.on('close', r))
  try {
    await card(t).getByText('New update available').waitFor()
    await card(t).getByText('Version 99.1.0').waitFor()
    await card(t).getByRole('button', { name: 'Update' }).click()
    await card(t).getByRole('progressbar').waitFor()
    await closed // it closes by itself for the installer
    const { file, isSilent, isForceRunAfter } = installed(t)
    assert.deepEqual([isSilent, isForceRunAfter], [true, true], 'without questions, and the app opens again')
    assert.ok(fs.readFileSync(file).equals(installer), 'the whole installer arrived')
  } finally {
    await t.app.close().catch(() => {})
  }
})

test('Windows: a recording is never interrupted, and a damaged download is not installed', async () => {
  const t = await start('win32')
  try {
    await t.invoke('settings:set', { countdown: 0, mic: false, systemAudio: false })
    broken = true
    await card(t).getByRole('button', { name: 'Update' }).click()
    await t.main.getByRole('alert').getByText('could not be downloaded').waitFor()
    assert.equal(installed(t), false)
    broken = false
    await t.main.getByRole('button', { name: 'Close' }).click()
    await card(t).getByRole('button', { name: 'Update' }).click()
    await t.invoke('rec:start', { mode: 'screen' })
    await t.state('recording')
    await t.until(async () => (await t.invoke('update:get')).state === 'ready')
    await sleep(500)
    assert.equal((await t.invoke('app:state')).state, 'recording')
    await assert.rejects(t.invoke('update:install'), /Stop the recording first/)
    await t.invoke('rec:stop')
    await t.state('idle')
    await sleep(800)
    assert.equal(installed(t), false, 'not by itself after the recording either')
    const closed = new Promise((r) => t.app.on('close', r))
    await card(t).getByRole('button', { name: 'Restart to update' }).click()
    await closed
    assert.ok(installed(t).file)
  } finally {
    await t.app.close().catch(() => {})
  }
})

test('Mac: the button leads to the download on the website', async () => {
  const t = await start('darwin')
  try {
    await t.app.evaluate(({ shell }) => (shell.openExternal = async (page) => void (globalThis.opened = page)))
    await card(t).getByRole('button', { name: 'Get the update' }).click()
    assert.equal(await t.until(() => t.app.evaluate(() => globalThis.opened)), 'https://quitecap.quitesolution.com/#download')
    await t.open('Settings')
    await t.main.getByText('Version 99.1.0 is available').waitFor()
  } finally {
    await t.app.close()
  }
})

test('keeps quiet with the newest version and without the internet, but answers when asked', async () => {
  version = '0.0.1'
  const [same, offline] = [await start('win32'), await start('win32', 'http://127.0.0.1:9')]
  try {
    await sleep(1000)
    for (const t of [same, offline]) {
      assert.equal(await card(t).count(), 0)
      assert.equal(await t.main.getByRole('alert').count(), 0)
      await t.open('Settings')
      await t.main.getByRole('button', { name: 'Check now' }).click()
    }
    await same.main.getByText('You have the newest version').waitFor()
    await offline.main.getByRole('alert').getByText('Could not look for a new version').waitFor()
  } finally {
    await same.app.close()
    await offline.app.close()
  }
})
