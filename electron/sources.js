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

export async function listSources() {
  const displays = screen.getAllDisplays()
  const sources = await desktopCapturer.getSources({
    types: ['screen', 'window'],
    thumbnailSize: { width: 400, height: 260 },
    fetchWindowIcons: true,
  })
  return sources
    .filter((s) => s.id.startsWith('screen') || !s.thumbnail.isEmpty())
    .map((s) => {
      const isScreen = s.id.startsWith('screen')
      const display = displays.find((d) => String(d.id) === s.display_id)
      return {
        id: s.id,
        type: isScreen ? 'screen' : 'window',
        name: s.name,
        displayId: display?.id ?? null,
        size: display ? { width: display.size.width * display.scaleFactor, height: display.size.height * display.scaleFactor } : null,
        thumb: s.thumbnail.isEmpty() ? null : s.thumbnail.toDataURL(),
        icon: s.appIcon && !s.appIcon.isEmpty() ? s.appIcon.toDataURL() : null,
      }
    })
}

export async function screenSource(displayId) {
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } })
  const index = screen.getAllDisplays().findIndex((d) => d.id === displayId)
  const source = sources.find((s) => s.display_id === String(displayId)) ?? sources[index] ?? sources[0]
  if (!source) throw new Error('No screen is available to capture')
  return { id: source.id, name: source.name }
}
