import { expect, test, type Browser, type Page } from './support/test'
import { chooseCustomer } from './support/customer'

// Wave 13E: scenarios the independent assessment left untested.

const PASSWORD = process.env.ACADEMY_DEV_PASSWORD ?? 'portaldev123'
const ADMIN = 'alanclifford.filart@tuv.com'
const OPS = 'alan.test@tuv-portal.local'
const REP = 'melis.test@tuv-portal.local'

async function signedIn(browser: Browser, email: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage()
  await page.goto('/login')
  await page.locator('input[name="email"]').fill(email)
  await page.locator('input[name="password"]').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
  return page
}

test('the role preview shows the menu each role gets after sign-in, and changes nothing', async ({ browser }) => {
  test.setTimeout(120_000)
  const admin = await signedIn(browser, ADMIN)
  const roles: [string, string, string][] = [
    ['operations', 'individual', OPS],
    ['sales', 'individual', REP],
    ['sales', 'supervisor', 'romely.test@tuv-portal.local'],
    ['manager', 'individual', 'pinky.test@tuv-portal.local'],
  ]
  for (const [role, scope, email] of roles) {
    await admin.goto(`/administration/role-preview?role=${role}&sales_scope=${scope}`)
    const preview = await admin.locator('.preview-navigation code').allTextContents()
    const person = await signedIn(browser, email)
    const links = person.getByRole('navigation', { name: 'Primary navigation' }).getByRole('link')
    const menu = await links.evaluateAll((items) => items.map((item) => item.getAttribute('href')))
    expect(preview, `${role} ${scope}`).toEqual(menu)
    await person.context().close()
  }
  // The administrator is still the administrator.
  await admin.goto('/administration')
  await expect(admin.getByRole('heading', { level: 1 })).toBeVisible()
  const rep = await signedIn(browser, REP)
  await rep.goto('/administration/role-preview?role=administrator')
  await expect(rep).not.toHaveURL(/role-preview/)
})

test('the same inquiry sent from two tabs of one person is recorded once', async ({ browser }) => {
  test.setTimeout(60_000)
  const stamp = Date.now()
  const first = await signedIn(browser, REP)
  await first.goto('/customers?new=1')
  await first.getByLabel('Company name').fill(`Two Tabs Customer ${stamp}`)
  await first.getByRole('button', { name: 'Create customer' }).click()
  await expect(first.getByRole('heading', { level: 1 })).toHaveText(`Two Tabs Customer ${stamp}`)
  const form = new URL(await first.getByRole('link', { name: 'New inquiry' }).first().getAttribute('href') ?? '', first.url()).href
  const second = await first.context().newPage()
  for (const tab of [first, second]) {
    await tab.goto(form)
    await tab.locator('select[name="channel"]').selectOption('webshop')
    await tab.locator('textarea[name="requirement_summary"]').fill(`Two tabs requirement ${stamp}`)
  }
  await first.getByRole('button', { name: 'Record inquiry' }).click()
  await expect(first.getByText('Inquiry recorded in the pipeline.')).toBeVisible()
  await second.getByRole('button', { name: 'Record inquiry' }).click()
  await expect(second.getByText(/Not recorded yet/)).toBeVisible()
  await expect(second.locator('textarea[name="requirement_summary"]')).toHaveValue(`Two tabs requirement ${stamp}`)
  await first.goto(`/leads?q=${encodeURIComponent(`Two tabs requirement ${stamp}`)}`)
  await expect(first.locator('main tbody tr').filter({ hasText: `Two Tabs Customer ${stamp}` })).toHaveCount(1)
})

