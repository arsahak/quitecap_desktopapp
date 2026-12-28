import fs from 'node:fs'
import path from 'node:path'

const PREFIX = { video: 'Recording', image: 'Screenshot', audio: 'Voice' }
export const APP_FOLDER = 'QuiteCapture'

function writable(dir) {
  try {
    if (!fs.statSync(dir).isDirectory()) return false
    fs.accessSync(dir, fs.constants.W_OK)
    return true
  } catch {
    return false
  }
}

/** The user's folder if it is usable, otherwise Downloads/QuiteCapture (created on demand). */
export function resolveSaveDir(chosen, downloads) {
  if (chosen && writable(chosen)) return { dir: chosen, fellBack: false }
  const dir = path.join(downloads, APP_FOLDER)
  fs.mkdirSync(dir, { recursive: true })
  return { dir, fellBack: Boolean(chosen) }
}

export function timestamp(date) {
  const p = (n) => String(n).padStart(2, '0')
  return (
    `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())} ` +
    `${p(date.getHours())}-${p(date.getMinutes())}-${p(date.getSeconds())}`
  )
}

export const defaultName = (kind, date) => `${PREFIX[kind]} ${timestamp(date)}`

/** A path in dir that does not exist yet: "name.ext", "name (2).ext", ... */
export function uniquePath(dir, name, ext) {
  let candidate = path.join(dir, `${name}.${ext}`)
  for (let i = 2; fs.existsSync(candidate); i++) candidate = path.join(dir, `${name} (${i}).${ext}`)
  return candidate
}
