import { defineConfig } from '@playwright/test'
import base from '../../playwright.config'

/**
 * Wave 13 QA runs. Same projects as the main config.
 * QA_CHROMIUM_PATH points Chromium at a browser that is already on the machine,
 * for a sandbox where the pinned Playwright build is not downloaded.
 * QA_TEST_DIR picks the repository suite (default) or the Wave 13 suite.
 */
const executablePath = process.env.QA_CHROMIUM_PATH
export default defineConfig({
  ...base,
  testDir: process.env.QA_TEST_DIR ?? '../../e2e',
  outputDir: '../../test-results',
  reporter: [['list'], ['json', { outputFile: process.env.QA_JSON ?? '../../test-results/qa-results.json' }]],
  projects: (base.projects ?? []).map((project) =>
    executablePath && project.name !== 'firefox' && project.name !== 'webkit' && project.name !== 'mobile-safari'
      ? { ...project, use: { ...project.use, channel: undefined, launchOptions: { executablePath } } }
      : project,
  ),
  webServer: undefined,
})
