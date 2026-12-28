// The picture in the middle of the capture page: what will end up in the file.
import { useEffect, useRef, useState } from 'react'
import { isMac } from '../api.js'
import { Icon } from '../icons.jsx'

/** The part of a drawn screen that "Area" shows as an example, in percent. */
const AREA = { l: 20, t: 24, r: 70, b: 76 }

/** One of the things the stage can show. All of them stay loaded, so changing between them only fades. */
export function Layer({ on, children }) {
  return <div className={`layer ${on ? 'on' : ''}`} inert={!on}>{children}</div>
}

/** A small drawing of the user's screens in their real arrangement. The frame marks what gets captured. */
export function Desk({ screens, current, onPick, area, webcam }) {
  if (!current) return null
  const left = Math.min(...screens.map((s) => s.bounds.x))
  const top = Math.min(...screens.map((s) => s.bounds.y))
  const width = Math.max(...screens.map((s) => s.bounds.x + s.bounds.width)) - left
  const height = Math.max(...screens.map((s) => s.bounds.y + s.bounds.height)) - top
  const place = ({ bounds: b }) => ({ l: ((b.x - left) / width) * 100, t: ((b.y - top) / height) * 100, w: (b.width / width) * 100, h: (b.height / height) * 100 })
  const at = place(current)
  const frame = area
    ? { l: at.l + (at.w * AREA.l) / 100, t: at.t + (at.h * AREA.t) / 100, r: at.l + (at.w * AREA.r) / 100, b: at.t + (at.h * AREA.b) / 100 }
    : { l: at.l, t: at.t, r: at.l + at.w, b: at.t + at.h }
  const several = screens.length > 1
  return (
    <div className={`desk ${area ? 'area' : ''}`} style={{ '--ratio': width / height }} role={several ? 'radiogroup' : undefined} aria-label={several ? 'Screens' : undefined}>
      {screens.map((s) => {
        const p = place(s)
        const chosen = s.id === current.id
        const Screen = several ? 'button' : 'div'
        return (
          <Screen key={s.id} className={`screen ${several ? 'several' : ''} ${chosen ? 'chosen' : ''}`} style={{ left: `${p.l}%`, top: `${p.t}%`, width: `${p.w}%`, height: `${p.h}%` }}
            {...(several && { role: 'radio', 'aria-checked': chosen, 'aria-label': s.name, title: s.name, onClick: () => onPick(s.id) })}>
            <span className={`glass ${isMac ? 'mac' : 'win'}`}>
              <i className="shell" /><i className="pane back" /><i className="pane front" />
              {chosen && (
                <>
                  <i className="hole" style={{ left: `${AREA.l}%`, top: `${AREA.t}%`, right: `${100 - AREA.r}%`, bottom: `${100 - AREA.b}%` }}>
                    <b>{Math.round((s.width * (AREA.r - AREA.l)) / 100)} × {Math.round((s.height * (AREA.b - AREA.t)) / 100)}</b>
                  </i>
                  <i className={`face ${webcam ?? 'circle'} ${webcam ? 'on' : ''}`} />
                </>
              )}
            </span>
          </Screen>
        )
      })}
      <i className="corner tl" style={{ translate: `${frame.l}% ${frame.t}%` }} />
      <i className="corner tr" style={{ translate: `${frame.r - 100}% ${frame.t}%` }} />
      <i className="corner bl" style={{ translate: `${frame.l}% ${frame.b - 100}%` }} />
      <i className="corner br" style={{ translate: `${frame.r - 100}% ${frame.b - 100}%` }} />
    </div>
  )
}

const EMPTY = Array.from({ length: 6 }, (_, i) => ({ id: `empty-${i}` }))

/** windows is null until the first list has arrived. */
export function WindowGrid({ windows, chosen, onPick }) {
  if (windows && !windows.length) {
    return <div className="message"><Icon name="window" size={28} /><p>No open windows found.<br />Open the one you want, then come back here.</p></div>
  }
  return (
    <div className="windows" role="radiogroup" aria-label="Windows">
      {(windows ?? EMPTY).map((w) => (
        <button key={w.id} role="radio" aria-checked={chosen?.id === w.id} disabled={!windows} title={w.name} onClick={() => onPick(w)}>
          <span className="shot">{w.thumb ? <span className="pic"><img src={w.thumb} alt="" /></span> : <span className="pic blank" />}</span>
          <span className="name">{w.icon && <img src={w.icon} alt="" />}<span>{w.name}</span></span>
        </button>
      ))}
    </div>
  )
}

/** A calm, speech-like shape for when nothing is being heard. */
export const RESTING = Array.from({ length: 56 }, (_, i) => {
  const phrase = Math.max(0, Math.sin((i / 56) * Math.PI)) ** 0.6
  return phrase * (0.2 + 0.32 * Math.abs(Math.sin(i * 1.7)) + 0.22 * Math.abs(Math.sin(i * 0.61 + 1)))
})

/** Listens to the microphone for a few seconds. levels holds the newest values, or null when not listening. */
export function useMicTest(micId, active, fail) {
  const [levels, setLevels] = useState(null)
  const stop = useRef(null)
  useEffect(() => () => stop.current?.(), [micId, active])
  async function start() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: micId === 'default' ? true : { deviceId: { exact: micId } } })
      const ctx = new AudioContext()
      const analyser = ctx.createAnalyser()
      ctx.createMediaStreamSource(stream).connect(analyser)
      const data = new Float32Array(analyser.fftSize)
      const timer = setInterval(() => {
        analyser.getFloatTimeDomainData(data)
        const level = Math.min(1, Math.sqrt(data.reduce((a, v) => a + v * v, 0) / data.length) * 5)
        setLevels((l) => l && [...l.slice(1), level])
      }, 50)
      const end = setTimeout(() => stop.current?.(), 10000)
      stop.current = () => {
        clearInterval(timer)
        clearTimeout(end)
        stream.getTracks().forEach((t) => t.stop())
        ctx.close()
        stop.current = null
        setLevels(null)
      }
      setLevels(RESTING.map(() => 0))
    } catch {
      fail('The microphone could not be opened. Check that it is connected and allowed.')
    }
  }
  return { levels, start, stop: () => stop.current?.() }
}
