import { defineConfig } from 'vitest/config'

// Unit tests sit next to the code they test; test/ holds the checks of the app as a whole. @protobase/ui is processed
// by Vite, as in the app, since its modules import their CSS. The checks in test/ make their own database on
// DATABASE_URL's server, so where none is set, as on a platform that runs the tests before it deploys, the unit tests
// run alone.
export default defineConfig({
  test: {
    include: ['**/*.test.ts'],
    exclude: ['node_modules/**', 'dist/**', ...(process.env.DATABASE_URL ? [] : ['test/**'])],
    passWithNoTests: true,
    server: { deps: { inline: [/@protobase\/ui/] } },
  },
})
