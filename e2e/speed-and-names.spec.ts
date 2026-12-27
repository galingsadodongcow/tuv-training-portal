import { expect, test } from './support/test'
import type { Browser } from '@playwright/test'

const password = process.env.QA_PASSWORD ?? 'portaldev123'

async function signIn(browser: Browser, email: string) {
  const page = await (await browser.newContext()).newPage()
  await page.goto('/login')
  await page.locator('input[name="email"]').fill(email)
  await page.locator('input[name="password"]').fill(password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
  return page
}

test('the customer search of the inquiry form answers from the server', async ({ browser }) => {
  const rep = await signIn(browser, 'melis.test@tuv-portal.local')
  const company = `Lookup 100% "Works" ${Date.now()}`
  await rep.goto('/customers?new=1')
  await rep.locator('input[name="name"]').fill(company)
  await rep.getByRole('button', { name: 'Create customer' }).click()
  await expect(rep.getByText('Customer created.')).toBeVisible()
  const ask = async (text: string) => (await rep.request.get(`/api/customers/lookup?q=${encodeURIComponent(text)}`)).json() as Promise<{ name: string }[]>
  // Signs that mean something to a database search are read as plain characters.
  expect((await ask(company)).map((item) => item.name)).toEqual([company])
  expect(await ask('100_ "Works"')).toEqual([])
  expect(await ask('')).toEqual([])
  await rep.context().close()
})

test('the customer search is closed to a signed-out visitor', async ({ request }) => {
  expect((await request.get('/api/customers/lookup?q=a', { maxRedirects: 0 })).status()).not.toBe(200)
})

test('the calendar opens in the last chosen view without a second navigation', async ({ browser }) => {
  const page = await signIn(browser, 'alan.test@tuv-portal.local')
  await page.goto('/training?view=list')
  await expect(page.locator('.td[data-ready]')).toBeVisible()
  // Page loads and in-page navigations of the calendar. Links that only prefetch it do not count.
  const loads: string[] = []
  page.on('request', (item) => {
    if (new URL(item.url()).pathname === '/training' && !item.headers()['next-router-prefetch']) loads.push(item.url())
  })
  await page.goto('/training')
  await expect(page.locator('.td[data-ready]')).toBeVisible()
  await expect(page.locator('.td-views [data-view="list"]')).toHaveAttribute('aria-current', /.+/)
  await page.waitForLoadState('networkidle')
  expect(loads).toHaveLength(1)
  await expect(page).toHaveURL(/\/training$/)
  await page.context().close()
})

test('small controls are 24 px high on a phone and links carry their visible text', async ({ browser }) => {
  const page = await signIn(browser, 'pinky.test@tuv-portal.local')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/overview?tab=reports')
  await expect(page.getByRole('link', { name: 'TÜV Rheinland Academy Portal home' })).toBeVisible()
  const low = await page.locator('main summary:visible').evaluateAll((all) => all.filter((item) => item.getBoundingClientRect().height < 24).map((item) => item.textContent))
  expect(low).toEqual([])
  const mismatched = await page.locator('a[aria-label]:visible, button[aria-label]:visible, summary[aria-label]:visible').evaluateAll((all) => all
    .map((item) => ({ seen: (item as HTMLElement).innerText.replace(/\s+/g, ' ').trim().toLowerCase(), name: (item.getAttribute('aria-label') ?? '').toLowerCase() }))
    .filter((item) => /[a-z]{2}/.test(item.seen) && !item.name.includes(item.seen)))
  expect(mismatched).toEqual([])
  await page.context().close()
})

test('the PnL list shows one page, and finds a session by its number', async ({ browser }) => {
  const page = await signIn(browser, 'pinky.test@tuv-portal.local')
  await page.goto('/pnl')
  const all = page.getByRole('region', { name: 'All sessions' })
  expect(await all.locator('tbody tr').count()).toBeLessThanOrEqual(50)
  const number = await all.locator('tbody tr').last().getByRole('link').innerText()
  await all.getByRole('searchbox', { name: 'Search' }).fill(number)
  await expect(all.getByRole('status')).toHaveText('1 to 1 of 1 sessions')
  await expect(all.locator('tbody tr')).toContainText([number])
  await page.context().close()
})