test('damaged participant files are refused with the reason, and a cancelled person comes back', async ({ browser }) => {
  test.setTimeout(120_000)
  const stamp = Date.now()
  const ops = await signedIn(browser, OPS)
  await ops.goto('/training')
  const create = ops.locator('form', { hasText: 'Create draft session' })
  const pick = async (name: string, text: string) => {
    const select = create.locator(`select[name="${name}"]`)
    await select.selectOption(await select.locator('option').filter({ hasText: text }).first().getAttribute('value'))
  }
  // A day of its own for each run, far in the future.
  const day = new Date(Date.UTC(2171, 0, 5) + (Math.floor(stamp / 60_000) % 3000) * 7 * 86_400_000).toISOString().slice(0, 10)
  await pick('course_id', 'ISO-9001-IA ')
  await create.locator('select[name="learning_type"]').selectOption('virtual')
  await pick('venue_id', 'Microsoft Teams Classroom')
  await create.locator('input[name="capacity"]').fill('12')
  await create.locator('input[name="starts_at"]').fill(`${day}T08:30`)
  await create.locator('input[name="ends_at"]').fill(`${day}T16:30`)
  await create.getByRole('button', { name: 'Create draft session' }).click()
  await expect(ops.getByText('Session created as draft inventory.')).toBeVisible()
  const path = new URL(ops.url()).pathname

  await ops.goto(`${path}/import`)
  const customer = ops.locator('form.import-form select[name="customer_id"]')
  await customer.selectOption(await customer.locator('option').filter({ hasText: 'Harbor Foods' }).first().getAttribute('value'))
  const check = ops.getByRole('button', { name: 'Preview and validate' })
  const commit = ops.getByRole('button', { name: 'Import valid rows' })
  const offer = async (content: Buffer) => {
    await ops.locator('input[type="file"]').setInputFiles({ name: 'participants.csv', mimeType: 'text/csv', buffer: content })
    await expect(ops.locator('textarea[name="csv"]')).not.toHaveValue('')
    await check.click()
  }
  const name = `Peña ${stamp}`
  const row = `${name},pena.${stamp}@example.test`
  // The older Excel format writes ñ in a way the browser cannot read.
  await offer(Buffer.from(`full_name,email\r\n${row}`, 'latin1'))
  await expect(ops.getByText(/Some letters, such as ñ, were not readable/)).toBeVisible()
  await expect(commit).toHaveCount(0)
  // A comma in a name without quotes.
  await offer(Buffer.from(`full_name\r\nPeña, Ana`))
  await expect(ops.getByText(/more values than columns/)).toBeVisible()
  await expect(commit).toHaveCount(0)
  // The right file, with the name intact.
  await offer(Buffer.from(`﻿full_name;email\r\n${row.replace(',', ';')}`))
  await commit.click()
  await expect(ops.getByText('1 participants imported.')).toBeVisible()
  // The same file again: nobody is added twice.
  await offer(Buffer.from(`full_name,email\r\n${row}`))
  await expect(ops.getByText('Email is already on this session roster.')).toBeVisible()
  await expect(commit).toHaveCount(0)

  // Cancelled, then back on the roster through the same file.
  await ops.goto(`${path}?tab=participants`)
  const person = ops.getByRole('region', { name: 'Participant roster' }).getByRole('row').filter({ hasText: name })
  await person.locator('summary', { hasText: 'Cancel' }).click()
  await person.locator('form').filter({ has: ops.getByRole('button', { name: /Cancel/ }) }).locator('[name="reason"]').fill('Cancelled by the customer')
  await person.getByRole('button', { name: /Cancel/ }).click()
  await expect(person.locator('.workflow-status')).toHaveText(/cancelled/i)
  await ops.goto(`${path}/import`)
  await customer.selectOption(await customer.locator('option').filter({ hasText: 'Harbor Foods' }).first().getAttribute('value'))
  await offer(Buffer.from(`full_name,email\r\n${row}`))
  await commit.click()
  await expect(ops.getByText('1 participants imported.')).toBeVisible()
  await ops.goto(`${path}?tab=participants`)
  await expect(person).toHaveCount(2)
})

