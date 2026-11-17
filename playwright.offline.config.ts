import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './tests/offline',
  workers: 2,
  forbidOnly: Boolean(process.env.CI),
  reporter: 'list',
  use: {
    offline: true,
    viewport: { width: 1440, height: 1000 },
    trace: 'retain-on-failure',
    launchOptions: process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {},
  },
  // No webServer. The second project fulfills the document in memory only;
  // it verifies offline interaction when managed Chromium blocks file://.
  projects: [
    { name: 'local-file', use: { browserName: 'chromium' } },
    { name: 'offline-document', use: { browserName: 'chromium' } },
  ],
})
