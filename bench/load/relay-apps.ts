import { spawnSync } from 'node:child_process'

// Prints the relay's apps file for the benchmark's app: the entry `protobase relay app` gives for the app's settings,
// with the limits the platform adds for the app's plan, and the stack's changes service, which its live queries
// register with. Connections are high enough for every simulated client; LOAD_RELAY_REQUEST_BYTES is the largest
// command the app may send the relay, as run.sh sets it.

const requestBytes = Number(process.env.LOAD_RELAY_REQUEST_BYTES)
if (!Number.isInteger(requestBytes) || requestBytes < 1) throw new Error(`LOAD_RELAY_REQUEST_BYTES must be a whole number of bytes, not "${process.env.LOAD_RELAY_REQUEST_BYTES}"`)

const entry = spawnSync('bun', ['run', '--silent', 'protobase', 'relay', 'app'], { encoding: 'utf8' })
if (entry.status !== 0) throw new Error(`protobase relay app failed:\n${entry.stderr}`)
const limits = { connections: 100_000, channels_per_ticket: 200, request_bytes: requestBytes }
const changes = [{ id: 'main', url: 'ws://changes:4100/relay', key_file: '/etc/protobase-realtime/changes.key' }]
process.stdout.write(`${JSON.stringify({ apps: [{ ...JSON.parse(entry.stdout), changes: 'main', limits }], changes }, null, 2)}\n`)
