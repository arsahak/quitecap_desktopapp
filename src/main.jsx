import './no-initial-focus.js'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { api, errorText, isMac, useEvent } from './api.js'
import { Icon } from './icons.jsx'
import { elapsedOf, formatTime } from './lib-time.js'
import { Logo, Mark } from './logo.jsx'
import { press, useLinger } from './parts.jsx'
import { UpdateCard, useUpdate } from './update.jsx'
import Capture from './views/Capture.jsx'
import Library from './views/Library.jsx'
import Settings from './views/Settings.jsx'
import ImageEditor from './views/ImageEditor.jsx'
import MediaEditor from './views/MediaEditor.jsx'
import './styles.css'

const NAV = [
  ['video', 'Video', 'video'],
  ['image', 'Screenshot', 'image'],
  ['audio', 'Voice', 'mic'],
  ['library', 'Library', 'library'],
  ['settings', 'Settings', 'settings'],
]
// The first version has no accounts. `true` brings the Sign in button back, which so far only says that it is not available yet.
const ACCOUNTS = false
const isCapture = (view) => ['video', 'image', 'audio'].includes(view)

function RecordingStatus({ state }) {
  const [, tick] = useState(0)
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 250)
    return () => clearInterval(t)
  }, [])
  const paused = state.state === 'paused'
  return (
    <section className={`stage status ${paused ? '' : 'live'}`} aria-live="polite">
      <div className="viewfinder">
        <p className="status-label"><span className="dot" />{paused ? 'Paused' : 'Recording'}</p>
        <p className="status-time">{formatTime(elapsedOf(state))}</p>
      </div>
      <div className="row">
        <button className="btn danger" onClick={() => api.invoke('rec:stop')}>Stop and save</button>
        <button className="btn" onClick={() => api.invoke('rec:pause')}>{paused ? 'Resume' : 'Pause'}</button>
        <button className="btn quiet" onClick={() => api.invoke('rec:discard')}>Discard</button>
      </div>
      <p className="caption">
        {state.barHidden && isMac && 'This window is part of the picture. Close it and use the menu bar icon or the shortcuts to stop.'}
      </p>
    </section>
  )
}

function Saving({ value }) {
  return (
    <section className="stage status" aria-live="polite">
      <p className="status-label">Saving your recording</p>
      <div className="progress" role="progressbar" aria-label="Saving progress" aria-valuenow={Math.round(value * 100)}><i style={{ scale: `${value} 1` }} /></div>
      <p className="muted">{Math.round(value * 100)}%</p>
    </section>
  )
}

/** Settings that change on screen at once; saving them follows in the background. */
function useSettings(fail) {
  const [settings, setSettings] = useState(null)
  const saving = useRef(0)
  const load = useCallback(() => api.invoke('settings:get').then(setSettings), [])
  useEffect(() => void load(), [load])
  useEvent('settings', (next) => !saving.current && setSettings(next))
  const update = useCallback(async (patch) => {
    saving.current++
    setSettings((s) => ({ ...s, ...patch, folders: { ...s.folders, ...patch.folders }, shortcuts: { ...s.shortcuts, ...patch.shortcuts } }))
    try {
      const saved = await api.invoke('settings:set', patch)
      if (saving.current === 1) setSettings(saved) // an older answer must not undo a newer change
    } catch (error) {
      fail(error)
      await load()
    } finally {
      saving.current--
    }
  }, [fail, load])
  return [settings, update]
}

