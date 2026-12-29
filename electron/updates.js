import { EventEmitter } from 'node:events'

const HOUR = 3_600_000

/**
 * Looks for a newer version on the website, where it lies next to the installers, and brings it in when the user says so.
 * `updater` comes from electron-updater. With `manual` the user fetches the new version from `page`, as on a Mac:
 * there an app may only replace itself once it is signed with a Developer ID.
 *
 * data: { state: 'none' | 'available' | 'downloading' | 'ready' | 'installing', version, percent, manual }
 */
export class Updates extends EventEmitter {
  data = { state: 'none' }
  #lastLook = 0

  constructor({ updater, manual, page, open }) {
    super()
    Object.assign(this, { updater, manual, page, open })
    updater.logger = null
    updater.autoDownload = false
    updater.autoInstallOnAppQuit = !manual // a version that is already here comes in at the latest when the app is closed
    updater.on('error', () => {}) // the calls below report it
    updater.on('download-progress', ({ percent }) => this.data.state === 'downloading' && this.#set({ percent }))
  }

  #set(patch) {
    this.data = { ...this.data, ...patch }
    this.emit('change', this.data)
  }

  /** Whether there is a newer version. By itself the app asks once an hour at most and keeps quiet if that fails. */
  async check(byUser = false) {
    if (!['none', 'available'].includes(this.data.state)) return true
    if (byUser || Date.now() - this.#lastLook > HOUR) {
      this.#lastLook = Date.now()
      try {
        const found = await this.updater.checkForUpdates()
        if (found?.isUpdateAvailable) this.#set({ state: 'available', version: found.updateInfo.version, manual: this.manual })
      } catch (error) {
        if (byUser) throw new Error('Could not look for a new version. Check your internet connection and try again.', { cause: error })
      }
    }
    return this.data.state !== 'none'
  }

  async start() {
    if (this.data.state !== 'available') return
    if (this.manual) return this.open(this.page)
    this.#set({ state: 'downloading', percent: 0 })
    try {
      await this.updater.downloadUpdate()
      this.#set({ state: 'ready' })
    } catch (error) {
      this.#set({ state: 'available' })
      throw new Error('The update could not be downloaded. Check your internet connection and try again.', { cause: error })
    }
  }

  /** Closes the app, puts the new version in its place and opens it again. */
  install() {
    if (this.data.state !== 'ready') return
    this.#set({ state: 'installing' })
    this.updater.quitAndInstall(true, true)
  }
}
