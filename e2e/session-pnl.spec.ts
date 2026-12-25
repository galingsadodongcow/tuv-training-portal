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

test('both teams confirm figures, a manager returns and then signs the PnL', async ({ browser }) => {
  test.setTimeout(90_000)
  const [sales, operations, manager] = await Promise.all([
    signedInPage(browser, 'romely.test@tuv-portal.local'),
    signedInPage(browser, 'alan.test@tuv-portal.local'),
    signedInPage(browser, 'pinky.test@tuv-portal.local'),
  ])

  await sales.goto('/pnl')
  await sales.locator('#pnl-all').locator('xpath=ancestor::section').getByRole('link', { name: /^SES-/ }).first().click()
  await expect(sales).toHaveURL(/\/pnl\/[0-9a-f-]{36}$/)
  const path = new URL(sales.url()).pathname

  const confirmRevenue = async (amount: string) => {
    await sales.goto(path)
    await sales.locator('input[name="revenue"]').fill(amount)
    await sales.getByRole('button', { name: 'Confirm revenue' }).click()
    await expect(sales.getByRole('status')).toContainText('Revenue confirmed.')
  }
  const confirmCosts = async () => {
    await operations.goto(path)
    for (const [name, amount] of [['trainer_cost', '24000'], ['venue_cost', '10000'], ['materials_cost', '5000'], ['other_cost', '1000']]) {
      await operations.locator(`input[name="${name}"]`).fill(amount)
    }
    await operations.getByRole('button', { name: 'Confirm costs' }).click()
    await expect(operations.getByRole('status')).toContainText('ready for sign-off')
  }

  // An interrupted earlier run can leave this session submitted. Start from an open PnL.
  await manager.goto(path)
  if (await manager.getByRole('button', { name: 'Return PnL' }).count()) {
    await manager.locator('textarea[name="reason"]').fill('Reset before the test run')
    await manager.getByRole('button', { name: 'Return PnL' }).click()
    await expect(manager.getByText('PnL returned to Sales and Operations.')).toBeVisible()
  }

  // Neither team sees the other team's form, and the manager cannot sign early.
  await confirmRevenue('100000')
  await expect(sales.getByRole('button', { name: 'Confirm costs' })).toHaveCount(0)
  await manager.goto(path)
  await expect(manager.getByRole('button', { name: 'Sign PnL' })).toHaveCount(0)
  await confirmCosts()
  await expect(operations.getByRole('button', { name: 'Confirm revenue' })).toHaveCount(0)

  await manager.goto('/overview')
  await expect(manager.getByRole('link', { name: /for your sign-off/ })).toBeVisible()
  await manager.goto(path)
  await expect(manager.getByText('₱60,000.00 (60%)')).toBeVisible()

  // Figures that change after the manager opened the page cannot be signed unseen.
  await confirmRevenue('90000')
  await manager.getByRole('button', { name: 'Sign PnL' }).click()
  await expect(manager.getByText('The figures changed after you opened this page. Review them again')).toBeVisible()

  await manager.locator('textarea[name="reason"]').fill('Check the venue cost')
  await manager.getByRole('button', { name: 'Return PnL' }).click()
  await expect(manager.getByText('PnL returned to Sales and Operations.')).toBeVisible()

  await confirmRevenue('90000')
  await expect(sales.getByText('Check the venue cost')).toBeVisible()
  await confirmCosts()
  await manager.goto(path)
  await manager.getByRole('button', { name: 'Sign PnL' }).click()
  await expect(manager.getByText('PnL signed.')).toBeVisible()

  await sales.goto(path)
  await expect(sales.getByRole('button', { name: 'Confirm revenue' })).toHaveCount(0)

  // Leave the shared sample session editable for a repeat run.
  await manager.goto(path)
  await manager.locator('textarea[name="reason"]').fill('Reset after the test run')
  await manager.getByRole('button', { name: 'Return PnL' }).click()
  await expect(manager.getByText('PnL returned to Sales and Operations.')).toBeVisible()
})

test('a sales rep has no access to PnL', async ({ browser }) => {
  const rep = await signedInPage(browser, 'melis.test@tuv-portal.local')
  await expect(rep.getByRole('link', { name: 'PnL' })).toHaveCount(0)
  await rep.goto('/pnl')
  await expect(rep).not.toHaveURL(/\/pnl/)
})
