import { EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { webcamLayout } from './lib/geometry.js'
import { readJson, writeJsonAtomic } from './lib/settings.js'
import { buildExportArgs, circleMaskArgs, probe, runFfmpeg } from './lib/ffmpeg.js'
import { webcamPixels } from './lib/geometry.js'

const TRACKS = ['screen', 'webcam', 'mic', 'system']

/** Raw tracks and project files on disk: projects/<id>/{project.json, screen.*, webcam.*, mic.*, system.*} */
export class ProjectStore {
  constructor(dir, ffmpegPath) {
    this.dir = dir
    this.ffmpeg = ffmpegPath
    this.open = new Map() // "id/track" -> file handle
    fs.mkdirSync(dir, { recursive: true })
  }
  folder(id) {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error('Bad project id')
    return path.join(this.dir, id)
  }
  read(id) {
    return readJson(path.join(this.folder(id), 'project.json'), null)
  }
  write(project) {
    writeJsonAtomic(path.join(this.folder(project.id), 'project.json'), project)
    return project
  }
  create(info) {
    const project = { id: randomUUID(), createdAt: Date.now(), status: 'recording', files: {}, ...info }
    fs.mkdirSync(this.folder(project.id), { recursive: true })
    return this.write(project)
  }
  remove(id) {
    fs.rmSync(this.folder(id), { recursive: true, force: true })
  }
  size(id) {
    try {
      return fs.readdirSync(this.folder(id)).reduce((n, f) => n + fs.statSync(path.join(this.folder(id), f)).size, 0)
    } catch {
      return 0
    }
  }
  /** Recordings that were cut off, or that did not make it into a file yet. */
  unfinished() {
    return fs
      .readdirSync(this.dir)
      .filter((id) => /^[0-9a-f-]{36}$/.test(id))
      .map((id) => this.read(id))
      .filter((p) => p && (p.status !== 'ready' || p.unsaved))
  }

  async append(id, track, data) {
    if (!TRACKS.includes(track)) throw new Error('Bad track')
    const key = `${id}/${track}`
    let handle = this.open.get(key)
    if (!handle) {
      handle = await fs.promises.open(path.join(this.folder(id), `${track}.raw`), 'a')
      this.open.set(key, handle)
    }
    await handle.appendFile(data)
  }
  async closeFiles(id) {
    for (const [key, handle] of this.open) {
      if (!key.startsWith(`${id}/`)) continue
      this.open.delete(key)
      await handle.close()
    }
  }

  /** Absolute paths, as ffmpeg and the media protocol need them. */
  resolved(project) {
    const files = {}
    for (const t of TRACKS) if (project.files[t]) files[t] = path.join(this.folder(project.id), project.files[t])
    return { ...project, files }
  }

  /** Rewrites raw recordings into seekable files and fills in the project's facts. */
  async finalize(project) {
    const dir = this.folder(project.id)
    for (const track of TRACKS) {
      const raw = path.join(dir, `${track}.raw`)
      if (!fs.existsSync(raw)) continue
      if (fs.statSync(raw).size === 0) {
        fs.rmSync(raw)
        continue
      }
      const info = await probe(this.ffmpeg, raw)
      if (!info.video && !info.audio) continue
      const name = `${track}.${info.video?.codec === 'h264' ? 'mp4' : 'webm'}`
      // The recorder writes frames in the order they are shown. ffmpeg would try to find that out by
      // itself, and give a recording of only a few frames no length at all.
      const times = info.video ? ['-bsf:v', 'setts=ts=PTS'] : []
      await runFfmpeg(this.ffmpeg, ['-i', raw, '-map', '0', '-c', 'copy', ...times, path.join(dir, name)])
      const done = await probe(this.ffmpeg, path.join(dir, name))
      project.files[track] = name
      if (track === 'screen') project.video = done.video
      project.durations = { ...project.durations, [track]: done.duration }
      // The original goes only when the project knows its new file, so if the next track fails, nothing is lost.
      this.write(project)
      fs.rmSync(raw)
    }
    const d = project.durations ?? {}
    project.duration = d.screen ?? Math.max(d.mic ?? 0, d.system ?? 0)
    if (!project.duration || (project.kind === 'video' && !project.files.screen)) {
      throw new Error('Nothing was recorded')
    }
    project.edit = {
      start: 0,
      end: project.duration,
      micVolume: 1,
      systemVolume: 1,
      webcam: { visible: Boolean(project.files.webcam), ...project.webcam },
    }
    project.status = 'ready'
    project.unsaved = true
    return this.write(project)
  }

  /** Renders the project to outPath. Written next to the project first, so outPath never holds half a file. */
  async render(project, edit, outPath, onProgress) {
    const dir = this.folder(project.id)
    const tmp = path.join(dir, `render-${randomUUID()}${path.extname(outPath)}`)
    let mask = null
    try {
      const full = this.resolved(project)
      if (full.files.webcam && edit.webcam?.visible && edit.webcam.shape === 'circle') {
        mask = path.join(dir, `mask-${randomUUID()}.png`)
        await runFfmpeg(this.ffmpeg, circleMaskArgs(webcamPixels(edit.webcam, 'circle', project.video).width, mask))
      }
      const length = edit.end - edit.start
      await runFfmpeg(this.ffmpeg, buildExportArgs(full, edit, tmp, mask), {
        onTime: (t) => onProgress?.(Math.min(1, Math.max(0, t / length))),
      })
      await moveFile(tmp, outPath)
    } finally {
      fs.rmSync(tmp, { force: true })
      if (mask) fs.rmSync(mask, { force: true })
    }
  }
}

async function moveFile(from, to) {
  try {
    await fs.promises.rename(from, to)
  } catch (error) {
    if (error.code !== 'EXDEV') throw error
    await fs.promises.copyFile(from, to)
  }
}

export function cleanEdit(edit, project) {
  const num = (v, min, max, fallback) => (Number.isFinite(v) ? Math.min(Math.max(v, min), max) : fallback)
  const start = num(edit?.start, 0, project.duration - 0.1, 0)
  const cam = edit?.webcam ?? {}
  return {
    start,
    end: num(edit?.end, start + 0.1, project.duration, project.duration),
    micVolume: num(edit?.micVolume, 0, 2, 1),
    systemVolume: num(edit?.systemVolume, 0, 2, 1),
    webcam: {
      visible: Boolean(cam.visible && project.files.webcam),
      x: num(cam.x, -1, 1, 0.78),
      y: num(cam.y, -1, 1, 0.68),
      w: num(cam.w, 0.05, 1, 0.2),
      shape: cam.shape === 'rect' ? 'rect' : 'circle',
      mirror: Boolean(cam.mirror),
    },
  }
}

/** The state of the current recording: idle, preparing, recording, paused, saving. */
export class RecordingState extends EventEmitter {
  constructor() {
    super()
    this.reset()
  }
  reset() {
    this.set({ state: 'idle', mode: null, projectId: null, since: null, elapsed: 0, barHidden: false })
  }
  set(patch) {
    this.data = { ...this.data, ...patch }
    this.emit('change', this.data)
  }
  begin(patch) {
    this.set({ ...patch, state: 'recording', since: Date.now(), elapsed: 0 })
  }
  pause() {
    this.set({ state: 'paused', elapsed: this.elapsed(), since: null })
  }
  resume() {
    this.set({ state: 'recording', since: Date.now() })
  }
  elapsed() {
    return this.data.elapsed + (this.data.since ? Date.now() - this.data.since : 0)
  }
}

export function defaultWebcam(settings, bubbleBounds, region) {
  return { ...webcamLayout(bubbleBounds, region), shape: settings.webcamShape, mirror: settings.webcamMirror }
}
