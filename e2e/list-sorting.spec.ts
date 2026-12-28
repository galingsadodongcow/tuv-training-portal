import { expect, test, type Browser, type Page } from './support/test'

// Every list sorts by date and, where its records have one, by priority. Lists in pages keep the order in the address.
// Tables that are complete on the page sort at once and remember the order while the person moves around.

const PASSWORD = process.env.ACADEMY_DEV_PASSWORD ?? 'portaldev123'
const DESKTOP = { width: 1440, height: 900 }
const PHONE = { width: 390, height: 844 }

async function signedIn(browser: Browser, email: string, viewport = DESKTOP): Promise<Page> {
  const page = await (await browser.newContext({ viewport })).newPage()
  await page.goto('/login')
  await page.locator('input[name="email"]').fill(email)
  await page.locator('input[name="password"]').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
  return page
}

/** The record numbers in the order the list shows them. Other tests add leads meanwhile, so only their order counts. */
const leadNumbers = async (page: Page) => (await page.locator('main tbody tr').getByText(/^INQ-\d+$/).allInnerTexts()).map((text) => Number(text.replace('INQ-', '')))
const rising = (numbers: number[]) => numbers.length > 1 && numbers.every((number, index) => index === 0 || numbers[index - 1] < number)

for (const [device, viewport] of [['a desktop', DESKTOP], ['a phone', PHONE]] as const) {
  test(`the lead list goes from newest to oldest and back on ${device}`, async ({ browser }) => {
    const page = await signedIn(browser, 'romely.test@tuv-portal.local', viewport)
    await page.goto('/leads?owner=all&status=all')
    const sort = page.locator('main').getByLabel('Sort by')
    await expect(sort).toBeVisible()
    await expect(sort.locator('option:checked')).toHaveText('Newest first')
    await expect.poll(async () => rising((await leadNumbers(page)).reverse())).toBe(true)

    await sort.selectOption({ label: 'Oldest first' })
    await expect(page).toHaveURL(/sort=lead&dir=asc/)
    await expect.poll(async () => rising(await leadNumbers(page))).toBe(true)

    // The usual order leaves the address again, and the filters stay.
    await sort.selectOption({ label: 'Newest first' })
    await expect(page).not.toHaveURL(/sort=/)
    await expect(page).toHaveURL(/status=all/)
    await expect.poll(async () => rising((await leadNumbers(page)).reverse())).toBe(true)
  })
}

test('a heading sorts a list, says so to screen readers, and turns on the second click', async ({ browser }) => {
  const page = await signedIn(browser, 'romely.test@tuv-portal.local')
  await page.goto('/customers')
  const heading = page.getByRole('columnheader', { name: /^Orders/ })
  await expect(heading).not.toHaveAttribute('aria-sort', /./)
  await heading.getByRole('link').click()
  await expect(page).toHaveURL(/sort=orders&dir=desc/)
  await expect(heading).toHaveAttribute('aria-sort', 'descending')
  await heading.getByRole('link').click()
  await expect(page).toHaveURL(/sort=orders&dir=asc/)
  await expect(heading).toHaveAttribute('aria-sort', 'ascending')
})

test('findings start with the highest priority, and the table keeps the order a person chose', async ({ browser }) => {
  const page = await signedIn(browser, 'pinky.test@tuv-portal.local')
  await page.goto('/data-quality')
  const findings = page.getByRole('table').filter({ has: page.getByRole('columnheader', { name: /^Finding/ }) })
  const priorities = () => findings.locator('td[data-label="Priority"]').allInnerTexts()
  const inOrder = (list: string[], order: string[]) => list.length > 1 && list.every((value, index) => index === 0 || order.indexOf(list[index - 1].trim()) <= order.indexOf(value.trim()))
  const ORDER = ['High', 'Medium', 'Low']
  const sort = page.locator('main .table-sort-wide').getByLabel('Sort by').first()
  await expect(sort.locator('option:checked')).toHaveText('Highest priority first')
  await expect.poll(async () => inOrder(await priorities(), ORDER)).toBe(true)

  await sort.selectOption({ label: 'Lowest priority first' })
  await expect(findings.getByRole('columnheader', { name: /^Priority/ })).toHaveAttribute('aria-sort', 'ascending')
  await expect.poll(async () => inOrder((await priorities()).reverse(), ORDER)).toBe(true)
  await expect(page).not.toHaveURL(/sort=/)

  await page.getByRole('link', { name: /^Remediation register/ }).click()
  await expect(page).toHaveURL(/\/data-quality\/remediation/)
  await page.goBack()
  await expect(sort.locator('option:checked')).toHaveText('Lowest priority first')
})
