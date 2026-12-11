import { existsSync, readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { defineConfig } from 'vitest/config'

// Unit tests sit next to the code they test, with test/locales.test.ts, which reaches no database (`bun run test:unit`);
// the rest of test/ holds the checks of the app as a whole (`bun run test:app`), which make their own database on
// DATABASE_URL's server and fail without one. `bun run test` runs both, or, where no DATABASE_URL is set, as on a
// platform that runs the tests before it deploys, the unit tests alone and says so. @protobase/ui is processed by Vite,
// as in the app, since its modules import their CSS.

// `bun run` runs vitest on Bun as Node, which reads no .env, so DATABASE_URL comes from the environment, even empty, or
// else from the app's .env, as the db:* scripts read it; the checks in test/ read it from the environment.
const dotenv = new URL('.env', import.meta.url)
process.env.DATABASE_URL ??= existsSync(dotenv) ? (parseEnv(readFileSync(dotenv, 'utf8')).DATABASE_URL ?? '') : ''
const database = Boolean(process.env.DATABASE_URL)
const asked = process.argv.includes('--project')
// The round trip over the realtime relay runs only when CHAT_ROUNDTRIP_TEST is true, as `bun run test:roundtrip` sets
// it once it has started the relay; unset, it is false.
const roundtripSetting = process.env.CHAT_ROUNDTRIP_TEST || 'false'
if (roundtripSetting !== 'true' && roundtripSetting !== 'false') throw new Error(`CHAT_ROUNDTRIP_TEST must be true or false, not "${roundtripSetting}"`)
const roundtrip = roundtripSetting === 'true'
if (!database && !asked) console.warn('DATABASE_URL is not set, so the checks in test/ do not run: `bun run test:app` runs them on a database server.')

export default defineConfig({
  test: {
    passWithNoTests: true,
    server: { deps: { inline: [/@protobase\/ui/] } },
    projects: [
      { extends: true, test: { name: 'unit', include: ['**/*.test.ts'], exclude: ['node_modules/**', 'dist/**', 'test/**/!(locales).test.ts'] } },
      ...(database || asked ? [{ extends: true, test: { name: 'app', include: ['test/**/*.test.ts'], exclude: ['test/locales.test.ts', 'test/roundtrip/**'] } }] : []),
      ...(roundtrip ? [{ extends: true, test: { name: 'roundtrip', include: ['test/roundtrip/**/*.test.ts'] } }] : []),
    ],
  },
})
