import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { loadProjectAuth } from '@protobase/cli/auth'
import { createAdmin } from '@protobase/server'
import { configExports } from '@protobase/server/config-exports'
import { buildAuthenticator } from '@protobase/server/internal'
import { Kysely, PostgresDialect } from 'kysely'
import pg from 'pg'
import appConfig from '../protobase.config'
import * as config from './index'

// Protobase's own check that each example starts, run here against the pinned release through its public API: the
// app's admin API built with createAdmin over its own sign-in, as protobase.config.ts describes it, so a startup check
// such as an owner field that must hold the user ids refuses here instead of on the app's first start. Building the API
// reaches no database.

const root = fileURLToPath(new URL('..', import.meta.url))

describe('the app', () => {
  beforeAll(() => {
    vi.stubEnv('PROTOBASE_URL', 'http://localhost:5173')
    vi.stubEnv('PROTOBASE_SECRET', 'a-secret-only-this-test-uses-0123456789')
    vi.stubEnv('DATABASE_URL', 'postgres://nobody@127.0.0.1:1/none')
  })

  afterAll(() => {
    vi.unstubAllEnvs()
  })

  it('passes the startup checks with its own sign-in', async () => {
    const auth = await loadProjectAuth(root)
    const db = new Kysely({ dialect: new PostgresDialect({ pool: new pg.Pool({ connectionString: process.env.DATABASE_URL }) }) })
    const { resources, views, pages, userMenu, bottomBars, subscriptions } = configExports(config)
    try {
      const admin = await createAdmin({
        resources,
        views,
        pages,
        ...(userMenu && { userMenu }),
        bottomBars,
        subscriptions,
        db,
        authenticate: buildAuthenticator({}, auth),
        auth,
        options: { mcp: appConfig.mcpEndpoint, maxBatchOperations: appConfig.maxBatchOperations },
      })
      expect(admin).toBeDefined()
    } finally {
      await db.destroy()
    }
  }, 60_000)
})
