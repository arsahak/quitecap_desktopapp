import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { runFfmpeg } from './ffmpeg.js'
import { readJson, writeJsonAtomic } from './settings.js'

const FRAMES = 12 // pictures in the editor's film strip
const PEAKS = 96 // bars in a waveform
const AT_ONCE = 3 // so a big library does not take over the computer

/**
 * Small pictures and waveforms, made once and kept, so the interface never loads the full files.
 * Every method takes { id, path, duration } of a saved file or of a recording's original track.
 */
export class Thumbs {
  constructor(dir, ffmpegPath) {
    this.dir = dir
    this.ffmpeg = ffmpegPath
    this.jobs = new Map()
    this.waiting = []
    this.running = 0
    fs.mkdirSync(dir, { recursive: true })
  }
  path(id, name) {
    if (!/^[\w-]+$/.test(id)) throw new Error('Bad item id')
    return path.join(this.dir, `${id}-${name}`)
  }

  /** Runs make(tmp) unless the file is there already. Asking twice at the same time makes it once. */
  once(file, make) {
    if (fs.existsSync(file)) return Promise.resolve(file)
    if (!this.jobs.has(file)) {
      const job = async () => {
        const tmp = path.join(this.dir, `tmp-${path.basename(file)}`)
        try {
          await make(tmp)
          await fs.promises.rename(tmp, file)
          return file
        } finally {
          fs.rmSync(tmp, { force: true })
        }
      }
      this.jobs.set(file, this.queue(job).finally(() => this.jobs.delete(file)))
    }
    return this.jobs.get(file)
  }
  async queue(job) {
    if (this.running >= AT_ONCE) await new Promise((go) => this.waiting.push(go))
    this.running++
    try {
      return await job()
    } finally {
      this.running--
      this.waiting.shift()?.()
    }
  }

  picture({ id, path: file, duration }) {
    const at = duration ? ['-ss', Math.min(1, duration / 3).toFixed(2)] : []
    return this.once(this.path(id, 'small.jpg'), (out) =>
      runFfmpeg(this.ffmpeg, [...at, '-i', file, '-frames:v', '1', '-vf', "scale='min(560,iw)':-2", '-q:v', '3', out]))
  }

  /** Frames spread evenly over a recording, side by side. Jumps to each one, so long videos are quick too. */
  strip({ id, path: file, duration }) {
    const range = Array.from({ length: FRAMES }, (_, i) => i)
    // A still screen has few frames, so there may be none in the last moment.
    const at = (i) => Math.max(0, Math.min((duration * (i + 0.3)) / FRAMES, duration - 0.5)).toFixed(3)
    return this.once(this.path(id, 'strip.jpg'), (out) =>
      runFfmpeg(this.ffmpeg, [
        ...range.flatMap((i) => ['-ss', at(i), '-i', file]),
        '-filter_complex',
        `${range.map((i) => `[${i}:v]trim=end_frame=1,scale=128:72:force_original_aspect_ratio=increase,crop=128:72,setsar=1[f${i}]`).join(';')};${range.map((i) => `[f${i}]`).join('')}hstack=${FRAMES}`,
        '-frames:v', '1', '-q:v', '4', out,
      ]))
  }

  /** How loud the sound is along its length: numbers from 0 to 1. */
  async peaks({ id, path: file, duration }, name = 'sound') {
    const saved = await this.once(this.path(id, `${name}.json`), async (out) => writeJsonAtomic(out, await this.readPeaks(file, duration)))
    return readJson(saved, [])
  }
  readPeaks(file, duration) {
    const rate = 4000
    const total = Math.max(PEAKS, duration * rate)
    const peaks = new Array(PEAKS).fill(0)
    return new Promise((resolve, reject) => {
      const child = spawn(this.ffmpeg, ['-hide_banner', '-nostdin', '-v', 'error', '-i', file, '-vn', '-ac', '1', '-ar', String(rate), '-f', 's16le', '-'], { windowsHide: true })
      let n = 0
      let rest = Buffer.alloc(0)
      child.stdout.on('data', (chunk) => {
        const data = rest.length ? Buffer.concat([rest, chunk]) : chunk
        for (let i = 0; i + 1 < data.length; i += 2, n++) {
          const slot = Math.min(PEAKS - 1, Math.floor((n / total) * PEAKS))
          peaks[slot] = Math.max(peaks[slot], Math.abs(data.readInt16LE(i)) / 32768)
        }
        rest = data.length % 2 ? data.subarray(-1) : Buffer.alloc(0)
      })
      child.stderr.resume()
      child.on('error', reject)
      child.on('close', (code) => {
        if (code !== 0) return reject(new Error('The sound could not be read'))
        resolve(peaks.map((p) => Number(p.toFixed(3))))
      })
    })
  }

  remove(id) {
    for (const f of fs.readdirSync(this.dir)) if (f.startsWith(`${id}-`)) fs.rmSync(path.join(this.dir, f), { force: true })
  }
}
