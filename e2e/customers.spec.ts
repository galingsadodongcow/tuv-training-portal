import { expect, test, type Page } from './support/test'
import { chooseCustomer } from './support/customer'

const PASSWORD = process.env.ACADEMY_DEV_PASSWORD ?? 'portaldev123'

async function signIn(page: Page, email: string) {
  await page.goto('/login')
  await page.locator('input[name="email"]').fill(email)
  await page.locator('input[name="password"]').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
}

test('the directory finds a company by its contact person and keeps the search in the address', async ({ page }) => {
  await signIn(page, 'melis.test@tuv-portal.local')
  await page.goto('/customers')
  await expect(page.getByRole('heading', { name: 'New customer' })).toHaveCount(0)
  const acme = page.getByRole('row').filter({ hasText: 'Acme Manufacturing' })
  await expect(acme).toHaveCount(1)
  const contact = (await acme.locator('.cell-subtitle').first().innerText()).split(' · ')[1]
  expect(contact).toBeTruthy()
  await page.getByRole('searchbox', { name: 'Search' }).fill(contact)
  await expect(page).toHaveURL(/q=/)
  await expect(page.getByRole('row').filter({ hasText: 'Acme Manufacturing' })).toHaveCount(1)
  await page.reload()
  await expect(page.getByRole('searchbox', { name: 'Search' })).toHaveValue(contact)
})

test('a search typed before the page script is ready still applies', async ({ page }) => {
  await signIn(page, 'melis.test@tuv-portal.local')
  // Hold the page scripts back, as a slow connection does, and type as soon as the field exists.
  let release = () => {}
  const held = new Promise<void>((resolve) => { release = resolve })
  await page.route('**/*', async (route) => {
    if (route.request().resourceType() === 'script') await held
    await route.continue()
  })
  await page.goto('/customers', { waitUntil: 'commit' })
  await page.getByRole('searchbox', { name: 'Search' }).fill('Acme')
  await expect(page).not.toHaveURL(/q=Acme/)
  release()
  await expect(page).toHaveURL(/q=Acme/)
  await expect(page.getByRole('row').filter({ hasText: 'Acme Manufacturing' })).toHaveCount(1)
})

test('a look-alike name warns first, and the person may still create the company', async ({ page }) => {
  await signIn(page, 'melis.test@tuv-portal.local')
  const name = `Harbor Foods Sample ${Date.now()} Inc.`
  await page.goto('/customers')
  await page.getByRole('link', { name: 'New customer' }).click()
  await page.getByLabel('Company name').fill(name)
  await page.getByRole('button', { name: 'Create customer' }).click()
  await expect(page.getByRole('alert').filter({ hasText: /looks? like this one/ })).toBeVisible()
  await expect(page.getByRole('status').getByRole('link', { name: /Harbor Foods/ }).first()).toBeVisible()
  // The typed name is still in the form.
  await expect(page.getByLabel('Company name')).toHaveValue(name)
  await page.getByLabel('This is a different company').check()
  await page.getByRole('button', { name: 'Create customer' }).click()
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
  await expect(page.getByText('Customer created. Add the primary contact next.')).toBeVisible()
  // A new company is a prospect with nothing recorded yet.
  await expect(page.getByRole('navigation', { name: 'Needs attention' })).toContainText('SAP number missing')
  await expect(page.getByRole('navigation', { name: 'Needs attention' })).toContainText('No active contact')
})

