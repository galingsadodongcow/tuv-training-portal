import { expect, test, type Browser, type Page } from './support/test'

const PASSWORD = process.env.ACADEMY_DEV_PASSWORD ?? 'portaldev123'
const ADMIN = 'alanclifford.filart@tuv.com'
const REP = 'melis.test@tuv-portal.local'
const stamp = `${Date.now()}`.slice(-7)

async function signedInPage(browser: Browser, email: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage()
  await page.goto('/login')
  await page.locator('input[name="email"]').fill(email)
  await page.locator('input[name="password"]').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
  return page
}


const MANAGER = 'pinky.test@tuv-portal.local'

test('a data gap is listed with its class and owner, opens the place to correct it, and leaves the list once corrected', async ({ browser }) => {
  const rep = await signedInPage(browser, REP)
  const name = `Quality Check ${stamp}`
  await rep.goto('/customers?new=1')
  await rep.locator('input[name="name"]').fill(name)
  await rep.getByRole('button', { name: 'Create customer' }).click()
  await expect(rep.getByText('Customer created. Add the primary contact next.')).toBeVisible()

  const admin = await signedInPage(browser, ADMIN)
  await admin.goto('/data-quality')
  await expect(admin.getByRole('heading', { level: 1, name: 'Data quality and readiness' })).toBeVisible()
  // Every check says whether it ran. With every source loaded, all 34 are evaluated and none is left out of the counts.
  await expect(admin.getByRole('region', { name: 'Check status' })).toContainText('34 of 34 checks evaluated')
  await expect(admin.getByRole('region', { name: 'Check status' })).not.toContainText('no answer')
  // Every area has its count, and the count opens that area.
  const areas = admin.getByRole('navigation', { name: 'Findings by area' })
  await expect(areas.getByRole('link')).toHaveCount(5)
  await areas.getByRole('link', { name: /Customers/ }).click()
  await expect(admin).toHaveURL(/area=customers/)
  await admin.reload()
  await expect(admin.locator('select[name="area"]')).toHaveValue('customers')

  // A prospect without a SAP number is optional information, not a defect.
  const prospects = admin.getByRole('row').filter({ hasText: 'Prospects without a SAP number' })
  await expect(prospects.locator('td[data-label="Classification"]')).toHaveText('Optional information')
  await expect(prospects.locator('td[data-label="Priority"]')).toHaveText('Low')
  await expect(prospects.locator('td[data-label="Responsible"]')).toHaveText('Sales')
  const listed = Number(await prospects.locator('td[data-label="Records"]').innerText())
  await prospects.getByRole('link', { name: 'Prospects without a SAP number' }).click()
  const records = admin.getByRole('region', { name: 'Prospects without a SAP number' })
  // The count on the finding is the count of its records.
  await expect(records.getByRole('status')).toContainText(`of ${listed} records`)
  await records.locator('input[name="q"]').fill(name)
  await expect(admin).toHaveURL(/q=Quality/)
  const record = records.getByRole('row').filter({ hasText: name })
  await expect(record).toHaveCount(1)
  // The record is not on the remediation register yet, and the row offers to put it there.
  await expect(record.locator('td[data-label="Remediation"]').getByRole('button', { name: 'Track' })).toBeVisible()

  // The register download holds the same record, with its class and owner.
  const register = await admin.request.get('/data-quality/register?area=customers')
  expect(register.status()).toBe(200)
  const line = (await register.text()).split('\r\n').find((item) => item.includes(name) && item.includes('Prospects without a SAP number'))
  expect(line).toContain('Optional information')
  expect(line).toContain('Sales')

  // The reference opens the SAP editor of that customer.
  await record.getByRole('link', { name }).click()
  await expect(admin).toHaveURL(/\/customers\/[0-9a-f-]+\?edit=sap/)
  await expect(admin.getByRole('heading', { level: 1 })).toContainText(name)
  const path = new URL(admin.url()).pathname

  // Sales records the number. The record leaves the list.
  await rep.goto(`${path}?edit=sap`)
  await rep.locator('input[name="sap_customer_number"]').fill(`9${stamp}`)
  await rep.getByRole('button', { name: 'Save SAP number' }).click()
  await expect(rep.locator('.notice')).toBeVisible()
  await admin.goto(`/data-quality?finding=customer-sap-prospect&q=${encodeURIComponent(name)}`)
  await expect(admin.getByRole('region', { name: 'Prospects without a SAP number' }).getByText('No records match this search.')).toBeVisible()
  // The new customer still has no contact, and that finding names where to add one.
  await admin.goto(`/data-quality?finding=customer-no-contact&q=${encodeURIComponent(name)}`)
  await expect(admin.getByRole('region', { name: 'Customers without an active contact' }).getByRole('row').filter({ hasText: name }).getByRole('link')).toHaveAttribute('href', /tab=contacts&add=contact/)
})

test('the page is read only, a manager reads it, and a sales rep without Marketing work does not', async ({ browser }) => {
  const manager = await signedInPage(browser, MANAGER)
  await manager.goto('/data-quality')
  await expect(manager.getByRole('heading', { level: 1, name: 'Data quality and readiness' })).toBeVisible()
  // Nothing on the page saves: the only forms are the filters.
  await expect(manager.locator('main form button[type="submit"]:not(.sr-only)')).toHaveCount(0)
  await expect(manager.getByRole('link', { name: 'Download findings (CSV)' })).toBeVisible()
  await expect(manager.getByRole('navigation', { name: 'Primary navigation' }).getByRole('link', { name: 'Data quality' })).toBeVisible()

  const rep = await signedInPage(browser, REP)
  await rep.goto('/data-quality')
  await expect(rep).not.toHaveURL(/data-quality/)
  expect((await rep.request.get('/data-quality/register')).status()).toBe(403)
})
