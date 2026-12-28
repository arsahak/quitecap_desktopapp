// Hidden page that captures screenshots and records each source to its own track.
const api = window.api
const RAW_AUDIO = { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
const VIDEO_TYPES = ['video/webm;codecs=h264', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8']

let session = null
const stopStream = (s) => s?.getTracks().forEach((t) => t.stop())
const even = (n) => Math.floor(n / 2) * 2

/** Converts a crop in logical pixels into whole, even frame pixels. */
function cropFor(crop, frame) {
  const w = frame.visibleRect.width
  const h = frame.visibleRect.height
  if (!crop) return { x: 0, y: 0, width: even(w), height: even(h) }
  const sx = w / crop.baseWidth
  const sy = h / crop.baseHeight
  const x = even(Math.min(crop.x * sx, w - 2))
  const y = even(Math.min(crop.y * sy, h - 2))
  return { x, y, width: Math.max(2, even(Math.min(crop.width * sx, w - x))), height: Math.max(2, even(Math.min(crop.height * sy, h - y))) }
}

const withTimeout = (promise, ms, text) =>
  Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error(text)), ms))])

/**
 * The first picture of a capture can get lost while it starts, and a screen that stands still sends no
 * other. A source sends its picture again to everything that begins to listen, so this keeps beginning,
 * until the returned function is called.
 */
function keepAsking(track) {
  const listener = document.createElement('video')
  listener.muted = true
  const timer = setInterval(() => {
    listener.srcObject = new MediaStream([track])
    listener.play().catch(() => {})
  }, 400)
  return () => {
    clearInterval(timer)
    listener.srcObject = null
  }
}

async function grab({ crop, format }) {
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: true })
  const [track] = stream.getVideoTracks()
  const enough = keepAsking(track)
  try {
    const reader = new MediaStreamTrackProcessor({ track }).readable.getReader()
    // The first frame can predate the stream settling at full size, so use the second if it comes quickly.
    let { value: frame } = await withTimeout(reader.read(), 8000, 'The screen did not send a picture')
    enough()
    if (!frame) throw new Error('The screen could not be captured')
    const next = await Promise.race([reader.read(), new Promise((r) => setTimeout(r, 300, null))])
    if (next?.value) {
      frame.close()
      frame = next.value
    }
    const w = frame.visibleRect.width
    const h = frame.visibleRect.height
    const sx = crop ? w / crop.baseWidth : 1
    const sy = crop ? h / crop.baseHeight : 1
    const r = crop
      ? { x: Math.round(crop.x * sx), y: Math.round(crop.y * sy), width: Math.round(crop.width * sx), height: Math.round(crop.height * sy) }
      : { x: 0, y: 0, width: w, height: h }
    const canvas = new OffscreenCanvas(r.width, r.height)
    canvas.getContext('2d').drawImage(frame, -r.x, -r.y, w, h)
    frame.close()
    const blob = await canvas.convertToBlob(format === 'jpg' ? { type: 'image/jpeg', quality: 0.92 } : { type: 'image/png' })
    const url = await new Promise((resolve, reject) => {
      const fr = new FileReader()
      fr.onload = () => resolve(fr.result)
      fr.onerror = () => reject(fr.error)
      fr.readAsDataURL(blob)
    })
    return { base64: url.slice(url.indexOf(',') + 1), width: r.width, height: r.height }
  } finally {
    enough()
    stopStream(stream)
  }
}

/**
 * Reads a frame's picture and returns a function that makes new frames of it.
 * The recorder goes by the moment a frame was captured, which copies of a frame
 * share, so sending one again would not make the video any longer.
 */