test('a contact is added on its tab, and a lead links back to the customer tab it was opened from', async ({ page }) => {
  await signIn(page, 'romely.test@tuv-portal.local')
  await page.goto('/customers')
  await page.getByRole('link', { name: 'Acme Manufacturing — Sample' }).click()
  await page.getByRole('navigation', { name: 'Customer sections' }).getByRole('link', { name: /Contacts/ }).click()
  await expect(page.locator('input[name="full_name"]')).toHaveCount(0)
  await page.getByRole('link', { name: 'Add contact' }).click()
  const person = `Test Person ${Date.now()}`
  await page.getByLabel('Full name').fill(person)
  await page.getByLabel('Email').fill(`person${Date.now()}@acme-sample.test`)
  await page.getByRole('button', { name: 'Save contact' }).click()
  await expect(page.getByText('Contact added.')).toBeVisible()
  await expect(page).toHaveURL(/tab=contacts/)
  await expect(page.getByRole('row').filter({ hasText: person })).toHaveCount(1)

  await page.getByRole('navigation', { name: 'Customer sections' }).getByRole('link', { name: /Leads and pipeline/ }).click()
  await page.getByRole('row').getByRole('link', { name: /^INQ-/ }).first().click()
  await expect(page).toHaveURL(/\/leads\//)
  await page.getByRole('link', { name: /Back to Acme Manufacturing/ }).click()
  await expect(page).toHaveURL(/\/customers\/[0-9a-f-]+\?tab=leads/)
})

test('roles without sales rights read the customer and get no edit controls', async ({ page }) => {
  await signIn(page, 'alan.test@tuv-portal.local')
  await page.goto('/customers')
  await expect(page.getByRole('link', { name: 'New customer' })).toHaveCount(0)
  await page.goto('/customers?new=1')
  await expect(page.getByRole('button', { name: 'Create customer' })).toHaveCount(0)
  await page.getByRole('link', { name: 'Acme Manufacturing — Sample' }).click()
  await expect(page.getByRole('link', { name: /SAP number$/ })).toHaveCount(0)
  await page.getByRole('navigation', { name: 'Customer sections' }).getByRole('link', { name: /Contacts/ }).click()
  await expect(page.getByRole('link', { name: 'Add contact' })).toHaveCount(0)
})

test('each next step in the directory opens the place where the work is done', async ({ page }) => {
  await signIn(page, 'melis.test@tuv-portal.local')

  // A company with orders and no SAP number: the SAP editor is open on arrival.
  await page.goto('/customers?q=Acme')
  const acme = page.getByRole('row').filter({ hasText: 'Acme Manufacturing' })
  const sapStep = acme.getByRole('link', { name: 'Add SAP number' })
  if (await sapStep.count()) {
    await sapStep.click()
    await expect(page).toHaveURL(/edit=sap/)
    await expect(page.locator('input[name="sap_customer_number"]')).toBeVisible()
  }

  // A new company has no contact: the contact form is open on the Contacts tab.
  const name = `Shortcut Check ${Date.now()}`
  await page.goto('/customers?new=1')
  await page.locator('input[name="name"]').fill(name)
  await page.getByRole('button', { name: 'Create customer' }).click()
  await expect(page.getByText('Customer created. Add the primary contact next.')).toBeVisible()
  await page.goto(`/customers?q=${encodeURIComponent(name)}`)
  await page.getByRole('row').filter({ hasText: name }).getByRole('link', { name: 'Add a contact' }).click()
  await expect(page).toHaveURL(/tab=contacts/)
  await expect(page.getByLabel('Full name')).toBeVisible()
})

test('a new inquiry offers only the contacts of the chosen customer', async ({ page }) => {
  await signIn(page, 'melis.test@tuv-portal.local')
  await page.goto('/sales?new=1')
  const contact = page.locator('select[name="contact_id"]')
  await expect(contact).toBeDisabled()

  // Found by email domain, then chosen by its full line.
  await chooseCustomer(page, 'harborfoods-sample.test')
  await expect(contact.locator('option').filter({ hasText: 'Liza Cruz' })).toHaveCount(1)
  await expect(contact.locator('option').filter({ hasText: 'Maria Santos' })).toHaveCount(0)
  await contact.selectOption({ index: 1 })

  // Another customer: the earlier contact is gone and nothing stays selected.
  await chooseCustomer(page, 'acme-sample.test')
  await expect(contact).toHaveValue('')
  await expect(contact.locator('option').filter({ hasText: 'Liza Cruz' })).toHaveCount(0)
  await expect(contact.locator('option').filter({ hasText: 'Maria Santos' })).toHaveCount(1)
})

test('a filtered list opens once: the page does not rewrite the address it was opened with', async ({ page }) => {
  await signIn(page, 'alanclifford.filart@tuv.com')
  for (const path of ['/marketing/verification?kind=products&state=all&q=ISO', '/training/readiness']) {
    const reads: string[] = []
    const count = (request: { url: () => string; headers: () => Record<string, string> }) => {
      const url = new URL(request.url())
      if (url.pathname === path.split('?')[0] && !request.headers()['next-router-prefetch']) reads.push(url.pathname + url.search)
    }
    page.on('request', count)
    await page.goto(path)
    await expect(page.getByRole('search').first()).toBeVisible()
    await page.waitForLoadState('networkidle')
    page.off('request', count)
    expect(reads).toHaveLength(1)
    expect(page.url().endsWith(path)).toBe(true)
  }
  // The default period stays readable when a link returns to it.
  await page.locator('select[name="within"]').selectOption({ label: 'Next 60 days' })
  await expect(page).toHaveURL(/within=60/)
  await page.getByRole('link', { name: 'Next 30 days' }).click()
  await expect(page).toHaveURL(/\/training\/readiness$/)
  await expect(page.locator('select[name="within"] option:checked')).toHaveText('Next 30 days')
})

test('text typed while an earlier filter still loads is kept', async ({ page }) => {
  await signIn(page, 'alan.test@tuv-portal.local')
  await page.goto('/training/assign')
  const filters = page.getByRole('search', { name: 'Choose trainer and sessions' })
  // The first answer comes back slowly. The person goes on typing.
  let held = false
  await page.route(/training\/assign\?.*show=all/, async (route) => {
    if (!held) { held = true; await new Promise((resolve) => setTimeout(resolve, 300)) }
    await route.continue()
  })
  await filters.locator('select[name="show"]').selectOption('all')
  await page.waitForTimeout(200)
  await filters.locator('input[name="from"]').fill('2060-01-01')
  await filters.locator('input[name="to"]').focus()
  await expect(page).toHaveURL(/show=all&from=2060-01-01/)
  await expect(filters.locator('input[name="from"]')).toHaveValue('2060-01-01')
})
