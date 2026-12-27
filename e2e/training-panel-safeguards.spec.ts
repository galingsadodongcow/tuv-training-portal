import { expect, test, type Browser, type Page } from './support/test'

// Safeguards on the session side panel: stale saves, lost connection, keyboard,
// unsaved changes, the loading sign, and where the result of a save shows.

const PASSWORD = process.env.ACADEMY_DEV_PASSWORD ?? 'portaldev123'
const ADMIN = 'alan.test@tuv-portal.local'

// A fresh week for each run, far in the future and apart from the other calendar tests.
const week = Math.floor(Date.now() / 60_000) % 2000
function day(offset: number): string {
  const date = new Date(Date.UTC(2083, 0, 4 + week * 7 + offset)) // 4 Jan 2083 is a Monday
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

async function createSession(page: Page, date: string): Promise<string> {
  await page.goto('/training')
  const form = page.locator('form', { hasText: 'Create draft session' })
  const pick = async (name: string, label: string) => {
    const select = form.locator(`select[name="${name}"]`)
    await select.selectOption(await select.locator('option').filter({ hasText: label }).first().getAttribute('value'))
  }
  await pick('course_id', 'ISO-9001-IA ')
  await form.locator('select[name="learning_type"]').selectOption('virtual')
  await pick('venue_id', 'Microsoft Teams Classroom')
  await form.locator('input[name="capacity"]').fill('20')
  await form.locator('input[name="starts_at"]').fill(`${date}T08:30`)
  await form.locator('input[name="ends_at"]').fill(`${date}T16:30`)
  await form.getByRole('button', { name: 'Create draft session' }).click()
  await expect(page.getByText('Session created as draft inventory.')).toBeVisible()
  // The answer can show a moment before the address changes.
  await expect(page).toHaveURL(/\/training\/sessions\/[0-9a-f-]{36}/)
  return new URL(page.url()).pathname.split('/').pop()!
}

const panel = (page: Page) => page.getByRole('complementary').filter({ hasText: 'Open full session page' })
const seatsForm = (page: Page) => panel(page).locator('form', { hasText: 'Venue and seats' })
const openPanel = async (page: Page, id: string, date: string, view = 'month') => {
  await page.goto(`/training?view=${view}&date=${date}&session=${id}`)
  await expect(panel(page)).toBeVisible()
  await expect(page.locator('.td[data-ready]')).toBeVisible()
}

test('a save from an out-of-date panel is refused and shows the latest values', async ({ browser }) => {
  test.setTimeout(120_000)
  const first = await signedIn(browser)
  const id = await createSession(first, day(0))
  const second = await signedIn(browser)
  await openPanel(first, id, day(0))
  await openPanel(second, id, day(0))

  // The first person sets 12 seats.
  await seatsForm(first).locator('input[name="capacity"]').fill('12')
  await seatsForm(first).getByRole('button', { name: 'Save venue and seats' }).click()
  await expect(panel(first).getByRole('status')).toContainText('Venue and seats saved.')

  // The second person still sees 20 seats and changes only the minimum.
  await expect(seatsForm(second).locator('input[name="capacity"]')).toHaveValue('20')
  await seatsForm(second).locator('input[name="minimum_participants"]').fill('6')
  await seatsForm(second).getByRole('button', { name: 'Save venue and seats' }).click()
  await expect(panel(second).getByRole('alert')).toContainText('Someone changed this session after you opened it')

  // Nothing was overwritten, and the panel shows what is saved now, not what was typed.
  await expect(panel(second)).toContainText('0 of 12 taken · minimum 8')
  await expect(seatsForm(second).locator('input[name="capacity"]')).toHaveValue('12')
  await expect(seatsForm(second).locator('input[name="minimum_participants"]')).toHaveValue('8')

  // With the latest values in view the same change goes through.
  await seatsForm(second).locator('input[name="minimum_participants"]').fill('6')
  await seatsForm(second).getByRole('button', { name: 'Save venue and seats' }).click()
  await expect(panel(second).getByRole('status')).toContainText('Venue and seats saved.')
  await expect(panel(second)).toContainText('0 of 12 taken · minimum 6')

  // A stale move is refused in the same way.
  await openPanel(first, id, day(0))
  await seatsForm(second).locator('input[name="capacity"]').fill('14')
  await seatsForm(second).getByRole('button', { name: 'Save venue and seats' }).click()
  // The notice of the earlier save is still on screen, so wait for the new seat count instead.
  await expect(panel(second)).toContainText('0 of 14 taken')
  const move = panel(first).locator('form', { hasText: 'Move to new dates' })
  await move.locator('input[name="start_date"]').fill(day(2))
  await move.getByRole('button', { name: 'Move session' }).click()
  await expect(panel(first).getByRole('alert')).toContainText('Someone changed this session after you opened it')
  await expect(move.locator('input[name="start_date"]')).toHaveValue(day(0))
  await first.context().close()
  await second.context().close()
})

test('on a phone the result of a save shows on top of the panel', async ({ browser }) => {
  test.setTimeout(120_000)
  const page = await signedIn(browser, { width: 390, height: 844 })
  const id = await createSession(page, day(7))
  await openPanel(page, id, day(7))

  const onTop = (role: 'alert' | 'status') => panel(page).getByRole(role).evaluate((notice) => {
    const box = notice.getBoundingClientRect()
    const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
    return Boolean(top && notice.contains(top)) && box.top >= 0 && box.bottom <= window.innerHeight
  })

  // A refused save, sent from the bottom of the panel.
  await seatsForm(page).getByRole('button', { name: 'Save venue and seats' }).click()
  await expect(panel(page).getByRole('alert')).toContainText('Change the venue, the room or the seats before you save')
  expect(await onTop('alert')).toBe(true)

  await seatsForm(page).locator('input[name="capacity"]').fill('15')
  await seatsForm(page).getByRole('button', { name: 'Save venue and seats' }).click()
  await expect(panel(page).getByRole('status')).toContainText('Venue and seats saved.')
  expect(await onTop('status')).toBe(true)
  await page.context().close()
})

test('a lost connection keeps the page, the panel and the typed values', async ({ browser }) => {
  test.setTimeout(120_000)
  const page = await signedIn(browser)
  const id = await createSession(page, day(14))
  await openPanel(page, id, day(14))

  await page.route('**/*', (route) => (route.request().method() === 'POST' ? route.abort('connectionfailed') : route.continue()))
  await seatsForm(page).locator('input[name="capacity"]').fill('13')
  await seatsForm(page).getByRole('button', { name: 'Save venue and seats' }).click()
  await expect(seatsForm(page).getByRole('alert')).toContainText('Not saved. The server did not answer.')
  await expect(page.getByRole('heading', { name: 'Training delivery' })).toBeVisible()
  await expect(seatsForm(page).locator('input[name="capacity"]')).toHaveValue('13')
  await expect(seatsForm(page).getByRole('button', { name: 'Save venue and seats' })).toBeEnabled()

  // The connection is back: the same click saves.
  await page.unroute('**/*')
  await seatsForm(page).getByRole('button', { name: 'Save venue and seats' }).click()
  await expect(panel(page).getByRole('status')).toContainText('Venue and seats saved.')
  await expect(panel(page)).toContainText('0 of 13 taken')
  await expect(seatsForm(page).getByText('Not saved. The server did not answer.')).toHaveCount(0)
  await page.context().close()
})

test('keyboard, unsaved changes, reload and the loading sign', async ({ browser }) => {
  test.setTimeout(120_000)
  const page = await signedIn(browser)
  const id = await createSession(page, day(21))
  await page.goto(`/training?view=week&date=${day(21)}`)
  await expect(page.locator('.td[data-ready]')).toBeVisible()
  const bar = page.locator(`.td-bar[data-session="${id}"]`)

  // Enter on a session moves the focus into its panel. Escape closes it and gives the focus back.
  await bar.focus()
  await page.keyboard.press('Enter')
  await expect(panel(page)).toBeVisible()
  await expect(panel(page).getByRole('heading', { level: 2 })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(panel(page)).toHaveCount(0)
  await expect(bar).toBeFocused()

  // Unsaved changes: closing asks first.
  await page.keyboard.press('Enter')
  await expect(panel(page)).toBeVisible()
  await seatsForm(page).locator('input[name="capacity"]').fill('17')
  await expect(seatsForm(page)).toHaveAttribute('data-dirty', 'true')
  let asked = 0
  page.once('dialog', (dialog) => { asked += 1; void dialog.dismiss() })
  await panel(page).getByRole('link', { name: 'Close session panel' }).click()
  expect(asked).toBe(1)
  await expect(seatsForm(page).locator('input[name="capacity"]')).toHaveValue('17')
  page.once('dialog', (dialog) => { asked += 1; void dialog.accept() })
  await page.keyboard.press('Escape')
  await expect(panel(page)).toHaveCount(0)
  expect(asked).toBe(2)

  // After a reload the result of the earlier save is old: neither the message nor the typed value comes back.
  await bar.click()
  await seatsForm(page).locator('input[name="capacity"]').fill('12')
  await seatsForm(page).locator('input[name="minimum_participants"]').fill('15')
  await seatsForm(page).getByRole('button', { name: 'Save venue and seats' }).click()
  await expect(panel(page).getByRole('alert')).toContainText('Minimum participants cannot be higher than the seats')
  await expect(seatsForm(page).locator('input[name="capacity"]')).toHaveValue('12')
  page.once('dialog', (dialog) => void dialog.accept())
  await page.reload()
  await expect(panel(page)).toBeVisible()
  await expect(page.getByText('Minimum participants cannot be higher than the seats')).toHaveCount(0)
  await expect(seatsForm(page).locator('input[name="capacity"]')).toHaveValue('20')

  // A slow month change says that it is loading.
  await page.goto(`/training?view=week&date=${day(21)}`)
  await expect(page.locator('.td[data-ready]')).toBeVisible()
  await page.route('**/training?**', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1200))
    await route.continue()
  })
  await page.getByRole('link', { name: 'Next period' }).click()
  await expect(page.locator('.td-loading')).toHaveText('Loading…')
  await expect(page.locator('.td')).toHaveAttribute('aria-busy', 'true')
  await expect(page.locator('.td-loading')).toHaveText('')
  await expect(page.locator('.td')).not.toHaveAttribute('aria-busy', 'true')
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await page.context().close()
})

