import { expect, test, type Browser, type Page } from './support/test'

const PASSWORD = process.env.ACADEMY_DEV_PASSWORD ?? 'portaldev123'
const ADMIN = 'alanclifford.filart@tuv.com'
const REP = 'melis.test@tuv-portal.local'
const OPERATIONS = 'joane.test@tuv-portal.local'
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

test('a finding record goes on the register, gets an owner, resolves when the record is corrected, and an exception needs a reason and a manager', async ({ browser }) => {
  // Three accounts and about a hundred steps. WebKit needs 20 to 25 seconds for them on a quiet runner and passed 30 on a busy one,
  // with no step slower than two seconds. The limit follows the length of the walk, not a slow page.
  test.setTimeout(90_000)
  const rep = await signedInPage(browser, REP)
  const name = `Remediation Check ${stamp}`
  await rep.goto('/customers?new=1')
  await rep.locator('input[name="name"]').fill(name)
  await rep.getByRole('button', { name: 'Create customer' }).click()
  await expect(rep.getByText('Customer created. Add the primary contact next.')).toBeVisible()

  // Operations puts the record of the finding on the register.
  const ops = await signedInPage(browser, OPERATIONS)
  await ops.goto(`/data-quality?finding=customer-sap-prospect&q=${encodeURIComponent(name)}`)
  const records = ops.getByRole('region', { name: 'Prospects without a SAP number' })
  const record = records.getByRole('row').filter({ hasText: name })
  await record.getByRole('button', { name: 'Track' }).click()
  await expect(ops.getByText('1 record put on the remediation register.')).toBeVisible()
  const tracked = record.locator('td[data-label="Remediation"]').getByRole('link', { name: /REM-\d{5} · Open/ })
  await expect(tracked).toBeVisible()
  await tracked.click()
  await expect(ops).toHaveURL(/\/data-quality\/remediation\?.*item=/)
  const item = ops.getByRole('region', { name: new RegExp(`REM-\\d{5}: ${name}`) })
  await expect(item).toContainText('Defect in the record')
  // The record was checked at the moment it went on the register.
  await expect(item).toContainText('last validation')
  const itemUrl = ops.url()

  // An owner and a target date in the past: the item is assigned and overdue.
  const details = item.getByRole('form', { name: 'Item details' })
  await details.locator('select[name="owner_id"]').selectOption({ label: 'Joane — Operations' })
  await details.locator('input[name="target_date"]').fill('2026-01-05')
  await details.locator('textarea[name="remarks"]').fill(`Asked for the number ${stamp}`)
  await details.getByRole('button', { name: 'Save item' }).click()
  await expect(ops.getByText('Item saved.')).toBeVisible()
  await expect(item.locator('dl').first()).toContainText('Assigned')
  await ops.goto('/data-quality/remediation?queue=overdue&q=' + encodeURIComponent(name))
  const row = ops.getByRole('row').filter({ hasText: name })
  await expect(row.locator('td[data-label="Target date"]')).toContainText('overdue')
  await expect(row.locator('td[data-label="Owner"]')).toHaveText('Joane — Operations')
  await expect(row.locator('td[data-label="Status"]')).toHaveText('Assigned')

  // Operations is not offered an exception. A validation with the defect still there changes nothing.
  await ops.goto(itemUrl)
  await expect(details.locator('select[name="status"] option[value="approved_exception"]')).toHaveCount(0)
  await item.getByRole('button', { name: 'Validate against the record now' }).click()
  await expect(ops.getByText('Validation done: 0 resolved, 0 reopened, 1 unchanged.')).toBeVisible()

  // A person marks the item resolved while the record still shows the defect. The register does not believe it.
  await details.locator('select[name="status"]').selectOption('resolved')
  await details.getByRole('button', { name: 'Save item' }).click()
  await expect(ops.getByText('Item saved.')).toBeVisible()
  await expect(item).toContainText('The defect is in the source record again.')
  await expect(item.locator('dl').first()).toContainText('Reopened')
  await item.getByRole('button', { name: 'Validate against the record now' }).click()
  await expect(ops.getByText('Validation done: 0 resolved, 1 reopened, 0 unchanged.')).toBeVisible()
  await expect(item).toContainText('reopened 1 time')

  // Sales corrects the record. The item says so, and a validation resolves it.
  await ops.goto(`/customers?q=${encodeURIComponent(name)}`)
  await ops.getByRole('link', { name }).first().click()
  await expect(ops).toHaveURL(/\/customers\/[0-9a-f-]+/)
  const customerPath = new URL(ops.url()).pathname
  await rep.goto(`${customerPath}?edit=sap`)
  await rep.locator('input[name="sap_customer_number"]').fill(`8${stamp}`)
  await rep.getByRole('button', { name: 'Save SAP number' }).click()
  await expect(rep.locator('.notice')).toBeVisible()
  await ops.goto(itemUrl)
  await expect(item).toContainText('Record corrected')
  await expect(item).toContainText('A validation resolves this item.')
  await item.getByRole('button', { name: 'Validate against the record now' }).click()
  await expect(ops.getByText('Validation done: 1 resolved, 0 reopened, 0 unchanged.')).toBeVisible()
  await expect(item.locator('dl').first()).toContainText('Resolved')
  // The history names each step.
  const history = item.getByRole('table')
  await expect(history).toContainText('The source record no longer shows the defect.')
  await expect(history).toContainText('The defect is in the source record again.')
  await expect(history).toContainText('Owner: Joane — Operations')
  await expect(history).toContainText('Put on the register from the finding.')

  // The file holds the item with its owner and status.
  const file = await ops.request.get(`/data-quality/remediation/export?queue=resolved&q=${encodeURIComponent(name)}`)
  expect(file.status()).toBe(200)
  const line = (await file.text()).split('\r\n').find((text) => text.includes(name))
  expect(line).toContain('Prospects without a SAP number')
  expect(line).toContain('Joane — Operations')
  expect(line).toContain('Resolved')
  expect(line).toContain('Record corrected')

  // The administrator approves an exception only with a reason.
  const admin = await signedInPage(browser, ADMIN)
  await admin.goto(itemUrl)
  const adminItem = admin.getByRole('region', { name: new RegExp(`REM-\\d{5}: ${name}`) })
  const adminDetails = adminItem.getByRole('form', { name: 'Item details' })
  await adminDetails.locator('select[name="status"]').selectOption('approved_exception')
  await adminDetails.getByRole('button', { name: 'Save item' }).click()
  await expect(admin.getByText('Give the reason for the exception.')).toBeVisible()
  await adminDetails.locator('select[name="status"]').selectOption('approved_exception')
  await adminDetails.locator('textarea[name="exception_reason"]').fill(`Accepted for the pilot ${stamp}`)
  await adminDetails.getByRole('button', { name: 'Save item' }).click()
  await expect(admin.getByText('Item saved.')).toBeVisible()
  await expect(adminItem.locator('dl').first()).toContainText(`Accepted for the pilot ${stamp}`)
  await admin.goto('/data-quality/remediation?queue=exceptions&q=' + encodeURIComponent(name))
  await expect(admin.getByRole('row').filter({ hasText: name }).locator('td[data-label="Status"]')).toHaveText('Approved exception')
})

test('a sales member without Marketing work does not reach the register', async ({ browser }) => {
  const rep = await signedInPage(browser, REP)
  await rep.goto('/data-quality/remediation')
  await expect(rep).not.toHaveURL(/remediation/)
  const file = await rep.request.get('/data-quality/remediation/export')
  expect(file.status()).toBe(403)
})
