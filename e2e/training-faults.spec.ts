import { expect, test, type Browser, type Page } from './support/test'

// Wave 13J: training faults found while writing the user manuals.

const PASSWORD = process.env.ACADEMY_DEV_PASSWORD ?? 'portaldev123'
const OPS = 'alan.test@tuv-portal.local'

async function signedIn(browser: Browser, email: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage()
  await page.goto('/login')
  await page.locator('input[name="email"]').fill(email)
  await page.locator('input[name="password"]').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
  return page
}

/** A free day of its own per run and test, two to five years ahead. */
function dayAhead(offset: number): string {
  return new Date(Date.now() + (800 + (Math.floor(Date.now() / 60_000) % 300) * 3 + offset) * 86_400_000).toISOString().slice(0, 10)
}

async function draft(page: Page, from: string, to: string, capacity: number): Promise<string> {
  await page.goto('/training')
  const form = page.locator('form', { hasText: 'Create draft session' })
  await form.locator('select[name="course_id"]').selectOption({ index: 1 })
  await form.locator('select[name="learning_type"]').selectOption('virtual')
  await form.locator('select[name="venue_id"]').selectOption(await form.locator('select[name="venue_id"] option').filter({ hasText: 'virtual' }).first().getAttribute('value'))
  await form.locator('input[name="capacity"]').fill(String(capacity))
  await form.locator('input[name="minimum_participants"]').fill('1')
  await form.locator('input[name="starts_at"]').fill(`${from}T09:00`)
  await form.locator('input[name="ends_at"]').fill(`${to}T17:00`)
  await form.getByRole('button', { name: 'Create draft session' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Session created as draft inventory' })).toBeVisible()
  return new URL(page.url()).pathname
}

test('a session over three dates has three training days, and a change of seats keeps them', async ({ browser }) => {
  test.setTimeout(90_000)
  const page = await signedIn(browser, OPS)
  const path = await draft(page, dayAhead(0), dayAhead(2), 5)
  await expect(page.getByRole('status').filter({ hasText: 'with 3 training days, one per date' })).toBeVisible()
  await page.goto(`${path}?tab=plan`)
  const main = page.locator('#main-content')
  await expect(main.locator('.schedule-block')).toHaveCount(3)
  await expect(main).toContainText('1,440 minutes')

  await main.getByText('Replace schedule', { exact: true }).click()
  const form = main.locator('form', { hasText: 'Validate and replace' })
  await form.locator('input[name="capacity"]').fill('6')
  await form.getByRole('button', { name: 'Validate and replace' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Session plan updated' })).toBeVisible()
  await expect(main.locator('.schedule-block')).toHaveCount(3)
  await expect(main).toContainText('of 6 taken')
})

test('the roster names a seat, the waitlist and a refused entry in plain words', async ({ browser }) => {
  test.setTimeout(90_000)
  const page = await signedIn(browser, OPS)
  const path = await draft(page, dayAhead(1), dayAhead(1), 1)
  const add = async (name: string, email: string, phone: string) => {
    await page.goto(`${path}?tab=participants`)
    const form = page.locator('form', { hasText: 'Add to roster' })
    await form.locator('select[name="customer_id"]').selectOption({ index: 1 })
    await form.locator('input[name="full_name"]').fill(name)
    await form.locator('input[name="email"]').fill(email)
    await form.locator('input[name="phone"]').fill(phone)
    await form.getByRole('button', { name: 'Add to roster' }).click()
  }
  await add('First Seat', 'first@example.com', '')
  await expect(page.getByRole('status').filter({ hasText: 'First Seat is on the roster with a seat.' })).toBeVisible()
  await add('Second Waits', 'second@example.com', '')
  await expect(page.getByRole('status').filter({ hasText: 'Second Waits is on the waitlist, because no seat is free.' })).toBeVisible()
  await add('Short Phone', '', '123')
  await expect(page.getByRole('alert').filter({ hasText: 'Phone must be 5 to 40 characters.' })).toBeVisible()
  await add('Same Email', 'first@example.com', '')
  await expect(page.getByRole('alert').filter({ hasText: 'This email is already on the roster of this session.' })).toBeVisible()
})

test('a reset empties the calendar filters, and the next search does not bring them back', async ({ browser }) => {
  const page = await signedIn(browser, OPS)
  await page.goto('/training?view=list&status=scheduled')
  await expect(page.locator('.td[data-ready]')).toBeVisible()
  await expect(page.locator('select[name="status"]')).toHaveValue('scheduled')
  await page.getByRole('link', { name: 'Reset filters' }).click()
  await expect(page).not.toHaveURL(/status=scheduled/)
  await expect(page.locator('select[name="status"]')).toHaveValue('')
  await page.getByRole('searchbox', { name: /Search by course/ }).fill('auditor')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await expect(page).toHaveURL(/q=auditor/)
  await expect(page).not.toHaveURL(/status=scheduled/)
})
