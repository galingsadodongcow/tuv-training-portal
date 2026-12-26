import { expect, test, type Browser, type Page } from '@playwright/test'
import { chooseCustomer } from './support/customer'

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

test('a rep prepares an RFP, a manager returns and approves it, and the rep records the win', async ({ browser }) => {
  test.setTimeout(90_000)
  const requirement = `RFP lead ${Date.now()}`
  const [rep, manager, operations] = await Promise.all([
    signedInPage(browser, 'melis.test@tuv-portal.local'),
    signedInPage(browser, 'pinky.test@tuv-portal.local'),
    signedInPage(browser, 'alan.test@tuv-portal.local'),
  ])

  await rep.goto('/sales?new=1')
  await rep.locator('select[name="channel"]').selectOption('shared_mailbox')
  await chooseCustomer(rep, 'harborfoods-sample.test')
  await rep.locator('textarea[name="requirement_summary"]').fill(requirement)
  await rep.getByRole('button', { name: 'Record inquiry' }).click()
  await expect(rep.getByText('Inquiry recorded in the pipeline.')).toBeVisible()

  await rep.goto('/rfq')
  await rep.getByRole('link', { name: 'Record a request' }).click()
  const inquiry = rep.locator('select[name="inquiry_id"]')
  await inquiry.selectOption(await inquiry.locator('option').filter({ hasText: requirement }).getAttribute('value') ?? '')
  await rep.locator('select[name="kind"]').selectOption('rfp')
  await rep.locator('input[name="due_on"]').fill('2030-01-31')
  await rep.locator('textarea[name="scope"]').fill('Three batches of ISO 9001 training')
  await rep.getByRole('button', { name: 'Record request' }).click()
  await expect(rep.getByText('Request recorded. Prepare the response next.')).toBeVisible()
  const path = new URL(rep.url()).pathname

  // Approval needs a price.
  await expect(rep.getByRole('button', { name: 'Request approval' })).toHaveCount(0)
  const respond = async (amount: string) => {
    await rep.goto(path)
    await rep.locator('input[name="response_amount"]').fill(amount)
    await rep.getByRole('button', { name: 'Save response' }).click()
    await expect(rep.getByText('Response saved.')).toBeVisible()
    await rep.getByRole('button', { name: 'Request approval' }).click()
    await expect(rep.getByText('Sent for approval.')).toBeVisible()
  }
  await respond('680000')
  await expect(rep.getByRole('button', { name: 'Approve response' })).toHaveCount(0)
  await expect(rep.getByRole('button', { name: 'Mark as submitted' })).toHaveCount(0)

  await manager.goto('/overview')
  await expect(manager.getByRole('link', { name: /for your approval/ })).toBeVisible()
  await manager.goto(path)
  await expect(manager.getByText('₱680,000.00')).toBeVisible()
  await manager.locator('textarea[name="reason"]').fill('Lower the travel cost')
  await manager.getByRole('button', { name: 'Return response' }).click()
  await expect(manager.getByText('Response returned to Sales.')).toBeVisible()

  await rep.goto('/my-work')
  await expect(rep.getByText('Returned: Lower the travel cost').first()).toBeVisible()
  await respond('650000')
  await manager.goto(path)

  // A response that changes after the manager opened it cannot be approved unseen.
  await rep.getByRole('button', { name: 'Reopen to change' }).click()
  await expect(rep.getByText('Response reopened.')).toBeVisible()
  await respond('640000')
  await manager.getByRole('button', { name: 'Approve response' }).click()
  await expect(manager.getByText('This request changed after you opened the page. Review it again')).toBeVisible()
  await manager.getByRole('button', { name: 'Approve response' }).click()
  await expect(manager.getByText('Response approved.')).toBeVisible()

  await rep.goto(path)
  await rep.getByRole('button', { name: 'Mark as submitted' }).click()
  await expect(rep.getByText('Marked as submitted.')).toBeVisible()
  await rep.getByRole('button', { name: 'Record as won' }).click()
  await expect(rep.getByText('Request won.')).toBeVisible()

  // The won request is ready to quote.
  await rep.goto('/sales')
  const row = rep.getByRole('region', { name: 'Pipeline' }).getByRole('row').filter({ hasText: requirement })
  await expect(row.getByRole('button', { name: 'Create quote' })).toBeVisible()

  await operations.goto('/rfq')
  await expect(operations).not.toHaveURL(/\/rfq/)
})
