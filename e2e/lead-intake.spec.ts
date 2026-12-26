import { expect, test, type Page } from '@playwright/test'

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
  await rome.locator('select[name="channel"]').selectOption('webshop')
  await rome.locator('select[name="customer_id"]').selectOption({ label: 'Harbor Foods — Sample' })
  await rome.locator('textarea[name="requirement_summary"]').fill(requirement)
  await rome.getByRole('button', { name: 'Record inquiry' }).click()
  await expect(rome.getByText('Lead recorded. Assign a Sales owner next.')).toBeVisible()

  // Every rep sees an unassigned lead, but only a supervisor chooses someone else as owner.
  await melis.goto('/sales')
  const unassigned = melis.getByRole('region', { name: 'Unassigned leads' }).getByRole('row').filter({ hasText: requirement })
  await expect(unassigned.getByRole('button', { name: /^Take INQ-/ })).toBeVisible()
  await expect(unassigned.getByRole('combobox')).toHaveCount(0)

  const row = rome.getByRole('region', { name: 'Unassigned leads' }).getByRole('row').filter({ hasText: requirement })
  await expect(row).toContainText('Webshop')
  await row.getByRole('combobox').selectOption({ label: 'Melis — Sales' })
  await row.getByRole('button', { name: 'Assign' }).click()
  await expect(rome.getByText('Lead assigned.')).toBeVisible()

  await melis.reload()
  await expect(melis.getByRole('region', { name: 'Unassigned leads' }).getByText(requirement)).toHaveCount(0)
  await expect(melis.getByRole('region', { name: 'Pipeline' }).getByRole('row').filter({ hasText: requirement })).toContainText('Melis — Sales')
})

test('an SAP customer number must be 5 to 10 digits and appears on the customer', async ({ page }) => {
  await signIn(page, 'romely.test@tuv-portal.local')
  await page.goto('/customers')
  await page.getByRole('link', { name: 'Harbor Foods — Sample' }).click()
  const field = page.locator('input[name="sap_customer_number"]')
  await field.fill('12')
  await page.getByRole('button', { name: 'Save SAP number' }).click()
  await expect(page.getByText('SAP customer number saved.')).toHaveCount(0)
  await field.fill('2004518')
  await page.getByRole('button', { name: 'Save SAP number' }).click()
  await expect(page.getByText('SAP customer number saved.')).toBeVisible()
  await expect(page.getByRole('region', { name: 'SAP customer number' }).getByText('2004518')).toBeVisible()
})
