import { useCallback, useEffect, useRef, useState } from 'react'
import { api, useEvent } from '../api.js'
import { Icon } from '../icons.jsx'
import { Header, Switch, taller, Wave } from '../parts.jsx'
import { formatTime } from '../lib-time.js'

const SOUND = [['mic', 'micVolume', 'Microphone', 'mic'], ['system', 'systemVolume', 'System sound', 'speaker']]
const FLAT = new Array(96).fill(0)
const clamp = (v, min, max) => Math.min(Math.max(v, min), max)

/** The saved file, for items whose original tracks are gone. */
function Plain({ item }) {
  const src = `app://media/item/${item.id}`
  return <div className="stage"><div className="center">{item.kind === 'audio' ? <audio controls src={src} /> : <video controls src={src} />}</div></div>
}

export default function MediaEditor({ item, onBack, onSaved, loadItems, fail, toast }) {
  const [project, setProject] = useState(undefined)
  const [edit, setEdit] = useState(null)
  const [time, setTime] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [exporting, setExporting] = useState(null)
  const [peaks, setPeaks] = useState({})
  const media = useRef({})
  const gains = useRef({})
  const audioCtx = useRef(null)
  const frame = useRef(null)

  useEffect(() => {
    api.invoke('library:project', item.id).then((p) => {
      setProject(p)
      if (!p) return
      setEdit(p.edit)
      if (p.kind !== 'audio') return
      for (const track of p.tracks) api.invoke('library:trackPeaks', item.id, track).then((bars) => setPeaks((all) => ({ ...all, [track]: bars })), () => {})
    }, fail)
    return () => audioCtx.current?.close()
  }, [item.id, fail])
  useEvent('progress', (p) => project && p.id === project.id && setExporting((e) => (e === null ? e : p.value)))

  const video = project?.kind === 'video'
  const master = project ? (video ? 'screen' : project.tracks[0]) : null
  const start = edit?.start ?? 0
  const end = edit?.end ?? 0
  const each = (fn) => Object.entries(media.current).forEach(([name, el]) => el && fn(el, name))

  const seek = useCallback((t) => {
    each((el) => (el.currentTime = t))
    setTime(t)
  }, [])
  const pause = useCallback(() => {
    each((el) => el.pause())
    setPlaying(false)
  }, [])
  const play = async () => {
    // Web Audio lets the preview go above 100% volume, like the export does.
    audioCtx.current ??= new AudioContext()
    each((el, name) => {
      if (!['mic', 'system'].includes(name) || gains.current[name]) return
      const gain = audioCtx.current.createGain()
      audioCtx.current.createMediaElementSource(el).connect(gain).connect(audioCtx.current.destination)
      gain.gain.value = edit[`${name}Volume`]
      gains.current[name] = gain
    })
    await audioCtx.current.resume()
    if (time < start || time >= end - 0.05) seek(start)
    each((el) => el.play().catch(() => {}))
    setPlaying(true)
  }

  useEffect(() => {
    if (!playing) return
    let raf
    const loop = () => {
      const main = media.current[master]
      const t = main.currentTime
      setTime(t)
      each((el) => el !== main && !el.ended && Math.abs(el.currentTime - t) > 0.15 && (el.currentTime = t))
      if (t >= end || main.ended) {
        pause()
        return
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [playing, end, master, pause])

  // The page is there at once; the recording follows as soon as it is read.
  if (project === undefined) return <div className="editor"><Header title={item.name} onBack={onBack} /><div className="stage" /><div className="controls" /></div>

  const setCam = (patch) => setEdit((e) => ({ ...e, webcam: { ...e.webcam, ...patch } }))
  const setVolume = (key, name, v) => {
    setEdit((e) => ({ ...e, [key]: v }))
    if (gains.current[name]) gains.current[name].gain.value = v
  }

  const dragCam = (e) => {
    e.preventDefault()
    const box = frame.current.getBoundingClientRect()
    const from = { ...edit.webcam }
    const resizing = e.target.classList.contains('grip')
    const ratio = from.shape === 'circle' ? 1 : 0.75
    const move = (m) => {
      const dx = (m.clientX - e.clientX) / box.width
      const dy = (m.clientY - e.clientY) / box.height
      if (resizing) {
        const maxW = Math.min(1 - from.x, ((1 - from.y) * box.height) / ratio / box.width)
        setCam({ w: clamp(from.w + dx, 0.06, Math.max(0.06, maxW)) })
      } else {
        setCam({ x: clamp(from.x + dx, 0, 1 - from.w), y: clamp(from.y + dy, 0, Math.max(0, 1 - (from.w * box.width * ratio) / box.height)) })
      }
    }
    const up = () => {
      removeEventListener('pointermove', move)
      removeEventListener('pointerup', up)
    }
    addEventListener('pointermove', move)
    addEventListener('pointerup', up)
  }

  const save = async () => {
    pause()
    setExporting(0)
    try {
      const id = await api.invoke('library:export', item.id, edit)
      if (id) {
        toast({ type: 'ok', text: 'Edited copy saved', itemId: id })
        onSaved((await loadItems()).find((i) => i.id === id))
      }
    } catch (e) {
      fail(e)
    } finally {
      setExporting(null)
    }
  }

  const attach = (name) => (el) => {
    if (el) media.current[name] = el
    else delete media.current[name]
  }
  const src = (track) => `app://media/project/${project.id}/${track}`
  const cam = edit?.webcam
  const pct = (t) => `${(t / project.duration) * 100}%`
  // What will be heard: the louder of the two sources at the chosen volumes.
  const sound = project && !video && taller(FLAT.map((_, i) => Math.max(...SOUND.map(([name, key]) => (peaks[name]?.[i] ?? 0) * edit[key]))))

  return (
    <div className="editor">
      <Header title={item.name} onBack={onBack}>
        <button className="icon" onClick={() => api.invoke('library:reveal', item.id).catch(fail)} title="Show in folder" aria-label="Show in folder"><Icon name="folder" /></button>
        <button className="btn" onClick={() => api.invoke('library:open', item.id).catch(fail)}>Open in player</button>
        {project && <button className="btn primary" disabled={exporting !== null} onClick={save}>{exporting === null ? 'Save copy' : `Saving ${Math.round(exporting * 100)}%`}</button>}
      </Header>
      {!project ? <Plain item={item} /> : (
        <>
          <div className="stage">
            {video ? (
              <div className="frame-box" ref={frame} style={{ '--ratio': project.video.width / project.video.height }}>
                <video ref={attach('screen')} src={src('screen')} muted preload="auto" />
                {project.tracks.includes('webcam') && (
                  <div className={`cam ${cam.shape}`} hidden={!cam.visible} onPointerDown={dragCam}
                    style={{ left: `${clamp(cam.x, 0, 1 - cam.w) * 100}%`, top: `${Math.max(0, cam.y) * 100}%`, width: `${cam.w * 100}%`, aspectRatio: cam.shape === 'circle' ? 1 : 4 / 3 }}>
                    <video ref={attach('webcam')} src={src('webcam')} muted preload="auto" style={{ transform: cam.mirror ? 'scaleX(-1)' : undefined }} />
                    <span className="grip" />
                  </div>
                )}
              </div>
            ) : (
              <div className="sound" style={{ '--start': pct(start), '--at': pct(clamp(time, start, end)), '--end': pct(end) }}>
                <Wave values={sound} /><Wave values={sound} className="kept-part" /><Wave values={sound} className="played" />
              </div>
            )}
            {SOUND.map(([name]) => project.tracks.includes(name) && <audio key={name} ref={attach(name)} src={src(name)} crossOrigin="anonymous" preload="auto" />)}
          </div>
          <div className="controls">
            <div className="transport">
              <button className="icon round" onClick={playing ? pause : play} aria-label={playing ? 'Pause' : 'Play'}><Icon name={playing ? 'pause' : 'play'} solid={!playing} /></button>
              <div className="timeline">
                <div className="track">
                  {video && <img src={`app://media/strip/${project.id}`} alt="" onLoad={(e) => e.target.classList.add('ready')} onError={(e) => e.target.remove()} />}
                  <i className="cut" style={{ left: 0, width: pct(start) }} /><i className="cut" style={{ left: pct(end), right: 0 }} />
                  <i className="kept" style={{ left: pct(start), right: `calc(100% - ${pct(end)})` }} />
                </div>
                <input type="range" className="seek" aria-label="Position" min="0" max={project.duration} step="0.01" value={time} onChange={(e) => { pause(); seek(Number(e.target.value)) }} />
                <input type="range" className="trim start" aria-label="Start" min="0" max={project.duration} step="0.01" value={start}
                  onChange={(e) => { const v = Math.min(Number(e.target.value), end - 0.2); pause(); setEdit({ ...edit, start: Math.max(0, v) }); seek(Math.max(0, v)) }} />
                <input type="range" className="trim end" aria-label="End" min="0" max={project.duration} step="0.01" value={end}
                  onChange={(e) => { const v = Math.max(Number(e.target.value), start + 0.2); pause(); setEdit({ ...edit, end: Math.min(project.duration, v) }); seek(Math.min(project.duration, v)) }} />
              </div>
            </div>
            <div className="mixer">
              <span className="clock">{formatTime(time * 1000, true)}<span className="muted"> / {formatTime((end - start) * 1000, true)}</span></span>
              {SOUND.map(([name, key, label, icon]) => project.tracks.includes(name) && (
                <label key={name} className="volume" title={label}>
                  <Icon name={icon} />
                  <input type="range" aria-label={`${label} volume`} min="0" max="2" step="0.05" value={edit[key]} style={{ '--fill': `${edit[key] * 50}%` }} onChange={(e) => setVolume(key, name, Number(e.target.value))} />
                  <span className="muted">{Math.round(edit[key] * 100)}%</span>
                </label>
              ))}
              {project.tracks.includes('webcam') && (
                <div className="webcam">
                  <Icon name="webcam" />
                  <select aria-label="Webcam shape" disabled={!cam.visible} value={cam.shape} onChange={(e) => setCam({ shape: e.target.value })}>
                    <option value="circle">Circle</option><option value="rect">Rectangle</option>
                  </select>
                  <Switch label="Show webcam" checked={cam.visible} onChange={(visible) => setCam({ visible })} />
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  )
}
