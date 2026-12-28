import { useState } from 'react'
import { api, formatSize } from '../api.js'
import { Icon } from '../icons.jsx'
import { formatTime } from '../lib-time.js'

const FILTERS = [['all', 'All'], ['video', 'Videos'], ['image', 'Screenshots'], ['audio', 'Voice']]
const when = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

export default function Library({ items, onOpen, onCapture, fail }) {
  const [filter, setFilter] = useState('all')
  const shown = items.filter((i) => filter === 'all' || i.kind === filter)
  const call = (channel, id) => api.invoke(channel, id).catch(fail)
  return (
    <div className="page">
      <div className="tabs" role="tablist" aria-label="Filter">
        {FILTERS.map(([id, label]) => (
          <button key={id} role="tab" aria-selected={filter === id} onClick={() => setFilter(id)}>{label}</button>
        ))}
      </div>
      {!shown.length ? (
        <div className="empty">
          <p>{items.length ? 'Nothing of this kind yet.' : 'Your recordings and screenshots will show up here.'}</p>
          <button className="btn" onClick={onCapture}>Go to Capture</button>
        </div>
      ) : (
        <ul className="items">
          {shown.map((i) => (
            <li key={i.id} className={i.missing ? 'missing' : ''}>
              <button className="open" disabled={i.missing} onClick={() => onOpen(i)}>
                <span className="thumb">
                  {i.kind === 'image' && !i.missing ? <img src={`app://media/item/${i.id}`} alt="" loading="lazy" />
                    : i.kind === 'video' && !i.missing ? <video src={`app://media/item/${i.id}#t=0.1`} preload="metadata" muted />
                    : <Icon name={i.kind === 'audio' ? 'mic' : i.kind} size={24} />}
                </span>
                <span className="meta">
                  <span className="name" title={i.path}>{i.name}</span>
                  <span className="muted">
                    {i.missing ? 'File was moved or deleted' : [when.format(i.createdAt), i.duration && formatTime(i.duration * 1000), i.width && `${i.width} × ${i.height}`, formatSize(i.size)].filter(Boolean).join(' · ')}
                  </span>
                </span>
              </button>
              {!i.missing && <button className="icon" title="Show in folder" aria-label={`Show ${i.name} in folder`} onClick={() => call('library:reveal', i.id)}><Icon name="folder" /></button>}
              <button className="icon" title="Delete" aria-label={`Delete ${i.name}`} onClick={() => call('library:remove', i.id)}><Icon name="trash" /></button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
