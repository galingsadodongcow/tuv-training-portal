import { expect, test, type Browser, type Page } from './support/test'

// The nine follow-up items of the Training Delivery pilot review: where a refusal shows,
// phone layout, weekend width, list sorting, spoken bar names, labels, filters and the way back.

const PASSWORD = process.env.ACADEMY_DEV_PASSWORD ?? 'portaldev123'
const ADMIN = 'alan.test@tuv-portal.local'

// A fresh week for each run, far in the future and apart from the other calendar tests.
const week = Math.floor(Date.now() / 60_000) % 2000
function day(offset: number): string {
  const date = new Date(Date.UTC(2091, 0, 1 + week * 7 + offset)) // 1 Jan 2091 is a Monday
  return date.toISOString().slice(0, 10)
}

async function signedIn(browser: Browser, viewport = { width: 1440, height: 900 }): Promise<Page> {
  const page = await (await browser.newContext({ viewport })).newPage()
  await page.goto('/login')
  await page.locator('input[name="email"]').fill(ADMIN)
  await page.locator('input[name="password"]').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
  return page
}

async function choose(page: Page, form: string, name: string, label: string) {
  const select = page.locator('form', { hasText: form }).locator(`select[name="${name}"]`)
  await select.selectOption(await select.locator('option').filter({ hasText: label }).first().getAttribute('value'))
}

async function addTrainer(page: Page, name: string) {
  await page.goto('/administration?tab=trainers&add=trainer')
  await page.locator('form', { hasText: 'Create trainer' }).locator('input[name="name"]').fill(name)
  await page.getByRole('button', { name: 'Create trainer' }).click()
  await expect(page.getByRole('row').filter({ hasText: name })).toBeVisible()
  // The qualification form opens from the trainer's row, with the trainer chosen.
  await page.getByRole('link', { name: `Add qualification for ${name}` }).click()
  await choose(page, 'Add qualification', 'trainer_id', name)
  await choose(page, 'Add qualification', 'course_id', 'ISO-9001-IA')
  await page.getByRole('button', { name: 'Add qualification' }).click()
  await expect(page.getByRole('row').filter({ hasText: name })).toContainText('ISO-9001-IA')
}

async function createSession(page: Page, date: string, trainer?: string): Promise<{ id: string; number: string }> {
  await page.goto('/training')
  const form = page.locator('form', { hasText: 'Create draft session' })
  await choose(page, 'Create draft session', 'course_id', 'ISO-9001-IA ')
  await form.locator('select[name="learning_type"]').selectOption('virtual')
  if (trainer) await choose(page, 'Create draft session', 'trainer_id', trainer)
  await choose(page, 'Create draft session', 'venue_id', 'Microsoft Teams Classroom')
  await form.locator('input[name="capacity"]').fill('20')
  await form.locator('input[name="starts_at"]').fill(`${date}T08:30`)
  await form.locator('input[name="ends_at"]').fill(`${date}T16:30`)
  await form.getByRole('button', { name: 'Create draft session' }).click()
  await expect(page.getByText('Session created as draft inventory.')).toBeVisible()
  // The answer can show a moment before the address changes.
  await expect(page).toHaveURL(/\/training\/sessions\/[0-9a-f-]{36}/)
  const number = (await page.locator('.breadcrumb span').last().innerText()).trim()
  return { id: new URL(page.url()).pathname.split('/').pop()!, number }
}

const panel = (page: Page) => page.getByRole('complementary').filter({ hasText: 'Open full session page' })
const trainerForm = (page: Page) => panel(page).locator('form', { hasText: 'Save trainer' })
const openPanel = async (page: Page, id: string, date: string, view = 'week') => {
  await page.goto(`/training?view=${view}&date=${date}&session=${id}`)
  await expect(panel(page)).toBeVisible()
  await expect(page.locator('.td[data-ready]')).toBeVisible()
}

test('a refused trainer save shows under the trainer field and names the session in the way', async ({ browser }) => {
  test.setTimeout(180_000)
  const page = await signedIn(browser)
  const trainer = `Trainer Polish ${Date.now()}`
  await addTrainer(page, trainer)
  const busy = await createSession(page, day(0), trainer)
  const free = await createSession(page, day(0))

  await openPanel(page, free.id, day(0))
  const select = trainerForm(page).locator('select[name="trainer_id"]')
  await select.selectOption(await select.locator('option').filter({ hasText: trainer }).first().getAttribute('value'))
  await trainerForm(page).getByRole('button', { name: 'Save trainer' }).click()

  // The reason sits inside the trainer form, in view, with the session that holds the trainer.
  const refusal = trainerForm(page).getByRole('alert')
  await expect(refusal).toContainText('Trainer has another schedule block during this time')
  await expect(refusal).toContainText(`Booked at the same time: ${busy.number}`)
  await expect(refusal).toBeInViewport()
  await expect(panel(page).getByRole('alert')).toHaveCount(1)

  // Saving the trainer a session already has is no change, and says so.
  await openPanel(page, busy.id, day(0))
  await trainerForm(page).getByRole('button', { name: 'Save trainer' }).click()
  await expect(trainerForm(page).getByRole('alert')).toContainText('Choose another trainer before you save.')
  await page.context().close()
})

