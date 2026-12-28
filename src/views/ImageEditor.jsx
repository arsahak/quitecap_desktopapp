import { useCallback, useEffect, useRef, useState } from 'react'
import { api, isMac } from '../api.js'
import { Icon } from '../icons.jsx'
import { Header, Tabs } from '../parts.jsx'

const TOOLS = ['Arrow', 'Box', 'Text', 'Blur'].map((name) => [name.toLowerCase(), name, name.toLowerCase()])
const COLORS = [['Red', '#e5484d'], ['Orange', '#f5a524'], ['Green', '#30a46c'], ['Blue', '#0a84ff'], ['White', '#ffffff'], ['Black', '#15171c']]

function drawShape(ctx, s, base, unit) {
  ctx.save()
  ctx.strokeStyle = ctx.fillStyle = s.color
  ctx.lineWidth = unit * 4
  ctx.lineCap = ctx.lineJoin = 'round'
  if (s.tool === 'arrow') {
    const angle = Math.atan2(s.y2 - s.y1, s.x2 - s.x1)
    const head = Math.min(unit * 20, Math.hypot(s.x2 - s.x1, s.y2 - s.y1))
    ctx.beginPath()
    ctx.moveTo(s.x1, s.y1)
    ctx.lineTo(s.x2 - Math.cos(angle) * head * 0.7, s.y2 - Math.sin(angle) * head * 0.7)
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(s.x2, s.y2)
    ctx.lineTo(s.x2 - Math.cos(angle - 0.45) * head, s.y2 - Math.sin(angle - 0.45) * head)
    ctx.lineTo(s.x2 - Math.cos(angle + 0.45) * head, s.y2 - Math.sin(angle + 0.45) * head)
    ctx.fill()
  } else if (s.tool === 'text') {
    ctx.font = `600 ${unit * 24}px system-ui, sans-serif`
    ctx.textBaseline = 'top'
    ctx.fillText(s.text, s.x1, s.y1)
  } else {
    const x = Math.round(Math.max(0, Math.min(s.x1, s.x2)))
    const y = Math.round(Math.max(0, Math.min(s.y1, s.y2)))
    const w = Math.round(Math.min(base.width, Math.max(s.x1, s.x2))) - x
    const h = Math.round(Math.min(base.height, Math.max(s.y1, s.y2))) - y
    if (s.tool === 'box') ctx.strokeRect(x, y, w, h)
    else if (w > 0 && h > 0) {
      // Averages the area down to a few blocks, so the original cannot be read back.
      const cell = Math.max(12, Math.round(unit * 14))
      const small = new OffscreenCanvas(Math.max(1, Math.round(w / cell)), Math.max(1, Math.round(h / cell)))
      const sc = small.getContext('2d')
      sc.imageSmoothingQuality = 'high'
      sc.drawImage(ctx.canvas, x, y, w, h, 0, 0, small.width, small.height)
      ctx.imageSmoothingEnabled = false
      ctx.drawImage(small, x, y, w, h)
    }
  }
  ctx.restore()
}

