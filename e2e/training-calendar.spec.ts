import { expect, test, type Browser, type Page } from './support/test'

const PASSWORD = process.env.ACADEMY_DEV_PASSWORD ?? 'portaldev123'

// A fresh week for each run, far in the future, so repeat runs never share a week.
const week = Math.floor(Date.now() / 60_000) % 2000
function day(offset: number): string {
  const date = new Date(Date.UTC(2043, 0, 5 + week * 7 + offset)) // 5 Jan 2043 is a Monday
  return date.toISOString().slice(0, 10)
}

async function signedIn(browser: Browser, email: string, viewport = { width: 1440, height: 900 }): Promise<Page> {
  const page = await (await browser.newContext({ viewport })).newPage()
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

/** Creates an online draft session and returns its number, such as SES-00012, and its id. */
async function createSession(page: Page, date: string, trainer?: string): Promise<{ number: string; id: string }> {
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
  const number = (await page.locator('body').innerText()).match(/SES-\d{5}/)?.[0]
  const id = new URL(page.url()).pathname.split('/').pop()
  expect(number && id).toBeTruthy()
  return { number: number!, id: id! }
}

const panel = (page: Page) => page.getByRole('complementary').filter({ hasText: 'Open full session page' })
// Other tests add sessions in nearby weeks, so each test finds its own session by id.
const bars = (page: Page, id: string) => page.locator(`.td-bar[href*="session=${id}"]`)

test.describe.serial('training calendar', () => {
  let sessionNumber = ''
  let sessionId = ''

  test('a two-day training is one bar, and the panel moves it without leaving the calendar', async ({ browser }) => {
    test.setTimeout(120_000)
    const page = await signedIn(browser, 'alan.test@tuv-portal.local')
    ;({ number: sessionNumber, id: sessionId } = await createSession(page, day(0)))

    // Second day, on the full session page.
    await page.getByText('Add schedule block').click()
    const block = page.locator('details', { hasText: 'Add schedule block' }).locator('form')
    await block.locator('input[name="starts_at"]').fill(`${day(1)}T08:30`)
    await block.locator('input[name="ends_at"]').fill(`${day(1)}T16:30`)
    await block.getByRole('button', { name: 'Validate and add' }).click()
    await expect(page.getByRole('status').filter({ hasText: 'Schedule block added' })).toBeVisible()

    // One bar across Monday and Tuesday.
    await page.goto(`/training?view=month&date=${day(0)}`)
    await expect(bars(page, sessionId)).toHaveCount(1)
    await expect(bars(page, sessionId)).toHaveAttribute('data-days', '2')
    await expect(page.locator('.td-month')).toBeInViewport()

    // The panel opens beside the calendar. The month stays.
    await bars(page, sessionId).click()
    await expect(panel(page)).toContainText(sessionNumber)
    await expect(panel(page)).toContainText('2 days')
    await expect(panel(page)).toContainText('No trainer assigned')
    expect(new URL(page.url()).searchParams.get('date')).toBe(day(0))

    // A refused move keeps the panel open and the typed date.
    await panel(page).getByRole('button', { name: 'Move session' }).click()
    await expect(page.getByRole('alert').filter({ hasText: 'Choose a different first day' })).toBeInViewport()
    await expect(panel(page).locator('input[name="start_date"]')).toHaveValue(day(0))

    // Move by one week with a double click: one save, and the calendar follows.
    await panel(page).locator('input[name="start_date"]').fill(day(7))
    await panel(page).getByRole('button', { name: 'Move session' }).dblclick()
    await expect(page.getByRole('status').filter({ hasText: 'Session moved.' })).toBeInViewport()
    await expect(page.getByText('Choose a different first day')).toHaveCount(0)
    await expect(page).toHaveURL(/\/training\?/)
    expect(new URL(page.url()).searchParams.get('date')).toBe(day(7))
    await expect(panel(page)).toContainText(sessionNumber)
    await expect(bars(page, sessionId)).toHaveCount(1)
    await expect(bars(page, sessionId)).toHaveAttribute('data-days', '2')
    await expect(bars(page, sessionId)).toHaveAttribute('aria-current', 'true')
  })

  test('search finds the session by number from any month, and the list sorts', async ({ browser }) => {
    const page = await signedIn(browser, 'alan.test@tuv-portal.local')
    await page.goto('/training')
    await page.getByRole('searchbox').fill(sessionNumber)
    await page.getByRole('searchbox').press('Enter')
    const rows = page.locator('.td-table tbody tr')
    await expect(rows).toHaveCount(1)
    await expect(page.getByText('1 result')).toBeVisible()
    await rows.getByRole('link').click()
    await expect(panel(page)).toContainText(sessionNumber)

    await page.getByRole('link', { name: 'Reset filters' }).click()
    await expect(page.getByRole('searchbox')).toHaveValue('')

    await page.goto(`/training?view=list&date=${day(7)}`)
    await page.getByRole('columnheader', { name: 'Course' }).getByRole('link').click()
    await expect(page.getByRole('columnheader', { name: 'Course' })).toHaveAttribute('aria-sort', 'ascending')
    await page.getByRole('columnheader', { name: 'Course' }).getByRole('link').click()
    await expect(page.getByRole('columnheader', { name: 'Course' })).toHaveAttribute('aria-sort', 'descending')
  })

  test('filters apply on change, show as chips and come off one at a time', async ({ browser }) => {
    const page = await signedIn(browser, 'alan.test@tuv-portal.local')
    await page.goto(`/training?view=month&date=${day(7)}`)
    // The filters act once the scripts of the page run.
    await expect(page.locator('.td[data-ready]')).toBeVisible()
    await page.locator('.td-filters select[name="status"]').selectOption('cancelled')
    await expect(page).toHaveURL(/status=cancelled/)
    await expect(bars(page, sessionId)).toHaveCount(0)
    await page.getByRole('link', { name: /Remove filter Status/ }).click()
    await expect(page).not.toHaveURL(/status=/)
    await expect(bars(page, sessionId)).toHaveCount(1)
    expect(new URL(page.url()).searchParams.get('date')).toBe(day(7))
  })

  test('a read-only role opens the panel and gets no edit controls', async ({ browser }) => {
    const page = await signedIn(browser, 'pinky.test@tuv-portal.local')
    // The draft from the first test stays hidden from this role by the database rules.
    await page.goto(`/training?view=list&date=${day(7)}&q=${sessionNumber}`)
    await expect(page.getByText('No sessions match this search.')).toBeVisible()

    // A session this role may see opens read-only.
    await page.goto('/training?view=list&q=SES-')
    await page.locator('.td-table tbody tr').first().getByRole('link').click()
    await expect(panel(page)).toContainText('read-only access')
    await expect(panel(page).getByRole('button')).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'New session' })).toHaveCount(0)
  })

  test('a phone shows the month as a day-by-day agenda without sideways scrolling', async ({ browser }) => {
    const page = await signedIn(browser, 'alan.test@tuv-portal.local', { width: 390, height: 844 })
    await page.goto(`/training?view=month&date=${day(7)}`)
    await expect(page.locator('.td-month')).toBeHidden()
    const items = page.locator(`.td-agenda-item[href*="session=${sessionId}"]`)
    // The agenda lists the days of the open month. A session that crosses a month end shows its first day here.
    const sameMonth = day(7).slice(0, 7) === day(8).slice(0, 7)
    await expect(items).toHaveCount(sameMonth ? 2 : 1)
    await expect(items.first()).toContainText('Day 1 of 2')
    if (sameMonth) await expect(items.last()).toContainText('Day 2 of 2')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
    await items.first().click()
    await expect(panel(page)).toBeInViewport()
    await panel(page).getByRole('link', { name: 'Close session panel' }).click()
    await expect(panel(page)).toHaveCount(0)
  })
})

