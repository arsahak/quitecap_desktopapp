import path from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const page = (name) => path.join(import.meta.dirname, 'src', `${name}.html`)

// React's hot reload injects an inline script, which the strict policy of the real app forbids.
const relaxPolicyInDev = {
  name: 'relax-policy-in-dev',
  apply: 'serve',
  transformIndexHtml: (html) => html.replace("default-src 'self';", "default-src 'self'; script-src 'self' 'unsafe-inline';"),
}

export default defineConfig({
  root: 'src',
  base: './',
  plugins: [react(), relaxPolicyInDev],
  server: { port: 5179, strictPort: true },
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    target: 'chrome140',
    rollupOptions: { input: ['index', 'engine', 'overlay', 'countdown', 'bar', 'frame', 'bubble'].map(page) },
  },
})
