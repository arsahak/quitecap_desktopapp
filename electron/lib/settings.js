import fs from 'node:fs'
import path from 'node:path'

/** The app had another name before. Its settings and library move into the new data folder, once. */
export function bringAlong(from, to) {
  for (const name of ['projects', 'thumbs', 'library.json', 'settings.json']) {
    const [old, now] = [path.join(from, name), path.join(to, name)]
    if (!fs.existsSync(old) || fs.existsSync(now)) continue
    fs.mkdirSync(to, { recursive: true })
    fs.renameSync(old, now)
  }
}

export const DEFAULTS = {
  theme: 'light',
  folders: { video: null, image: null, audio: null }, // null = Downloads/Quitecap
  askEveryTime: false,
  imageFormat: 'png',
  copyScreenshot: true,
  fps: 30,
  countdown: 3,
  micId: 'default',
  cameraId: 'default',
  mic: true,
  systemAudio: true,
  webcam: false,
  webcamShape: 'circle',
  webcamMirror: true,
  shortcuts: {
    shotScreen: 'CommandOrControl+Shift+1',
    shotArea: 'CommandOrControl+Shift+2',
    record: 'CommandOrControl+Shift+6',
    pause: 'CommandOrControl+Shift+7',
  },
}

const CHOICES = {
  theme: ['light', 'dark'],
  imageFormat: ['png', 'jpg'],
  fps: [30, 60],
  countdown: [0, 3, 5, 10],
  webcamShape: ['circle', 'rect'],
}

/** Merges a patch into settings, dropping unknown keys and values of the wrong type. */
export function mergeSettings(base, patch) {
  const out = structuredClone(base)
  if (!patch || typeof patch !== 'object') return out
  for (const key of Object.keys(DEFAULTS)) {
    if (!(key in patch)) continue
    const value = patch[key]
    if (key === 'folders') {
      for (const kind of Object.keys(DEFAULTS.folders)) {
        const v = value?.[kind]
        if (v === null || (typeof v === 'string' && path.isAbsolute(v))) out.folders[kind] = v
      }
    } else if (key === 'shortcuts') {
      for (const name of Object.keys(DEFAULTS.shortcuts)) {
        if (typeof value?.[name] === 'string') out.shortcuts[name] = value[name]
      }
    } else if (CHOICES[key]) {
      if (CHOICES[key].includes(value)) out[key] = value
    } else if (typeof value === typeof DEFAULTS[key]) {
      out[key] = value
    }
  }
  return out
}

export function writeJsonAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2))
  fs.renameSync(tmp, file)
}

export function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (error) {
    // Keep an unreadable file aside instead of silently overwriting it later.
    if (error.code !== 'ENOENT') {
      try {
        fs.renameSync(file, `${file}.broken`)
      } catch {}
    }
    return fallback
  }
}

export class SettingsStore {
  constructor(file) {
    this.file = file
    this.data = mergeSettings(DEFAULTS, readJson(file, {}))
  }
  get() {
    return structuredClone(this.data)
  }
  set(patch) {
    this.data = mergeSettings(this.data, patch)
    writeJsonAtomic(this.file, this.data)
    return this.get()
  }
}
