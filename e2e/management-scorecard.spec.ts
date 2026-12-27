import { expect, test, type Browser, type Page } from './support/test'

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

test('reports are split by subject, and each role gets its views', async ({ browser }) => {
  const [manager, operations] = await Promise.all([
    signedInPage(browser, 'pinky.test@tuv-portal.local'),
    signedInPage(browser, 'alan.test@tuv-portal.local'),
  ])
  await manager.goto('/overview?tab=reports')
  const views = manager.getByRole('navigation', { name: 'Report views' })
  await expect(manager).toHaveTitle(/^Reports · /)
  await expect(views.getByRole('link')).toHaveText(['Summary', 'Sales', 'Training', 'Marketing', 'Finance'])
  await expect(manager.getByRole('heading', { name: 'Orders by status' })).toBeVisible()

  await views.getByRole('link', { name: 'Sales' }).click()
  const channels = manager.getByRole('region', { name: 'Leads by channel' })
  await expect(channels.getByRole('row').filter({ hasText: 'Webshop' })).toBeVisible()
  await expect(manager.getByRole('region', { name: 'Leads by sales owner' })).toBeVisible()

  await views.getByRole('link', { name: 'Finance' }).click()
  await expect(manager.getByRole('heading', { name: 'Signed session PnL' })).toBeVisible()
  await views.getByRole('link', { name: 'Training' }).click()
  await expect(manager.getByRole('heading', { name: 'Participant feedback', exact: true })).toBeVisible()
  await views.getByRole('link', { name: 'Marketing' }).click()
  await expect(manager.getByRole('heading', { name: 'Webshop readiness today' })).toBeVisible()
  // The report names where the campaign results stand, and the link opens them.
  await expect(manager.getByText('without cost or order value per channel')).toBeVisible()
  await expect(manager.getByRole('link', { name: 'Campaign performance', exact: true })).toHaveAttribute('href', '/marketing/campaigns?view=performance')

  // Each view explains its own figures.
  await manager.getByText('How these figures are computed').click()
  await expect(manager.locator('.kpi-definition h3')).toHaveText(['Lead conversion (win rate)', 'Leads by channel', 'Webshop readiness', 'Marketing requests'])

  await operations.goto('/overview?tab=reports&report=sales')
  await expect(operations.getByRole('heading', { name: 'Leads by channel' })).toBeVisible()
  await operations.goto('/overview?tab=reports&report=training')
  await expect(operations.getByRole('heading', { name: 'Participant feedback', exact: true })).toBeVisible()
})

test('the filters follow from view to view, and a preset fills the dates', async ({ browser }) => {
  const manager = await signedInPage(browser, 'pinky.test@tuv-portal.local')
  await manager.goto('/overview?tab=reports')
  await manager.getByRole('navigation', { name: 'Date range' }).getByRole('link', { name: 'This year', exact: true }).click()
  const year = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila', year: 'numeric' }).format(new Date())
  await expect(manager).toHaveURL(new RegExp(`from=${year}-01-01`))
  await expect(manager.locator('input[name="from"]')).toHaveValue(`${year}-01-01`)
  await expect(manager.getByText(`Period: ${year}-01-01 to ${year}-12-31`)).toBeVisible()

  await manager.getByRole('navigation', { name: 'Report views' }).getByRole('link', { name: 'Training' }).click()
  await expect(manager).toHaveURL(/report=training/)
  await expect(manager).toHaveURL(new RegExp(`to=${year}-12-31`))
  await expect(manager.locator('input[name="to"]')).toHaveValue(`${year}-12-31`)

  // A range with no records shows zeros, not the figures of another period.
  await manager.goto('/overview?tab=reports&report=sales&from=1990-01-01&to=1990-12-31')
  await expect(manager.getByRole('region', { name: 'Leads by sales owner' })).toContainText('No leads in this scope.')
})

test('simulation is marked, holds no live figure, and leads back to live data', async ({ browser }) => {
  const manager = await signedInPage(browser, 'pinky.test@tuv-portal.local')
  await manager.goto('/overview?tab=reports&mode=simulation')
  const banner = manager.getByRole('status').filter({ hasText: 'Simulation. These are not your figures.' })
  await expect(banner).toBeVisible()
  await expect(manager.getByRole('navigation', { name: 'Report views' })).toHaveCount(0)
  await expect(manager.locator('form.report-filters')).toHaveCount(0)
  await expect(manager.getByRole('heading', { name: 'Leads by channel' })).toHaveCount(0)
  await banner.getByRole('link', { name: 'Return to live data' }).click()
  await expect(manager).not.toHaveURL(/mode=simulation/)
  await expect(manager.getByText('Live portal records')).toBeVisible()
})
