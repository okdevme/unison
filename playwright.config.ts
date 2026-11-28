import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  timeout: 90_000,
  reporter: 'list',
  webServer: {
    command: 'node tests/e2e/server.mjs',
    url: 'http://localhost:4517/',
    reuseExistingServer: true,
  },
})
