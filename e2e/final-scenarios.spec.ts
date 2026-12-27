import { expect, test, type Browser, type Page } from './support/test'

// Wave 13: the last scenarios the independent assessment left untested.

const PASSWORD = process.env.ACADEMY_DEV_PASSWORD ?? 'portaldev123'

async function signedIn(browser: Browser, email: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage()
  await page.goto('/login')
  await page.locator('input[name="email"]').fill(email)
  await page.locator('input[name="password"]').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
  return page
}

test('a damaged Docebo file names the fault of each row, and none of them is recorded', async ({ browser }) => {
  const page = await signedIn(browser, 'alanclifford.filart@tuv.com')
  await page.goto('/marketing?tab=enrollment&q=SES-00002')
  const course = (await page.getByRole('row').filter({ hasText: 'SES-00002' }).locator('td[data-label="Course"] .cell-subtitle').innerText()).split(' · ')[0].trim()
  const id = `D-${Date.now()}`
  const load = async (name: string, content: string | Buffer) => {
    await page.goto('/marketing/reconciliation?view=imports&upload=docebo_sessions')
    const form = page.getByRole('form', { name: 'Load Docebo sessions' })
    await form.locator('input[name="file"]').setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(content) })
    await form.getByRole('button', { name: 'Read file' }).click()
  }
  const rows = [
    ['', course, '2027-03-15', '09:00', 'Online'], // no session ID
    [`${id}-1`, '', '2027-03-15', '09:00', 'Online'], // no course
    [`${id}-2`, course, '', '09:00', 'Online'], // no date
    [`${id}-3`, course, '2027-02-30', '09:00', 'Online'], // no such day
    [`${id}-4`, course, '15/03/2027', '09:00', 'Online'], // another way to write a date
    [`${id}-5`, course, '2027-03-15', '25:00', 'Online'], // no such time
    [`${id}-6`, 'ZZ-NOT-A-COURSE', '2027-03-15', '09:00', 'Online'], // unknown course
    [`${id}-7`, course, '2031-01-04', '09:00', 'Online'], // no session on that day
  ]
  await load('synthetic-docebo-damaged.csv', `Session ID,SKU,Start date,Start time,Delivery mode\r\n${rows.map((row) => row.join(',')).join('\r\n')}\r\n`)
  await expect(page.getByText('File read. Nothing is recorded yet.')).toBeVisible()
  const results = page.getByRole('navigation', { name: 'Rows by result' })
  await expect(results.getByRole('link', { name: /^8 rows/ })).toBeVisible()
  await expect(results.getByRole('link', { name: /^0 matched/ })).toBeVisible()
  await expect(results.getByRole('link', { name: /^6 rows not usable/ })).toBeVisible()
  await expect(results.getByRole('link', { name: /^2 no portal record found/ })).toBeVisible()
  await expect(page.getByText('Start date "2027-02-30" is not a day of the calendar as YYYY-MM-DD.').first()).toBeVisible()
  await expect(page.getByText('Start time "25:00" is not a time as HH:MM.').first()).toBeVisible()

  // Files that hold no table are refused as a whole.
  await load('no-columns.csv', 'one,two\r\n1,2\r\n')
  await expect(page.getByRole('alert').filter({ hasText: /session ID/i }).first()).toBeVisible()
  await load('empty.csv', '\r\n\r\n')
  await expect(page.getByRole('alert').filter({ hasText: /empty/i }).first()).toBeVisible()
  await load('open-quote.csv', 'Session ID,SKU,Start date\r\n"D-1,A,2027-03-15\r\n')
  await expect(page.getByRole('alert').filter({ hasText: /not closed/i }).first()).toBeVisible()
})

test('a password change asks for the current password', async ({ browser }) => {
  const page = await signedIn(browser, 'melis.test@tuv-portal.local')
  await page.goto('/preferences')
  const form = page.getByRole('form', { name: 'Change password' })
  const send = async (current: string, next: string, again: string) => {
    await form.locator('input[name="current"]').fill(current)
    await form.locator('input[name="password"]').fill(next)
    await form.locator('input[name="confirmation"]').fill(again)
    await form.getByRole('button', { name: 'Change password' }).click()
  }
  await send(PASSWORD, 'another-password-1', 'another-password-2')
  await expect(page.getByText('The two new passwords do not match.')).toBeVisible()
  await send('not-the-password', 'another-password-1', 'another-password-1')
  await expect(page.getByText('The current password is not correct. The password is unchanged.')).toBeVisible()
  // Nothing changed: the known password still signs in, and no field keeps what was typed.
  await expect(form.locator('input[name="current"]')).toHaveValue('')
  await signedIn(browser, 'melis.test@tuv-portal.local')
})
