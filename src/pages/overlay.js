import './floating.css'

const params = new URLSearchParams(location.search)
const adjustable = params.get('purpose') === 'record' // screenshots are taken as soon as the mouse is released
const scale = Number(params.get('scale')) || 1
const EDGES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']
const MIN = 16

document.body.innerHTML = `
  <div id="across"></div><div id="down"></div>
  <div id="hint">Drag to choose an area<small>Enter for the full screen · Esc to cancel</small></div>
  <div id="box"></div><div id="size" hidden></div>
  <div id="actions"><button class="primary">Record</button><button>Cancel</button></div>`
const [hint, box, label, actions, across, down] = ['hint', 'box', 'size', 'actions', 'across', 'down'].map((id) => document.getElementById(id))

let rect = null
let drag = null
const finish = (r) => window.api.invoke('overlay:done', r)
const full = () => ({ x: 0, y: 0, width: innerWidth, height: innerHeight })
const clamp = (v, min, max) => Math.min(Math.max(v, min), max)

function draw(done) {
  hint.style.display = 'none'
  document.body.classList.add('selecting')
  Object.assign(box.style, { display: 'block', left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.width}px`, height: `${rect.height}px` })
  label.hidden = false
  label.textContent = `${Math.round(rect.width * scale)} × ${Math.round(rect.height * scale)}`
  const above = rect.y >= 44
  label.style.left = `${clamp(rect.x, 4, innerWidth - label.offsetWidth - 4)}px`
  label.style.top = `${above ? rect.y - 40 : rect.y + 12}px`
  if (!adjustable) return
  actions.style.display = done ? 'flex' : 'none'
  if (done) {
    const below = rect.y + rect.height + 16
    actions.style.left = `${clamp(rect.x + rect.width - actions.offsetWidth, 4, innerWidth - actions.offsetWidth - 4)}px`
    actions.style.top = `${below + actions.offsetHeight < innerHeight ? below : rect.y + rect.height - actions.offsetHeight - 16}px`
  }
  if (done && !box.children.length) {
    box.classList.add('adjustable')
    for (const e of EDGES) {
      const h = document.createElement('div')
      h.className = 'handle'
      h.dataset.edge = e
      h.style.cursor = `${e}-resize`
      h.style.top = e.includes('n') ? '0' : e.includes('s') ? '100%' : '50%'
      h.style.left = e.includes('w') ? '0' : e.includes('e') ? '100%' : '50%'
      box.append(h)
    }
  }
}

addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || actions.contains(e.target)) return
  const type = e.target.dataset?.edge ?? (rect && adjustable && e.target === box ? 'move' : 'new')
  drag = { type, x: e.clientX, y: e.clientY, from: rect && { ...rect } }
  document.body.setPointerCapture(e.pointerId)
})

function follow(e) {
  const x = clamp(e.clientX, 0, innerWidth)
  const y = clamp(e.clientY, 0, innerHeight)
  if (drag.type === 'new') {
    rect = { x: Math.min(x, drag.x), y: Math.min(y, drag.y), width: Math.abs(x - drag.x), height: Math.abs(y - drag.y) }
  } else if (drag.type === 'move') {
    const f = drag.from
    rect = { ...f, x: clamp(f.x + x - drag.x, 0, innerWidth - f.width), y: clamp(f.y + y - drag.y, 0, innerHeight - f.height) }
  } else {
    const f = drag.from
    let [l, t, r, b] = [f.x, f.y, f.x + f.width, f.y + f.height]
    if (drag.type.includes('w')) l = Math.min(x, r - MIN)
    if (drag.type.includes('e')) r = Math.max(x, l + MIN)
    if (drag.type.includes('n')) t = Math.min(y, b - MIN)
    if (drag.type.includes('s')) b = Math.max(y, t + MIN)
    rect = { x: l, y: t, width: r - l, height: b - t }
  }
  draw(false)
}

addEventListener('pointermove', (e) => {
  if (drag) follow(e)
  // Two lines through the pointer help to line up the first corner.
  document.body.classList.toggle('aiming', !drag && !rect)
  across.style.transform = `translateY(${e.clientY}px)`
  down.style.transform = `translateX(${e.clientX}px)`
})
document.addEventListener('pointerleave', () => document.body.classList.remove('aiming'))

addEventListener('pointerup', (e) => {
  if (!drag) return
  // In a fast drag the last move can lag behind the point where the button is released.
  if (e.clientX !== drag.x || e.clientY !== drag.y) follow(e)
  drag = null
  if (!rect) return
  if (rect.width < MIN || rect.height < MIN) {
    // An accidental click, not a selection: start over.
    rect = null
    box.style.display = actions.style.display = 'none'
    label.hidden = true
    hint.style.display = ''
    document.body.classList.remove('selecting')
    return
  }
  if (adjustable) draw(true)
  else finish(rect)
})

const [ok, cancel] = actions.children
ok.onclick = () => finish(rect)
cancel.onclick = () => finish(null)
addEventListener('keydown', (e) => {
  if (e.key === 'Escape') finish(null)
  if (e.key === 'Enter' && document.activeElement !== cancel) {
    e.preventDefault()
    finish(rect ?? full())
  }
})
addEventListener('contextmenu', () => finish(null))
