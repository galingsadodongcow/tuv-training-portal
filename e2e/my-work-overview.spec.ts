import { expect, test, type Page } from '@playwright/test'

const PASSWORD = process.env.ACADEMY_DEV_PASSWORD ?? 'portaldev123'

async function signIn(page: Page, email: string) {
  await page.goto('/login')
  await page.locator('input[name="email"]').fill(email)
  await page.locator('input[name="password"]').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
}

test('My Work is one list: each line says why, who and where, and the views keep their place', async ({ page }) => {
  await signIn(page, 'alanclifford.filart@tuv.com')
  await page.goto('/my-work')
  await expect(page.getByRole('heading', { level: 1, name: 'To do' })).toBeVisible()
  // One table, however many kinds of work there are.
  await expect(page.locator('main table')).toHaveCount(1)
  const rows = page.locator('main tbody tr')
  expect(await rows.count()).toBeLessThanOrEqual(25)
  for (const header of ['Due', 'Record', 'Why', 'Next step with', 'Where']) await expect(page.getByRole('columnheader', { name: header, exact: true })).toBeVisible()
  // Every line leads somewhere.
  expect(await rows.count()).toBe(await rows.locator('td:last-child a[href]').count())

  // A kind of work filters the list, and a reload keeps it.
  const kinds = page.getByRole('navigation', { name: 'By kind of work' })
  await kinds.getByRole('link', { name: /Leads without an owner/ }).click()
  await expect(page).toHaveURL(/queue=leads/)
  await expect(rows.first()).toContainText('The lead has no Sales owner.')
  await page.reload()
  await expect(kinds.getByRole('link', { name: /Leads without an owner/ })).toHaveAttribute('aria-current', 'true')

  // Webshop work is one line per kind with a count, and it opens the filtered Marketing list.
  await page.goto('/my-work?queue=marketing')
  const webshop = rows.filter({ hasText: 'Publish the Docebo session' })
  await expect(webshop).toHaveCount(1)
  await webshop.getByRole('link', { name: /^Open the webshop list/ }).click()
  await expect(page).toHaveURL(/\/marketing\?tab=webshop&gap=listing/)
  // The list is on screen before the test moves on. Firefox refuses a new address while this page still loads.
  await expect(page.getByRole('heading', { level: 1, name: 'Webshop' })).toBeVisible()

  await page.goto('/my-work?view=waiting')
  await expect(page.getByRole('heading', { level: 1, name: 'Waiting on others' })).toBeVisible()
})

test('the overview shows each role its own counts, and a count opens its records', async ({ browser }) => {
  const open = async (email: string) => { const page = await (await browser.newContext()).newPage(); await signIn(page, email); await page.goto('/overview'); return page }
  const [admin, operations, supervisor] = await Promise.all([open('alanclifford.filart@tuv.com'), open('alan.test@tuv-portal.local'), open('romely.test@tuv-portal.local')])
  const titles = (page: Page) => page.locator('main section > .section-heading h2').allInnerTexts()

  await expect(admin.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible()
  await expect(admin).toHaveTitle(/^Overview · /)
  for (const title of ['Sales', 'Training delivery', 'Finance', 'Marketing', 'Setup and master data']) expect(await titles(admin)).toContain(title)
  expect(await titles(operations)).toContain('Training delivery')
  expect(await titles(operations)).not.toContain('Sales')
  expect(await titles(operations)).not.toContain('Setup and master data')
  expect(await titles(supervisor)).toContain('Sales')
  expect(await titles(supervisor)).not.toContain('Training delivery')

  // The overview holds no report charts. They are one tab away, with the same address rules as before.
  await expect(admin.getByRole('heading', { name: 'Delivery volume' })).toHaveCount(0)
  await admin.getByRole('navigation', { name: 'Overview and reports' }).getByRole('link', { name: 'Reports' }).click()
  await expect(admin).toHaveURL(/tab=reports/)
  await expect(admin.getByRole('heading', { name: 'Delivery volume' })).toBeVisible()

  // A count leads to the list behind it.
  await admin.goto('/overview')
  const sales = admin.locator('section[aria-labelledby="overview-sales"]')
  await sales.getByRole('link', { name: /open leads/ }).click()
  await expect(admin).toHaveURL(/\/leads/)
})
