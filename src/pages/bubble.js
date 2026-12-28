import '../no-initial-focus.js'
import './floating.css'

document.body.innerHTML = `<div id="cam"><video autoplay muted playsinline></video><p hidden></p></div>
  <div id="tools">${[
  ['Smaller', 'M3.5 8h9'],
  ['Bigger', 'M3.5 8h9M8 3.5v9'],
  ['Change shape', 'M8 2.5a5.5 5.5 0 1 0 0 11M8 2.5h4a1.5 1.5 0 0 1 1.5 1.5v8a1.5 1.5 0 0 1-1.5 1.5H8'],
].map(([name, path]) => `<button title="${name}" aria-label="${name}"><svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg></button>`).join('')}</div>`
const cam = document.getElementById('cam')
const video = cam.querySelector('video')
const message = cam.querySelector('p')
const [smaller, bigger, shape] = document.querySelectorAll('#tools button')
let settings = null
let stream = null

async function openCamera(id) {
  stream?.getTracks().forEach((t) => t.stop())
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { ...(id !== 'default' ? { deviceId: { exact: id } } : {}), width: { ideal: 1280 }, height: { ideal: 720 } },
    })
    video.srcObject = stream
    message.hidden = true
  } catch {
    video.srcObject = null
    message.textContent = 'No camera found, or camera access is off'
    message.hidden = false
  }
}

function apply(next) {
  if (!settings || settings.cameraId !== next.cameraId) openCamera(next.cameraId)
  settings = next
  cam.className = next.webcamShape
  video.style.transform = next.webcamMirror ? 'scaleX(-1)' : ''
}
smaller.onclick = () => window.api.invoke('bubble:resize', 1 / 1.2)
bigger.onclick = () => window.api.invoke('bubble:resize', 1.2)
shape.onclick = () => window.api.invoke('settings:set', { webcamShape: settings.webcamShape === 'circle' ? 'rect' : 'circle' })
window.api.on('settings', apply)
window.api.invoke('settings:get').then(apply)
