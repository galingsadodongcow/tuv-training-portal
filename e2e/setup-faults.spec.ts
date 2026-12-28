import { readFile } from 'node:fs/promises'
import { expect, test, type Browser, type Page } from './support/test'

const PASSWORD = process.env.ACADEMY_DEV_PASSWORD ?? 'portaldev123'
const OPERATIONS = 'alan.test@tuv-portal.local'
const AUDITOR = 'qa-axe-bot@tuv-training-portal.netlify.app'

async function signedIn(browser: Browser, email: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage()
  await page.goto('/login')
  await page.locator('input[name="email"]').fill(email)
  await page.locator('input[name="password"]').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
  return page
}
const row = (page: Page, text: string) => page.getByRole('row').filter({ hasText: text })

test('Operations corrects a course and gives a qualification an end date', async ({ browser }) => {
  test.setTimeout(90_000)
  const page = await signedIn(browser, OPERATIONS)
  const code = `FIX-${Date.now()}`
  await page.goto('/administration?add=course')
  const form = page.locator('form', { hasText: 'Create course' })
  await form.locator('input[name="code"]').fill(code)
  await form.locator('select[name="category_id"]').selectOption({ index: 1 })
  await form.locator('input[name="title"]').fill('Course with a speling fault')
  await form.getByRole('button', { name: 'Create course' }).click()
  await expect(page.getByText(/Course created/)).toBeVisible()

  // The attendance rule is a decision of the Administrator, so Operations reads it and gets no form.
  await expect(row(page, code).getByRole('link', { name: /attendance rule/i })).toHaveCount(0)

  await row(page, code).getByRole('link', { name: /^Edit/ }).click()
  const edit = page.getByRole('form', { name: 'Edit course' })
  await expect(edit.locator('input[name="code"]')).toHaveValue(code)
  await edit.locator('input[name="title"]').fill('Course with a spelling corrected')
  await edit.getByRole('button', { name: 'Save course' }).click()
  await expect(page.getByText('Course saved. Sessions and quotations on record keep their figures.')).toBeVisible()
  await expect(row(page, code)).toContainText('Course with a spelling corrected')

  await page.goto('/administration?tab=trainers&view=qualifications&add=qualification')
  const add = page.locator('form', { hasText: 'Add qualification' }).filter({ has: page.locator('input[name="qualified_until"]') })
  await add.locator('select[name="trainer_id"]').selectOption({ index: 1 })
  await add.locator('select[name="course_id"]').selectOption((await add.locator('select[name="course_id"] option').filter({ hasText: code }).getAttribute('value'))!)
  await add.locator('input[name="qualified_until"]').fill('2020-01-31')
  await add.getByRole('button', { name: 'Add qualification' }).click()
  // Leaving the page before the answer stops the save.
  await expect(page.getByText('Trainer qualification added.')).toBeVisible()
  await page.goto(`/administration?tab=trainers&view=qualifications&q=${code}`)
  await expect(row(page, code)).toContainText('Ended')
  await row(page, code).getByRole('link', { name: /^Change end date/ }).click()
  const end = page.getByRole('form', { name: 'Change qualification end date' })
  await expect(end.locator('input[name="qualified_until"]')).toHaveValue('2020-01-31')
  await end.locator('input[name="qualified_until"]').fill('2040-01-31')
  await end.getByRole('button', { name: 'Save end date' }).click()
  await expect(page.getByText('End date of the qualification saved.')).toBeVisible()
  await expect(row(page, code)).not.toContainText('Ended')
})

test('the auditor finds a category change and downloads the entries of the view', async ({ browser, browserName }) => {
  test.setTimeout(60_000)
  const [operations, auditor] = await Promise.all([signedIn(browser, OPERATIONS), signedIn(browser, AUDITOR)])
  const name = `Audit category ${Date.now()}`
  await operations.goto('/administration?view=categories&add=category')
  const form = operations.getByRole('form', { name: 'Create category' })
  await form.locator('input[name="name"]').fill(name)
  await form.getByRole('button', { name: 'Create category' }).click()
  await expect(row(operations, name)).toHaveCount(1)

  await auditor.goto('/audit?module=setup')
  await expect(row(auditor, name).first()).toBeVisible()
  const link = auditor.getByRole('link', { name: /^Download \d+ entr(y|ies) \(CSV\)$/ })
  const answer = await auditor.request.get((await link.getAttribute('href'))!)
  expect(answer.status()).toBe(200)
  expect(answer.headers()['content-disposition']).toMatch(/^attachment; filename="audit-trail-\d{4}-\d{2}-\d{2}\.csv"$/)
  expect(await answer.text()).toContain(name)
  // WebKit under Playwright on Linux receives the file (200, attachment) and raises no download event, so the click is checked on the other engines.
  if (browserName !== 'webkit') {
    const download = auditor.waitForEvent('download')
    await link.click()
    expect(await readFile((await (await download).path())!, 'utf8')).toContain(name)
  }
})

test('the audit file is closed to a role without the audit trail', async ({ browser }) => {
  const page = await signedIn(browser, OPERATIONS)
  const answer = await page.request.get('/audit/export', { maxRedirects: 0 })
  expect(answer.status()).not.toBe(200)
})

test('the overview figures open the sessions they count', async ({ browser }) => {
  const page = await signedIn(browser, AUDITOR)
  await page.goto('/overview')
  const link = page.locator('main a[href*="/training/readiness?only="]').first()
  const href = (await link.getAttribute('href'))!
  await link.click()
  await expect(page).toHaveURL(/only=/)
  await expect(page.locator('select[name="only"]')).toHaveValue(new URL(href, 'http://x').searchParams.get('only')!)
})