test('seats above the usual limit get a warning and still save', async ({ browser }) => {
  test.setTimeout(120_000)
  const page = await signedIn(browser)
  const id = await createSession(page, day(28))
  await openPanel(page, id, day(28))

  await expect(seatsForm(page)).toContainText('Usual limit: 20 seats for public trainings.')
  await seatsForm(page).locator('input[name="capacity"]').fill('25')
  await expect(seatsForm(page).getByRole('status')).toContainText('25 seats is above the usual 20 for public trainings. This limit is advice only.')
  await seatsForm(page).locator('input[name="capacity"]').fill('20')
  await expect(seatsForm(page).getByText('This limit is advice only.')).toHaveCount(0)

  await seatsForm(page).locator('input[name="capacity"]').fill('25')
  await seatsForm(page).getByRole('button', { name: 'Save venue and seats' }).click()
  await expect(panel(page).getByRole('status').filter({ hasText: 'Venue and seats saved.' })).toBeVisible()
  await expect(panel(page)).toContainText('0 of 25 taken')
  await expect(panel(page).getByRole('note', { name: 'Open points' })).toContainText('Seats above the usual 20 for public trainings: 25')
  await expect(seatsForm(page).getByRole('status')).toContainText('25 seats is above the usual 20')
  await page.context().close()
})

test('a training under the floating panel slides into view', async ({ browser }) => {
  test.setTimeout(120_000)
  const page = await signedIn(browser, { width: 1100, height: 800 })
  const id = await createSession(page, day(39)) // a Friday
  await page.goto(`/training?view=week&date=${day(39)}`)
  await expect(page.locator('.td[data-ready]')).toBeVisible()
  const bar = page.locator(`.td-bar[data-session="${id}"]`)
  await bar.click()
  await expect(panel(page)).toBeVisible()

  // The whole bar sits left of the panel, and the page itself does not scroll sideways.
  await expect.poll(async () => {
    const [barBox, panelBox] = [await bar.boundingBox(), await panel(page).boundingBox()]
    return Boolean(barBox && panelBox && barBox.x + barBox.width <= panelBox.x)
  }).toBe(true)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

  // Closing the panel puts the calendar back.
  await page.keyboard.press('Escape')
  await expect(panel(page)).toHaveCount(0)
  await expect.poll(() => page.locator('.td-month:visible').evaluate((grid) => grid.scrollLeft)).toBe(0)
  await page.context().close()
})
