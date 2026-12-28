import { protocol } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'

const TYPES = {
  html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', png: 'image/png',
  jpg: 'image/jpeg', mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', woff2: 'font/woff2',
}

export function registerScheme() {
  protocol.registerSchemesAsPrivileged([
    { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } },
  ])
}

export function parseRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header ?? '')
  if (!m || (!m[1] && !m[2])) return null
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]))
  const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1
  return start <= end && start < size ? { start, end } : 'invalid'
}

function serve(file, request, cache = 'no-cache') {
  let size
  try {
    size = fs.statSync(file).size
  } catch {
    return new Response('Not found', { status: 404 })
  }
  const headers = {
    'Content-Type': TYPES[path.extname(file).slice(1).toLowerCase()] ?? 'application/octet-stream',
    'Accept-Ranges': 'bytes',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': cache,
  }
  const range = parseRange(request.headers.get('range'), size)
  if (range === 'invalid') return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } })
  const { start, end } = range ?? { start: 0, end: size - 1 }
  headers['Content-Length'] = String(size ? end - start + 1 : 0)
  if (range) headers['Content-Range'] = `bytes ${start}-${end}/${size}`
  const body = size ? Readable.toWeb(fs.createReadStream(file, { start, end })) : null
  return new Response(body, { status: range ? 206 : 200, headers })
}

/**
 * app://ui/* serves the built interface; app://media/* serves only files the library knows.
 * resolveMedia returns { file, cache? }, or null.
 */
export function handleScheme(uiDir, resolveMedia) {
  protocol.handle('app', async (request) => {
    const url = new URL(request.url)
    const parts = decodeURIComponent(url.pathname).split('/').filter(Boolean)
    if (url.host === 'ui') {
      const file = path.join(uiDir, ...parts)
      if (!file.startsWith(uiDir + path.sep)) return new Response('Forbidden', { status: 403 })
      return serve(file, request)
    }
    const found = url.host === 'media' ? await resolveMedia(parts) : null
    return found ? serve(found.file, request, found.cache) : new Response('Not found', { status: 404 })
  })
}
