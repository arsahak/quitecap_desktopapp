import { memo, useCallback, useEffect, useState } from 'react'
import { api, formatSize } from '../api.js'
import { Icon } from '../icons.jsx'
import { formatTime } from '../lib-time.js'
import { Header, Tabs, taller, Wave } from '../parts.jsx'

const FILTERS = [['all', 'All'], ['video', 'Videos'], ['image', 'Screenshots'], ['audio', 'Voice']]
const time = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' })
const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'long' })

function dayName(ms) {
  const start = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const days = Math.round((start(new Date()) - start(new Date(ms))) / 864e5)
  return days === 0 ? 'Today' : days === 1 ? 'Yesterday' : date.format(ms)
}

function byDay(items) {
  const days = new Map()
  for (const item of items) {
    const name = dayName(item.createdAt)
    days.set(name, [...(days.get(name) ?? []), item])
  }
  return [...days]
}

const soundShapes = new Map() // item id -> bars, kept while the app runs

function Sound({ id }) {
  const [bars, setBars] = useState(soundShapes.get(id))
  useEffect(() => {
    if (soundShapes.has(id)) return
    let live = true
    api.invoke('library:peaks', id).then((peaks) => {
      // The small picture only has room for every third bar.
      const few = taller(peaks.filter((_, i) => i % 3 === 0).map((_, i) => Math.max(...peaks.slice(i * 3, i * 3 + 3))))
      soundShapes.set(id, few)
      if (live) setBars(few)
    }, () => {})
    return () => (live = false)
  }, [id])
  return bars ? <Wave values={bars} /> : null
}

function Preview({ item }) {
  const [broken, setBroken] = useState(false)
  if (item.missing || broken) return <Icon name={item.kind === 'audio' ? 'mic' : item.kind} size={24} />
  if (item.kind === 'audio') return <Sound id={item.id} />
  const shape = item.width / item.height
  return <img src={`app://media/thumb/${item.id}`} alt="" loading="lazy" className={shape > 1.4 && shape < 2.1 ? 'fill' : ''} onError={() => setBroken(true)} />
}

const Item = memo(function Item({ item, onOpen, call }) {
  const details = item.missing
    ? 'File was moved or deleted'
    : [time.format(item.createdAt), item.width && `${item.width} × ${item.height}`, formatSize(item.size)].filter(Boolean).join('  ·  ')
  return (
    <li className={item.missing ? 'missing' : ''}>
      <button className="open" disabled={item.missing} onClick={() => onOpen(item)}>
        <span className={`thumb ${item.kind}`}>
          <Preview item={item} />
          {item.duration && !item.missing ? <span className="length">{formatTime(item.duration * 1000)}</span> : null}
        </span>
        <span className="name" title={item.path}>{item.name.replace(/\.\w+$/, '')}</span>
        <span className="muted">{details}</span>
      </button>
      <div className="actions">
        {!item.missing && <button className="icon" title="Show in folder" aria-label={`Show ${item.name} in folder`} onClick={() => call('library:reveal', item.id)}><Icon name="folder" size={18} /></button>}
        <button className="icon" title="Delete" aria-label={`Delete ${item.name}`} onClick={() => call('library:remove', item.id)}><Icon name="trash" size={18} /></button>
      </div>
    </li>
  )
})

export default function Library({ items, onOpen, onCapture, fail }) {
  const [filter, setFilter] = useState('all')
  const shown = items.filter((i) => filter === 'all' || i.kind === filter)
  const call = useCallback((channel, id) => api.invoke(channel, id).catch(fail), [fail])
  return (
    <>
      <Header title="Library">{items.length > 0 && <Tabs role="tab" label="Filter" options={FILTERS} value={filter} onChange={setFilter} />}</Header>
      <div className="scroll" key={filter}>
        {!shown.length ? (
          <div className="message">
            <Icon name={{ image: 'image', audio: 'mic' }[filter] ?? 'video'} size={28} />
            <p>{items.length ? 'Nothing of this kind yet' : <><strong>Nothing here yet</strong><br />Your recordings and screenshots will show up here.</>}</p>
            {!items.length && <button className="btn" onClick={onCapture}>Record a video</button>}
          </div>
        ) : byDay(shown).map(([day, list]) => (
          <section key={day}>
            <h2>{day}</h2>
            <ul className="items">{list.map((i) => <Item key={i.id} item={i} onOpen={onOpen} call={call} />)}</ul>
          </section>
        ))}
      </div>
    </>
  )
}
