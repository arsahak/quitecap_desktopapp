// Opening or re-showing a window focuses its first button by itself, which draws
// a focus ring nobody asked for. Focus that follows a key or click is left alone.
let lastInput = -Infinity
for (const type of ['keydown', 'pointerdown']) addEventListener(type, () => (lastInput = performance.now()), true)
addEventListener('focusin', (e) => {
  if (performance.now() - lastInput > 300 && e.target.matches('button, select, input[role=switch]')) e.target.blur()
})
