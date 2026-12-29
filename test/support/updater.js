import fs from 'node:fs'
import path from 'node:path'
import { MacUpdater, NsisUpdater } from 'electron-updater'

/**
 * The real updater, pointed at the website of a test (SR_TEST_UPDATES) and told which system it is on (SR_TEST_SYSTEM).
 * Only the last step is a stand-in: instead of starting the installer it writes down which file it would have started.
 */
export function source() {
  const { SR_TEST_UPDATES: url, SR_TEST_SYSTEM: system, SR_TEST_DIR: dir } = process.env
  if (!url) return null
  const updater = new (system === 'win32' ? NsisUpdater : MacUpdater)()
  updater._testOnlyOptions = { platform: system }
  updater.forceDevUpdateConfig = true
  const config = path.join(dir, 'app-update.yml')
  updater.updateConfigPath = config
  fs.writeFileSync(config, `provider: generic\nurl: ${url}\nupdaterCacheDirName: ${path.basename(dir)}\n`)
  updater.doInstall = (options) => {
    fs.writeFileSync(path.join(dir, 'installed.json'), JSON.stringify({ ...options, file: updater.installerPath }))
    return true
  }
  return { updater, manual: system === 'darwin' }
}
