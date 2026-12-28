import { expect, test, type Browser, type Page } from './support/test'

const PASSWORD = process.env.ACADEMY_DEV_PASSWORD ?? 'portaldev123'
const OPERATIONS = 'alan.test@tuv-portal.local'
const SALES = 'melis.test@tuv-portal.local'

async function signIn(page: Page, email: string) {
  await page.goto('/login')
  await page.locator('input[name="email"]').fill(email)
  await page.locator('input[name="password"]').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
}
async function signedIn(browser: Browser, email: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage()
  await signIn(page, email)
  return page
}
const customerForm = (page: Page) => page.locator('form', { hasText: 'Create customer' })

test('a link asks before it leaves unsaved entries, and the form offers them again later', async ({ browser }) => {
  const page = await signedIn(browser, SALES)
  await page.goto('/customers?new=1')
  const name = `Draft Company ${Date.now()}`
  await customerForm(page).locator('input[name="name"]').fill(name)

  const leads = page.getByRole('navigation', { name: 'Primary navigation' }).getByRole('link', { name: 'Leads', exact: true })
  await leads.click()
  const question = page.getByRole('dialog', { name: 'Leave without saving?' })
  await expect(question).toBeVisible()
  // Enter on the focused button stays. Nothing is lost.
  await page.keyboard.press('Enter')
  await expect(question).toBeHidden()
  await expect(customerForm(page).locator('input[name="name"]')).toHaveValue(name)

  await leads.click()
  await question.getByRole('button', { name: 'Leave', exact: true }).click()
  await expect(page).toHaveURL(/\/leads/)
  await page.goBack()
  await expect(customerForm(page).getByText('You left this form with entries that are not saved.')).toBeVisible()
  await customerForm(page).getByRole('button', { name: 'Put them back' }).click()
  await expect(customerForm(page).locator('input[name="name"]')).toHaveValue(name)

  // Saved entries are no draft.
  await customerForm(page).getByRole('button', { name: 'Create customer' }).click()
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
  await page.goto('/customers?new=1')
  await expect(customerForm(page)).toBeVisible()
  await expect(page.getByText('You left this form')).toHaveCount(0)

  // Another person on the same tab never sees them.
  await customerForm(page).locator('input[name="name"]').fill('Private entry')
  await leads.click()
  await question.getByRole('button', { name: 'Leave', exact: true }).click()
  await expect(page).toHaveURL(/\/leads/)
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(/\/login/)
  await signIn(page, 'romely.test@tuv-portal.local')
  await page.goto('/customers?new=1')
  await expect(customerForm(page)).toBeVisible()
  await expect(page.getByText('You left this form')).toHaveCount(0)
})

test('an ended sign-in says so, and the same entries save after a new sign-in', async ({ browser }) => {
  const page = await signedIn(browser, SALES)
  await page.goto('/customers?new=1')
  const name = `Expired Company ${Date.now()}`
  await customerForm(page).locator('input[name="name"]').fill(name)
  await page.context().clearCookies()
  await customerForm(page).getByRole('button', { name: 'Create customer' }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'Your sign-in has ended.' })).toBeVisible()
  await expect(customerForm(page).locator('input[name="name"]')).toHaveValue(name)

  const [tab] = await Promise.all([page.waitForEvent('popup'), page.getByRole('link', { name: 'Sign in again in a new tab' }).click()])
  await tab.locator('input[name="email"]').fill(SALES)
  await tab.locator('input[name="password"]').fill(PASSWORD)
  await tab.getByRole('button', { name: 'Sign in' }).click()
  await expect(tab.getByRole('button', { name: 'Sign out' })).toBeVisible()
  await customerForm(page).getByRole('button', { name: 'Create customer' }).click()
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
})

test('a page the role does not open explains itself, and a record leads back to the filtered list', async ({ browser }) => {
  const sales = await signedIn(browser, SALES)
  await sales.goto('/audit')
  await expect(sales.getByText('Your role does not open that page.')).toBeVisible()

  await sales.goto('/leads?owner=all&status=all')
  await sales.locator('table a.table-link[href^="/leads/"]').first().click()
  await expect(sales).toHaveURL(/\/leads\/[0-9a-f-]{36}/)
  await sales.locator('.breadcrumb').getByRole('link', { name: 'Leads' }).click()
  await expect(sales).toHaveURL(/\/leads\?owner=all&status=all/)
})

test('a click on a record in the first moment of the page still keeps the way back to the filters', async ({ browser }) => {
  const sales = await signedIn(browser, SALES)
  for (let round = 0; round < 3; round++) {
    await sales.evaluate(() => sessionStorage.clear())
    await sales.goto('/leads?owner=all&status=all', { waitUntil: 'commit' })
    // Click in the first moment in which the link works inside the portal.
    await sales.evaluate(() => new Promise<void>((done) => {
      const attempt = () => {
        const link = document.querySelector<HTMLAnchorElement>('table a.table-link[href^="/leads/"]')
        if (!link || !Object.keys(link).some((key) => key.startsWith('__reactProps'))) return void setTimeout(attempt, 0)
        link.click()
        done()
      }
      attempt()
    }))
    await expect(sales).toHaveURL(/\/leads\/[0-9a-f-]{36}/)
    await expect(sales.locator('.breadcrumb').getByRole('link', { name: 'Leads' })).toHaveAttribute('href', '/leads?owner=all&status=all')
  }
})

test('a very long name wraps inside the page', async ({ browser }) => {
  const page = await signedIn(browser, OPERATIONS)
  await page.goto('/customers')
  const width = await page.evaluate(() => {
    const title = document.querySelector('.page-heading h1')!
    title.textContent = 'X'.repeat(180)
    return document.documentElement.scrollWidth - document.documentElement.clientWidth
  })
  expect(width).toBeLessThanOrEqual(0)
})
