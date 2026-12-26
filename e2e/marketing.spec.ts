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

test('sales asks marketing for support and marketing answers', async ({ browser }) => {
  test.setTimeout(60_000)
  const title = `Post for ISO class ${Date.now()}`
  const [rep, operations, marketing] = await Promise.all([
    signedInPage(browser, 'melis.test@tuv-portal.local'),
    signedInPage(browser, 'alan.test@tuv-portal.local'),
    signedInPage(browser, 'alanclifford.filart@tuv.com'),
  ])
  await rep.goto('/marketing')
  await rep.locator('input[name="title"]').fill(title)
  await rep.locator('select[name="kind"]').selectOption('social_post')
  await rep.locator('input[name="needed_by"]').fill('2030-01-31')
  await rep.getByRole('button', { name: 'Send request' }).click()
  await expect(rep.getByText('Request sent to Marketing.')).toBeVisible()
  await expect(rep.getByRole('button', { name: 'Mark live' })).toHaveCount(0)

  // Each requester follows only their own requests.
  await operations.goto('/marketing')
  await expect(operations.getByText(title)).toHaveCount(0)

  await marketing.goto('/marketing')
  const row = () => marketing.getByRole('row').filter({ hasText: title })
  await row().getByRole('button', { name: 'Start' }).click()
  await expect(row().getByText('In progress')).toBeVisible()
  await row().getByText('Finish or decline').click()
  await row().locator('input[name="note"]').first().fill('Scheduled on LinkedIn')
  await row().getByRole('button', { name: 'Mark as done' }).click()
  await expect(row().getByText('Done', { exact: true })).toBeVisible()

  await rep.reload()
  await expect(rep.getByRole('row').filter({ hasText: title })).toContainText('Scheduled on LinkedIn')
})

test('marketing marks a public session live once its product and listing exist', async ({ browser }) => {
  const marketing = await signedInPage(browser, 'alanclifford.filart@tuv.com')
  await marketing.goto('/marketing')
  const sessions = marketing.getByRole('region', { name: 'Public sessions on the webshop' })
  const row = sessions.getByRole('row').filter({ hasText: 'SES-00003' })
  const course = (await row.getByRole('cell').nth(1).innerText()).split(' · ')[0]
  const product = marketing.getByRole('region', { name: 'PIMCore products' }).getByRole('row').filter({ hasText: course })

  // A repeat run starts with both records live.
  for (const target of [row, product]) {
    const off = target.getByRole('button', { name: 'Mark not live' })
    if (await off.count()) {
      await off.click()
      // The button reads "Saving…" while the save runs, so wait for the saved state itself.
      await expect(target.getByRole('button', { name: 'Mark live' })).toBeVisible()
      await expect(off).toHaveCount(0)
    }
  }
  await expect(row).toContainText('Publish the PIMCore product')
  await expect(row).toContainText('Publish the Docebo session')

  await product.getByPlaceholder('PIMCore ID').fill('PIM-1001')
  await product.getByRole('button', { name: 'Mark live' }).click()
  await expect(row).not.toContainText('Publish the PIMCore product')
  await row.getByPlaceholder('Docebo ID').fill('DOC-2002')
  await row.getByRole('button', { name: 'Mark live' }).click()
  await expect(row.getByText('Live', { exact: true })).toBeVisible()
})
