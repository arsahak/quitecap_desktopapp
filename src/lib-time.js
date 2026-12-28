export function formatTime(ms, tenths = false) {
  const total = Math.max(0, ms) / 1000
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = Math.floor(total % 60)
  const p = (n) => String(n).padStart(2, '0')
  return `${h ? `${h}:` : ''}${p(m)}:${p(s)}${tenths ? `.${Math.floor((total * 10) % 10)}` : ''}`
}

export const elapsedOf = (state) => state.elapsed + (state.since ? Date.now() - state.since : 0)
