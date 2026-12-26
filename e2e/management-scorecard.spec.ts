import { expect, test, type Browser, type Page } from '@playwright/test'

const PASSWORD = process.env.ACADEMY_DEV_PASSWORD ?? 'portaldev123'

async function signedInPage(browser: Browser, email: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage()
  await page.goto('/login')
  await page.locator('input[name="email"]').fill(email)
  await page.locator('input[name="password"]').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
  return page
}

test('management reports show channels, PnL and feedback by role', async ({ browser }) => {
  const [manager, operations] = await Promise.all([
    signedInPage(browser, 'pinky.test@tuv-portal.local'),
    signedInPage(browser, 'alan.test@tuv-portal.local'),
  ])
  await manager.goto('/overview?tab=reports')
  const scorecard = manager.getByRole('region', { name: 'Channels, PnL and participant feedback' })
  await expect(scorecard.getByRole('heading', { name: 'Leads by channel' })).toBeVisible()
  await expect(scorecard.getByRole('row').filter({ hasText: 'Webshop' })).toBeVisible()
  await expect(scorecard.getByRole('heading', { name: 'Signed session PnL' })).toBeVisible()
  await expect(scorecard.getByRole('heading', { name: 'Participant feedback', exact: true })).toBeVisible()

  await operations.goto('/overview?tab=reports')
  await expect(operations.getByRole('heading', { name: 'Leads by channel' })).toBeVisible()
  await expect(operations.getByRole('heading', { name: 'Participant feedback', exact: true })).toBeVisible()

  // The scorecard reads live records only.
  await manager.goto('/overview?mode=simulation')
  await expect(manager.getByRole('heading', { name: 'Leads by channel' })).toHaveCount(0)
})
