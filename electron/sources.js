import { desktopCapturer, screen, systemPreferences, shell } from 'electron'

const isMac = process.platform === 'darwin'

export function permissions() {
  if (!isMac) return { screen: 'granted', microphone: 'granted', camera: 'granted' }
  return Object.fromEntries(['screen', 'microphone', 'camera'].map((k) => [k, systemPreferences.getMediaAccessStatus(k)]))
}

export async function requestPermission(kind) {
  if (!isMac) return permissions()
  if (kind === 'screen') {
    // Asking for sources is what makes macOS add the app to its list.
    await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 1, height: 1 } }).catch(() => {})
  } else {
    await systemPreferences.askForMediaAccess(kind)
  }
  return permissions()
}

const PANES = { screen: 'ScreenCapture', microphone: 'Microphone', camera: 'Camera', systemAudio: 'ScreenCapture' }
export function openPermissionSettings(kind) {
  if (isMac && PANES[kind]) {
    return shell.openExternal(`x-apple.systempreferences:com.apple.preference.security?Privacy_${PANES[kind]}`)
  }
  if (!isMac) return shell.openExternal(kind === 'camera' ? 'ms-settings:privacy-webcam' : 'ms-settings:privacy-microphone')
}

/** Names and sizes of the screens. Needs no permission and no capture, so it is instant. */
export function listScreens() {
  const primary = screen.getPrimaryDisplay().id
  return screen.getAllDisplays().map((d, i) => ({
    id: d.id,
    name: d.label || `Screen ${i + 1}`,
    primary: d.id === primary,
    bounds: d.bounds,
    width: Math.round(d.size.width * d.scaleFactor),
    height: Math.round(d.size.height * d.scaleFactor),
  }))
}

/** Open windows with a small picture of each. own: ids of this app's windows, which hide while capturing. */
export async function listWindows(own = []) {
  const sources = await desktopCapturer.getSources({
    types: ['window'],
    thumbnailSize: { width: 440, height: 280 },
    fetchWindowIcons: true,
  })
  return sources
    .filter((s) => !s.thumbnail.isEmpty() && !own.includes(s.id))
    .map((s) => ({
      id: s.id,
      name: s.name,
      // JPEG takes a tenth of the time of PNG, and the interface rounds the corners anyway.
      thumb: `data:image/jpeg;base64,${s.thumbnail.toJPEG(84).toString('base64')}`,
      icon: s.appIcon && !s.appIcon.isEmpty() ? s.appIcon.toDataURL() : null,
    }))
}

export async function screenSource(displayId) {
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } })
  const index = screen.getAllDisplays().findIndex((d) => d.id === displayId)
  const source = sources.find((s) => s.display_id === String(displayId)) ?? sources[index] ?? sources[0]
  if (!source) throw new Error('No screen is available to capture')
  return { id: source.id, name: source.name }
}
