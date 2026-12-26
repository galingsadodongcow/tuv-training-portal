import { defineConfig, devices, type PlaywrightTestConfig } from '@playwright/test'

type Project = NonNullable<PlaywrightTestConfig['projects']>[number]

/**
 * Chromium is the default and the gate of every pull request.
 * PLAYWRIGHT_BROWSERS picks other engines by name, comma separated. The cross-browser workflow sets it.
 * WebKit and the two phone profiles are emulation. They are not Safari on a Mac or a real phone.
 */
const ALL_PROJECTS: Record<string, Project> = {
  chromium: { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
  firefox: { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
  webkit: { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  msedge: { name: 'msedge', use: { ...devices['Desktop Edge'], channel: 'msedge' } },
  'mobile-chrome': { name: 'mobile-chrome', use: { ...devices['Pixel 7'] } },
  'mobile-safari': { name: 'mobile-safari', use: { ...devices['iPhone 14'] } },
}

const wanted = (process.env.PLAYWRIGHT_BROWSERS ?? 'chromium').split(',').map((name) => name.trim()).filter(Boolean)
const unknown = wanted.filter((name) => !(name in ALL_PROJECTS))
if (unknown.length) throw new Error(`Unknown PLAYWRIGHT_BROWSERS value: ${unknown.join(', ')}. Use: ${Object.keys(ALL_PROJECTS).join(', ')}.`)
const crossBrowser = Boolean(process.env.PLAYWRIGHT_BROWSERS)

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  // The cross-browser run has no retries, so an engine fault shows as a failure and not as a flaky pass.
  retries: crossBrowser ? 0 : process.env.CI ? 2 : 0,
  reporter: crossBrowser ? [['list'], ['html', { open: 'never' }], ['json', { outputFile: 'test-results/results.json' }]] : 'html',
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:3000',
    trace: crossBrowser ? 'retain-on-failure' : 'on-first-retry',
    screenshot: crossBrowser ? 'only-on-failure' : 'off',
    // The pages scroll smoothly to an anchor. A click aimed during that scroll lands beside its target, which Firefox showed.
    // The portal turns the motion off for people who ask for reduced motion, so the tests ask for it too.
    contextOptions: { reducedMotion: 'reduce' },
  },
  projects: wanted.map((name) => ALL_PROJECTS[name]),
  webServer: process.env.PLAYWRIGHT_BASE_URL
    ? undefined
    : {
        // PLAYWRIGHT_SERVER=next serves the production Next.js build, the one Netlify ships. The default stays the dev server.
        command: process.env.PLAYWRIGHT_SERVER === 'next' ? 'pnpm build:next && pnpm exec next start --hostname 0.0.0.0 --port 3000' : 'pnpm dev --hostname 0.0.0.0',
        url: 'http://127.0.0.1:3000',
        reuseExistingServer: !process.env.CI,
        timeout: process.env.PLAYWRIGHT_SERVER === 'next' ? 300_000 : 60_000,
      },
})