test('a rep signs in and records an inquiry with the keyboard alone', async ({ browser, browserName }) => {
  // Safari moves to links with Option and Tab unless the person changes a setting, so the plain Tab order differs there.
  test.skip(browserName === 'webkit', 'Tab skips links in WebKit by default')
  test.setTimeout(90_000)
  const stamp = Date.now()
  const page = await (await browser.newContext()).newPage()
  const tabTo = async (selector: string, limit = 80) => {
    for (let step = 0; step < limit; step += 1) {
      if (await page.evaluate((query) => Boolean(document.activeElement?.matches(query)), selector)) return
      await page.keyboard.press('Tab')
    }
    throw new Error(`The keyboard does not reach ${selector}`)
  }
  await page.goto('/login')
  await tabTo('input[name="email"]')
  await page.keyboard.type(REP)
  await tabTo('input[name="password"]')
  await page.keyboard.type(PASSWORD)
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()

  await page.goto('/sales')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  // The first stop leads past the menu.
  await page.keyboard.press('Tab')
  await expect(page.locator('.skip-link')).toBeFocused()
  await page.keyboard.press('Enter')
  await tabTo('a[href="/sales?new=1"]', 6)
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: 'New inquiry' })).toBeVisible()
  await tabTo('select[name="channel"]')
  await page.keyboard.type('Webshop')
  await expect(page.locator('select[name="channel"]')).toHaveValue('webshop')
  await tabTo('input[name="customer_lookup"]')
  await chooseCustomer(page, 'harborfoods-sample.test')
  await tabTo('textarea[name="requirement_summary"]')
  await page.keyboard.type(`Keyboard only requirement ${stamp}`)
  await tabTo('button[type="submit"]')
  // The focused control is visible, and the button is the right one.
  await expect(page.locator(':focus')).toHaveText('Record inquiry')
  expect(await page.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle)).not.toBe('none')
  await page.keyboard.press('Enter')
  const done = page.getByText('Inquiry recorded in the pipeline.')
  const again = page.locator('input[name="confirm_duplicate"]')
  await expect(done.or(again)).toBeVisible()
  if (await again.isVisible()) {
    await tabTo('input[name="confirm_duplicate"]')
    await page.keyboard.press('Space')
    await tabTo('button[type="submit"]')
    await page.keyboard.press('Enter')
  }
  await expect(done).toBeVisible()
})

test('a Sales list exports every row of the view on screen, and only for a role that reads it', async ({ browser, request }) => {
  const rep = await signedIn(browser, REP)
  for (const [path, kind, column] of [['/leads?owner=all&status=all', 'leads', 'Lead'], ['/sales?tab=quotations&status=all', 'quotations', 'Quotation'], ['/sales?tab=orders&status=all', 'orders', 'Order'], ['/customers?stage=all&q=sample', 'customers', 'Customer']]) {
    await rep.goto(path)
    const link = rep.getByRole('link', { name: /^Export \d+ rows?$/ })
    const total = Number((await link.innerText()).match(/\d+/)?.[0])
    const answer = await rep.request.get(await link.getAttribute('href') ?? '')
    expect(answer.headers()['content-disposition']).toContain(`${kind}.csv`)
    const text = await answer.text()
    expect(text.replace('\uFEFF', '').startsWith(`${column},`)).toBe(true)
    // Requirements hold line breaks inside quotes, so records are counted by their number at the line start.
    const lines = text.trim().split('\r\n').length - 1
    // Other tests write records at the same time. The file holds every row counted before it, and none beyond the count after it.
    await rep.reload()
    const after = Number((await link.innerText()).match(/\d+/)?.[0])
    expect(lines, kind).toBeGreaterThanOrEqual(Math.min(total, after))
    expect(lines, kind).toBeLessThanOrEqual(Math.max(total, after))
  }
  expect((await request.get('/api/exports/leads', { maxRedirects: 0 })).status()).not.toBe(200)
})
