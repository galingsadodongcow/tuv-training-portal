import { expect, test, type Browser, type Page } from './support/test'

const PASSWORD = process.env.ACADEMY_DEV_PASSWORD ?? 'portaldev123'

async function signedInPage(browser: Browser, email: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage()
  await page.goto('/login')
  await page.locator('input[name="email"]').fill(email)
  await page.locator('input[name="password"]').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
  return page
}

async function choose(page: Page, name: string, label: string) {
  const select = page.locator('form', { hasText: 'Create draft session' }).locator(`select[name="${name}"]`)
  await select.selectOption(await select.locator('option').filter({ hasText: label }).first().getAttribute('value'))
}

test('a date change on a published session creates work for marketing', async ({ browser }) => {
  test.setTimeout(90_000)
  const [operations, marketing] = await Promise.all([
    signedInPage(browser, 'alan.test@tuv-portal.local'),
    signedInPage(browser, 'alanclifford.filart@tuv.com'),
  ])

  // A new day each run keeps repeat runs apart.
  const day = 1 + Math.floor(Date.now() / 60_000) % 27
  const date = (month: string) => `2041-${month}-${String(day).padStart(2, '0')}`
  await operations.goto('/training')
  const form = operations.locator('form', { hasText: 'Create draft session' })
  await choose(operations, 'course_id', 'ISO-9001-IA ')
  await form.locator('select[name="learning_type"]').selectOption('virtual')
  await choose(operations, 'venue_id', 'Microsoft Teams Classroom')
  await form.locator('input[name="capacity"]').fill('20')
  await form.locator('input[name="starts_at"]').fill(`${date('03')}T08:30`)
  await form.locator('input[name="ends_at"]').fill(`${date('03')}T16:30`)
  await form.getByRole('button', { name: 'Create draft session' }).click()
  await expect(operations.getByText('Session created as draft inventory.')).toBeVisible()
  const number = (await operations.locator('.page-heading .eyebrow').innerText()).match(/SES-\d+/)?.[0] ?? ''
  expect(number).not.toBe('')

  const move = async (to: string) => {
    await operations.getByText('Move to new dates').click()
    await operations.locator('input[name="start_date"]').fill(to)
    await operations.getByRole('button', { name: 'Move session' }).click()
    await expect(operations.getByText('Session moved.')).toBeVisible()
  }
  const work = () => marketing.getByRole('form', { name: 'Requests' }).getByRole('row').filter({ hasText: number })

  // A draft session is not on the webshop, so a move creates no work.
  await move(date('04'))
  const queue = `/marketing/requests?q=${number}`
  await marketing.goto(queue)
  await expect(marketing.getByRole('heading', { level: 1, name: 'Action queue' })).toBeVisible()
  await expect(work()).toHaveCount(0)

  await operations.getByRole('button', { name: 'Publish for Sales' }).click()
  await expect(operations.getByRole('button', { name: 'Withdraw from Sales' })).toBeVisible()
  await marketing.reload()
  await expect(work()).toContainText('Published on the calendar')
  await work().getByRole('link', { name: /^Open MKT-/ }).click()
  // Marketing closes a session change with its evidence. A cancellation is not offered, because the database refuses one.
  await expect(marketing.getByRole('link', { name: 'Complete', exact: true })).toBeVisible()
  await expect(marketing.getByRole('link', { name: 'Cancel', exact: true })).toHaveCount(0)
  await marketing.getByRole('link', { name: 'Complete', exact: true }).click()
  const complete = marketing.getByRole('form', { name: 'Complete the request' })
  await complete.locator('textarea[name="evidence"]').fill('Listing checked on the webshop')
  await complete.getByRole('button', { name: 'Complete the request' }).click()
  await expect(marketing.getByText('Request completed.')).toBeVisible()
  await marketing.goto(queue)
  await expect(work()).toHaveCount(0)

  await move(date('05'))
  await marketing.reload()
  await expect(work()).toHaveCount(1)
  await expect(work()).toContainText(`${String(day).padStart(2, '0')} May 2041`)
  await expect(work().getByRole('link', { name: 'Open the session' })).toBeVisible()

  // Operations follows the item and leaves it for Marketing to close.
  await operations.goto(queue)
  const own = operations.getByRole('form', { name: 'Requests' }).getByRole('row').filter({ hasText: number })
  await expect(own).toHaveCount(1)
  await expect(own.getByRole('button')).toHaveCount(0)

  // A move back to the listed date removes the item.
  await operations.goto(await work().getByRole('link', { name: 'Open the session' }).getAttribute('href') ?? '')
  await move(date('04'))
  await marketing.reload()
  await expect(work()).toHaveCount(0)
})
