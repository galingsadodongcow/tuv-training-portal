import { test as base } from '@playwright/test'

export { expect } from '@playwright/test'
export type { Browser, BrowserContext, Page } from '@playwright/test'

/**
 * Tests sign several people in, each in a browser context of their own. A worker keeps one browser for the whole run,
 * so a context that is left open stays in memory until the run ends. On the hosted runner the engines then used more
 * memory test by test. Every context a test opened is closed here once the test is over.
 */
export const test = base.extend<{ closeOpenedContexts: void }>({
  closeOpenedContexts: [async ({ browser }, use) => {
    await use()
    await Promise.all(browser.contexts().map((context) => context.close()))
  }, { auto: true }],
})
