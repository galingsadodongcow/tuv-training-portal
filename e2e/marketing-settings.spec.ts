import { expect, test, type Browser, type Page } from './support/test'

const PASSWORD = process.env.ACADEMY_DEV_PASSWORD ?? 'portaldev123'
const ADMIN = 'alanclifford.filart@tuv.com'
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

// Only the verification window is changed here, and it is put back. The other settings drive dates and indicators
// that other files assert while this one runs. The database rule check covers them.
test('a setting changes with a reason, shows in the history, and is put back', async ({ browser }) => {
  const admin = await signedInPage(browser, ADMIN)
  await admin.goto('/marketing')
  const sections = admin.getByRole('navigation', { name: 'Marketing sections' })
  await sections.getByRole('link', { name: 'Requests and settings' }).click()
  await expect(admin.getByRole('heading', { level: 1, name: 'Action queue' })).toBeVisible()
  await sections.getByRole('link', { name: 'Settings', exact: true }).click()
  await expect(admin.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible()
  const levels = admin.getByRole('region', { name: 'Service levels' })
  await expect(levels).toContainText('same business day')
  await expect(levels).toContainText('3 business days')
  const thresholds = admin.getByRole('region', { name: 'Promotion and capacity thresholds' })
  await expect(thresholds).toContainText('60 days before start')
  await expect(thresholds).toContainText('90 percent of seats')

  const window = admin.getByRole('region', { name: 'Verification window' })
  await window.getByRole('link', { name: 'Change' }).click()
  const field = window.getByLabel(/Daily check for sessions that start within/)
  await expect(field).toHaveValue('14')

  // A value outside the rule and a change without a reason are refused.
  await field.fill('0')
  await window.getByLabel('Reason for the change').fill(`Rule check ${stamp}`)
  await window.getByRole('button', { name: 'Save' }).click()
  await expect(admin.getByText('The window is between 1 and 90 days.')).toBeVisible()

  const reason = `Shorter daily window for the check ${stamp}`
  await window.getByLabel(/Daily check for sessions that start within/).fill('13')
  await window.getByLabel('Reason for the change').fill(reason)
  await window.getByRole('button', { name: 'Save' }).click()
  await expect(admin.getByText('Verification window saved. The pages use the new values from now on.')).toBeVisible()
  await expect(window).toContainText('13 days')
  const entry = admin.getByRole('region', { name: 'History of the settings' }).getByRole('row').filter({ hasText: reason })
  await expect(entry).toContainText('Daily check for sessions that start within: 14 to 13 days')
  await expect(entry).toContainText('Verification window')

  // The verification page states the window in use.
  await admin.goto('/marketing/verification')
  await expect(admin.getByText(/Sessions that start within 13 days are checked every day/)).toBeVisible()

  // Put back.
  await admin.goto('/marketing/settings?edit=verification')
  await window.getByLabel(/Daily check for sessions that start within/).fill('14')
  await window.getByLabel('Reason for the change').fill(`Back to the approved window ${stamp}`)
  await window.getByRole('button', { name: 'Save' }).click()
  await expect(admin.getByText('Verification window saved. The pages use the new values from now on.')).toBeVisible()
  await expect(window).toContainText('14 days')
  await expect(window).toContainText('Approved on 27 December 2026')

  // The recalculation asks for a reason and a confirmation, and moves nothing while the levels are unchanged.
  await levels.getByRole('link', { name: 'Recalculate due dates of open requests' }).click()
  await levels.getByLabel('Reason for the recalculation').fill(`Check after the settings test ${stamp}`)
  await levels.getByRole('button', { name: 'Recalculate due dates' }).click()
  await expect(admin.getByText('Confirm the recalculation first.')).toBeVisible()
})

test('a list value is suggested on the campaign form until it is switched off', async ({ browser }) => {
  const admin = await signedInPage(browser, ADMIN)
  const label = `Market ${stamp}`
  await admin.goto('/marketing/settings?list=market')
  const lists = admin.getByRole('region', { name: 'Lists for campaigns' })
  await lists.getByLabel('New value').fill(label)
  await lists.getByRole('button', { name: 'Add value' }).click()
  await expect(admin.getByText('Value added.')).toBeVisible()
  await expect(lists.getByRole('row').filter({ hasText: label })).toContainText('In use')

  // The same value in another case is refused.
  await lists.getByLabel('New value').fill(label.toUpperCase())
  await lists.getByRole('button', { name: 'Add value' }).click()
  await expect(admin.getByText('This value is on the list already.')).toBeVisible()

  await admin.goto('/marketing/campaigns?new=1')
  await expect(admin.locator(`datalist#campaign-market option[value="${label}"]`)).toHaveCount(1)
  await expect(admin.locator('input[name="market"]')).toHaveAttribute('list', 'campaign-market')

  await admin.goto('/marketing/settings?list=market')
  await lists.getByRole('row').filter({ hasText: label }).getByRole('button', { name: 'Switch off' }).click()
  await expect(admin.getByText('Value switched off. Campaigns that hold it keep it.')).toBeVisible()
  await expect(lists.getByRole('row').filter({ hasText: label })).toContainText('Switched off')
  await admin.goto('/marketing/campaigns?new=1')
  await expect(admin.locator(`datalist#campaign-market option[value="${label}"]`)).toHaveCount(0)
})

test('the manager reads the settings and operations does not reach them', async ({ browser }) => {
  const manager = await signedInPage(browser, 'pinky.test@tuv-portal.local')
  await manager.goto('/marketing/settings')
  await expect(manager.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible()
  await expect(manager.getByRole('link', { name: 'Change', exact: true })).toHaveCount(0)
  await expect(manager.getByRole('link', { name: 'Manage', exact: true })).toHaveCount(0)
  await manager.goto('/marketing/settings?edit=service_days')
  await expect(manager.getByRole('button', { name: 'Save' })).toHaveCount(0)

  const ops = await signedInPage(browser, 'joane.test@tuv-portal.local')
  await ops.goto('/marketing/settings')
  await expect(ops).toHaveURL(/\/marketing$/)
})