function App() {
  const [view, setView] = useState('video')
  const [editing, setEditing] = useState(null)
  const [target, setTarget] = useState({ mode: 'screen', screen: null, window: null })
  const [info, setInfo] = useState(null)
  const [state, setState] = useState({ state: 'idle', elapsed: 0, since: null })
  const [items, setItems] = useState([])
  const [progress, setProgress] = useState(null)
  const [toast, setToast] = useState(null)
  const shownToast = useLinger(toast, 200)
  const fail = useCallback((error) => setToast({ type: 'error', text: errorText(error) }), [])
  const [settings, save] = useSettings(fail)
  const newer = useUpdate()

  const loadItems = useCallback(async () => {
    const list = await api.invoke('library:list')
    setItems(list)
    return list
  }, [])
  const refreshInfo = useCallback(() => api.invoke('app:info').then(setInfo), [])
  const update = useCallback(async (patch) => {
    await save(patch)
    if (patch.shortcuts) refreshInfo()
  }, [save, refreshInfo])

  useEffect(() => {
    api.invoke('app:state').then(setState)
    refreshInfo()
    loadItems()
  }, [loadItems, refreshInfo])

  useEvent('library', loadItems)
  useEvent('notice', setToast)
  useEvent('progress', setProgress)
  useEvent('state', (s) => {
    setState(s)
    if (s.state === 'idle') setProgress(null)
  })
  useEvent('open-item', async (id) => {
    const item = (await loadItems()).find((i) => i.id === id)
    if (item) setEditing(item)
  })

  useEffect(() => {
    if (!toast || toast.type === 'error') return
    const t = setTimeout(() => setToast(null), 7000)
    return () => clearTimeout(t)
  }, [toast])

  const theme = settings?.theme
  useLayoutEffect(() => {
    document.documentElement.style.colorScheme = theme ?? ''
  }, [theme])

  if (!settings || !info) return null

  const go = (next) => {
    setEditing(null)
    setView(next)
  }
  // The whole window fades from one theme to the other, instead of each part changing in its own time.
  const setTheme = (next) => {
    const change = document.startViewTransition(() => flushSync(() => void update({ theme: next })))
    change.ready.catch(() => {}) // skipped, for example by switching back quickly
  }
  const dark = theme === 'dark'
  const common = { settings, update, info, newer, fail, toast: setToast }
  const recording = state.state === 'recording' || state.state === 'paused'
  const saving = state.state === 'saving'
  const busy = recording || saving
  const place = busy ? (state.mode === 'audio' ? 'audio' : 'video') : editing ? 'library' : view

  let key = isCapture(view) ? 'capture' : view
  let content
  if (recording) [key, content] = ['recording', <RecordingStatus state={state} />]
  else if (saving) [key, content] = ['saving', <Saving value={progress?.value ?? 0} />]
  else if (editing) {
    const Editor = editing.kind === 'image' ? ImageEditor : MediaEditor
    key = editing.id
    content = <Editor item={editing} onBack={() => go('library')} onSaved={setEditing} loadItems={loadItems} {...common} />
  } else if (isCapture(view)) content = <Capture kind={view} target={target} setTarget={setTarget} busy={state.state !== 'idle'} {...common} />
  else if (view === 'library') content = <Library items={items} onOpen={setEditing} onCapture={() => go('video')} {...common} />
  else content = <Settings {...common} />

  return (
    <div className={`app ${isMac ? 'mac' : ''}`}>
      <nav className="sidebar" aria-label="Main">
        <p className="brand"><Logo /><Mark /></p>
        <div className="menu" style={{ '--i': NAV.findIndex(([id]) => id === place) }}>
          {NAV.map(([id, label, icon]) => (
            <button key={id} disabled={busy} aria-current={place === id ? 'page' : undefined} className={place === id ? 'on' : ''} {...press(() => go(id))}>
              <Icon name={icon} /><span className="label">{label}</span>
            </button>
          ))}
        </div>
        <UpdateCard update={newer} busy={state.state !== 'idle' ? 'recording' : editing ? 'editing' : null} fail={fail} />
        <div className="account">
          {ACCOUNTS && (
            <button className="signin" disabled={busy} onClick={() => setToast({ type: 'ok', text: 'Sign in is not available yet. Everything works without an account.' })}>
              <Icon name="user" /><span className="label">Sign in</span>
            </button>
          )}
          <button className="theme" onClick={() => setTheme(dark ? 'light' : 'dark')}>
            <Icon key={theme} name={dark ? 'sun' : 'moon'} /><span className="label">{dark ? 'Light mode' : 'Dark mode'}</span>
          </button>
        </div>
      </nav>
      <main><div className="page" key={key}>{content}</div></main>
      {shownToast && (
        <div className={`toast ${shownToast.type} ${toast ? '' : 'leaving'}`} role={shownToast.type === 'error' ? 'alert' : 'status'}>
          <span>{shownToast.text}</span>
          {shownToast.itemId && <button onClick={() => api.invoke('library:reveal', shownToast.itemId).catch(fail)}>Show in folder</button>}
          <button onClick={() => setToast(null)}>Close</button>
        </div>
      )}
    </div>
  )
}

createRoot(document.getElementById('root')).render(<App />)
