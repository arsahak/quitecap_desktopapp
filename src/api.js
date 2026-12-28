import { useEffect, useRef, useState } from 'react'

export const api = window.api
export const isMac = api.platform === 'darwin'

/** Electron prefixes errors that cross processes; show only the part written for people. */
export const errorText = (e) => String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

export function useEvent(event, handler) {
  const ref = useRef(handler)
  ref.current = handler
  useEffect(() => api.on(event, (data) => ref.current(data)), [event])
}

export function useDevices(kind) {
  const [devices, setDevices] = useState([])
  useEffect(() => {
    let live = true
    const load = async () => {
      const all = await navigator.mediaDevices.enumerateDevices()
      if (live) setDevices(all.filter((d) => d.kind === kind))
    }
    load()
    navigator.mediaDevices.addEventListener('devicechange', load)
    window.addEventListener('focus', load)
    return () => {
      live = false
      navigator.mediaDevices.removeEventListener('devicechange', load)
      window.removeEventListener('focus', load)
    }
  }, [kind])
  return devices
}

export function shortcutLabel(accelerator) {
  if (!accelerator) return ''
  const names = isMac
    ? { CommandOrControl: '⌘', Command: '⌘', Control: '⌃', Alt: '⌥', Shift: '⇧' }
    : { CommandOrControl: 'Ctrl', Command: 'Win' }
  return accelerator.split('+').map((k) => names[k] ?? k).join(isMac ? '' : '+')
}

export function formatSize(bytes) {
  if (bytes == null) return ''
  const units = ['B', 'KB', 'MB', 'GB']
  let i = 0
  while (bytes >= 1000 && i < 3) {
    bytes /= 1000
    i++
  }
  return `${bytes >= 100 || i === 0 ? Math.round(bytes) : bytes.toFixed(1)} ${units[i]}`
}
