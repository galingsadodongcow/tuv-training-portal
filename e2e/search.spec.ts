import { expect, test, type Browser, type Page } from './support/test'

// One search over the portal. The database rule file 0024 holds the exact read rules.

const PASSWORD = process.env.ACADEMY_DEV_PASSWORD ?? 'portaldev123'

async function signedIn(browser: Browser, email: string, viewport = { width: 1536, height: 864 }): Promise<Page> {
  const page = await (await browser.newContext({ viewport })).newPage()
  await page.goto('/login')
  await page.locator('input[name="email"]').fill(email)
  await page.locator('input[name="password"]').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
  return page
}

test('a record number opens its record from any page', async ({ browser }) => {
  const page = await signedIn(browser, 'alan.test@tuv-portal.local')
  await page.goto('/search?find=ISO')
  const number = (await page.getByRole('table', { name: 'Search results, Training sessions' }).locator('.code').first().innerText()).trim()
  await page.goto('/customers')
  const field = page.getByRole('navigation', { name: 'Primary navigation' }).getByLabel('Find a record')
  await field.fill(number.toLowerCase())
  await field.press('Enter')
  await expect(page).toHaveURL(/\/search\?find=/)
  const results = page.getByRole('table', { name: 'Search results, Training sessions' })
  await expect(results.getByRole('row')).toHaveCount(2)
  await results.getByRole('link', { name: new RegExp(number) }).click()
  await expect(page).toHaveURL(/\/training\/sessions\/[0-9a-f-]{36}/)
  await page.goBack()
  await expect(page.getByRole('navigation', { name: 'Primary navigation' }).getByLabel('Find a record')).toHaveValue(number.toLowerCase())
})

test('each role finds its own kinds of records, and nothing found is said in words', async ({ browser }) => {
  const [rep, operations] = await Promise.all([signedIn(browser, 'melis.test@tuv-portal.local'), signedIn(browser, 'alan.test@tuv-portal.local')])
  await rep.goto('/customers')
  const company = (await rep.locator('main a.table-link[href^="/customers/"]').first().innerText()).trim()
  for (const page of [rep, operations]) {
    await page.goto(`/search?find=${encodeURIComponent(company)}`)
    await expect(page.getByRole('table', { name: 'Search results, Customers' }).getByRole('link', { name: company }).first()).toBeVisible()
  }
  await expect(operations.getByRole('table', { name: 'Search results, Quotations' })).toHaveCount(0)
  await expect(operations.getByRole('table', { name: 'Search results, RFQ and RFP' })).toHaveCount(0)
  await rep.goto('/search?find=no%20such%20record%20here')
  await expect(rep.getByText('No record your role reads matches')).toBeVisible()
  // A percent sign is a character, not "everything".
  await rep.goto('/search?find=%25%25')
  await expect(rep.getByText('No record your role reads matches')).toBeVisible()
})

test('the search opens from the narrow menu and from the phone menu', async ({ browser }) => {
  const laptop = await signedIn(browser, 'melis.test@tuv-portal.local', { width: 1280, height: 720 })
  await laptop.goto('/leads')
  const narrow = laptop.getByRole('navigation', { name: 'Primary navigation' })
  await narrow.hover()
  await narrow.getByLabel('Find a record').fill('ISO')
  await narrow.getByRole('button', { name: 'Find' }).click()
  await expect(laptop.getByRole('heading', { level: 1, name: 'Search: ISO' })).toBeVisible()

  const phone = await signedIn(browser, 'melis.test@tuv-portal.local', { width: 390, height: 844 })
  await phone.goto('/leads')
  await phone.getByText('Menu', { exact: true }).click()
  const menu = phone.getByRole('navigation', { name: 'Mobile primary navigation' })
  await menu.getByLabel('Find a record').fill('ISO')
  await menu.getByRole('button', { name: 'Find' }).click()
  await expect(phone.getByRole('heading', { level: 1, name: 'Search: ISO' })).toBeVisible()
  expect(await phone.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})
