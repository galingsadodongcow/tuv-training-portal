import { expect, test, type Browser, type Page } from './support/test'

const PASSWORD = process.env.ACADEMY_DEV_PASSWORD ?? 'portaldev123'
const ADMIN = 'alanclifford.filart@tuv.com'
const OPERATIONS = 'alan.test@tuv-portal.local'

async function signedIn(browser: Browser, email: string): Promise<Page> {
  const context = await browser.newContext()
  const page = await context.newPage()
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

const saved = (page: Page, text: string | RegExp) => expect(page.getByRole('status').filter({ hasText: text })).toBeVisible()
const row = (page: Page, text: string) => page.getByRole('row').filter({ hasText: text })

/** A weekday far in the future, different per run, so runs do not meet each other. */
function farDate(offset = 0): string {
  const date = new Date(Date.UTC(2031, 0, 6 + offset + 7 * (Math.floor(Date.now() / 1000) % 500)))
  return date.toISOString().slice(0, 10)
}

/** Fills the draft session form on the calendar page and presses Create. */
async function createDraft(page: Page, values: { course: string; type: string; trainer?: string; venue: string; room?: string; seats: string; date: string }) {
  await page.goto('/training')
  const form = page.locator('form', { hasText: 'Create draft session' })
  await choose(page, 'Create draft session', 'course_id', values.course)
  await form.locator('select[name="learning_type"]').selectOption(values.type)
  if (values.trainer) await choose(page, 'Create draft session', 'trainer_id', values.trainer)
  await choose(page, 'Create draft session', 'venue_id', values.venue)
  if (values.room) await choose(page, 'Create draft session', 'room_id', values.room)
  await form.locator('input[name="capacity"]').fill(values.seats)
  await form.locator('input[name="starts_at"]').fill(`${values.date}T08:30`)
  await form.locator('input[name="ends_at"]').fill(`${values.date}T16:30`)
  await form.getByRole('button', { name: 'Create draft session' }).click()
}
const created = (page: Page) => expect(page.getByText('Session created as draft inventory.')).toBeVisible()

test('Setup opens on one list, and a form shows only when asked for', async ({ browser }) => {
  const page = await signedIn(browser, OPERATIONS)
  await page.goto('/administration')
  await expect(page.getByRole('heading', { level: 1, name: 'Training catalogue' })).toBeVisible()
  await expect(page.getByRole('button', { name: /^Create |^Add price|^Record/ })).toHaveCount(0)
  await expect(row(page, 'ISO-9001-IA').first()).toBeVisible()

  await page.getByRole('link', { name: 'New course' }).click()
  await expect(page.getByRole('button', { name: 'Create course' })).toBeVisible()
  await page.getByRole('link', { name: 'Cancel' }).click()
  await expect(page.getByRole('button', { name: 'Create course' })).toHaveCount(0)

  // Users and access is for administrators. Operations lands on the catalogue.
  await expect(page.getByRole('navigation', { name: 'Setup workspaces' }).getByRole('link', { name: 'Users and access' })).toHaveCount(0)
  await page.goto('/administration?tab=users')
  await expect(page.getByRole('heading', { level: 1, name: 'Training catalogue' })).toBeVisible()
  await expect(page.getByRole('link', { name: /^Change access for/ })).toHaveCount(0)
})

test('a new course takes a price and a qualified trainer, and is then scheduled', async ({ browser }) => {
  test.setTimeout(120_000)
  const page = await signedIn(browser, ADMIN)
  const code = `E2E-${Date.now()}`
  await page.goto('/administration?add=course')
  const form = page.locator('form', { hasText: 'Create course' })
  await form.locator('input[name="code"]').fill(code)
  await form.locator('select[name="category_id"]').selectOption({ index: 1 })
  await form.locator('input[name="title"]').fill(`Setup test course ${code}`)
  await form.getByRole('button', { name: 'Create course' }).click()
  await saved(page, /Course created/)
  await expect(row(page, code)).toHaveCount(1)

  await row(page, code).getByRole('link', { name: 'Add a price' }).click()
  const price = page.locator('form', { hasText: 'Add price' }).filter({ has: page.locator('input[name="amount"]') })
  await expect(price.locator('select[name="course_id"] option:checked')).toContainText(code)
  await price.locator('input[name="amount"]').fill('12,345.00')
  await price.getByRole('button', { name: 'Add price' }).click()
  await saved(page, /price/i)
  await expect(row(page, code)).toContainText('12,345')

  await page.goto(`/administration?q=${code}`)
  await expect(row(page, code).getByRole('link', { name: '1 price' })).toBeVisible()

  // The course row leads to its trainers. A trainer qualified there is offered for a session.
  await row(page, code).getByRole('link', { name: 'None yet' }).click()
  await expect(page.locator('form', { hasText: 'Add qualification' }).locator('select[name="course_id"] option:checked')).toContainText(code)
  const trainer = `Course Trainer ${code}`
  await page.goto('/administration?tab=trainers&add=trainer')
  await page.locator('form', { hasText: 'Create trainer' }).locator('input[name="name"]').fill(trainer)
  await page.getByRole('button', { name: 'Create trainer' }).click()
  await saved(page, /Trainer/)
  await page.getByRole('link', { name: `Add qualification for ${trainer}` }).click()
  await choose(page, 'Add qualification', 'course_id', code)
  await page.getByRole('button', { name: 'Add qualification' }).click()
  // The trainer's name holds the course code, so the row text alone does not prove the save. Wait for the answer.
  await saved(page, 'Trainer qualification added.')
  await expect(row(page, trainer).getByRole('cell').nth(1)).toContainText(code)
  await page.goto(`/administration?q=${code}`)
  await expect(row(page, code).getByRole('link', { name: '1 trainer' })).toBeVisible()

  await createDraft(page, { course: code, type: 'virtual', trainer, venue: 'Microsoft Teams Classroom', seats: '20', date: farDate(3) })
  await created(page)
})

test('a new venue takes a room, and a session there respects the room capacity', async ({ browser }) => {
  const page = await signedIn(browser, OPERATIONS)
  const venue = `Setup Venue ${Date.now()}`
  await page.goto('/administration?tab=venues&add=venue')
  const form = page.locator('form', { hasText: 'Create venue' })
  await form.locator('input[name="name"]').fill(venue)
  await form.locator('input[name="capacity"]').fill('12')
  await form.getByRole('button', { name: 'Create venue' }).dblclick()
  await saved(page, /Venue/)
  await page.goto(`/administration?tab=venues&status=all&q=${encodeURIComponent(venue)}`)
  await expect(row(page, venue)).toHaveCount(1)

  await page.getByRole('link', { name: `Add room to ${venue}` }).click()
  const room = page.locator('form', { hasText: 'Create room' })
  await expect(room.locator('select[name="venue_id"] option:checked')).toHaveText(venue)
  const roomName = `Room ${Date.now()}`
  await room.locator('input[name="name"]').fill(roomName)
  await room.locator('input[name="capacity"]').fill('10')
  await room.getByRole('button', { name: 'Create room' }).click()
  await saved(page, /room created/i)
  await expect(row(page, roomName).filter({ hasText: venue })).toHaveCount(1)

  await page.goto(`/administration?tab=venues&q=${encodeURIComponent(venue)}`)
  await expect(row(page, venue).getByRole('link', { name: '1 room' })).toBeVisible()

  // Eleven seats do not fit a room of ten. The form says so while a person types, and the draft still saves.
  await page.goto('/training')
  const draft = page.locator('form', { hasText: 'Create draft session' })
  await choose(page, 'Create draft session', 'venue_id', venue)
  await choose(page, 'Create draft session', 'room_id', roomName)
  await draft.locator('input[name="capacity"]').fill('11')
  await expect(draft.getByText('11 seats do not fit. The place holds 10.')).toBeVisible()
  await draft.locator('input[name="capacity"]').fill('10')
  await expect(draft.getByText('seats do not fit')).toHaveCount(0)

  await createDraft(page, { course: 'ISO-9001-IA ', type: 'classroom', venue, room: roomName, date: farDate(5), seats: '11' })
  await created(page)
  await expect(page.getByText('11 seats are planned and the place holds 10.')).toBeVisible()

  // Publication is refused with the way out. After the correction it goes through.
  await page.getByRole('button', { name: 'Publish for Sales' }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'This session plans 11 seats and the room holds 10. Choose a larger room' })).toBeVisible()
  await page.getByText('Replace schedule', { exact: true }).click()
  const replace = page.locator('form', { hasText: 'Validate and replace' })
  await replace.locator('input[name="capacity"]').fill('10')
  await replace.getByRole('button', { name: 'Validate and replace' }).click()
  await expect(page.getByText('11 seats are planned')).toHaveCount(0)
  await page.getByRole('button', { name: 'Publish for Sales' }).click()
  await saved(page, 'Public session is now available to Sales.')

  // A published session does not grow above its room.
  await page.getByText('Replace schedule', { exact: true }).click()
  await replace.locator('input[name="capacity"]').fill('12')
  await replace.getByRole('button', { name: 'Validate and replace' }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'This session plans 12 seats and the room holds 10.' })).toBeVisible()
})

