import { useCallback, useEffect, useState } from 'react'
import { api, useEvent } from './api.js'
import { Icon } from './icons.jsx'

export function useUpdate() {
  const [update, setUpdate] = useState({ state: 'none' })
  useEffect(() => void api.invoke('update:get').then(setUpdate), [])
  useEvent('update', setUpdate)
  return update
}

/** Tells in the menu that there is a newer version, and brings it in with one press. busy: closing the app now would interrupt something. */
export function UpdateCard({ update, busy, fail }) {
  const { state, version, percent = 0, manual } = update
  const install = useCallback(() => api.invoke('update:install').catch(fail), [fail])
  // Whoever pressed Update is waiting for it. If they started something else in the meantime, they decide when.
  useEffect(() => {
    if (state === 'ready' && !busy) install()
  }, [state]) // not again when they finish it

  if (state === 'none') return null
  const loading = state === 'downloading'
  const title = { available: 'New update available', downloading: 'Updating…', ready: 'Update is ready', installing: 'Restarting…' }[state]
  return (
    <section className="update" aria-label="Update" aria-live="polite">
      <p className="about"><b>{title}</b><span className="muted">{loading ? `${Math.round(percent)}%` : `Version ${version}`}</span></p>
      {loading && <div className="progress" role="progressbar" aria-label="Download progress" aria-valuenow={Math.round(percent)}><i style={{ scale: `${percent / 100} 1` }} /></div>}
      {state === 'available' && (
        <button className="btn primary" onClick={() => api.invoke('update:start').catch(fail)}>
          <Icon name="down" size={18} /><span className="label">{manual ? 'Get the update' : 'Update'}</span>
        </button>
      )}
      {state === 'ready' && (
        <button className="btn primary" disabled={busy === 'recording'} onClick={install}>
          <Icon name="down" size={18} /><span className="label">Restart to update</span>
        </button>
      )}
    </section>
  )
}
