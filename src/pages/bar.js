import '../no-initial-focus.js'
import './floating.css'
import { elapsedOf, formatTime } from '../lib-time.js'

const PAUSE = '<svg width="14" height="14" fill="currentColor"><rect x="2" y="1" width="4" height="12" rx="1"/><rect x="8" y="1" width="4" height="12" rx="1"/></svg>'
const PLAY = '<svg width="14" height="14" fill="currentColor"><path d="M3 1.5v11l9-5.5z"/></svg>'
const TRASH = '<svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M2.5 4h11M6 4V2.5h4V4M4 4l.7 9.5h6.6L12 4M6.6 6.5v4.5M9.4 6.5v4.5"/></svg>'

document.body.innerHTML = `<div id="bar"><span id="dot"></span><span id="time">00:00</span>
  <button id="pause"></button><button id="discard" title="Discard" aria-label="Discard">${TRASH}</button>
  <button id="stop" class="stop">Stop</button></div>`
const $ = (id) => document.getElementById(id)
let state = { state: 'recording', elapsed: 0, since: Date.now() }

function draw() {
  const paused = state.state === 'paused'
  document.body.classList.toggle('paused', paused)
  $('time').textContent = formatTime(elapsedOf(state))
  const text = paused ? 'Resume' : 'Pause'
  if ($('pause').title !== text) {
    $('pause').title = text
    $('pause').setAttribute('aria-label', text)
    $('pause').innerHTML = paused ? PLAY : PAUSE
  }
}
$('pause').onclick = () => window.api.invoke('rec:pause')
$('stop').onclick = () => window.api.invoke('rec:stop')
$('discard').onclick = () => window.api.invoke('rec:discard')
window.api.on('state', (s) => {
  state = s
  draw()
})
window.api.invoke('app:state').then((s) => {
  if (s.state !== 'idle' && s.state !== 'preparing') state = s
  draw()
})
setInterval(draw, 250)
draw()