async function pictureOf(source) {
  const frame = source.clone() // the source may be closed while this is still reading it
  try {
    const { width, height } = frame.visibleRect
    if (!frame.format) {
      const canvas = new OffscreenCanvas(width, height)
      canvas.getContext('2d').drawImage(frame, 0, 0)
      return (timestamp) => new VideoFrame(canvas, { timestamp })
    }
    const data = new Uint8Array(frame.allocationSize())
    const { format, colorSpace } = frame
    const layout = await frame.copyTo(data)
    return (timestamp) => new VideoFrame(data, { format, codedWidth: width, codedHeight: height, colorSpace, layout, timestamp })
  } finally {
    frame.close()
  }
}

/**
 * Crops frames without re-drawing them, and repeats the last picture while the
 * screen is still: capture only delivers frames when something changes, which
 * would otherwise leave gaps and shorten the video.
 */
function framePump(track, crop) {
  const generator = new MediaStreamTrackGenerator({ kind: 'video' })
  const writer = generator.writable.getWriter()
  const reader = new MediaStreamTrackProcessor({ track, maxBufferSize: 3 }).readable.getReader()
  const pump = { track: generator, size: null, sizeChanged: false, first: null }
  let last = null
  let still = null // makes new frames of the picture in last; read only when it has to be repeated
  let lastAt = 0
  let stopped = false
  const enough = keepAsking(track)

  const send = (make) => {
    if (stopped || writer.desiredSize <= 0) return
    lastAt = performance.now()
    writer.write(make(Math.round(lastAt * 1000))).catch(() => {})
  }
  pump.repeat = async () => {
    const from = last
    if (!from || stopped) return
    if (!still) {
      const picture = await pictureOf(from)
      if (last === from) still = picture // otherwise something newer has arrived, and was sent already
    }
    if (still) send(still)
  }
  const timer = setInterval(() => performance.now() - lastAt > 200 && pump.repeat().catch(() => {}), 100)

  pump.first = new Promise((resolve, reject) => {
    ;(async () => {
      while (!stopped) {
        const { value: frame, done } = await reader.read()
        if (done) break
        if (!last) enough()
        const rect = cropFor(crop, frame)
        if (pump.size && (pump.size.width !== rect.width || pump.size.height !== rect.height)) pump.sizeChanged = true
        pump.size ??= { width: rect.width, height: rect.height }
        const fresh = new VideoFrame(frame, { visibleRect: rect, displayWidth: rect.width, displayHeight: rect.height })
        frame.close()
        last?.close()
        last = fresh
        still = null
        send((timestamp) => new VideoFrame(fresh, { timestamp }))
        resolve()
      }
      reject(new Error('The screen stopped sending video'))
    })().catch(reject)
  })
  pump.stop = () => {
    stopped = true
    enough()
    clearInterval(timer)
    reader.cancel().catch(() => {})
    writer.close().catch(() => {})
    generator.stop()
    last?.close()
    last = still = null
  }
  return pump
}

async function prepare(cfg) {
  abort()
  const s = { streams: [], tracks: {}, pump: null, problems: [], recorders: [], fps: cfg.fps }
  session = s
  const exact = (id) => (id && id !== 'default' ? { deviceId: { exact: id } } : {})

  if (cfg.video || cfg.system) {
    const video = { frameRate: { ideal: cfg.fps, max: cfg.fps } }
    if (cfg.max) Object.assign(video, { width: { max: cfg.max.width }, height: { max: cfg.max.height } })
    const stream = await navigator.mediaDevices.getDisplayMedia({ video, audio: cfg.system ? RAW_AUDIO : false })
    s.streams.push(stream)
    const [videoTrack] = stream.getVideoTracks()
    const [audioTrack] = stream.getAudioTracks()
    if (cfg.video) {
      s.pump = framePump(videoTrack, cfg.crop)
      s.tracks.screen = s.pump.track
      videoTrack.addEventListener('ended', () => session === s && s.recorders.length && api.invoke('engine:ended', 'source'))
      await withTimeout(s.pump.first, 8000, 'The screen did not send any video')
    } else {
      videoTrack.stop()
    }
    if (cfg.system) {
      // Without permission macOS still hands out a track, but one that has already ended.
      await new Promise((r) => setTimeout(r, 300))
      if (audioTrack?.readyState === 'live') s.tracks.system = audioTrack
      else s.problems.push('systemAudio')
    }
  }
  if (cfg.mic) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { ...exact(cfg.mic), echoCancellation: false, noiseSuppression: true, autoGainControl: true },
      })
      s.streams.push(stream)
      s.tracks.mic = stream.getAudioTracks()[0]
    } catch {
      s.problems.push('microphone')
    }
  }
  if (cfg.webcam) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { ...exact(cfg.webcam), width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
      })
      s.streams.push(stream)
      s.tracks.webcam = stream.getVideoTracks()[0]
    } catch {
      s.problems.push('camera')
    }
  }
  return { problems: s.problems, tracks: Object.keys(s.tracks) }
}

