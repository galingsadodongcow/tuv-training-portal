import { expect, test, type Browser, type Page } from './support/test'
import { chooseCustomer } from './support/customer'

// Wave 13A release blockers, seen through the screens. The database rule file 0012 holds the exact limits.

const PASSWORD = process.env.ACADEMY_DEV_PASSWORD ?? 'portaldev123'
const ADMIN = 'alanclifford.filart@tuv.com'
const MANAGER = 'pinky.test@tuv-portal.local'
const REP = 'melis.test@tuv-portal.local'

async function signedIn(browser: Browser, email: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage()
  await page.goto('/login')
  await page.locator('input[name="email"]').fill(email)
  await page.locator('input[name="password"]').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
  return page
}

/** A draft quotation with one line at the given unit price. Returns the path and the approved list price shown on the line. */
async function draftQuote(rep: Page, unitPrice: (list: number) => number): Promise<{ path: string; list: number }> {
  const requirement = `Wave 13A price check ${Date.now()}-${Math.round(Math.random() * 1e6)}`
  await rep.goto('/sales?new=1')
  await rep.locator('select[name="channel"]').selectOption('webshop')
  await chooseCustomer(rep, 'harborfoods-sample.test')
  await rep.locator('textarea[name="requirement_summary"]').fill(requirement)
  await rep.getByRole('button', { name: 'Record inquiry' }).click()
  await expect(rep.getByText('Inquiry recorded in the pipeline.')).toBeVisible()
  const row = rep.getByRole('region', { name: 'Pipeline' }).getByRole('row').filter({ hasText: requirement })
  await row.getByRole('button', { name: 'Qualify' }).click()
  await expect(rep.getByText('Inquiry qualified and ready for quotation.')).toBeVisible()
  await row.getByRole('button', { name: 'Create quote' }).click()
  await expect(rep).toHaveURL(/\/sales\/quotes\/[0-9a-f-]{36}/)
  const path = new URL(rep.url()).pathname

  const addLine = async (price: number) => {
    const line = rep.locator('form', { hasText: 'Add line' })
    const course = line.locator('select[name="course_id"]')
    await course.selectOption(await course.locator('option').filter({ hasText: 'ISO-9001-IA ' }).first().getAttribute('value'))
    await line.locator('select[name="learning_type"]').selectOption('virtual')
    await line.locator('input[name="participant_count"]').fill('2')
    await line.locator('input[name="unit_price"]').fill(String(price))
    await line.getByRole('button', { name: 'Add line' }).click()
    await expect(rep.getByText('Quotation line added.')).toBeVisible()
  }
  // The first line shows the approved list price. The test reads it from the screen, then sets its own price.
  await addLine(1_000_000)
  const list = Number(await rep.getByTestId('line-list-price').first().getAttribute('data-list-price'))
  expect(list).toBeGreaterThan(0)
  await rep.getByRole('button', { name: 'Remove' }).first().click()
  await expect(rep.getByText('Draft line removed.')).toBeVisible()
  await addLine(unitPrice(list))
  return { path, list }
}

test('a unit price below the list price counts as a discount, with no discount percent entered', async ({ browser }) => {
  test.setTimeout(120_000)
  const [rep, manager] = await Promise.all([signedIn(browser, REP), signedIn(browser, MANAGER)])

  // Exactly 10% below the list price passes without approval.
  const atLimit = await draftQuote(rep, (list) => Math.round(list * 0.9 * 100) / 100)
  await expect(rep.getByTestId('effective-discount')).toContainText('Effective discount: 10%.')
  await expect(rep.getByTestId('effective-discount')).toContainText('No approval is needed.')
  await expect(rep.getByRole('button', { name: 'Submit quotation' })).toBeVisible()

  // One cent lower goes to the Manager, although the discount field stays at 0%.
  const below = await draftQuote(rep, (list) => Math.round((list * 0.9 - 0.01) * 100) / 100)
  await expect(rep.locator('input[name="discount_percent"]')).toHaveValue('0')
  await expect(rep.getByTestId('effective-discount')).toContainText('The Manager decides.')
  await expect(rep.getByText("waiting for the Business Owner's approval")).toBeVisible()
  await expect(rep.getByRole('button', { name: 'Submit quotation' })).toHaveCount(0)
  await expect(rep.getByRole('button', { name: 'Approve and issue' })).toHaveCount(0)

  // The Manager finds the request with the effective discount and decides.
  await manager.goto('/overview')
  const queue = manager.getByRole('region', { name: 'Discounts waiting for your approval' })
  await expect(queue.locator(`a[href="${below.path}"]`).first()).toBeVisible()
  await expect(queue.locator(`a[href="${atLimit.path}"]`)).toHaveCount(0)
  await manager.goto(below.path)
  await manager.getByRole('button', { name: 'Approve and issue' }).click()
  await expect(manager.getByText('Discount approved and quotation issued.')).toBeVisible()
})

