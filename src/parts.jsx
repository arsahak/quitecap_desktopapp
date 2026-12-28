import { useEffect, useState } from 'react'
import { api, shortPath } from './api.js'
import { Icon } from './icons.jsx'

/** Acts when the mouse button goes down instead of up, which feels immediate. The click is for the keyboard. */
export const press = (act) => ({ onPointerDown: (e) => e.button === 0 && act(), onClick: act })

/** The same top row on every page: title or back button on the left, controls on the right. */
export function Header({ title, onBack, children }) {
  return (
    <header className="head">
      {onBack && <button className="icon" onClick={onBack} aria-label="Back to library" title="Back to library"><Icon name="back" /></button>}
      <h1 title={onBack ? title : undefined}>{title}</h1>
      {children}
    </header>
  )
}

const STEP = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }

/** A row of choices with one highlight that slides to the chosen one. options: [id, label, icon?] */
export function Tabs({ label, options, value, onChange, role = 'radio' }) {
  const index = options.findIndex(([id]) => id === value)
  const onKeyDown = (e) => {
    if (!STEP[e.key]) return
    e.preventDefault()
    const next = (index + STEP[e.key] + options.length) % options.length
    onChange(options[next][0])
    e.currentTarget.children[next].focus()
  }
  return (
    <div className="tabs" role={role === 'tab' ? 'tablist' : 'radiogroup'} aria-label={label} style={{ '--n': options.length, '--i': index }} onKeyDown={onKeyDown}>
      {options.map(([id, text, icon]) => (
        <button key={id} role={role} className={id === value ? 'on' : ''} title={icon && text} tabIndex={id === value ? 0 : -1}
          {...{ [role === 'tab' ? 'aria-selected' : 'aria-checked']: id === value }} {...press(() => onChange(id))}>
          {icon && <Icon name={icon} size={18} />}<span>{text}</span>
        </button>
      ))}
    </div>
  )
}

export function Switch({ label, checked, onChange }) {
  return <input type="checkbox" role="switch" aria-label={label} checked={checked} onChange={(e) => onChange(e.target.checked)} />
}

export function SaveTo({ kind, settings, info, fail }) {
  const folder = settings.folders[kind] ?? info.defaultFolder
  return (
    <div className="saveto">
      <Icon name="folder" />
      <span className="path" title={folder}>{settings.askEveryTime ? 'Asks where to save' : shortPath(folder, info.home)}</span>
      <button className="link" onClick={() => api.invoke('settings:pickFolder', kind).catch(fail)}>Change</button>
    </div>
  )
}

/** Sound as a row of rounded bars. values: numbers from 0 to 1. */
export function Wave({ values, className = '' }) {
  const d = values.map((v, i) => {
    const h = Math.max(0.5, Math.min(1, v) * 46)
    return `M${i + 0.5} ${50 - h}v${h * 2}`
  }).join('')
  return <svg className={`wave ${className}`} viewBox={`0 0 ${values.length} 100`} preserveAspectRatio="none" aria-hidden="true"><path d={d} /></svg>
}

/** Quiet recordings are drawn taller, so that their shape can be seen. */
export function taller(peaks) {
  const top = Math.max(0.02, ...peaks)
  return peaks.map((p) => p / top)
}

/** Keeps the last value a moment longer than it exists, so it can leave with an animation. */
export function useLinger(value, ms) {
  const [last, setLast] = useState(value)
  useEffect(() => {
    if (value) return setLast(value)
    const t = setTimeout(() => setLast(null), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return value ?? last
}
