import { expect, test, type Page } from './support/test'
import { chooseCustomer } from './support/customer'
import { recordNewInquiry } from './support/inquiry'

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
  await recordNewInquiry(rome, 'Lead recorded. Assign a Sales owner next.')

  // Every rep sees an unassigned lead, but only a supervisor chooses someone else as owner.
  await melis.goto('/sales')
  // A rep starts on own leads plus the ones nobody owns.
  const unassigned = melis.getByRole('region', { name: 'Pipeline' }).getByRole('row').filter({ hasText: requirement })
  await expect(unassigned).toContainText('Unassigned')
  await expect(unassigned.getByRole('button', { name: /^Take this lead, INQ-/ })).toBeVisible()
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
  await expect(taken.getByRole('button', { name: /^Take this lead, INQ-/ })).toHaveCount(0)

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

test('a second inquiry for the same requirement shows the open lead first and keeps what was typed', async ({ browser }) => {
  test.setTimeout(60_000)
  const stamp = Date.now()
  const melis = await (await browser.newContext()).newPage()
  await signIn(melis, 'melis.test@tuv-portal.local')
  // Extra spaces from a pasted cell do not reach the record.
  await melis.goto('/customers?new=1')
  await melis.getByLabel('Company name').fill(`Repeat   Inquiry \t Customer ${stamp}`)
  await melis.getByRole('button', { name: 'Create customer' }).click()
  await expect(melis.getByRole('heading', { level: 1 })).toHaveText(`Repeat Inquiry Customer ${stamp}`)
  const newInquiry = new URL(await melis.getByRole('link', { name: 'New inquiry' }).first().getAttribute('href') ?? '', melis.url()).href

  const fill = async (requirement: string) => {
    await melis.goto(newInquiry)
    await melis.locator('select[name="channel"]').selectOption('webshop')
    await melis.locator('textarea[name="requirement_summary"]').fill(requirement)
    await melis.getByRole('button', { name: 'Record inquiry' }).click()
  }
  await fill(`Internal auditor training ${stamp}`)
  await expect(melis.getByText('Inquiry recorded in the pipeline.')).toBeVisible()

  await fill(`Auditor course by phone ${stamp}`)
  await expect(melis.getByText('Not recorded yet. This customer has an open lead from the last 30 days that looks the same.')).toBeVisible()
  const similar = melis.getByRole('group', { name: 'One open lead looks the same' })
  await expect(similar).toContainText(`Internal auditor training ${stamp}`)
  await expect(similar.getByRole('link', { name: /^INQ-/ })).toHaveAttribute('href', /^\/leads\/[0-9a-f-]{36}$/)
  await expect(melis.locator('textarea[name="requirement_summary"]')).toHaveValue(`Auditor course by phone ${stamp}`)
  await expect(melis.locator('select[name="channel"]')).toHaveValue('webshop')
  // The company is still chosen behind the field, not only shown in it.
  await expect(melis.locator('input[name="customer_id"]')).not.toHaveValue('')
  await expect(melis.locator('select[name="contact_id"]')).toBeEnabled()

  await melis.getByLabel('This is a new requirement, not a repeat').check()
  await melis.getByRole('button', { name: 'Record inquiry' }).click()
  await expect(melis.getByText('Inquiry recorded in the pipeline.')).toBeVisible()
  await expect(melis.getByRole('region', { name: 'Pipeline' }).getByRole('row').filter({ hasText: `Auditor course by phone ${stamp}` })).toHaveCount(1)
})