test('a blocked trainer is refused for that day, and another qualified trainer is accepted', async ({ browser }) => {
  test.setTimeout(150_000)
  const page = await signedIn(browser, OPERATIONS)
  const stamp = Date.now()
  const date = farDate()
  const names = [`Blocked Trainer ${stamp}`, `Free Trainer ${stamp}`]
  for (const name of names) {
    await page.goto('/administration?tab=trainers&add=trainer')
    await page.locator('form', { hasText: 'Create trainer' }).locator('input[name="name"]').fill(name)
    await page.getByRole('button', { name: 'Create trainer' }).click()
    await expect(row(page, name)).toBeVisible()
    await page.getByRole('link', { name: `Add qualification for ${name}` }).click()
    await choose(page, 'Add qualification', 'course_id', 'ISO-9001-IA')
    await page.getByRole('button', { name: 'Add qualification' }).click()
    await expect(row(page, name)).toContainText('ISO-9001-IA')
  }

  await page.goto(`/administration?tab=trainers&q=${encodeURIComponent(names[0])}`)
  await page.getByRole('link', { name: `Block time for ${names[0]}` }).click()
  const block = page.locator('form', { hasText: 'Record unavailability' })
  await expect(block.locator('select[name="trainer_id"] option:checked')).toHaveText(names[0])
  await block.locator('input[name="starts_at"]').fill(`${date}T00:00`)
  await block.locator('input[name="ends_at"]').fill(`${date}T23:59`)
  await block.locator('input[name="reason"]').fill('Setup test leave')
  await block.getByRole('button', { name: 'Record unavailability' }).click()
  await expect(row(page, names[0])).toContainText('Setup test leave')

  const createWith = (trainer: string) => createDraft(page, { course: 'ISO-9001-IA ', type: 'virtual', trainer, venue: 'Microsoft Teams Classroom', seats: '20', date })
  await createWith(names[0])
  await expect(page.getByRole('alert').filter({ hasText: /unavailable/i })).toBeVisible()
  await createWith(names[1])
  await created(page)
})

test('an administrator changes access for one user at a time', async ({ browser }) => {
  const page = await signedIn(browser, ADMIN)
  await page.goto('/administration?tab=users')
  await expect(page.getByRole('heading', { level: 1, name: 'Users and access' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save access' })).toHaveCount(0)
  await page.getByRole('link', { name: /^Change access for/ }).first().click()
  await expect(page.getByRole('button', { name: 'Save access' })).toHaveCount(1)
  await page.getByRole('link', { name: 'Cancel' }).click()
  await expect(page.getByRole('button', { name: 'Save access' })).toHaveCount(0)
})
