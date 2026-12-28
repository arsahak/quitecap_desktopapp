import { spawn } from 'node:child_process'
import { webcamPixels } from './geometry.js'

/** Runs ffmpeg. onTime gets the number of seconds written so far. */
export function runFfmpeg(bin, args, { onTime, signal } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, ['-hide_banner', '-nostdin', '-y', '-progress', 'pipe:1', ...args], {
      windowsHide: true,
      signal,
    })
    let stderr = ''
    child.stderr.on('data', (d) => (stderr = (stderr + d).slice(-20000)))
    child.stdout.on('data', (d) => {
      const m = [...String(d).matchAll(/out_time_us=(\d+)/g)].pop()
      if (m) onTime?.(Number(m[1]) / 1e6)
    })
    child.on('error', reject)
    child.on('close', (code) => {
      if (code === 0) resolve(stderr)
      else reject(new Error(`ffmpeg failed (${code}): ${stderr.trim().split('\n').slice(-3).join(' | ')}`))
    })
  })
}

export function parseProbe(text) {
  const d = text.match(/Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/)
  const v = text.match(/Stream #.*Video: (\w+).*?, (\d{2,5})x(\d{2,5})/)
  const a = text.match(/Stream #.*Audio: (\w+)/)
  return {
    duration: d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) : 0,
    video: v ? { codec: v[1], width: Number(v[2]), height: Number(v[3]) } : null,
    audio: a ? { codec: a[1] } : null,
  }
}

export function probe(bin, file) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, ['-hide_banner', '-i', file], { windowsHide: true })
    let text = ''
    child.stderr.on('data', (d) => (text += d))
    child.on('error', reject)
    child.on('close', () => resolve(parseProbe(text)))
  })
}

/** Draws a white circle on black, used as the webcam's transparency mask. */
export function circleMaskArgs(size, out) {
  const r = size / 2
  const lum = `255*clip(${r}-hypot(X-${r}+0.5\\,Y-${r}+0.5)+0.5\\,0\\,1)`
  return ['-f', 'lavfi', '-i', `color=black:s=${size}x${size},format=gray,geq=lum='${lum}'`, '-frames:v', '1', out]
}

function audioGraph(audio) {
  if (!audio.length) return null
  const parts = audio.map((a, i) => `[${a.index}:a]aresample=async=1:first_pts=0,aformat=channel_layouts=stereo,volume=${a.volume}[a${i}]`)
  const labels = audio.map((_, i) => `[a${i}]`).join('')
  const mix = audio.length > 1 ? `amix=inputs=${audio.length}:duration=longest:normalize=0,` : ''
  parts.push(`${labels}${mix}alimiter=limit=0.95:level=false[aout]`)
  return parts.join(';')
}

/** Whether the screen track can go into the MP4 untouched, which is fast and lossless. */
export function canCopyVideo(project, edit) {
  const cam = project.files.webcam && edit.webcam?.visible
  const trimmed = edit.start > 0.01 || edit.end < project.duration - 0.01
  return !cam && !trimmed && !project.sizeChanged && project.video?.codec === 'h264'
}

/**
 * project: { duration, fps, sizeChanged, video: {codec,width,height}, files: {screen,webcam,mic,system} }
 * edit: { start, end, webcam: {visible,x,y,w,shape,mirror}, micVolume, systemVolume }
 */
export function buildExportArgs(project, edit, out, maskPath) {
  const { files } = project
  const length = Math.max(0.1, edit.end - edit.start)
  const seek = edit.start > 0 ? ['-ss', edit.start.toFixed(3)] : []
  const args = []
  let index = 0
  const input = (file, extra = []) => {
    args.push(...extra, '-i', file)
    return index++
  }

  const graph = []
  const maps = []
  const copy = files.screen && canCopyVideo(project, edit)
  if (files.screen) {
    const screen = input(files.screen, seek)
    if (copy) {
      maps.push('-map', `${screen}:v`, '-c:v', 'copy')
    } else {
      const { width: W, height: H } = project.video
      graph.push(
        `[${screen}:v]fps=${project.fps},scale=${W}:${H}:force_original_aspect_ratio=decrease,` +
          `pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p[base]`,
      )
      let last = 'base'
      if (files.webcam && edit.webcam?.visible) {
        const cam = input(files.webcam, seek)
        const r = webcamPixels(edit.webcam, edit.webcam.shape, project.video)
        const flip = edit.webcam.mirror ? ',hflip' : ''
        graph.push(
          `[${cam}:v]fps=${project.fps},scale=${r.width}:${r.height}:force_original_aspect_ratio=increase,` +
            `crop=${r.width}:${r.height}${flip},setsar=1,format=yuva420p[cam]`,
        )
        let camLabel = 'cam'
        if (edit.webcam.shape === 'circle') {
          const mask = input(maskPath, ['-loop', '1', '-framerate', String(project.fps)])
          graph.push(`[${mask}:v]format=gray[mask]`, '[cam][mask]alphamerge[camm]')
          camLabel = 'camm'
        }
        graph.push(`[base][${camLabel}]overlay=${r.x}:${r.y}:eof_action=pass:format=auto,format=yuv420p[vout]`)
        last = 'vout'
      }
      maps.push('-map', `[${last}]`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p')
    }
  }

  const audio = []
  for (const [name, volume] of [
    ['mic', edit.micVolume],
    ['system', edit.systemVolume],
  ]) {
    if (files[name] && volume > 0) audio.push({ index: input(files[name], seek), volume })
  }
  const ag = audioGraph(audio)
  if (ag) {
    graph.push(ag)
    maps.push('-map', '[aout]')
    maps.push(...(files.screen ? ['-c:a', 'aac', '-b:a', '192k'] : ['-c:a', 'libmp3lame', '-b:a', '192k']))
  }

  if (graph.length) args.push('-filter_complex', graph.join(';'))
  args.push(...maps, '-t', length.toFixed(3))
  if (files.screen) args.push('-movflags', '+faststart')
  args.push(out)
  return args
}
