import { expect, test, type Browser, type Page } from './support/test'
import { chooseCustomer } from './support/customer'
import { recordNewInquiry } from './support/inquiry'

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

/** A sales rep raises a quotation at the approved list price with a 12.5% discount, so each run brings its own pending approval. */
async function pendingDiscountQuote(rep: Page): Promise<string> {
  const requirement = `Discount approval check ${Date.now()}`
  await rep.goto('/sales?new=1')
  await rep.locator('select[name="channel"]').selectOption('webshop')
  await chooseCustomer(rep, 'harborfoods-sample.test')
  await rep.locator('textarea[name="requirement_summary"]').fill(requirement)
  await recordNewInquiry(rep)

  const row = rep.getByRole('region', { name: 'Pipeline' }).getByRole('row').filter({ hasText: requirement })
  await row.getByRole('button', { name: 'Qualify' }).click()
  await expect(rep.getByText('Inquiry qualified and ready for quotation.')).toBeVisible()
  await row.getByRole('button', { name: 'Create quote' }).click()
  await expect(rep).toHaveURL(/\/sales\/quotes\/[0-9a-f-]{36}/)
  const quotePath = new URL(rep.url()).pathname

  const line = rep.locator('form', { hasText: 'Add line' })
  const course = line.locator('select[name="course_id"]')
  await course.selectOption(await course.locator('option').filter({ hasText: 'ISO-9001-IA ' }).first().getAttribute('value'))
  await line.locator('select[name="learning_type"]').selectOption('virtual')
  await line.locator('input[name="participant_count"]').fill('10')
  await line.locator('input[name="unit_price"]').fill('12500')
  await line.getByRole('button', { name: 'Add line' }).click()
  await expect(rep.getByText('Quotation line added.')).toBeVisible()

  await rep.locator('input[name="discount_percent"]').fill('12.5')
  await rep.getByRole('button', { name: 'Save discount' }).click()
  // Saving a discount above 10% sends the quotation for approval at once.
  await expect(rep.getByText('the Business Owner approves discounts above 10%')).toBeVisible()
  await expect(rep.getByRole('button', { name: 'Submit quotation' })).toHaveCount(0)
  return quotePath
}

test('the manager decides a discount above 10%, and the sales supervisor does not', async ({ browser }) => {
  test.setTimeout(90_000)
  const [manager, supervisor, rep] = await Promise.all([
    signedInPage(browser, 'pinky.test@tuv-portal.local'),
    signedInPage(browser, 'romely.test@tuv-portal.local'),
    signedInPage(browser, 'melis.test@tuv-portal.local'),
  ])
  // The seed data holds a single pending discount, and a run uses it up. So the test makes its own.
  const quotePath = await pendingDiscountQuote(rep)

  // The approval inbox and the overview hold the same request.
  await manager.goto('/approvals?kind=discount')
  const request = manager.getByRole('table', { name: 'Approvals' }).locator(`a[href="${quotePath}"]`).filter({ hasText: /^Q-/ })
  await expect(request).toBeVisible()
  await expect(manager.getByRole('row').filter({ has: manager.locator(`a[href="${quotePath}"]`) })).toContainText('12.5% below the approved list price')
  await supervisor.goto('/approvals')
  await expect(supervisor.getByText('Your role does not open that page.')).toBeVisible()

  await manager.goto('/overview')
  const queue = manager.getByRole('region', { name: 'Discounts waiting for your approval' })
  const quoteLink = queue.locator(`a[href="${quotePath}"]`).filter({ hasText: /^Q-/ })
  await expect(quoteLink).toBeVisible()

  // The supervisor sees the same quotation, without a decision.
  await supervisor.goto(quotePath)
  await expect(supervisor.getByText("waiting for the Business Owner's approval")).toBeVisible()
  await expect(supervisor.getByRole('button', { name: 'Approve and issue' })).toHaveCount(0)
  await expect(supervisor.getByRole('button', { name: 'Reject discount' })).toHaveCount(0)

  // The manager decides and edits nothing else.
  await quoteLink.click()
  await expect(manager).toHaveURL(new RegExp(`${quotePath}$`))
  await expect(manager.getByRole('button', { name: 'Save discount' })).toHaveCount(0)
  await expect(manager.getByRole('button', { name: 'Add line' })).toHaveCount(0)
  // The decision with the keyboard alone.
  const approve = manager.getByRole('button', { name: 'Approve and issue' })
  await expect(approve).toBeVisible()
  for (let step = 0; step < 80 && !(await approve.evaluate((button) => button === document.activeElement)); step += 1) await manager.keyboard.press('Tab')
  await expect(approve).toBeFocused()
  await manager.keyboard.press('Enter')
  await expect(manager.getByText('Discount approved and quotation issued.')).toBeVisible()
  await expect(manager.getByRole('button', { name: 'Record customer acceptance' })).toHaveCount(0)

  await manager.goto('/approvals')
  await expect(manager.getByRole('heading', { level: 1, name: 'Approvals' })).toBeVisible()
  await expect(manager.locator(`main a[href="${quotePath}"]`)).toHaveCount(0)

  // The quotation goes back to its owner for the next step.
  await rep.reload()
  await expect(rep.getByRole('button', { name: 'Record customer acceptance' })).toBeVisible()
  await supervisor.reload()
  await expect(supervisor.getByRole('button', { name: 'Approve and issue' })).toHaveCount(0)
})
