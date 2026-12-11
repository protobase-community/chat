import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { root } from '../chat-server'
import { appPort, appUrl, appEnv } from './stack'

// The built app as the platform runs it: `protobase serve dist` over `databaseUrl`, with the relay's settings, behind
// the edge, once it answers there.

export const serveChat = async (databaseUrl: string) => {
  const child = spawn(join(root, 'node_modules', '.bin', 'protobase'), ['serve', 'dist'], {
    cwd: root,
    env: { ...process.env, ...appEnv, DATABASE_URL: databaseUrl, PROTOBASE_URL: appUrl, PORT: String(appPort) },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  // Kept from the start, so a stop after the process exited, by a signal too, does not wait for an exit already past.
  let exited = false
  const exit = new Promise((resolve) => child.once('exit', resolve)).then(() => (exited = true))
  let output = ''
  child.stdout.on('data', (chunk) => (output += chunk))
  child.stderr.on('data', (chunk) => (output += chunk))

  const stop = async () => {
    child.kill('SIGTERM')
    await exit
  }

  const deadline = Date.now() + 60_000
  while (Date.now() < deadline) {
    if (exited) throw new Error(`protobase serve stopped:\n${output}`)
    const status = await fetch(`${appUrl}/api/auth/status`).catch(() => undefined)
    if (status?.ok) return { url: appUrl, stop }
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  await stop()
  throw new Error(`protobase serve did not answer through the edge within 60 seconds:\n${output}`)
}
