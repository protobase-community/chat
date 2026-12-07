import { defineConfig } from 'vitest/config'

// Unit tests sit next to the code they test (`bun run test:unit`); test/ holds the checks of the app as a whole
// (`bun run test:app`), which make their own database on DATABASE_URL's server and fail without one. `bun run test`
// runs both, or, where no DATABASE_URL is set, as on a platform that runs the tests before it deploys, the unit tests
// alone and says so. @protobase/ui is processed by Vite, as in the app, since its modules import their CSS.
const database = Boolean(process.env.DATABASE_URL)
const asked = process.argv.includes('--project')
if (!database && !asked) console.warn('DATABASE_URL is not set, so the checks in test/ do not run: `bun run test:app` runs them on a database server.')

export default defineConfig({
  test: {
    passWithNoTests: true,
    server: { deps: { inline: [/@protobase\/ui/] } },
    projects: [
      { extends: true, test: { name: 'unit', include: ['**/*.test.ts'], exclude: ['node_modules/**', 'dist/**', 'test/**'] } },
      ...(database || asked ? [{ extends: true, test: { name: 'app', include: ['test/**/*.test.ts'] } }] : []),
    ],
  },
})
