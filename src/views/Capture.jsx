import { useCallback, useEffect, useRef, useState } from 'react'
import { api, isMac, shortcutLabel, useDevices } from '../api.js'
import { Icon } from '../icons.jsx'

const KINDS = [
  ['video', 'Video', 'video'],
  ['image', 'Screenshot', 'image'],
  ['audio', 'Voice', 'mic'],
]
const MODES = [
  ['screen', 'Full screen', 'screen'],
  ['window', 'Window', 'window'],
  ['area', 'Area', 'area'],
]

function MicTest({ micId, fail }) {
  const [level, setLevel] = useState(null)
  const stop = useRef(null)
  useEffect(() => () => stop.current?.(), [])
  async function run() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: micId === 'default' ? true : { deviceId: { exact: micId } } })
      const ctx = new AudioContext()
      const analyser = ctx.createAnalyser()
      ctx.createMediaStreamSource(stream).connect(analyser)
      const data = new Float32Array(analyser.fftSize)
      const timer = setInterval(() => {
        analyser.getFloatTimeDomainData(data)
        setLevel(Math.min(1, Math.sqrt(data.reduce((a, v) => a + v * v, 0) / data.length) * 5))
      }, 60)
      const end = setTimeout(() => stop.current?.(), 8000)
      stop.current = () => {
        clearInterval(timer)
        clearTimeout(end)
        stream.getTracks().forEach((t) => t.stop())
        ctx.close()
        stop.current = null
        setLevel(null)
      }
    } catch {
      fail('The microphone could not be opened. Check that it is connected and allowed.')
    }
  }
  if (level === null) return <button className="btn small" onClick={run}>Test</button>
  return <meter className="level" value={level} max="1" aria-label="Microphone level" />
}

function Toggle({ icon, label, on, onChange, children, note }) {
  return (
    <div className="option">
      <label>
        <Icon name={icon} />
        <span>{label}</span>
        <input type="checkbox" role="switch" checked={on} onChange={(e) => onChange(e.target.checked)} />
      </label>
      {on && children}
      {note && <p className="muted">{note}</p>}
    </div>
  )
}

function DeviceSelect({ label, devices, value, onChange }) {
  const known = value === 'default' || devices.some((d) => d.deviceId === value)
  return (
    <select aria-label={label} value={known ? value : 'default'} onChange={(e) => onChange(e.target.value)}>
      <option value="default">System default</option>
      {devices.filter((d) => d.deviceId && d.deviceId !== 'default').map((d, i) => (
        <option key={d.deviceId} value={d.deviceId}>{d.label || `${label} ${i + 1}`}</option>
      ))}
    </select>
  )
}

function Picker({ type, selected, onSelect, fail }) {
  const [sources, setSources] = useState(null)
  const load = useCallback(() => {
    api.invoke('sources:list').then((all) => setSources(all.filter((s) => s.type === type)), (e) => {
      setSources([])
      fail(e)
    })
  }, [type, fail])
  useEffect(() => {
    load()
    window.addEventListener('focus', load)
    return () => window.removeEventListener('focus', load)
  }, [load])
  if (!sources) return <p className="muted">Looking for {type}s…</p>
  if (type === 'screen' && sources.length < 2) return null
  if (!sources.length) return <p className="muted">No open windows found. Open the one you want, then come back here.</p>
  return (
    <div className="sources" role="radiogroup" aria-label={type === 'window' ? 'Windows' : 'Screens'}>
      {sources.map((s) => (
        <button key={s.id} role="radio" aria-checked={selected?.id === s.id} onClick={() => onSelect(s)} title={s.name}>
          <span className="thumb">{s.thumb ? <img src={s.thumb} alt="" /> : <Icon name={type} size={28} />}</span>
          <span className="name">{s.icon && <img src={s.icon} alt="" />}{s.name}</span>
        </button>
      ))}
    </div>
  )
}

