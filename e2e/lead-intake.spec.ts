import { expect, test, type Page } from '@playwright/test'
import { chooseCustomer } from './support/customer'

const PASSWORD = process.env.ACADEMY_DEV_PASSWORD ?? 'portaldev123'

async function signIn(page: Page, email: string) {
  await page.goto('/login')
  await page.locator('input[name="email"]').fill(email)
  await page.locator('input[name="password"]').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
}

test('a supervisor records an unassigned lead and assigns it to a sales rep', async ({ browser }) => {
  const requirement = `Webshop lead ${Date.now()}`
  const rome = await (await browser.newContext()).newPage()
  const melis = await (await browser.newContext()).newPage()
  await signIn(rome, 'romely.test@tuv-portal.local')
  await signIn(melis, 'melis.test@tuv-portal.local')

  await rome.goto('/sales')
  await rome.getByRole('link', { name: 'New inquiry' }).click()
  await rome.locator('select[name="channel"]').selectOption('webshop')
  await chooseCustomer(rome, 'harborfoods-sample.test')
  await rome.locator('textarea[name="requirement_summary"]').fill(requirement)
  await rome.getByRole('button', { name: 'Record inquiry' }).click()
  await expect(rome.getByText('Lead recorded. Assign a Sales owner next.')).toBeVisible()

  // Every rep sees an unassigned lead, but only a supervisor chooses someone else as owner.
  await melis.goto('/sales')
  // A rep starts on own leads plus the ones nobody owns.
  const unassigned = melis.getByRole('region', { name: 'Pipeline' }).getByRole('row').filter({ hasText: requirement })
  await expect(unassigned).toContainText('Unassigned')
  await expect(unassigned.getByRole('button', { name: /^Take INQ-/ })).toBeVisible()
  await expect(unassigned.getByRole('combobox')).toHaveCount(0)

  const row = rome.getByRole('region', { name: 'Pipeline' }).getByRole('row').filter({ hasText: requirement })
  await expect(row).toContainText('Webshop')
  await row.getByRole('combobox').selectOption({ label: 'Melis — Sales' })
  await row.getByRole('button', { name: 'Assign' }).click()
  await expect(rome.getByText('Lead assigned.')).toBeVisible()

  await melis.reload()
  const taken = melis.getByRole('region', { name: 'Pipeline' }).getByRole('row').filter({ hasText: requirement })
  await expect(taken).toContainText('Melis — Sales')
  await expect(taken).not.toContainText('Unassigned')
  await expect(taken.getByRole('button', { name: /^Take INQ-/ })).toHaveCount(0)

  // The lead is found by search, and the Leads page lists the same record.
  await melis.goto('/leads')
  await melis.getByRole('searchbox', { name: 'Search' }).fill(requirement)
  await expect(melis.getByRole('row').filter({ hasText: requirement })).toHaveCount(1)
  await expect(melis.getByRole('status').filter({ hasText: '1 to 1 of 1 leads' })).toBeVisible()
})

test('an SAP customer number must be 5 to 10 digits and appears on the customer', async ({ page }) => {
  await signIn(page, 'romely.test@tuv-portal.local')
  await page.goto('/customers')
  await page.getByRole('link', { name: 'Harbor Foods — Sample' }).click()
  // The form opens on request, in place.
  await page.getByRole('region', { name: 'SAP customer number' }).getByRole('link', { name: /SAP number$/ }).click()
  const field = page.locator('input[name="sap_customer_number"]')
  await field.fill('12')
  await page.getByRole('button', { name: 'Save SAP number' }).click()
  await expect(page.getByText('SAP customer number saved.')).toHaveCount(0)
  await field.fill('2004518')
  await page.getByRole('button', { name: 'Save SAP number' }).click()
  await expect(page.getByText('SAP customer number saved.')).toBeVisible()
  await expect(page.getByRole('region', { name: 'SAP customer number' }).getByText('2004518')).toBeVisible()
})