test('a zero price needs a stated reason and the Manager, and a negative price is refused', async ({ browser }) => {
  test.setTimeout(120_000)
  const [rep, manager] = await Promise.all([signedIn(browser, REP), signedIn(browser, MANAGER)])
  const free = await draftQuote(rep, () => 0)
  await expect(rep.getByTestId('effective-discount')).toContainText('Complimentary training')
  await expect(rep.getByRole('button', { name: 'Submit quotation' })).toHaveCount(0)

  // Without a reason the Manager is refused.
  await manager.goto(free.path)
  await manager.getByRole('button', { name: 'Approve and issue' }).click()
  await expect(manager.locator('.notice')).toContainText('Complimentary training needs a stated reason before approval')

  await rep.locator('textarea[name="complimentary_reason"]').fill('Goodwill seat after a cancelled session, agreed with the customer.')
  await rep.getByRole('button', { name: 'Save reason' }).click()
  await expect(rep.getByText('Reason saved. The Manager sees it with the request.')).toBeVisible()
  await manager.goto(free.path)
  await expect(manager.getByRole('main')).toContainText('Goodwill seat after a cancelled session')
  await manager.getByRole('button', { name: 'Approve and issue' }).click()
  await expect(manager.getByText('Discount approved and quotation issued.')).toBeVisible()

  // A negative price never reaches a quotation, also when the field limit is taken away.
  const draft = await draftQuote(rep, (list) => list)
  const line = rep.locator('form', { hasText: 'Add line' })
  await line.locator('input[name="unit_price"]').evaluate((node) => node.removeAttribute('min'))
  const course = line.locator('select[name="course_id"]')
  await course.selectOption(await course.locator('option').filter({ hasText: 'ISO-14001-IA ' }).first().getAttribute('value'))
  await line.locator('input[name="participant_count"]').fill('1')
  await line.locator('input[name="unit_price"]').fill('-5')
  await line.getByRole('button', { name: 'Add line' }).click()
  await expect(rep.getByText('unit price cannot be negative')).toBeVisible()
  await rep.goto(draft.path)
  await expect(rep.getByTestId('line-list-price')).toHaveCount(1)
})

test('an Administrator cannot change their own role or switch their own account off', async ({ browser }) => {
  const admin = await signedIn(browser, ADMIN)
  await admin.goto('/administration?tab=users')
  await admin.getByRole('row').filter({ hasText: 'You' }).getByRole('link', { name: /Change access for/ }).click()
  const form = admin.locator('form', { hasText: 'Save access' })
  await expect(form.locator('select').filter({ has: admin.locator('option[value="manager"]') })).toBeDisabled()
  await expect(form.locator('select').filter({ has: admin.locator('option[value="inactive"]') })).toBeDisabled()
  await expect(form).toContainText('your own role is changed by another Administrator')
  await expect(form).toContainText('This is the only active Administrator.')

  // A request sent around the screen is refused too.
  await form.evaluate((node) => {
    const element = node as HTMLFormElement
    for (const hidden of element.querySelectorAll('input[type="hidden"][name="role"], input[type="hidden"][name="status"]')) hidden.remove()
    for (const select of element.querySelectorAll('select')) select.removeAttribute('disabled')
    const selects = [...element.querySelectorAll('select')]
    selects[0].setAttribute('name', 'role'); (selects[0] as HTMLSelectElement).value = 'manager'
    selects[2].setAttribute('name', 'status')
  })
  await form.getByRole('button', { name: 'Save access' }).click()
  await expect(admin.locator('.notice')).toContainText('You cannot change your own role or switch your own account off.')
  await admin.goto('/administration?tab=users')
  await expect(admin.getByRole('row').filter({ hasText: 'You' })).toContainText(/administrator/i)
})
