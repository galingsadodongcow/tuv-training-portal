import { expect, test, type Page } from '@playwright/test'

// Pass marks of the Refine trial on the Audit list: page, sort and filters outlive a reload
// and the Back button, and the list brings no sign-in of its own.
// Other tests write audit events while these run, so every check reads oldest-first pages
// or a filter on seed rows, which new events do not move.

const PASSWORD = process.env.ACADEMY_DEV_PASSWORD ?? 'portaldev123'
const AUDITOR = 'qa-axe-bot@tuv-training-portal.netlify.app'
const SALES = 'joane.test@tuv-portal.local'

async function signIn(page: Page, email: string) {
  await page.goto('/login')
  await page.locator('input[name="email"]').fill(email)
  await page.locator('input[name="password"]').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
}

const rows = (page: Page) => page.locator('.table-wrap tbody tr')
const pager = (page: Page) => page.getByRole('navigation', { name: 'Audit event pages' })
const pageStatus = (page: Page) => pager(page).getByRole('status')
const sortButton = (page: Page, name: string) => page.getByRole('columnheader', { name }).getByRole('button')

/** The table shows the rows of the address once no read is under way. */
async function settled(page: Page) {
  await expect(page.locator('.table-wrap')).toHaveAttribute('aria-busy', 'false')
  await expect(rows(page).first()).toBeVisible()
}

async function rowTexts(page: Page): Promise<string[]> {
  await settled(page)
  return rows(page).allInnerTexts()
}

/** Leaves the list for another page of the portal, then comes back with the Back button. */
async function leaveAndComeBack(page: Page) {
  await page.locator('a[href="/leads"]:visible').first().click()
  await expect(page).toHaveURL(/\/leads/)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL(/\/audit\?/)
}

