import { expect, test, type Page } from '@playwright/test'

const PASSWORD = process.env.ACADEMY_DEV_PASSWORD ?? 'portaldev123'

async function signIn(page: Page, email: string) {
  await page.goto('/login')
  await page.locator('input[name="email"]').fill(email)
  await page.locator('input[name="password"]').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
}

async function createDraftSession(page: Page, day: string): Promise<void> {
  await page.goto('/training')
  const form = page.locator('form', { hasText: 'Create draft session' })
  const choose = async (name: string, label: string) => {
    const select = form.locator(`select[name="${name}"]`)
    await select.selectOption(await select.locator('option').filter({ hasText: label }).first().getAttribute('value'))
  }
  await choose('course_id', 'ISO-9001-IA ')
  await form.locator('select[name="learning_type"]').selectOption('virtual')
  await choose('venue_id', 'Microsoft Teams Classroom')
  await form.locator('input[name="capacity"]').fill('20')
  await form.locator('input[name="starts_at"]').fill(`${day}T08:30`)
  await form.locator('input[name="ends_at"]').fill(`${day}T16:30`)
  await form.getByRole('button', { name: 'Create draft session' }).click()
  await expect(page.getByText('Session created as draft inventory.')).toBeVisible()
}

// A new day each run keeps repeat runs apart.
const dayOfMonth = String(1 + Math.floor(Date.now() / 60_000) % 27).padStart(2, '0')

test('a double click on a schedule save runs once and shows the result on screen', async ({ page }) => {
  test.setTimeout(90_000)
  await signIn(page, 'alan.test@tuv-portal.local')
  await createDraftSession(page, `2042-03-${dayOfMonth}`)

  await page.getByText('Move to new dates').click()
  await page.locator('input[name="start_date"]').fill(`2042-04-${dayOfMonth}`)
  await page.getByRole('button', { name: 'Move session' }).dblclick()

  // One save: the second click must not come back as "Choose a different first day".
  const notice = page.getByRole('status').filter({ hasText: 'Session moved.' })
  await expect(notice).toBeVisible()
  await expect(page.getByText('Choose a different first day')).toHaveCount(0)
  await expect(notice).toBeInViewport()
  await expect(page.locator('.page-heading')).toContainText('Apr')
})

test('a refused schedule save keeps the form open with the typed values', async ({ page }) => {
  test.setTimeout(90_000)
  await signIn(page, 'alan.test@tuv-portal.local')
  await createDraftSession(page, `2042-05-${dayOfMonth}`)

  await page.getByText('Replace schedule').click()
  const form = page.locator('details', { hasText: 'Replace schedule' }).locator('form')
  await form.locator('input[name="starts_at"]').fill(`2042-05-${dayOfMonth}T09:00`)
  await form.locator('input[name="ends_at"]').fill(`2042-05-${dayOfMonth}T08:00`)
  await form.locator('input[name="capacity"]').fill('17')
  await form.getByRole('button', { name: 'Validate and replace' }).click()

  const error = page.getByRole('alert').filter({ hasText: 'end must be after its start' })
  await expect(error).toBeVisible()
  await expect(error).toBeInViewport()
  await expect(form.locator('input[name="capacity"]')).toBeVisible()
  await expect(form.locator('input[name="capacity"]')).toHaveValue('17')
  await expect(form.locator('input[name="ends_at"]')).toHaveValue(`2042-05-${dayOfMonth}T08:00`)
})