test('bars read their visible text first, in plain words', async ({ browser }) => {
  test.setTimeout(120_000)
  const page = await signedIn(browser)
  const { id } = await createSession(page, day(7))
  await page.goto(`/training?view=week&date=${day(7)}`)
  const bar = page.locator(`.td-bar[data-session="${id}"]`)
  await expect(bar).toContainText('0 booked, needs')
  await expect(bar).toContainText('Go/No-Go pending')
  expect(await bar.getAttribute('aria-label')).toBeNull()
  // The spoken name starts with what a sighted person reads on the bar.
  const visible = (await bar.locator('b').innerText()).trim()
  await expect(page.getByRole('link', { name: new RegExp(`^${visible.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) }).first()).toBeVisible()
  await page.context().close()
})

test('every list column sorts and every filter applies at once', async ({ browser }) => {
  test.setTimeout(120_000)
  const page = await signedIn(browser)
  await createSession(page, day(14))
  await page.goto(`/training?view=list&date=${day(14)}`)
  await expect(page.locator('.td[data-ready]')).toBeVisible()
  for (const [label, key] of [['Mode', 'mode'], ['Offering', 'offering'], ['Go/No-Go', 'go']] as const) {
    await page.locator('.td-table thead').getByRole('link', { name: label }).click()
    await expect(page).toHaveURL(new RegExp(`sort=${key}`))
    await expect(page.getByRole('columnheader', { name: label })).toHaveAttribute('aria-sort', 'ascending')
  }
  // A filter under "More filters" applies without the Search button.
  await page.getByText('More filters').click()
  await page.locator('.td-more-filters select[name="mode"]').selectOption('virtual')
  await expect(page).toHaveURL(/mode=virtual/)
  await expect(page.getByRole('link', { name: 'Remove filter Online' })).toBeVisible()
  await page.context().close()
})

test('the full session page links back to the calendar as it was left', async ({ browser }) => {
  test.setTimeout(120_000)
  const page = await signedIn(browser)
  const { id } = await createSession(page, day(21))
  await openPanel(page, id, day(21))
  await panel(page).getByRole('link', { name: 'Open full session page' }).click()
  await expect(page).toHaveURL(new RegExp(`/training/sessions/${id}`))
  const back = page.locator('.breadcrumb').getByRole('link', { name: 'Training delivery' })
  await expect(back).toHaveAttribute('href', new RegExp(`view=week&date=${day(21)}.*session=${id}`))
  await back.click()
  await expect(panel(page)).toBeVisible()
  await page.context().close()
})

test('a quiet weekend gives its width to the weekdays', async ({ browser }) => {
  const page = await signedIn(browser)
  // 2095 holds no sessions, so no weekend has one.
  await page.goto('/training?view=month&date=2095-03-01')
  await expect(page.locator('.td[data-ready]')).toBeVisible()
  const widths = await page.locator('.td-month .td-weekdays span').evaluateAll((cells) => cells.map((cell) => cell.getBoundingClientRect().width))
  expect(widths[0]).toBeGreaterThan(100)
  expect(widths[5]).toBeLessThan(widths[0] * 0.5)
  expect(widths[6]).toBeLessThan(widths[0] * 0.5)
  await page.context().close()
})

test('a phone opens the week and folds the filters behind one button', async ({ browser }) => {
  test.setTimeout(120_000)
  const page = await signedIn(browser, { width: 390, height: 844 })
  await page.goto('/training')
  await expect(page).toHaveURL(/view=week/)
  await expect(page.locator('.td[data-ready]')).toBeVisible()
  await expect(page.locator('.td-filters select[name="trainer"]')).toBeHidden()
  await expect(page.locator('.td-filters input[name="q"]')).toBeVisible()
  // The calendar itself starts in the upper half of the screen.
  const start = await page.locator('.td-agenda').evaluate((agenda) => agenda.getBoundingClientRect().top + window.scrollY)
  expect(start).toBeLessThan(422)

  await page.getByRole('button', { name: 'Filters' }).click()
  await expect(page.locator('.td-filters select[name="trainer"]')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Hide filters' })).toHaveAttribute('aria-expanded', 'true')
  await page.context().close()
})
