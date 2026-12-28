// Runs Vite and Electron together; quitting the app stops both.
import { spawn } from 'node:child_process'
import electron from 'electron'
import { createServer } from 'vite'

const server = await createServer()
await server.listen()
const url = `http://localhost:${server.config.server.port}`
const child = spawn(electron, ['.'], { stdio: 'inherit', env: { ...process.env, SR_DEV_URL: url } })
child.on('exit', async (code) => {
  await server.close()
  process.exit(code ?? 0)
})
