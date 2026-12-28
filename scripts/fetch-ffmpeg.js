// Downloads the ffmpeg binary for each platform we package. Usage: node scripts/fetch-ffmpeg.js mac-arm64 win-x64
import fs from 'node:fs'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'

const RELEASE = 'https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1'
const TARGETS = { 'mac-arm64': 'darwin-arm64', 'mac-x64': 'darwin-x64', 'win-x64': 'win32-x64' }

async function get(url) {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${res.status} for ${url}`)
  return Buffer.from(await res.arrayBuffer())
}

const wanted = process.argv.slice(2)
await Promise.all(
  (wanted.length ? wanted : Object.keys(TARGETS)).map(async (target) => {
    const source = TARGETS[target]
    if (!source) throw new Error(`Unknown target ${target}. Use: ${Object.keys(TARGETS).join(', ')}`)
    const dir = path.join(import.meta.dirname, '..', 'vendor', 'ffmpeg', target)
    const file = path.join(dir, target.startsWith('win') ? 'ffmpeg.exe' : 'ffmpeg')
    if (fs.existsSync(file)) return
    const [binary, license] = await Promise.all([get(`${RELEASE}/ffmpeg-${source}.gz`), get(`${RELEASE}/${source}.LICENSE`)])
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'LICENSE.txt'), license)
    fs.writeFileSync(`${file}.tmp`, gunzipSync(binary), { mode: 0o755 })
    fs.renameSync(`${file}.tmp`, file)
    console.log(`ffmpeg for ${target} is ready`)
  }),
)
