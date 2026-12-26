import { expect, test, type Page } from '@playwright/test'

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