test.describe('audit list on Refine', () => {
  test.beforeEach(async ({ page }) => { await signIn(page, AUDITOR) })

  test('the page of the list outlives a reload and the Back button', async ({ page }) => {
    await page.goto('/audit?pageSize=5')
    await settled(page)
    await sortButton(page, 'When').click()
    await expect(page.getByRole('columnheader', { name: 'When' })).toHaveAttribute('aria-sort', 'ascending')
    await settled(page)
    const firstPage = await rowTexts(page)
    expect(firstPage).toHaveLength(5)

    await pager(page).getByRole('button', { name: 'Next' }).click()
    await expect(pageStatus(page)).toContainText('page 2 of')
    await expect(page).toHaveURL(/[?&]page=2(&|$)/)
    const secondPage = await rowTexts(page)
    expect(secondPage).toHaveLength(5)
    expect(secondPage).not.toEqual(firstPage)

    await page.reload()
    await expect(pageStatus(page)).toContainText('page 2 of')
    expect(await rowTexts(page)).toEqual(secondPage)

    await leaveAndComeBack(page)
    await expect(pageStatus(page)).toContainText('page 2 of')
    await expect(page.getByRole('columnheader', { name: 'When' })).toHaveAttribute('aria-sort', 'ascending')
    expect(await rowTexts(page)).toEqual(secondPage)

    await pager(page).getByRole('button', { name: 'Previous' }).click()
    await expect(pageStatus(page)).toContainText('page 1 of')
    expect(await rowTexts(page)).toEqual(firstPage)
  })

  test('the sort order outlives a reload and the Back button', async ({ page }) => {
    await page.goto('/audit')
    await settled(page)
    await expect(page.getByRole('columnheader', { name: 'When' })).toHaveAttribute('aria-sort', 'descending')

    // The filter keeps the rows to seed data, so their order is known.
    await page.getByLabel('Entity').selectOption('demo_seed')
    await page.getByRole('button', { name: 'Apply' }).click()
    await expect(pageStatus(page)).toContainText('2 events')
    await sortButton(page, 'Action').click()
    const action = page.getByRole('columnheader', { name: 'Action' })
    await expect(action).toHaveAttribute('aria-sort', 'ascending')
    await expect(rows(page).first()).toContainText('demo.sales_workflow_seeded')
    await sortButton(page, 'Action').click()
    await expect(action).toHaveAttribute('aria-sort', 'descending')
    await expect(rows(page).first()).toContainText('demo.v2_5_rollout_seeded')
    await expect(page).toHaveURL(/sort=action&order=desc/)

    await page.reload()
    await expect(action).toHaveAttribute('aria-sort', 'descending')
    await expect(rows(page).first()).toContainText('demo.v2_5_rollout_seeded')

    await leaveAndComeBack(page)
    await expect(action).toHaveAttribute('aria-sort', 'descending')
    await expect(page.getByRole('columnheader', { name: 'When' })).toHaveAttribute('aria-sort', 'none')
    await expect(rows(page).first()).toContainText('demo.v2_5_rollout_seeded')
  })

  test('the filters outlive a reload and the Back button', async ({ page }) => {
    await page.goto('/audit')
    await settled(page)
    await page.getByLabel('Action contains').fill('demo.')
    await page.getByLabel('Entity').selectOption('demo_seed')
    await page.getByRole('button', { name: 'Apply' }).click()
    await expect(pageStatus(page)).toContainText('2 events, page 1 of 1')
    const filtered = await rowTexts(page)
    expect(filtered).toHaveLength(2)
    for (const text of filtered) expect(text).toContain('demo_seed')
    await expect(page).toHaveURL(/action=demo\.&entity=demo_seed/)

    await page.reload()
    await expect(page.getByLabel('Action contains')).toHaveValue('demo.')
    await expect(page.getByLabel('Entity')).toHaveValue('demo_seed')
    await expect(pageStatus(page)).toContainText('2 events, page 1 of 1')
    expect(await rowTexts(page)).toEqual(filtered)

    await leaveAndComeBack(page)
    await expect(page.getByLabel('Action contains')).toHaveValue('demo.')
    await expect(page.getByLabel('Entity')).toHaveValue('demo_seed')
    expect(await rowTexts(page)).toEqual(filtered)

    await page.getByRole('button', { name: 'Clear' }).click()
    await expect(page.getByLabel('Action contains')).toHaveValue('')
    await expect(page.getByLabel('Entity')).toHaveValue('')
    await expect(pageStatus(page)).not.toContainText('2 events,')
  })

  test('a new filter starts on page 1 and Next still moves on', async ({ page }) => {
    await page.goto('/audit?pageSize=5')
    await settled(page)
    await sortButton(page, 'When').click()
    await pager(page).getByRole('button', { name: 'Next' }).click()
    await expect(pageStatus(page)).toContainText('page 2 of')

    // The demo profiles fill at least two pages of five.
    await page.getByLabel('Action contains').fill('profile.access_changed')
    await page.getByRole('button', { name: 'Apply' }).click()
    await expect(pageStatus(page)).toContainText('page 1 of')
    await expect(page).toHaveURL(/[?&]page=1(&|$)/)
    const firstPage = await rowTexts(page)
    expect(firstPage).toHaveLength(5)
    for (const text of firstPage) expect(text).toContain('profile.access_changed')

    await pager(page).getByRole('button', { name: 'Next' }).click()
    await expect(pageStatus(page)).toContainText('page 2 of')
    const secondPage = await rowTexts(page)
    expect(secondPage).not.toEqual(firstPage)
    for (const text of secondPage) expect(text).toContain('profile.access_changed')
  })

  test('a page past the last one shows an empty list, not an error', async ({ page }) => {
    await page.goto('/audit?pageSize=5&page=99999')
    await expect(page.getByText('No audit events match these filters.')).toBeVisible()
    await expect(page.getByText('Audit history could not be loaded.')).toHaveCount(0)
  })

  test('a link saved before the trial still opens its filtered view', async ({ page }) => {
    await page.goto('/audit?action=demo.&entity=demo_seed')
    await expect(page.getByLabel('Action contains')).toHaveValue('demo.')
    await expect(page.getByLabel('Entity')).toHaveValue('demo_seed')
    await expect(pageStatus(page)).toContainText('2 events')
  })

  test('the list signs in nowhere else and keeps no token in the browser', async ({ page }) => {
    const hosts = new Set<string>()
    page.on('request', (request) => hosts.add(new URL(request.url()).host))
    await page.goto('/audit')
    await settled(page)
    await pager(page).getByRole('button', { name: 'Next' }).click()
    await settled(page)
    // Every request of the list goes to the portal itself.
    expect([...hosts]).toEqual([new URL(page.url()).host])
    expect(await page.evaluate(() => Object.keys(localStorage).length + Object.keys(sessionStorage).length)).toBe(0)
  })
})

test.describe('audit list data, by sign-in', () => {
  test('a signed-out request gets no audit rows', async ({ request }) => {
    const response = await request.get('/api/audit-events', { maxRedirects: 0 })
    expect(response.status()).toBeGreaterThanOrEqual(300)
    expect(response.status()).toBeLessThan(400)
    expect(response.headers().location).toContain('/login')
  })

  test('a sales account is refused', async ({ page }) => {
    await signIn(page, SALES)
    const response = await page.request.get('/api/audit-events')
    expect(response.status()).toBe(403)
    await page.goto('/audit')
    await expect(page).not.toHaveURL(/\/audit/)
  })

  test('the server ignores a sort column or page size outside the list', async ({ page }) => {
    await signIn(page, AUDITOR)
    const response = await page.request.get('/api/audit-events?sort=details&pageSize=100000&page=1')
    expect(response.status()).toBe(200)
    const body = await response.json()
    expect(body.data.length).toBeLessThanOrEqual(100)
    expect(body.total).toBeGreaterThanOrEqual(body.data.length)
  })
})
