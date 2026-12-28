import './floating.css'

let left = Number(new URLSearchParams(location.search).get('seconds')) || 3
document.body.innerHTML = `<div id="count" style="--seconds: ${left}s"><svg viewBox="0 0 172 172"><circle cx="86" cy="86" r="81" pathLength="1" /></svg><span></span></div>`
const number = document.querySelector('#count span')
const still = matchMedia('(prefers-reduced-motion: reduce)').matches

function show() {
  number.textContent = Math.max(1, left--)
  if (!still) number.animate([{ opacity: 0, scale: 0.72 }, { opacity: 1, scale: 1 }], { duration: 320, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' })
}
show()
setInterval(show, 1000)
