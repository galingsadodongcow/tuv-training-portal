import { expect, test, type Browser, type Page } from './support/test'

// The list of business data to complete, and its work files. The rules per gap are unit tests in src/features/quality/gaps.test.ts.

const PASSWORD = process.env.ACADEMY_DEV_PASSWORD ?? 'portaldev123'

async function signedIn(browser: Browser, email: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage()
  await page.goto('/login')
  await page.locator('input[name="email"]').fill(email)
  await page.locator('input[name="password"]').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
  return page
}

test('Operations sees the gaps by priority and downloads a file with empty values', async ({ browser }) => {
  const page = await signedIn(browser, 'joane.test@tuv-portal.local')
  await page.goto('/data-quality')
  await page.getByRole('link', { name: 'Data to complete' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Data to complete' })).toBeVisible()
  await expect(page.getByRole('rowheader', { name: /^Priority [1-4]/ })).toHaveCount(4)

  const answer = await page.request.get('/data-quality/workspace/file?kind=pimcore_products')
  expect(answer.status()).toBe(200)
  const lines = (await answer.text()).replace(/^\uFEFF/, '').trim().split('\r\n')
  expect(lines[0]).toMatch(/^product_id,course_code,title,published,/)
  expect(lines.length).toBeGreaterThan(1)
  expect(lines.slice(1).every((line) => line.startsWith(','))).toBe(true)
  for (const kind of ['sap_numbers', 'trainer_qualifications', 'session_trainers', 'docebo_listings', 'non_working_days']) expect((await page.request.get(`/data-quality/workspace/file?kind=${kind}`)).status()).toBe(200)
  expect((await page.request.get('/data-quality/workspace/file?kind=other')).status()).toBe(404)
})

test('Sales without Marketing access does not reach the list or the files', async ({ browser }) => {
  const page = await signedIn(browser, 'melis.test@tuv-portal.local')
  expect((await page.request.get('/data-quality/workspace/file?kind=sap_numbers')).status()).toBe(403)
  await page.goto('/data-quality/workspace')
  await expect(page.getByRole('heading', { level: 1, name: 'Data to complete' })).toHaveCount(0)
})
