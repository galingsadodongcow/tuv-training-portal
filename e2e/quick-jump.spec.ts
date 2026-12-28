import { expect, test, type Browser, type Page } from './support/test'

// The search field of the menu offers pages and records while a person types, and the menu says how much waits.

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

const menu = (page: Page) => page.getByRole('navigation', { name: 'Primary navigation' })
const field = (page: Page) => menu(page).getByRole('combobox', { name: 'Find a record or a page' })

test('a page opens from the keyboard alone', async ({ browser }) => {
  const page = await signedIn(browser, 'melis.test@tuv-portal.local')
  await page.goto('/leads')
  await expect(async () => {
    await page.keyboard.press('Control+k')
    await expect(field(page)).toBeFocused({ timeout: 500 })
  }).toPass()
  await page.keyboard.type('new inq')
  const line = menu(page).getByRole('option', { name: /New inquiry/ })
  await expect(line).toBeVisible()
  await page.keyboard.press('ArrowDown')
  await expect(line).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/sales\?new=1/)
  await expect(menu(page).getByRole('option')).toHaveCount(0)
})

test('a record opens with one press, and Escape closes the list', async ({ browser }) => {
  const page = await signedIn(browser, 'melis.test@tuv-portal.local')
  await page.goto('/customers')
  const customer = page.locator('main a.table-link[href^="/customers/"]').first()
  const company = (await customer.innerText()).trim()
  await field(page).fill(company)
  const line = menu(page).getByRole('group', { name: 'Records' }).getByRole('option', { name: /Customer/ }).first()
  await expect(line).toContainText(company)
  await field(page).press('Escape')
  await expect(line).toHaveCount(0)
  await field(page).fill(`${company} `)
  await line.click()
  await expect(page.getByRole('heading', { level: 1, name: company })).toBeVisible()
})

test('nobody is offered a page of another role', async ({ browser }) => {
  const [operations, rep] = await Promise.all([signedIn(browser, 'alan.test@tuv-portal.local'), signedIn(browser, 'melis.test@tuv-portal.local')])
  const offered = async (page: Page) => ((await (await page.request.get('/api/find')).json()) as { items: { href: string }[] }).items.map((item) => item.href)
  const [forOperations, forRep] = [await offered(operations), await offered(rep)]
  expect(forOperations).toContain('/order-queue')
  expect(forOperations.filter((href) => /^\/(sales|approvals|rfq)/.test(href))).toEqual([])
  expect(forRep).toContain('/sales?new=1')
  expect(forRep.filter((href) => /^\/(administration|approvals|training\/assign)/.test(href))).toEqual([])
  // Every page on offer opens for the person.
  for (const href of forRep) {
    const answer = await rep.request.get(href)
    expect(answer.status(), href).toBe(200)
    expect(new URL(answer.url()).pathname, href).toBe(new URL(href, answer.url()).pathname)
  }
})

test('the menu counts what waits, and only for the people who clear it', async ({ browser }) => {
  const [supervisor, operations, auditor] = await Promise.all([
    signedIn(browser, 'romely.test@tuv-portal.local'), signedIn(browser, 'alan.test@tuv-portal.local'), signedIn(browser, 'qa-axe-bot@tuv-training-portal.netlify.app'),
  ])
  const counts = async (page: Page) => ((await (await page.request.get('/api/menu-counts')).json()) as { counts: Record<string, number> }).counts
  expect(Object.keys(await counts(supervisor))).toEqual(['leads'])
  expect(Object.keys(await counts(operations))).toEqual(['order-queue'])
  expect(await counts(auditor)).toEqual({})
  // The number stands beside the page and is read as its description. The name of the page stays as it is.
  await operations.goto('/order-queue')
  const waiting = await operations.getByRole('table', { name: /Order queue/ }).locator('tbody tr').count()
  if (waiting) await expect(menu(operations).getByRole('link', { name: 'Order queue', exact: true })).toHaveAccessibleDescription(/waiting for acceptance/)
  // Someone who is not signed in reads neither the numbers nor the pages.
  const stranger = await (await browser.newContext()).newPage()
  for (const address of ['/api/menu-counts', '/api/find', '/api/find?q=sample', '/api/record?open=lead:5a3b1e00-8d99-43a2-84db-817c640547b9']) {
    const answer = await stranger.request.get(address, { maxRedirects: 0 })
    expect([307, 401, 403], address).toContain(answer.status())
  }
})
