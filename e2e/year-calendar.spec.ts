import { expect, test, type Page } from '@playwright/test'

const PASSWORD = process.env.ACADEMY_DEV_PASSWORD ?? 'portaldev123'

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

async function createOnlineSession(page: Page, trainer: string) {
  await page.goto('/training')
  const form = page.locator('form', { hasText: 'Create draft session' })
  await choose(page, 'Create draft session', 'course_id', 'ISO-9001-IA ')
  await form.locator('select[name="learning_type"]').selectOption('virtual')
  await choose(page, 'Create draft session', 'trainer_id', trainer)
  await choose(page, 'Create draft session', 'venue_id', 'Microsoft Teams Classroom')
  await form.locator('input[name="capacity"]').fill('20')
  await form.locator('input[name="starts_at"]').fill('2040-03-05T08:30')
  await form.locator('input[name="ends_at"]').fill('2040-03-05T16:30')
  await form.getByRole('button', { name: 'Create draft session' }).click()
  await expect(page.getByText('Session created as draft inventory.')).toBeVisible()
}

test('online sessions share a day, and a trainer change keeps the dates and blocks clashes', async ({ page }) => {
  test.setTimeout(60_000)
  const [first, second, third] = ['One', 'Two', 'Three'].map((name) => `Trainer ${name} ${Date.now()}`)
  await page.goto('/login')
  await page.locator('input[name="email"]').fill('alanclifford.filart@tuv.com')
  await page.locator('input[name="password"]').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
  for (const name of [first, second, third]) await addTrainer(page, name)

  await createOnlineSession(page, first)
  await createOnlineSession(page, second)

  const change = async (trainer: string) => {
    const form = page.locator('form', { hasText: 'Save trainer' })
    if (!await form.isVisible()) await page.getByText('Change trainer').click()
    await choose(page, 'Save trainer', 'trainer_id', trainer)
    await form.getByRole('button', { name: 'Save trainer' }).click()
  }
  await change(first)
  await expect(page.getByText('Trainer has another schedule block during this time')).toBeVisible()
  await change(third)
  await expect(page.getByText('Trainer saved for every day of this session.')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Delivery plan' }).getByRole('article')).toContainText(/Mar 5, 2040.*8:30.*4:30.*Trainer Three/)
})
