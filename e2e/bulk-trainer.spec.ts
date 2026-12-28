import { expect, test, type Browser, type Page } from './support/test'

const PASSWORD = process.env.ACADEMY_DEV_PASSWORD ?? 'portaldev123'
const OPERATIONS = 'alan.test@tuv-portal.local'
const SALES = 'melis.test@tuv-portal.local'

async function signedIn(browser: Browser, email: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage()
  await page.goto('/login')
  await page.locator('input[name="email"]').fill(email)
  await page.locator('input[name="password"]').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
  return page
}
async function choose(page: Page, form: string, name: string, label: string) {
  const select = page.locator('form', { hasText: form }).locator(`select[name="${name}"]`)
  await select.selectOption(await select.locator('option').filter({ hasText: label }).first().getAttribute('value'))
}
const farDate = (offset: number) => new Date(Date.UTC(2042, 0, 6 + offset + 7 * (Math.floor(Date.now() / 1000) % 500))).toISOString().slice(0, 10)

/** A virtual draft without a trainer. Returns its number. */
async function draft(page: Page, day: string): Promise<string> {
  await page.goto('/training')
  const form = page.locator('form', { hasText: 'Create draft session' })
  await choose(page, 'Create draft session', 'course_id', 'ISO-9001-IA ')
  await form.locator('select[name="learning_type"]').selectOption('virtual')
  await choose(page, 'Create draft session', 'venue_id', 'Microsoft Teams Classroom')
  await form.locator('input[name="capacity"]').fill('10')
  await form.locator('input[name="starts_at"]').fill(`${day}T08:30`)
  await form.locator('input[name="ends_at"]').fill(`${day}T16:30`)
  await form.getByRole('button', { name: 'Create draft session' }).click()
  await expect(page.getByText('Session created as draft inventory.')).toBeVisible()
  return (await page.locator('.breadcrumb').innerText()).match(/SES-\d+/)![0]
}

test('one trainer is checked against many sessions, and only the free ones are saved', async ({ browser }) => {
  test.setTimeout(120_000)
  const page = await signedIn(browser, OPERATIONS)
  const trainer = `Bulk Trainer ${Date.now()}`
  await page.goto('/administration?tab=trainers&add=trainer')
  await page.locator('form', { hasText: 'Create trainer' }).locator('input[name="name"]').fill(trainer)
  await page.getByRole('button', { name: 'Create trainer' }).click()
  await expect(page.getByRole('row').filter({ hasText: trainer })).toBeVisible()
  await page.getByRole('link', { name: `Add qualification for ${trainer}` }).click()
  await choose(page, 'Add qualification', 'course_id', 'ISO-9001-IA')
  await page.getByRole('button', { name: 'Add qualification' }).click()
  await expect(page.getByRole('row').filter({ hasText: trainer })).toContainText('ISO-9001-IA')

  // Two free days, and a second session on the first day at the same time.
  const days = [farDate(0), farDate(1)]
  const numbers = [await draft(page, days[0]), await draft(page, days[1]), await draft(page, days[0])]

  await page.goto('/training')
  await page.getByRole('link', { name: 'Assign trainers' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Assign trainers' })).toBeVisible()
  const filters = page.getByRole('search', { name: 'Choose trainer and sessions' })
  const trainerId = (await filters.locator('option').filter({ hasText: trainer }).getAttribute('value'))!
  await filters.locator('select[name="trainer"]').selectOption(trainerId)
  await expect(page).toHaveURL(/trainer=/)
  await filters.locator('input[name="from"]').fill(days[0])
  await filters.locator('input[name="to"]').fill(days[1])
  // Each filter reloads the list and clears the choice, so wait for the last one.
  await expect(page).toHaveURL(/to=/)
  await expect(page.getByText('3 sessions.', { exact: true })).toBeVisible()

  await page.getByRole('checkbox', { name: 'Choose every session in this list' }).check()
  await page.getByRole('button', { name: 'Check 3 sessions' }).click()
  await expect(page.getByRole('status').filter({ hasText: '2 sessions ready, 1 with a conflict. Nothing is saved yet.' })).toBeVisible()
  await expect(page.getByRole('row').filter({ hasText: 'Not possible' })).toContainText('Trainer has another schedule block during this time')

  await page.getByRole('button', { name: 'Assign 2 sessions' }).dblclick()
  await expect(page.getByRole('status').filter({ hasText: '2 sessions assigned, 1 not changed.' })).toBeVisible()
  for (const number of numbers) await expect(page.getByRole('row').filter({ hasText: number })).toHaveCount(1)

  // The list now holds the one that is left, and the session shows its trainer.
  await page.getByRole('button', { name: 'Close' }).click()
  await expect(page.getByText('1 session.', { exact: true })).toBeVisible()
  await page.locator('.list-filters select[name="show"]').selectOption('all')
  await expect(page.getByRole('row').filter({ hasText: numbers[1] })).toContainText(trainer)

  // The last open session goes too: the result stays on screen although the list is empty.
  const last = `Bulk Second ${Date.now()}`
  await page.goto('/administration?tab=trainers&add=trainer')
  await page.locator('form', { hasText: 'Create trainer' }).locator('input[name="name"]').fill(last)
  await page.getByRole('button', { name: 'Create trainer' }).click()
  await page.getByRole('link', { name: `Add qualification for ${last}` }).click()
  await choose(page, 'Add qualification', 'course_id', 'ISO-9001-IA')
  await page.getByRole('button', { name: 'Add qualification' }).click()
  await expect(page.getByRole('row').filter({ hasText: last })).toContainText('ISO-9001-IA')
  await page.goto(`/training/assign?from=${days[0]}&to=${days[1]}`)
  await page.locator('.list-filters select[name="trainer"]').selectOption((await page.locator('.list-filters option').filter({ hasText: last }).getAttribute('value'))!)
  await page.getByRole('checkbox', { name: 'Choose every session in this list' }).check()
  await page.getByRole('button', { name: 'Check 1 session' }).click()
  await page.getByRole('button', { name: 'Assign 1 session' }).click()
  await expect(page.getByRole('status').filter({ hasText: '1 session assigned.' })).toBeVisible()
  await page.getByRole('button', { name: 'Close' }).click()
  await expect(page.getByText('No session matches these filters.')).toBeVisible()

  // An assigned session is named, never replaced.
  await page.goto(`/training/assign?show=all&from=${days[0]}&to=${days[1]}&trainer=${trainerId}`)
  await page.getByRole('checkbox', { name: `Choose ${numbers[1]}` }).check()
  await page.getByRole('button', { name: 'Check 1 session' }).click()
  await expect(page.getByRole('row').filter({ hasText: numbers[1] })).toContainText('Already assigned')
  await expect(page.getByRole('button', { name: /^Assign \d/ })).toHaveCount(0)
})

test('Sales has no bulk assignment', async ({ browser }) => {
  const page = await signedIn(browser, SALES)
  await page.goto('/training')
  await expect(page.getByRole('link', { name: 'Assign trainers' })).toHaveCount(0)
  await page.goto('/training/assign')
  await expect(page.getByRole('heading', { level: 1, name: 'Assign trainers' })).toHaveCount(0)
})
