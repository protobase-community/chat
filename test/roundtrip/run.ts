import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { root } from '../chat-server'
import { appUrl, appsFile, appEnv } from './stack'

// `bun run test:roundtrip`: builds the app, writes the relay's apps file for it, starts Postgres, the relay and the
// edge, runs test/roundtrip/ and stops them again, whether it passed or not. Postgres's data volume stays.

const protobase = join(root, 'node_modules', '.bin', 'protobase')
const compose = ['compose', '-f', 'docker-compose.yml', '-f', 'test/roundtrip/compose.yml']
const env = {
  ...process.env,
  ...appEnv,
  PROTOBASE_URL: appUrl,
  DATABASE_URL: 'postgres://protobase:protobase@localhost:55432/scratch',
  CHAT_RELAY_APPS_FILE: appsFile,
  CHAT_ROUNDTRIP_TEST: 'true',
}

const run = (command: string, args: string[]) => {
  const result = spawnSync(command, args, { cwd: root, env, stdio: 'inherit' })
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} exited with ${result.status}`)
}

run(protobase, ['build'])
const entry = spawnSync(protobase, ['relay', 'app'], { cwd: root, env, encoding: 'utf8' })
if (entry.status !== 0) throw new Error(`protobase relay app failed:\n${entry.stderr}`)
// The platform adds the limits of the app's plan to the entry its build gives; these are the starter plan's.
const limits = { connections: 200, channels_per_ticket: 200, request_bytes: 64 * 1024 }
writeFileSync(appsFile, JSON.stringify({ apps: [{ ...JSON.parse(entry.stdout), limits }] }, null, 2))

let status: number | null = null
try {
  run('docker', [...compose, 'up', '-d', '--wait'])
  status = spawnSync(join(root, 'node_modules', '.bin', 'vitest'), ['run', '--project', 'roundtrip'], { cwd: root, env, stdio: 'inherit' }).status
} finally {
  run('docker', [...compose, 'down'])
}
process.exit(status ?? 1)
