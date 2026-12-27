import { expect, test, type Browser, type Page } from './support/test'

// The notification center. The database rule file 0026 holds the exact rules per kind.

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

test('an assigned lead reaches its new owner once, opens from the list, and leaves the unread list', async ({ browser }) => {
  test.setTimeout(60_000)
  const [supervisor, rep] = await Promise.all([signedIn(browser, 'romely.test@tuv-portal.local'), signedIn(browser, 'melis.test@tuv-portal.local')])
  const stamp = Date.now()
  await supervisor.goto('/leads?owner=unassigned')
  // Any unassigned lead serves. Without one, the supervisor records one.
  await supervisor.goto('/customers?new=1')
  await supervisor.getByLabel('Company name').fill(`Notice Sample ${stamp} Corp`)
  await supervisor.getByRole('button', { name: 'Create customer' }).click()
  await expect(supervisor.getByRole('heading', { level: 1, name: `Notice Sample ${stamp} Corp` })).toBeVisible()
  await supervisor.getByRole('link', { name: 'New inquiry' }).first().click()
  await supervisor.locator('select[name="channel"]').selectOption('webshop')
  const owner = supervisor.locator('select[name="owner_id"]')
  await owner.selectOption(await owner.locator('option').filter({ hasText: 'Melis' }).first().getAttribute('value'))
  await supervisor.locator('textarea[name="requirement_summary"]').fill(`Notice requirement ${stamp}`)
  await supervisor.getByRole('button', { name: 'Record inquiry' }).click()
  await expect(supervisor.getByText('Inquiry recorded in the pipeline.')).toBeVisible()

  await rep.goto('/my-work')
  const bell = rep.getByRole('link', { name: /^Notifications, \d+ unread$/ })
  await expect(bell).toBeVisible()
  await bell.click()
  const line = rep.getByRole('table', { name: 'Notifications' }).getByRole('row').filter({ hasText: `Notice Sample ${stamp} Corp` })
  await expect(line).toHaveCount(1)
  const link = line.getByRole('link', { name: /^INQ-\d+ is assigned to you$/ })
  const address = await link.getAttribute('href')

  // A colleague who follows the address reaches the own list, and the line stays unread for its owner.
  await supervisor.goto(address ?? '')
  await expect(supervisor.getByRole('heading', { level: 1, name: 'Notifications' })).toBeVisible()
  await rep.reload()
  await expect(line).toHaveCount(1)

  await link.click()
  await expect(rep).toHaveURL(/\/leads\/[0-9a-f-]{36}$/)
  await rep.goto('/notifications')
  await expect(rep.getByRole('heading', { level: 1, name: 'Notifications' })).toBeVisible()
  await expect(line).toHaveCount(0)
  await rep.goto('/notifications?tab=all')
  await expect(line.getByRole('cell', { name: 'Read', exact: true })).toBeVisible()
})

test('a person chooses what to receive, and an email stays held', async ({ browser }) => {
  const operations = await signedIn(browser, 'joane.test@tuv-portal.local')
  await operations.goto('/notifications?tab=settings')
  const row = operations.getByRole('table', { name: 'Notification choices' }).getByRole('row').filter({ hasText: 'Training changes' })
  await row.getByRole('checkbox').uncheck()
  await row.getByRole('combobox').selectOption('digest')
  await operations.getByRole('button', { name: 'Save choices' }).click()
  await expect(operations.getByText('Your choices are saved.')).toBeVisible()
  await operations.reload()
  await expect(row.getByRole('checkbox')).not.toBeChecked()
  await expect(row.getByRole('combobox')).toHaveValue('digest')
  await expect(operations.getByText('The portal has no mail sender, so nothing here goes out.')).toBeVisible()
  await operations.getByRole('button', { name: "Prepare today's digest" }).click()
  await expect(operations.getByRole('status').filter({ hasText: /digest/i }).first()).toBeVisible()
  await row.getByRole('checkbox').check()
  await row.getByRole('combobox').selectOption('off')
  await operations.getByRole('button', { name: 'Save choices' }).click()
  await expect(operations.getByText('Your choices are saved.')).toBeVisible()
})

test('the top bar fits the smallest phones, and the menu leads to the own settings', async ({ browser }) => {
  const page = await signedIn(browser, 'alan.test@tuv-portal.local')
  for (const width of [390, 360, 320]) {
    await page.setViewportSize({ width, height: 800 })
    const past = await page.getByRole('button', { name: 'Sign out' }).evaluate((button) => Math.ceil(button.getBoundingClientRect().right) - document.documentElement.clientWidth)
    expect(past, `the top bar ends ${past}px past a ${width}px screen`).toBeLessThanOrEqual(0)
  }
  await page.getByRole('banner').getByText('Menu', { exact: true }).click()
  await page.getByRole('navigation', { name: 'Mobile primary navigation' }).getByRole('link', { name: 'Your preferences' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Your preferences' })).toBeVisible()
})
