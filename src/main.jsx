import { useCallback, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { api, errorText, isMac, useEvent } from './api.js'
import { Icon } from './icons.jsx'
import { elapsedOf, formatTime } from './lib-time.js'
import Capture from './views/Capture.jsx'
import Library from './views/Library.jsx'
import Settings from './views/Settings.jsx'
import ImageEditor from './views/ImageEditor.jsx'
import MediaEditor from './views/MediaEditor.jsx'
import './styles.css'

const NAV = [
  ['capture', 'Capture', 'video'],
  ['library', 'Library', 'library'],
  ['settings', 'Settings', 'settings'],
]

function RecordingStatus({ state }) {
  const [, tick] = useState(0)
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 250)
    return () => clearInterval(t)
  }, [])
  const paused = state.state === 'paused'
  return (
    <section className="status" aria-live="polite">
      <p className="status-label">{paused ? 'Paused' : 'Recording'}</p>
      <p className="status-time">{formatTime(elapsedOf(state))}</p>
      <div className="row">
        <button className="btn danger" onClick={() => api.invoke('rec:stop')}>Stop and save</button>
        <button className="btn" onClick={() => api.invoke('rec:pause')}>{paused ? 'Resume' : 'Pause'}</button>
        <button className="btn quiet" onClick={() => api.invoke('rec:discard')}>Discard</button>
      </div>
      {state.barHidden && (
        <p className="muted">
          {isMac ? 'This window is part of the picture. Close it and use the menu bar icon or the shortcuts to stop.' : ''}
        </p>
      )}
    </section>
  )
}

function App() {
  const [view, setView] = useState('capture')
  const [editing, setEditing] = useState(null)
  const [settings, setSettings] = useState(null)
  const [info, setInfo] = useState(null)
  const [state, setState] = useState({ state: 'idle', elapsed: 0, since: null })
  const [items, setItems] = useState([])
  const [progress, setProgress] = useState(null)
  const [toast, setToast] = useState(null)

  const loadItems = useCallback(async () => {
    const list = await api.invoke('library:list')
    setItems(list)
    return list
  }, [])
  const refreshInfo = useCallback(() => api.invoke('app:info').then(setInfo), [])
  const fail = useCallback((error) => setToast({ type: 'error', text: errorText(error) }), [])
  const update = useCallback(
    async (patch) => {
      setSettings(await api.invoke('settings:set', patch))
      if (patch.shortcuts) refreshInfo()
    },
    [refreshInfo],
  )

  useEffect(() => {
    api.invoke('settings:get').then(setSettings)
    api.invoke('app:state').then(setState)
    refreshInfo()
    loadItems()
  }, [loadItems, refreshInfo])

  useEvent('settings', setSettings)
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

  if (!settings || !info) return null
  const go = (v) => {
    setEditing(null)
    setView(v)
  }
  const common = { settings, update, info, fail, toast: setToast }
  const active = state.state === 'recording' || state.state === 'paused'

  let content
  if (active) content = <RecordingStatus state={state} />
  else if (state.state === 'saving') {
    content = (
      <section className="status" aria-live="polite">
        <p className="status-label">Saving your recording</p>
        <progress value={progress?.value ?? 0} max="1" aria-label="Saving progress" />
        <p className="muted">{Math.round((progress?.value ?? 0) * 100)}%</p>
      </section>
    )
  } else if (editing) {
    const Editor = editing.kind === 'image' ? ImageEditor : MediaEditor
    content = <Editor key={editing.id} item={editing} onBack={() => go('library')} onSaved={setEditing} loadItems={loadItems} {...common} />
  } else if (view === 'capture') content = <Capture busy={state.state !== 'idle'} {...common} />
  else if (view === 'library') content = <Library items={items} onOpen={setEditing} onCapture={() => go('capture')} {...common} />
  else content = <Settings {...common} />

  return (
    <div className={`app ${isMac ? 'mac' : ''}`}>
      <nav className="sidebar" aria-label="Main">
        {NAV.map(([id, label, icon]) => (
          <button key={id} aria-current={!editing && view === id ? 'page' : undefined} className={!editing && view === id ? 'on' : ''} onClick={() => go(id)}>
            <Icon name={icon} /> {label}
          </button>
        ))}
      </nav>
      <main>
        <div className="dragbar" />
        {content}
      </main>
      {toast && (
        <div className={`toast ${toast.type}`} role={toast.type === 'error' ? 'alert' : 'status'}>
          <span>{toast.text}</span>
          {toast.itemId && <button onClick={() => api.invoke('library:reveal', toast.itemId).catch(fail)}>Show in folder</button>}
          <button onClick={() => setToast(null)}>Close</button>
        </div>
      )}
    </div>
  )
}

createRoot(document.getElementById('root')).render(<App />)