function createRecorder(s, projectId, name, track) {
  let options
  if (track.kind === 'video') {
    const { width, height } = name === 'screen' ? s.pump.size : { width: 1280, height: 720 }
    options = {
      mimeType: VIDEO_TYPES.find((t) => MediaRecorder.isTypeSupported(t)),
      videoBitsPerSecond: Math.round(Math.min(Math.max(width * height * s.fps * 0.12, 4e6), 45e6)),
      videoKeyFrameIntervalDuration: 2000,
    }
  } else {
    options = { mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 160000 }
  }
  const recorder = new MediaRecorder(new MediaStream([track]), options)
  let queue = Promise.resolve()
  const fail = (error) => {
    if (s.failed) return
    s.failed = error
    api.invoke('engine:ended', 'error')
  }
  recorder.ondataavailable = ({ data }) => {
    if (!data.size) return
    queue = queue
      .then(async () => api.invoke('engine:chunk', projectId, name, new Uint8Array(await data.arrayBuffer())))
      .catch(fail)
  }
  recorder.onerror = (e) => fail(e.error)
  recorder.finished = new Promise((resolve) => {
    recorder.onstop = () => resolve(queue.then(() => queue))
  })
  return recorder
}

async function begin({ projectId }) {
  const s = session
  if (!s) throw new Error('Nothing is prepared')
  s.recorders = Object.entries(s.tracks).map(([name, track]) => createRecorder(s, projectId, name, track))
  if (!s.recorders.length) throw new Error('Nothing to record')
  for (const r of s.recorders) r.start(1000)
  await s.pump?.repeat()
}

const each = (state, method) => session?.recorders.forEach((r) => r.state === state && r[method]())

function pause() {
  each('recording', 'pause')
}
async function resume() {
  each('paused', 'resume')
  await session?.pump?.repeat()
}

async function stop() {
  const s = session
  if (!s) return { sizeChanged: true }
  await s.pump?.repeat()
  await new Promise((r) => setTimeout(r, 60))
  const done = s.recorders.map((r) => (r.state === 'inactive' && !r.finished ? null : r.finished))
  for (const r of s.recorders) if (r.state !== 'inactive') r.stop()
  await withTimeout(Promise.all(done), 15000, 'Saving the last seconds took too long').catch(() => {})
  const sizeChanged = Boolean(s.pump?.sizeChanged)
  release(s)
  return { sizeChanged, failed: s.failed ? String(s.failed.message ?? s.failed) : null }
}

function release(s) {
  s.pump?.stop()
  s.streams.forEach(stopStream)
  if (session === s) session = null
}

function abort() {
  const s = session
  if (!s) return
  for (const r of s.recorders) {
    r.ondataavailable = null
    if (r.state !== 'inactive') r.stop()
  }
  release(s)
}

const methods = { grab, prepare, begin, pause, resume, stop, abort }
window.engine = {
  async call(name, config) {
    try {
      return { value: (await methods[name](config)) ?? null }
    } catch (error) {
      return { error: error?.message || String(error) }
    }
  },
}
