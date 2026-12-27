import { expect, test, type Browser, type Page } from './support/test'

// The roomy layout of the training calendar: nothing is cut off, nothing runs off the page,
// and the filter menu stays out of the way.

const PASSWORD = process.env.ACADEMY_DEV_PASSWORD ?? 'portaldev123'
const ADMIN = 'alan.test@tuv-portal.local'

// A fresh week for each run, far in the future and apart from the other calendar tests.
const week = Math.floor(Date.now() / 60_000) % 2000
function day(offset: number): string {
  const date = new Date(Date.UTC(2131, 0, 1 + week * 7 + offset)) // 1 Jan 2131 is a Monday
  return date.toISOString().slice(0, 10)
}

async function signedIn(browser: Browser, viewport: { width: number; height: number }): Promise<Page> {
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
  return new URL(page.url()).pathname.split('/').pop()!
}

const open = async (page: Page, query: string) => {
  await page.goto(`/training?${query}`)
  await expect(page.locator('.td[data-ready]')).toBeVisible()
}
const fitsAcross = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)

test('the month and the week show whole course names and facts', async ({ browser }) => {
  test.setTimeout(120_000)
  const page = await signedIn(browser, { width: 1440, height: 900 })
  const id = await createSession(page, day(1))
  for (const view of ['month', 'week']) {
    await open(page, `view=${view}&date=${day(1)}`)
    const bar = page.locator(`.td-bar[data-session="${id}"]`)
    const cut = await bar.locator('b, .td-facts-line > span').evaluateAll((parts) => parts.filter((part) => part.scrollWidth > part.clientWidth + 1 || part.scrollHeight > part.clientHeight + 2).map((part) => part.textContent))
    expect(cut).toEqual([])
    await expect(bar.locator('.td-facts-line')).toContainText('0 booked, needs')
    // A one-day bar in the month names Go/No-Go once it is decided. The week always shows it.
    await expect(bar.locator('.td-facts-line').getByText('Go/No-Go pending')).toHaveCount(view === 'week' ? 1 : 0)
    // The fact the month leaves out is still in the spoken name.
    await expect(bar).toContainText('Go/No-Go pending')
    expect(await fitsAcross(page)).toBe(true)
  }
  await page.context().close()
})

test('the list fits the page on a laptop and turns into cards on a phone', async ({ browser }) => {
  test.setTimeout(120_000)
  const page = await signedIn(browser, { width: 1440, height: 900 })
  const id = await createSession(page, day(8))
  const wrap = page.locator('.td-table-wrap')
  for (const width of [1440, 1280, 1024]) {
    await page.setViewportSize({ width, height: 900 })
    await open(page, `view=list&date=${day(8)}`)
    expect(await wrap.evaluate((box) => box.scrollWidth <= box.clientWidth), `list at ${width} px`).toBe(true)
  }

  await page.setViewportSize({ width: 390, height: 844 })
  await open(page, `view=list&date=${day(8)}`)
  expect(await wrap.evaluate((box) => box.scrollWidth <= box.clientWidth)).toBe(true)
  expect(await fitsAcross(page)).toBe(true)
  const card = page.locator('.td-table tbody tr').filter({ has: page.locator(`[data-session="${id}"]`) })
  await card.getByText('Scheduled').scrollIntoViewIfNeeded()
  for (const part of ['No trainer yet', 'Microsoft Teams Classroom', '0 of 20', 'Pending', 'Scheduled']) await expect(card.getByText(part).first()).toBeInViewport({ ratio: 1 })
  // The columns still sort from a phone.
  await page.locator('.td-table thead').getByRole('link', { name: 'Course' }).click()
  await expect(page).toHaveURL(/sort=course/)
  await page.context().close()
})

test('the filter menu stays on the page and closes once a filter applies', async ({ browser }) => {
  for (const width of [1440, 1024, 768]) {
    const page = await signedIn(browser, { width, height: 900 })
    await open(page, `view=month&date=${day(1)}`)
    await page.getByText('More filters').click()
    const box = (await page.locator('.td-more-filters > div').boundingBox())!
    expect(box.x, `menu at ${width} px`).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width, `menu at ${width} px`).toBeLessThanOrEqual(width)
    await page.locator('.td-more-filters select[name="mode"]').selectOption('virtual')
    await expect(page.getByRole('link', { name: 'Remove filter Online' })).toBeVisible()
    await expect(page.locator('.td-more-filters > div')).toBeHidden()
    await expect(page.getByText('More filters (1)')).toBeVisible()
    await page.context().close()
  }
})
