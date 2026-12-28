import './floating.css'

let left = Number(new URLSearchParams(location.search).get('seconds')) || 3
document.body.innerHTML = '<div id="count"></div>'
const el = document.getElementById('count')
el.textContent = left
setInterval(() => (el.textContent = Math.max(1, --left)), 1000)
