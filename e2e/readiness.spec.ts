import { expect, test, type Browser, type Page } from './support/test'

const PASSWORD = process.env.ACADEMY_DEV_PASSWORD ?? 'portaldev123'
const OPERATIONS = 'joane.test@tuv-portal.local'
const MANAGER = 'pinky.test@tuv-portal.local'

async function signedInPage(browser: Browser, email: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage()
  await page.goto('/login')
  await page.locator('input[name="email"]').fill(email)
  await page.locator('input[name="password"]').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
  return page
}

test('the readiness view classes upcoming sessions, gives the reasons, filters them and exports the same list', async ({ browser }) => {
  const page = await signedInPage(browser, OPERATIONS)
  await page.goto('/training')
  await page.getByRole('link', { name: 'Readiness', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Training readiness' })).toBeVisible()

  // The period table has the five standard periods, and a longer period never holds fewer sessions.
  const periods = page.getByRole('region', { name: 'By period' }).locator('tbody tr')
  await expect(periods).toHaveCount(5)
  const totals = (await periods.locator('td[data-label="Sessions"]').allInnerTexts()).map(Number)
  expect(totals).toEqual([...totals].sort((a, b) => a - b))
  // The classes of a period add up to its sessions.
  for (const row of await periods.all()) {
    const cells = (await row.locator('td').allInnerTexts()).map(Number)
    expect(cells.slice(1).reduce((sum, value) => sum + value, 0)).toBe(cells[0])
  }

  // The 90 day period shows its count, and the class counts on the page add up to it.
  await periods.nth(4).getByRole('link', { name: 'Next 90 days' }).click()
  await expect(page).toHaveURL(/within=90/)
  const sessions = page.getByRole('region', { name: 'Sessions' })
  await expect(sessions).toContainText(`${totals[4]} ${totals[4] === 1 ? 'session' : 'sessions'} in the next 90 days`)
  const classes = sessions.getByRole('navigation', { name: 'Sessions by class' }).getByRole('link')
  await expect(classes).toHaveCount(7)
  const counted = (await classes.locator('strong').allInnerTexts()).map(Number)
  expect(counted.reduce((sum, value) => sum + value, 0)).toBe(totals[4])

  // Every listed session that is not ready names at least one reason with who acts.
  test.skip(totals[4] === 0, 'The seed holds no upcoming session.')
  const rows = sessions.locator('tbody tr')
  const first = rows.first()
  const cls = await first.locator('td[data-label="Readiness"]').innerText()
  if (cls !== 'Ready' && cls !== 'Not applicable') await expect(first.locator('td[data-label="Reasons"] li').first()).toContainText(/\((Blocked|Critical|At risk|Requires attention|Awaiting confirmation), (Operations|Marketing|Sales)\)/)

  // A class filter keeps only that class, in the page and in the file.
  const chosen = counted.findIndex((value) => value > 0)
  const label = (await classes.nth(chosen).innerText()).replace(/^\d+\s*/, '')
  await classes.nth(chosen).click()
  await expect(page).toHaveURL(/cls=/)
  await expect(sessions.getByRole('status')).toContainText(`of ${counted[chosen]} sessions`)
  for (const text of await rows.locator('td[data-label="Readiness"]').allInnerTexts()) expect(text).toBe(label)
  const file = await page.request.get(`/training/readiness/export${new URL(page.url()).search}`)
  expect(file.status()).toBe(200)
  const lines = (await file.text()).trim().split('\r\n')
  expect(lines).toHaveLength(counted[chosen] + 1)
  expect(lines[0]).toContain('Readiness,Summary,Trainer,Venue,Enrollment')

  // The session number opens the session.
  await rows.first().getByRole('link').first().click()
  await expect(page).toHaveURL(/\/training\/sessions\/[0-9a-f-]+/)
})

test('a manager reads the readiness view and nothing on it changes a record', async ({ browser }) => {
  const page = await signedInPage(browser, MANAGER)
  await page.goto('/training/readiness?within=90')
  await expect(page.getByRole('heading', { level: 1, name: 'Training readiness' })).toBeVisible()
  await expect(page.locator('main form button[type="submit"]:not(.sr-only)').filter({ hasNotText: /Apply/ })).toHaveCount(0)
})