export default function Capture({ settings, update, info, fail, busy }) {
  const [kind, setKind] = useState('video')
  const [mode, setMode] = useState('screen')
  const [source, setSource] = useState(null)
  const [perms, setPerms] = useState(null)
  const mics = useDevices('audioinput')
  const cameras = useDevices('videoinput')

  useEffect(() => {
    const load = () => api.invoke('perms:get').then(setPerms)
    load()
    window.addEventListener('focus', load)
    return () => window.removeEventListener('focus', load)
  }, [])

  const audioOnly = kind === 'audio'
  const needsWindow = !audioOnly && mode === 'window' && !source
  const silent = audioOnly && !settings.mic && !settings.systemAudio
  const blocked = perms && perms.screen !== 'granted' && !(audioOnly && !settings.systemAudio)

  async function start() {
    const options = { mode: audioOnly ? 'audio' : mode, sourceId: source?.id, sourceName: source?.name, displayId: source?.displayId }
    try {
      await api.invoke(kind === 'image' ? 'shot:take' : 'rec:start', options)
    } catch (e) {
      fail(e)
    }
  }
  const shortcut = kind === 'image'
    ? { screen: settings.shortcuts.shotScreen, area: settings.shortcuts.shotArea }[mode]
    : kind === 'video' && mode === 'screen' ? settings.shortcuts.record : null
  const action = { image: mode === 'area' ? 'Choose area' : 'Take screenshot', video: mode === 'area' ? 'Choose area' : 'Start recording', audio: 'Start recording' }[kind]
  const folder = settings.folders[kind] ?? info.defaultFolder

  return (
    <div className="page">
      <div className="tabs" role="tablist" aria-label="What to capture">
        {KINDS.map(([id, label, icon]) => (
          <button key={id} role="tab" aria-selected={kind === id} onClick={() => setKind(id)}><Icon name={icon} /> {label}</button>
        ))}
      </div>

      {blocked && (
        <div className="callout">
          <div>
            <strong>Screen recording is not allowed yet</strong>
            <p>Turn on QuiteCapture in System Settings, then reopen the app.</p>
          </div>
          <button className="btn" onClick={async () => { await api.invoke('perms:request', 'screen'); api.invoke('perms:open', 'screen') }}>Open Settings</button>
        </div>
      )}

      {!audioOnly && (
        <>
          <div className="modes" role="radiogroup" aria-label="Part of the screen">
            {MODES.map(([id, label, icon]) => (
              <button key={id} role="radio" aria-checked={mode === id} onClick={() => { setMode(id); setSource(null) }}><Icon name={icon} size={26} /> {label}</button>
            ))}
          </div>
          {mode !== 'area' && perms && !blocked && <Picker key={mode} type={mode} selected={source} onSelect={setSource} fail={fail} />}
        </>
      )}

      {kind !== 'image' && (
        <div className="options">
          <Toggle icon="mic" label="Microphone" on={settings.mic} onChange={(mic) => update({ mic })}
            note={settings.mic && !mics.length ? 'No microphone is connected.' : null}>
            <div className="row">
              <DeviceSelect label="Microphone" devices={mics} value={settings.micId} onChange={(micId) => update({ micId })} />
              <MicTest key={settings.micId} micId={settings.micId} fail={fail} />
            </div>
          </Toggle>
          <Toggle icon="speaker" label="System sound" on={settings.systemAudio} onChange={(systemAudio) => update({ systemAudio })}
            note={settings.systemAudio && settings.mic ? 'Use headphones so the microphone does not pick this up too.' : null} />
          {!audioOnly && (
            <Toggle icon="camera" label="Webcam" on={settings.webcam} onChange={(webcam) => update({ webcam })}
              note={settings.webcam ? 'Drag the preview to where you want it in the video.' : null}>
              <DeviceSelect label="Camera" devices={cameras} value={settings.cameraId} onChange={(cameraId) => update({ cameraId })} />
            </Toggle>
          )}
        </div>
      )}

      <div className="go">
        <button className={`btn big ${kind === 'image' ? 'primary' : 'danger'}`} disabled={busy || needsWindow || silent} onClick={start}>
          {kind !== 'image' && <span className="rec-dot" />}{action}
        </button>
        <p className="muted">
          {needsWindow ? 'Choose a window first.' : silent ? 'Turn on at least one sound source.' : shortcut ? `Shortcut: ${shortcutLabel(shortcut)}.` : ''}
          {isMac && kind === 'video' && mode === 'screen' && ` Stop with the same shortcut or from the menu bar.`}
        </p>
        <p className="saveto">
          <Icon name="folder" size={16} />
          <span title={folder}>{settings.askEveryTime ? 'Asks where to save each time' : folder}</span>
          <button className="link" onClick={() => api.invoke('settings:pickFolder', kind).catch(fail)}>Change</button>
        </p>
      </div>
    </div>
  )
}
