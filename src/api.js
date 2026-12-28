import { useCallback, useEffect, useRef, useState } from 'react'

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

/** Runs load now and every time the window gets the focus back. */
function useOnFocus(load) {
  useEffect(() => {
    load()
    window.addEventListener('focus', load)
    return () => window.removeEventListener('focus', load)
  }, [load])
}

export function usePermissions() {
  const [perms, setPerms] = useState(null)
  useOnFocus(useCallback(() => void api.invoke('perms:get').then(setPerms), []))
  return perms
}

export function useScreens() {
  const [screens, setScreens] = useState([])
  useEffect(() => void api.invoke('sources:screens').then(setScreens), [])
  useEvent('screens', setScreens)
  return screens
}

let knownWindows = null

/**
 * The open windows. Taking their pictures needs a moment, so it happens before
 * anyone asks: shown says whether the list is on screen, which keeps it fresh.
 */
export function useWindows(allowed, shown, fail) {
  const [windows, setWindows] = useState(knownWindows)
  const load = useCallback(async () => {
    if (!allowed) return
    try {
      const next = await api.invoke('sources:windows')
      // Windows stay where they are in the list while someone looks at it; new ones come last.
      const place = new Map(shown ? knownWindows?.map((w, i) => [w.id, i]) : [])
      knownWindows = next.sort((a, b) => (place.get(a.id) ?? 1e6) - (place.get(b.id) ?? 1e6))
    } catch (error) {
      knownWindows ??= []
      if (shown) fail(error)
    }
    setWindows(knownWindows)
  }, [allowed, shown, fail])
  useEffect(() => {
    if (!shown) {
      const t = setTimeout(load, 300) // after the page itself is up
      return () => clearTimeout(t)
    }
    load()
    window.addEventListener('focus', load)
    return () => window.removeEventListener('focus', load)
  }, [load, shown])
  return windows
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

/** Shows folders inside the home folder as ~/..., the way people write them. */
export function shortPath(path, home) {
  return home && (path === home || path.startsWith(`${home}/`) || path.startsWith(`${home}\\`)) ? `~${path.slice(home.length)}` : path
}
