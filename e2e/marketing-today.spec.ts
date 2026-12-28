import { expect, test, type Browser, type Locator, type Page } from './support/test'

const PASSWORD = process.env.ACADEMY_DEV_PASSWORD ?? 'portaldev123'
const ADMIN = 'alanclifford.filart@tuv.com'
const SALES = 'melis.test@tuv-portal.local'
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
const figure = async (link: Locator) => Number((await link.locator('strong').innerText()).trim())

test('the Marketing workspace answers the ten daily questions, and each figure equals its list', async ({ browser }) => {
  test.setTimeout(90_000)
  const page = await signedInPage(browser, ADMIN)
  const sections = page.getByRole('navigation', { name: 'Marketing sections' })
  const total = page.locator('.pager-count')
  /** Opens a figure of the Today page and compares it with the list behind it. */
  const agrees = async (area: string, label: RegExp) => {
    await page.goto('/marketing')
    const link = page.getByRole('navigation', { name: area }).getByRole('link', { name: label })
    const count = await figure(link)
    await link.click()
    await expect(page).not.toHaveURL(/\/marketing$/)
    if (count > 0) await expect(total).toContainText(new RegExp(`(of|^)\\s*${count}\\b`))
    else await expect(page.locator('.pager-count, .empty-state').first()).toBeVisible()
  }

  // Four groups, one row of pages under the open one.
  await page.goto('/marketing')
  await expect(sections.locator('.tabs a')).toHaveText(['Today and priorities', 'Campaigns and performance', 'Webshop and reconciliation', 'Requests and settings'])

  // 1 What requires promotion today, and 8 where to focus this week: the first list on the first page.
  const first = page.getByRole('region', { name: 'Do first' })
  await expect(first.getByRole('table')).toBeVisible()
  expect(await first.locator('tbody tr').count()).toBeLessThanOrEqual(12)
  expect(await first.locator('tbody tr').count()).toBe(await first.locator('tbody td:last-child a[href]').count())
  await first.getByRole('link', { name: /enrollment risks?/ }).click()
  await expect(page).toHaveURL(/focus=enrollment/)
  // 2 Sessions at risk.
  await agrees('Promotion urgency', /critical enrollment/)
  // 3 Immediate webshop updates.
  await agrees('Webshop work', /date changes? to copy/)
  // 4 Incomplete product information.
  await agrees('Missing information', /without a standard price/)
  // 5 No verified Docebo listing.
  await agrees('Verification', /without a verified Docebo listing/)
  // 9 Overdue requests.
  await agrees('Open requests', /overdue/)
  // 6 and 7 Campaigns with qualified leads and confirmed orders.
  await sections.getByRole('link', { name: 'Campaigns and performance' }).click()
  await sections.getByRole('link', { name: 'Performance', exact: true }).click()
  for (const name of ['Qualified', 'Booking value']) await expect(page.getByRole('columnheader', { name, exact: true })).toBeVisible()
  await expect(page.getByRole('columnheader', { name: /^Orders\b/ }).first()).toBeVisible()
  // 10 What changed since the last visit.
  await page.goto('/marketing')
  await expect(page.getByRole('heading', { name: 'Changes since your last visit' })).toBeVisible()
})

test('a new request shows under the changes of the chosen period, and Sales does not get the list', async ({ browser }) => {
  const [marketing, rep] = await Promise.all([signedInPage(browser, ADMIN), signedInPage(browser, SALES)])
  const title = `Change list ${Date.now()}`
  await rep.goto('/marketing/requests?new=1')
  await rep.locator('input[name="title"]').fill(title)
  await rep.locator('form', { hasText: 'Send request' }).locator('select[name="kind"]').selectOption('social_post')
  await rep.getByRole('button', { name: 'Send request' }).click()
  await expect(rep.locator('.notice')).toBeVisible()

  await marketing.goto('/marketing?tab=changes&within=1')
  const line = marketing.getByRole('row').filter({ hasText: title })
  await expect(line).toContainText('New request')
  await expect(line).toContainText('By ')
  await marketing.getByRole('navigation', { name: 'Changes by kind' }).getByRole('link', { name: /new request/ }).click()
  await expect(marketing).toHaveURL(/kind=request/)
  await expect(marketing.getByRole('row').filter({ hasText: title })).toBeVisible()

  await rep.goto('/marketing')
  await expect(rep.getByRole('heading', { name: 'Changes since your last visit' })).toHaveCount(0)
  await expect(rep.getByRole('navigation', { name: 'Marketing sections' }).getByRole('link', { name: 'Settings', exact: true })).toHaveCount(0)
  await rep.goto('/marketing?tab=changes')
  await expect(rep.getByText('Marketing, management and audit read this list.')).toBeVisible()
})

test('a person chooses the start page, and the choice holds at the next sign-in', async ({ browser }) => {
  const page = await signedInPage(browser, MANAGER)
  const choose = async (label: string) => {
    await page.goto('/preferences')
    await page.locator('select[name="start_page"]').selectOption({ label })
    await page.getByRole('button', { name: 'Save start page' }).click()
    await expect(page.locator('.notice')).toContainText('Saved.')
  }
  await choose('Training calendar')
  await expect(page.locator('select[name="start_page"]')).toHaveValue('/training')
  await page.getByRole('link', { name: /Academy Portal/ }).first().click()
  await expect(page).toHaveURL(/\/training/)
  const again = await signedInPage(browser, MANAGER)
  await expect(again).toHaveURL(/\/training/)
  // Back to the usual page, for the other tests.
  await page.goto('/preferences')
  await page.locator('select[name="start_page"]').selectOption('')
  await page.getByRole('button', { name: 'Save start page' }).click()
  await expect(page.locator('.notice')).toContainText('The usual page of your role opens first.')
  await page.goto('/')
  await expect(page).toHaveURL(/\/overview/)
})
