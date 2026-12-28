import { useEffect, useState } from 'react'
import { api, isMac, shortcutLabel } from '../api.js'

const FOLDERS = [['video', 'Videos'], ['image', 'Screenshots'], ['audio', 'Voice']]
const SHORTCUTS = [['shotScreen', 'Screenshot of the screen'], ['shotArea', 'Screenshot of an area'], ['record', 'Start or stop recording'], ['pause', 'Pause or resume']]
const KEYS = { ' ': 'Space', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', '+': 'Plus' }

function toAccelerator(e) {
  if (['Meta', 'Control', 'Alt', 'Shift'].includes(e.key)) return null
  const mods = []
  if (isMac ? e.metaKey : e.ctrlKey) mods.push('CommandOrControl')
  if (isMac && e.ctrlKey) mods.push('Control')
  if (e.altKey) mods.push('Alt')
  if (e.shiftKey) mods.push('Shift')
  const code = /^(?:Key|Digit)(.)$/.exec(e.code)
  const key = code ? code[1] : /^F\d+$/.test(e.key) ? e.key : KEYS[e.key] ?? (e.key.length === 1 ? e.key.toUpperCase() : null)
  if (!key || (!mods.some((m) => m !== 'Shift') && !/^F\d+$/.test(key))) return null
  return [...mods, key].join('+')
}

function ShortcutInput({ label, value, failed, onChange }) {
  const [listening, setListening] = useState(false)
  const listen = (on) => {
    setListening(on)
    api.invoke('settings:suspendShortcuts', on)
  }
  return (
    <button className={`shortcut ${listening ? 'listening' : ''} ${failed ? 'failed' : ''}`} aria-label={`${label}: ${shortcutLabel(value) || 'off'}`}
      onClick={() => listen(true)} onBlur={() => listening && listen(false)}
      onKeyDown={async (e) => {
        if (!listening) return
        e.preventDefault()
        if (e.key === 'Escape') return listen(false)
        const next = e.key === 'Backspace' || e.key === 'Delete' ? '' : toAccelerator(e)
        if (next === null) return
        await onChange(next)
        listen(false)
      }}>
      {listening ? 'Press keys…' : shortcutLabel(value) || 'Off'}
    </button>
  )
}

function Row({ label, hint, children }) {
  return (
    <div className="setting">
      <div><p>{label}</p>{hint && <p className="muted">{hint}</p>}</div>
      <div className="row">{children}</div>
    </div>
  )
}

export default function Settings({ settings, update, info, fail }) {
  const [perms, setPerms] = useState(null)
  useEffect(() => {
    const load = () => api.invoke('perms:get').then(setPerms)
    load()
    window.addEventListener('focus', load)
    return () => window.removeEventListener('focus', load)
  }, [])
  const pick = (key, options, parse = String) => (
    <select aria-label={key} value={settings[key]} onChange={(e) => update({ [key]: parse(e.target.value) })}>
      {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  )
  const check = (key, label) => <input type="checkbox" role="switch" aria-label={label} checked={settings[key]} onChange={(e) => update({ [key]: e.target.checked })} />

  return (
    <div className="page settings">
      <h2>Save location</h2>
      {FOLDERS.map(([kind, label]) => (
        <Row key={kind} label={label} hint={settings.folders[kind] ?? `${info.defaultFolder} (default)`}>
          {settings.folders[kind] && <button className="btn small quiet" onClick={() => update({ folders: { [kind]: null } })}>Use default</button>}
          <button className="btn small" onClick={() => api.invoke('settings:openFolder', kind).catch(fail)}>Open</button>
          <button className="btn small" onClick={() => api.invoke('settings:pickFolder', kind).catch(fail)}>Change</button>
        </Row>
      ))}
      <Row label="Ask every time" hint="Choose the name and folder for each file.">{check('askEveryTime', 'Ask every time')}</Row>

      <h2>Recording</h2>
      <Row label="Frame rate" hint="60 is smoother but makes bigger files.">{pick('fps', [[30, '30 fps'], [60, '60 fps']], Number)}</Row>
      <Row label="Countdown">{pick('countdown', [[0, 'Off'], [3, '3 seconds'], [5, '5 seconds'], [10, '10 seconds']], Number)}</Row>
      <Row label="Webcam shape">{pick('webcamShape', [['circle', 'Circle'], ['rect', 'Rectangle']])}</Row>
      <Row label="Mirror webcam" hint="Shows you as you see yourself in a mirror.">{check('webcamMirror', 'Mirror webcam')}</Row>

      <h2>Screenshots</h2>
      <Row label="File format">{pick('imageFormat', [['png', 'PNG'], ['jpg', 'JPG']])}</Row>
      <Row label="Copy to clipboard" hint="Paste right after taking a screenshot.">{check('copyScreenshot', 'Copy to clipboard')}</Row>

      <h2>Shortcuts</h2>
      {SHORTCUTS.map(([name, label]) => (
        <Row key={name} label={label} hint={info.shortcutErrors.includes(name) ? 'Another app already uses this. Choose a different one.' : null}>
          <ShortcutInput label={label} value={settings.shortcuts[name]} failed={info.shortcutErrors.includes(name)}
            onChange={(v) => update({ shortcuts: { [name]: v } })} />
        </Row>
      ))}

      {isMac && perms && (
        <>
          <h2>Permissions</h2>
          {[['screen', 'Screen recording'], ['microphone', 'Microphone'], ['camera', 'Camera']].map(([kind, label]) => (
            <Row key={kind} label={label} hint={perms[kind] === 'granted' ? 'Allowed' : perms[kind] === 'not-determined' ? 'macOS will ask the first time' : 'Not allowed'}>
              {perms[kind] !== 'granted' && <button className="btn small" onClick={() => api.invoke('perms:open', kind)}>Open Settings</button>}
            </Row>
          ))}
        </>
      )}
      <p className="muted version">Version {info.version}</p>
    </div>
  )
}