export default function ImageEditor({ item, onBack, onSaved, loadItems, fail, toast }) {
  const canvas = useRef(null)
  const [image, setImage] = useState(null)
  const [tool, setTool] = useState('arrow')
  const [color, setColor] = useState(COLORS[0][1])
  const [shapes, setShapes] = useState([])
  const [draft, setDraft] = useState(null)
  const [typing, setTyping] = useState(null)
  const [busy, setBusy] = useState(false)
  const unit = image ? Math.max(1, image.width / 1200) : 1

  useEffect(() => {
    let live = true
    // Unpacked away from the interface: for a 5K picture that takes several frames.
    fetch(`app://media/item/${item.id}`).then((r) => r.blob()).then(createImageBitmap).then(
      (picture) => (live ? setImage(picture) : picture.close()),
      () => live && fail('This image could not be opened.'),
    )
    return () => (live = false)
  }, [item.id, fail])
  useEffect(() => () => image?.close(), [image])

  const paint = useCallback(() => {
    if (!image || !canvas.current) return
    const ctx = canvas.current.getContext('2d')
    ctx.drawImage(image, 0, 0)
    for (const s of draft ? [...shapes, draft] : shapes) drawShape(ctx, s, image, unit)
  }, [image, shapes, draft, unit])
  useEffect(paint, [paint])

  useEffect(() => {
    const onKey = (e) => {
      if ((isMac ? e.metaKey : e.ctrlKey) && e.key === 'z' && !typing) {
        e.preventDefault()
        setShapes((s) => s.slice(0, -1))
      }
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [typing])

  const point = (e) => {
    const r = canvas.current.getBoundingClientRect()
    return { x: ((e.clientX - r.left) / r.width) * image.width, y: ((e.clientY - r.top) / r.height) * image.height, left: e.clientX - r.left, top: e.clientY - r.top, zoom: r.width / image.width }
  }
  const commitText = () => {
    if (typing?.text.trim()) setShapes((s) => [...s, { tool: 'text', color, x1: typing.x, y1: typing.y, text: typing.text }])
    setTyping(null)
  }
  const down = (e) => {
    if (e.button !== 0) return
    const p = point(e)
    if (tool === 'text') {
      e.preventDefault()
      if (typing) commitText()
      else setTyping({ ...p, text: '' })
      return
    }
    canvas.current.setPointerCapture(e.pointerId)
    setDraft({ tool, color, x1: p.x, y1: p.y, x2: p.x, y2: p.y })
  }
  const move = (e) => {
    if (!draft) return
    const p = point(e)
    setDraft({ ...draft, x2: p.x, y2: p.y })
  }
  const up = () => {
    if (draft && Math.hypot(draft.x2 - draft.x1, draft.y2 - draft.y1) > 4 * unit) setShapes([...shapes, draft])
    setDraft(null)
  }

  const bytes = async (type) => {
    const blob = await new Promise((r) => canvas.current.toBlob(r, type, 0.92))
    return new Uint8Array(await blob.arrayBuffer())
  }
  const run = async (fn) => {
    setBusy(true)
    try {
      await fn()
    } catch (e) {
      fail(e)
    } finally {
      setBusy(false)
    }
  }
  const save = () =>
    run(async () => {
      const type = item.path.toLowerCase().endsWith('.jpg') ? 'image/jpeg' : 'image/png'
      const id = await api.invoke('library:saveImage', item.id, await bytes(type), { width: image.width, height: image.height })
      if (!id) return
      toast({ type: 'ok', text: 'Edited copy saved', itemId: id })
      onSaved((await loadItems()).find((i) => i.id === id))
    })
  const copy = () =>
    run(async () => {
      await api.invoke('library:copyData', await bytes('image/png'))
      toast({ type: 'ok', text: 'Copied. You can paste it anywhere.' })
    })

  return (
    <div className="editor">
      <Header title={item.name} onBack={onBack}>
        <button className="icon" onClick={() => api.invoke('library:reveal', item.id).catch(fail)} title="Show in folder" aria-label="Show in folder"><Icon name="folder" /></button>
        <button className="btn" disabled={busy || !image} onClick={copy}>Copy</button>
        <button className="btn primary" disabled={busy || !shapes.length} onClick={save}>Save copy</button>
      </Header>
      <div className="stage">
        {image && (
          <div className="canvas-wrap">
            <canvas ref={canvas} width={image.width} height={image.height} style={{ cursor: tool === 'text' ? 'text' : 'crosshair' }}
              onPointerDown={down} onPointerMove={move} onPointerUp={up} />
            {typing && (
              <input autoFocus className="typing" aria-label="Text" value={typing.text} placeholder="Type, then Enter"
                style={{ left: typing.left, top: typing.top, color, fontSize: 24 * unit * typing.zoom }}
                onChange={(e) => setTyping({ ...typing, text: e.target.value })} onBlur={commitText}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitText()
                  if (e.key === 'Escape') setTyping(null)
                }} />
            )}
          </div>
        )}
      </div>
      <div className="toolbar">
        <Tabs label="Tool" options={TOOLS} value={tool} onChange={setTool} />
        <div className={`colors ${tool === 'blur' ? 'off' : ''}`} role="radiogroup" aria-label="Color" inert={tool === 'blur'}>
          {COLORS.map(([name, c]) => <button key={c} role="radio" aria-checked={c === color} aria-label={name} title={name} style={{ '--color': c }} onClick={() => setColor(c)} />)}
        </div>
        <button className="btn undo" disabled={!shapes.length} onClick={() => setShapes(shapes.slice(0, -1))}><Icon name="undo" size={18} />Undo</button>
      </div>
    </div>
  )
}
