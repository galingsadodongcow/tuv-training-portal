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

test('the manager decides a discount above 10%, and the sales supervisor does not', async ({ browser }) => {
  test.setTimeout(60_000)
  const [manager, supervisor] = await Promise.all([
    signedInPage(browser, 'pinky.test@tuv-portal.local'),
    signedInPage(browser, 'romely.test@tuv-portal.local'),
  ])

  await manager.goto('/overview')
  const queue = manager.getByRole('region', { name: 'Discounts waiting for your approval' })
  const quoteLink = queue.getByRole('link', { name: /^Q-/ }).first()
  const quotePath = await quoteLink.getAttribute('href')
  expect(quotePath).toMatch(/^\/sales\/quotes\//)

  // The supervisor sees the same quotation, without a decision.
  await supervisor.goto(quotePath!)
  await expect(supervisor.getByText("waiting for the Business Owner's approval")).toBeVisible()
  await expect(supervisor.getByRole('button', { name: 'Approve and issue' })).toHaveCount(0)
  await expect(supervisor.getByRole('button', { name: 'Reject discount' })).toHaveCount(0)

  // The manager decides and edits nothing else.
  await quoteLink.click()
  await expect(manager).toHaveURL(new RegExp(`${quotePath}$`))
  await expect(manager.getByRole('button', { name: 'Save discount' })).toHaveCount(0)
  await expect(manager.getByRole('button', { name: 'Add line' })).toHaveCount(0)
  await manager.getByRole('button', { name: 'Approve and issue' }).click()
  await expect(manager.getByText('Discount approved and quotation issued.')).toBeVisible()
  await expect(manager.getByRole('button', { name: 'Record customer acceptance' })).toHaveCount(0)

  await supervisor.reload()
  await expect(supervisor.getByRole('button', { name: 'Record customer acceptance' })).toBeVisible()
})