test('the panel warns about a booked trainer, keeps the choice after a refused save, then saves another', async ({ browser }) => {
  test.setTimeout(120_000)
  const page = await signedIn(browser, 'alanclifford.filart@tuv.com')
  const [busy, free] = ['Busy', 'Free'].map((name) => `Trainer ${name} ${Date.now()}`)
  await addTrainer(page, busy)
  await addTrainer(page, free)
  await createSession(page, day(3), busy)
  const { number: second } = await createSession(page, day(3))

  await page.goto(`/training?view=list&date=${day(3)}&q=${second}`)
  await page.locator('.td-table tbody tr').getByRole('link').click()
  const trainer = panel(page).locator('select[name="trainer_id"]')
  // The warning shows before the save, from the same schedule the database checks.
  await expect(trainer.locator('option').filter({ hasText: busy })).toContainText('booked')
  await expect(trainer.locator('option').filter({ hasText: free })).toContainText('qualified')

  const busyValue = await trainer.locator('option').filter({ hasText: busy }).getAttribute('value')
  await trainer.selectOption(busyValue)
  await panel(page).getByRole('button', { name: 'Save trainer' }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'Trainer has another schedule block during this time' })).toBeInViewport()
  await expect(panel(page)).toContainText(second)
  await expect(trainer).toHaveValue(busyValue!)

  await trainer.selectOption(await trainer.locator('option').filter({ hasText: free }).getAttribute('value'))
  await panel(page).getByRole('button', { name: 'Save trainer' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Trainer saved for every day of this session.' })).toBeInViewport()
  await expect(panel(page).locator('.td-facts')).toContainText(free)
  await expect(page).toHaveURL(/\/training\?/)
})

