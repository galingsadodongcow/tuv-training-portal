import { expect, type Page } from './test'

async function choose(page: Page, form: string, name: string, label: string) {
  const select = page.locator('form', { hasText: form }).locator(`select[name="${name}"]`)
  await select.selectOption(await select.locator('option').filter({ hasText: label }).first().getAttribute('value'))
}
export const saved = (page: Page, text: string | RegExp) => expect(page.getByRole('status').filter({ hasText: text })).toBeVisible()

/** A delivered session of its own: trainer, confirmed participants, attendance, completed. Returns the session id. */
export async function deliveredSession(admin: Page, day: string, names: string[]): Promise<string> {
  const trainer = `Trainer Delivered ${Date.now()} ${names.length}`
  await admin.goto('/administration?tab=trainers&add=trainer')
  await admin.locator('form', { hasText: 'Create trainer' }).locator('input[name="name"]').fill(trainer)
  await admin.getByRole('button', { name: 'Create trainer' }).click()
  await expect(admin.getByRole('row').filter({ hasText: trainer })).toBeVisible()
  await admin.getByRole('link', { name: `Add qualification for ${trainer}` }).click()
  await choose(admin, 'Add qualification', 'trainer_id', trainer)
  await choose(admin, 'Add qualification', 'course_id', 'ISO-9001-IA')
  await admin.getByRole('button', { name: 'Add qualification' }).click()
  await expect(admin.getByRole('row').filter({ hasText: trainer })).toContainText('ISO-9001-IA')

  await admin.goto('/training')
  const create = admin.locator('form', { hasText: 'Create draft session' })
  await choose(admin, 'Create draft session', 'course_id', 'ISO-9001-IA ')
  await create.locator('select[name="learning_type"]').selectOption('virtual')
  await choose(admin, 'Create draft session', 'trainer_id', trainer)
  await choose(admin, 'Create draft session', 'venue_id', 'Microsoft Teams Classroom')
  await create.locator('input[name="capacity"]').fill('20')
  await create.locator('input[name="starts_at"]').fill(`${day}T08:30`)
  await create.locator('input[name="ends_at"]').fill(`${day}T16:30`)
  await create.getByRole('button', { name: 'Create draft session' }).click()
  await expect(admin.getByText('Session created as draft inventory.')).toBeVisible()
  // The answer can show a moment before the address changes.
  await expect(admin).toHaveURL(/\/training\/sessions\/[0-9a-f-]{36}/)
  const id = new URL(admin.url()).pathname.split('/').pop()!
  const path = `/training/sessions/${id}`

  await admin.goto(`/training?view=month&date=${day}&session=${id}`)
  const seats = admin.getByRole('complementary').filter({ hasText: 'Open full session page' }).locator('form', { hasText: 'Venue and seats' })
  await expect(admin.locator('.td[data-ready]')).toBeVisible()
  await seats.locator('input[name="minimum_participants"]').fill('2')
  await seats.getByRole('button', { name: 'Save venue and seats' }).click()
  await saved(admin, 'Venue and seats saved.')

  for (const name of names) {
    await admin.goto(`${path}?tab=participants`)
    const add = admin.locator('form', { hasText: 'Add to roster' })
    await add.locator('select[name="customer_id"]').selectOption({ index: 1 })
    await add.locator('input[name="full_name"]').fill(name)
    await add.getByRole('button', { name: 'Add to roster' }).click()
    await expect(admin.getByRole('row').filter({ hasText: name })).toBeVisible()
    await admin.getByRole('row').filter({ hasText: name }).getByRole('button', { name: 'Confirm seat' }).click()
    await saved(admin, /Registration confirmed/)
    await expect(admin.getByRole('row').filter({ hasText: name }).getByRole('button', { name: 'Confirm seat' })).toHaveCount(0)
  }

  await admin.goto(`${path}?tab=plan`)
  await admin.getByRole('button', { name: 'Record Go' }).click()
  await saved(admin, /Go decision recorded/)
  await admin.getByRole('button', { name: 'Start session' }).click()
  await expect(admin.getByRole('button', { name: 'Complete session' })).toBeVisible()
  await admin.goto(`${path}?tab=attendance`)
  await admin.getByRole('button', { name: 'Mark all present' }).click()
  await admin.getByRole('button', { name: 'Save attendance' }).click()
  await saved(admin, `Attendance saved for ${names.length} participants.`)
  await admin.getByRole('button', { name: 'Complete session' }).click()
  await expect(admin.getByRole('button', { name: 'Ask for sign-off' })).toBeVisible()
  return id
}
