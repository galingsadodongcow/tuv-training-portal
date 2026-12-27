import { expect, test } from './support/test'

// Layout checks for the main workspaces. The cross-browser workflow runs this file on two phone profiles.
// On the default desktop project the same checks hold. Phone profiles are emulation, not a physical device.

const EMAIL = process.env.ACADEMY_ADMIN_EMAIL ?? 'alanclifford.filart@tuv.com'
const PASSWORD = process.env.ACADEMY_DEV_PASSWORD ?? 'portaldev123'

const PAGES = [
  '/my-work', '/overview', '/overview?tab=reports', '/training', '/participants', '/leads', '/sales', '/sales?tab=orders',
  '/customers', '/marketing', '/marketing?tab=queue', '/marketing?tab=webshop', '/marketing?tab=enrollment', '/administration', '/audit', '/pnl', '/rfq',
]

test('the main workspaces load without sideways scrolling', async ({ page }) => {
  test.setTimeout(180_000)
  await page.goto('/login')
  await page.locator('input[name="email"]').fill(EMAIL)
  await page.locator('input[name="password"]').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  // The shell of the landing page, so that the sign-in redirect is over before the next page opens. The first page of a cold server takes longer than five seconds on a busy runner.
  await expect(page.getByRole('link', { name: 'TÜV Rheinland Academy Portal home' })).toBeVisible({ timeout: 30_000 })
  await expect(page).not.toHaveURL(/\/login$/)

  for (const path of PAGES) {
    await test.step(path, async () => {
      // A page of its own per workspace. The calendar moves itself to the week view on a narrow screen,
      // and that late move must not cut into the next page load.
      const view = await page.context().newPage()
      const response = await view.goto(path)
      expect(response?.status(), `${path} answers`).toBeLessThan(400)
      await expect(view.locator('main h1').first(), `${path} shows its title`).toBeVisible()
      const overflow = await view.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      expect(overflow, `${path} is ${overflow}px wider than the screen`).toBeLessThanOrEqual(1)
      await view.close()
    })
  }
})

test('the menu opens the workspaces on a narrow screen', async ({ page }) => {
  await page.goto('/login')
  await page.locator('input[name="email"]').fill(EMAIL)
  await page.locator('input[name="password"]').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('link', { name: 'TÜV Rheinland Academy Portal home' })).toBeVisible({ timeout: 30_000 })
  const menu = page.getByRole('banner').getByText('Menu', { exact: true })
  // A wide screen shows the navigation at all times and has no menu button.
  if (await menu.isVisible()) await menu.click()
  await page.getByRole('navigation', { name: 'Primary navigation' }).getByRole('link', { name: 'Customers' }).click()
  await expect(page).toHaveURL(/\/customers$/)
  await expect(page.locator('main h1').first()).toBeVisible()
})
