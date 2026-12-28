import { spawnSync } from 'node:child_process'
import ffmpeg from 'ffmpeg-static'

export { ffmpeg }
export function run(args) {
  const r = spawnSync(ffmpeg, ['-hide_banner', '-nostdin', ...args], { maxBuffer: 1 << 30 })
  if (r.status !== 0) throw new Error(String(r.stderr).slice(-1500))
  return r.stdout
}
/** RGB of one pixel at a moment in a video or image. */
export function pixel(file, t, x, y) {
  const out = run([...(t ? ['-ss', String(t)] : []), '-i', file, '-frames:v', '1', '-vf', `crop=2:2:${x}:${y},scale=1:1`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])
  return [...out.subarray(0, 3)]
}
/** RGB at a position given as fractions of the picture, so the capture resolution does not matter. */
export function pixelAt(file, t, fx, fy) {
  const out = run([...(t ? ['-ss', String(t)] : []), '-i', file, '-frames:v', '1', '-vf', `crop=2:2:iw*${fx}:ih*${fy},scale=1:1`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])
  return [...out.subarray(0, 3)]
}
// Loose enough for the display's colour profile, tight enough to tell the test colours apart.
export const near = (a, b, tol = 60) => a.every((v, i) => Math.abs(v - b[i]) <= tol)

/** Average brightness of a crop for each frame, at a constant rate. */
export function brightness(file, fps, crop) {
  return [...run(['-i', file, '-vf', `fps=${fps},crop=${crop},scale=1:1,format=gray`, '-f', 'rawvideo', '-'])]
}
/** Loudness (RMS) per window of ms, optionally only around one frequency. */
export function loudness(file, ms, filter = 'anull') {
  const buf = run(['-i', file, '-vn', '-af', filter, '-ac', '1', '-ar', '16000', '-f', 's16le', '-'])
  const pcm = new Int16Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + (buf.length & ~1)))
  const n = 16 * ms
  const out = []
  for (let i = 0; i + n <= pcm.length; i += n) {
    let sum = 0
    for (let j = i; j < i + n; j++) sum += pcm[j] * pcm[j]
    out.push(Math.sqrt(sum / n) / 32768)
  }
  return out
}
export function rises(values, threshold) {
  const out = []
  for (let i = 1; i < values.length; i++) if (values[i] > threshold && values[i - 1] <= threshold) out.push(i)
  return out
}