test('the panel changes seats and keeps the venue and both days of the schedule', async ({ browser }) => {
  test.setTimeout(120_000)
  const page = await signedIn(browser, 'alan.test@tuv-portal.local')
  const session = await createSession(page, day(21))
  await page.getByText('Add schedule block').click()
  const block = page.locator('details', { hasText: 'Add schedule block' }).locator('form')
  await block.locator('input[name="starts_at"]').fill(`${day(22)}T08:30`)
  await block.locator('input[name="ends_at"]').fill(`${day(22)}T16:30`)
  await block.getByRole('button', { name: 'Validate and add' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Schedule block added' })).toBeVisible()

  await page.goto(`/training?view=month&date=${day(21)}`)
  await bars(page, session.id).click()
  const form = panel(page).locator('form', { hasText: 'Venue and seats' })
  await expect(form.locator('input[name="capacity"]')).toHaveValue('20')

  // Nothing changed: the save is refused with the reason.
  await form.getByRole('button', { name: 'Save venue and seats' }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'Change the venue, the room or the seats before you save' })).toBeInViewport()

  // A minimum above the seats is refused, and the typed numbers stay.
  await form.locator('input[name="capacity"]').fill('12')
  await form.locator('input[name="minimum_participants"]').fill('15')
  await form.getByRole('button', { name: 'Save venue and seats' }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'Minimum participants cannot be higher than the seats' })).toBeInViewport()
  await expect(form.locator('input[name="capacity"]')).toHaveValue('12')
  await expect(form.locator('input[name="minimum_participants"]')).toHaveValue('15')

  // 12 seats, minimum 6, with a double click: one save. The seed data holds one online venue, so the venue stays.
  await form.locator('input[name="minimum_participants"]').fill('6')
  await form.getByRole('button', { name: 'Save venue and seats' }).dblclick()
  await expect(page.getByRole('status').filter({ hasText: 'Venue and seats saved.' })).toBeInViewport()
  await expect(page.getByText('Change the venue, the room or the seats before you save')).toHaveCount(0)

  // The panel is still open on the same month, with the new values and both days.
  expect(new URL(page.url()).searchParams.get('date')).toBe(day(21))
  await expect(panel(page)).toContainText('0 of 12 taken · minimum 6')
  await expect(panel(page)).toContainText('2 days')
  await expect(panel(page).locator('.td-facts')).toContainText('Microsoft Teams Classroom')
  await expect(bars(page, session.id)).toHaveAttribute('data-days', '2')

  // The full session page still lists two schedule blocks.
  await page.goto(`/training/sessions/${session.id}`)
  await expect(page.locator('.schedule-block')).toHaveCount(2)
  await page.context().close()
})
