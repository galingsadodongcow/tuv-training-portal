import { expect, test, type Page } from '@playwright/test'

const PASSWORD = process.env.ACADEMY_DEV_PASSWORD ?? 'portaldev123'

async function signIn(page: Page, email: string) {
  await page.goto('/login')
  await page.locator('input[name="email"]').fill(email)
  await page.locator('input[name="password"]').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
}

test('the audit trail filters on the server, keeps its view and offers nothing to change', async ({ page }) => {
  await signIn(page, 'alanclifford.filart@tuv.com')
  await page.goto('/audit')
  await expect(page.getByRole('heading', { level: 1, name: 'Audit trail' })).toBeVisible()
  for (const header of ['When', 'Who', 'Action', 'Record', 'Reason', 'Recorded details']) await expect(page.getByRole('columnheader', { name: header, exact: true })).toBeVisible()
  const rows = page.locator('main tbody tr')
  const count = page.getByRole('navigation', { name: 'Pages' }).getByRole('status')
  await expect(count).toHaveText(/^1 to \d+ of \d+ entries$/)
  expect(await rows.count()).toBeLessThanOrEqual(50)
  const all = Number((await count.textContent())!.match(/of (\d+)/)![1])

  // Read only: the one form is the filter, and it holds no save button.
  await expect(page.locator('main form')).toHaveCount(1)
  await expect(page.locator('main button[type="submit"], main input[type="submit"]')).toHaveCount(0)

  // An area narrows the list in the database, and the count follows.
  await page.getByLabel('Area').selectOption('sample')
  await expect(page).toHaveURL(/module=sample/)
  await expect(rows.first()).toContainText('Sample data')
  // Other tests write entries while this one runs, so compare with the first count, which only grows.
  expect(Number((await count.textContent())!.match(/of (\d+)/)![1])).toBeLessThan(all)
  for (const text of await rows.locator('td:nth-child(3) .cell-subtitle').allTextContents()) expect(text).toBe('Sample data')
  // The action list offers the actions of the chosen area only.
  await expect(page.getByLabel('Action').locator('option')).toHaveCount(1)

  // A reload keeps the view. Reset clears it.
  await page.reload()
  await expect(page.getByLabel('Area')).toHaveValue('sample')
  await expect(rows.first()).toContainText('Sample data')
  await page.getByRole('link', { name: 'Reset' }).click()
  await expect(page).toHaveURL(/\/audit$/)
  await expect(page.getByLabel('Area')).toHaveValue('')
  await expect(count).toHaveText(/^1 to \d+ of \d+ entries$/)

  // A date range with no entry gives a plain empty state.
  await page.goto('/audit?from=2001-01-01&to=2001-01-02')
  await expect(page.getByText('No audit entry matches these filters.')).toBeVisible()
  // A page number past the end shows the last page.
  await page.goto('/audit?page=9999')
  await expect(count).toHaveText(/to (\d+) of \1 entries$/)
})

test('a role without audit access does not reach the audit trail', async ({ page }) => {
  await signIn(page, 'melis.test@tuv-portal.local')
  await page.goto('/audit')
  await expect(page).not.toHaveURL(/\/audit/)
  await expect(page.getByRole('heading', { level: 1, name: 'Audit trail' })).toHaveCount(0)
})
