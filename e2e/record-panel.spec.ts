import { expect, test, type Browser, type Locator, type Page } from './support/test'
import { recordNewInquiry } from './support/inquiry'

// A record opens beside its list. The person reads it, makes the next step and stays in the list.

const PASSWORD = process.env.ACADEMY_DEV_PASSWORD ?? 'portaldev123'

async function signedIn(browser: Browser, email: string, viewport?: { width: number; height: number }): Promise<Page> {
  const page = await (await browser.newContext(viewport ? { viewport } : {})).newPage()
  await page.goto('/login')
  await page.locator('input[name="email"]').fill(email)
  await page.locator('input[name="password"]').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
  return page
}

const panel = (page: Page) => page.locator('.record-panel')
const saved = (page: Page, text: string | RegExp) => expect(page.getByRole('status').filter({ hasText: text })).toBeVisible()
/** Opens the record of a row with the square button at its start. */
async function show(page: Page, row: Locator, title: string) {
  await row.locator('a.square-button').click()
  await expect(panel(page).getByRole('heading', { level: 2, name: title })).toBeFocused()
}

/** A customer with a contact and one new lead, made by the signed-in sales person. */
async function newLead(rep: Page, stamp: number) {
  const company = `Panel ${stamp} Trading`
  await rep.goto('/customers?new=1')
  await rep.getByLabel('Company name').fill(company)
  await rep.getByRole('button', { name: 'Create customer' }).click()
  await expect(rep.getByRole('heading', { level: 1, name: company })).toBeVisible()
  const customer = new URL(rep.url()).pathname
  await rep.goto(`${customer}?tab=contacts&add=contact`)
  await rep.getByLabel('Full name').fill(`Panel Contact ${stamp}`)
  await rep.getByLabel('Email').fill(`contact${stamp}@panel-sample.test`)
  await rep.getByRole('button', { name: 'Save contact' }).click()
  await expect(rep.getByText('Contact added.')).toBeVisible()
  await rep.getByRole('link', { name: 'New inquiry' }).first().click()
  await rep.locator('select[name="channel"]').selectOption('webshop')
  const contact = rep.locator('select[name="contact_id"]')
  await contact.selectOption(await contact.locator('option').filter({ hasText: `Panel Contact ${stamp}` }).first().getAttribute('value'))
  await rep.locator('textarea[name="requirement_summary"]').fill(`Panel requirement ${stamp}`)
  await recordNewInquiry(rep)
  return { company, customer }
}

test('a lead becomes a completed order from the panel, and each list keeps its place', async ({ browser }) => {
  test.setTimeout(180_000)
  const [rep, manager, operations] = await Promise.all([
    signedIn(browser, 'melis.test@tuv-portal.local'),
    signedIn(browser, 'pinky.test@tuv-portal.local'),
    signedIn(browser, 'alan.test@tuv-portal.local'),
  ])
  const stamp = Date.now()
  const { company } = await newLead(rep, stamp)
  const search = `q=${encodeURIComponent(company)}`

  // The lead: qualified and given a follow-up without leaving the list or its search.
  await rep.goto(`/leads?${search}`)
  const lead = rep.getByRole('row').filter({ hasText: company })
  await show(rep, lead, company)
  await expect(rep).toHaveURL(/\/leads\?q=.*&open=lead:[0-9a-f-]{36}$/)
  await panel(rep).getByRole('button', { name: 'Qualify' }).click()
  await saved(rep, 'Inquiry qualified and ready for quotation.')
  await expect(rep).toHaveURL(/\/leads\?q=.*&open=lead(:|%3A)/)
  await expect(panel(rep).getByRole('button', { name: 'Create quote' })).toBeVisible()
  await expect(lead).toContainText('qualified')
  await panel(rep).getByText('Next action and follow-up date').click()
  await panel(rep).getByLabel('Next action').fill('Call about the course date')
  await panel(rep).getByLabel('Follow-up date').fill('2031-02-03')
  await panel(rep).getByRole('button', { name: 'Save follow-up' }).click()
  await expect(panel(rep).getByText('Feb 3, 2031 · Call about the course date')).toBeVisible()

  // The quotation needs its lines on the full page.
  await panel(rep).getByRole('button', { name: 'Create quote' }).click()
  await expect(rep).toHaveURL(/\/sales\/quotes\/[0-9a-f-]{36}/)
  const line = rep.locator('form', { hasText: 'Add line' })
  const course = line.locator('select[name="course_id"]')
  await course.selectOption(await course.locator('option').filter({ hasText: 'ISO-9001-IA ' }).first().getAttribute('value'))
  await line.locator('select[name="learning_type"]').selectOption('virtual')
  await line.locator('input[name="participant_count"]').fill('8')
  await line.locator('input[name="unit_price"]').fill('12500')
  await line.getByRole('button', { name: 'Add line' }).click()
  await expect(rep.getByText('Quotation line added.')).toBeVisible()
  await rep.locator('input[name="discount_percent"]').fill('12.5')
  await rep.getByRole('button', { name: 'Save discount' }).click()
  await expect(rep.getByText('A Manager decides this price')).toBeVisible()

  // The Manager reads the figures and approves from the list of approvals.
  await manager.goto('/approvals?kind=discount')
  await show(manager, manager.getByRole('row').filter({ hasText: company }), company)
  await expect(panel(manager).locator('.record-facts')).toContainText('12.5%, −₱12,500.00')
  await expect(panel(manager).locator('.record-total')).toContainText('87,500')
  await panel(manager).getByRole('button', { name: 'Approve and issue' }).click()
  await saved(manager, 'Price approved and quotation issued.')
  await expect(manager).toHaveURL(/\/approvals\?/)
  await expect(manager.getByRole('table').getByText(company)).toHaveCount(0)

  // Acceptance and the order.
  await rep.goto(`/sales?tab=quotations&${search}`)
  await show(rep, rep.getByRole('row').filter({ hasText: company }), company)
  await panel(rep).getByRole('button', { name: 'Record customer acceptance' }).click()
  await expect(panel(rep).getByRole('button', { name: 'Create order' })).toBeVisible()
  // The list is scrolled. The new page starts at its top all the same.
  const size = rep.viewportSize()!
  await rep.setViewportSize({ width: 1280, height: 420 })
  await rep.evaluate(() => window.scrollTo({ top: 160, behavior: 'instant' }))
  expect(await rep.evaluate(() => window.scrollY)).toBeGreaterThan(40)
  await panel(rep).getByRole('button', { name: 'Create order' }).click()
  await expect(rep).toHaveURL(/\/sales\/orders\/[0-9a-f-]{36}/)
  await expect(rep.getByRole('heading', { level: 1 })).toBeInViewport()
  await expect.poll(() => rep.evaluate(() => Math.round(window.scrollY))).toBe(0)
  await rep.setViewportSize(size)

  // The SAP number, from the customer list.
  await rep.goto(`/customers?${search}`)
  await show(rep, rep.getByRole('row').filter({ hasText: company }), company)
  await panel(rep).getByLabel(/SAP customer number/).fill(String(stamp).slice(-8))
  await panel(rep).getByRole('button', { name: 'Save SAP number' }).click()
  await saved(rep, 'SAP customer number saved.')
  await expect(panel(rep).locator('.record-number')).toHaveText(`SAP ${String(stamp).slice(-8)}`)
  await expect(rep.getByRole('row').filter({ hasText: company })).toContainText(String(stamp).slice(-8))

  // From the customer to the order inside the panel, then to the full page for the preparation.
  await panel(rep).getByRole('link', { name: /^ORD-/ }).click()
  await expect(panel(rep).getByText('Still missing: start date, delivery notes.')).toBeVisible()
  await panel(rep).getByRole('link', { name: 'Prepare the order' }).click()
  await rep.locator('input[name="requested_start_date"]').fill('2031-03-03')
  await rep.locator('textarea[name="delivery_notes"]').fill('Panel test: online delivery for eight people.')
  await rep.getByRole('button', { name: 'Save preparation' }).click()
  await expect(rep.getByText('Order preparation details saved.')).toBeVisible()
  await rep.getByRole('button', { name: 'Send to Operations' }).click()
  await expect(rep.getByText('Order sent to Operations.')).toBeVisible()

  // Operations returns it with a reason, Sales sends it again, Operations accepts and completes it.
  await operations.goto('/order-queue')
  const waiting = operations.getByRole('row').filter({ hasText: company })
  await show(operations, waiting, company)
  await panel(operations).getByText('Return for correction').click()
  await panel(operations).getByLabel('Correction required').fill('The start date is on a Monday holiday.')
  await panel(operations).getByRole('button', { name: 'Return to Sales' }).click()
  await saved(operations, /returned/i)
  await expect(waiting).toHaveCount(0)
  await rep.reload()
  await rep.getByRole('button', { name: 'Send to Operations' }).click()
  await expect(rep.getByText('Order sent to Operations.')).toBeVisible()
  await operations.goto('/order-queue')
  await show(operations, waiting, company)
  await panel(operations).getByRole('button', { name: 'Accept handoff' }).click()
  await saved(operations, 'Handoff accepted. Operations now owns delivery.')
  await panel(operations).getByRole('button', { name: 'Start fulfillment' }).click()
  await expect(panel(operations).getByRole('button', { name: 'Complete order' })).toBeVisible()
  await panel(operations).getByRole('button', { name: 'Complete order' }).click()
  await expect(panel(operations).locator('.record-badges')).toHaveText('completed')
  await expect(operations).toHaveURL(/\/order-queue\?/)
})

test('the panel follows the keyboard, the Back button and the list', async ({ browser }) => {
  const rep = await signedIn(browser, 'melis.test@tuv-portal.local')
  await rep.goto('/customers')
  const rows = rep.locator('tr[data-open]')
  await expect(rows.nth(1)).toBeVisible()
  const names = await rows.evaluateAll((all) => all.slice(0, 2).map((row) => row.querySelector('a.code, a.table-link')?.textContent ?? ''))

  // A press on the row itself opens it. Escape closes it and gives the focus back.
  await rows.first().locator('td').last().click({ position: { x: 4, y: 4 } })
  await expect(panel(rep).getByRole('heading', { level: 2, name: names[0], exact: true })).toBeFocused()
  await expect(rows.first()).toHaveAttribute('data-current', 'true')
  await rep.keyboard.press('Escape')
  await expect(panel(rep)).toHaveCount(0)
  await expect(rows.first().locator('a.square-button')).toBeFocused()
  await expect(rep).toHaveURL(/\/customers$/)

  // Next and previous go through the list. Back closes the panel and stays in the list.
  await expect(rows.first().getByRole('button', { name: /beside the list/ })).toHaveAttribute('aria-expanded', 'false')
  await rep.keyboard.press('Space')
  await expect(rows.first().getByRole('button', { name: /beside the list/ })).toHaveAttribute('aria-expanded', 'true')
  await panel(rep).getByRole('button', { name: 'Next record in the list' }).click()
  await expect(panel(rep).getByRole('heading', { level: 2, name: names[1], exact: true })).toBeVisible()
  await panel(rep).getByRole('button', { name: 'Previous record in the list' }).click()
  await expect(panel(rep).getByRole('heading', { level: 2, name: names[0], exact: true })).toBeVisible()
  await expect(panel(rep).getByRole('button', { name: 'Previous record in the list' })).toHaveAttribute('aria-disabled', 'true')
  await rep.goBack()
  await expect(panel(rep)).toHaveCount(0)
  await expect(rows.first().locator('a.square-button')).toBeFocused()
  await expect(rep).toHaveURL(/\/customers$/)

  // The address shows the same record after a reload.
  await rows.first().locator('a.square-button').click()
  await expect(panel(rep).getByRole('heading', { level: 2, name: names[0], exact: true })).toBeFocused()
  await rep.reload()
  await expect(panel(rep).getByRole('heading', { level: 2, name: names[0], exact: true })).toBeVisible()
  // A record this person does not read, or a wrong address, says so.
  await rep.goto('/customers?open=customer:00000000-0000-4000-8000-000000000000')
  await expect(panel(rep).getByRole('heading', { name: 'Not available' })).toBeVisible()
  await rep.goto('/customers?open=customer:nonsense')
  await expect(rows.first()).toBeVisible()
  await expect(panel(rep)).toHaveCount(0)
})

test('a save keeps the place in the list, and nothing typed is lost', async ({ browser }) => {
  const rep = await signedIn(browser, 'melis.test@tuv-portal.local')
  const { company } = await newLead(rep, Date.now())
  // Low windows make the list scroll.
  await rep.setViewportSize({ width: 1280, height: 420 })
  await rep.goto(`/leads?q=${encodeURIComponent(company)}`)
  await show(rep, rep.getByRole('row').filter({ hasText: company }), company)
  await panel(rep).getByText('Next action and follow-up date').click()
  const words = panel(rep).getByLabel('Next action')
  await words.fill('Words that nobody saved')

  // Closed with entries: the record offers them again, in the open.
  await rep.keyboard.press('Escape')
  await expect(panel(rep)).toHaveCount(0)
  await rep.getByRole('row').filter({ hasText: company }).locator('a.square-button').click()
  await panel(rep).getByRole('button', { name: 'Put them back' }).click()
  await expect(words).toHaveValue('Words that nobody saved')

  // No answer from the server: the form and the words stay.
  await rep.route('**/leads**', (route) => route.request().method() === 'POST' ? route.abort() : route.continue())
  await panel(rep).getByRole('button', { name: 'Save follow-up' }).click()
  await expect(panel(rep).getByText('Not saved. The server did not answer.')).toBeVisible()
  await expect(words).toHaveValue('Words that nobody saved')
  await rep.unroute('**/leads**')

  // While a save runs the record stays, so its answer is seen. Then it goes with the record.
  await rep.route('**/leads**', async (route) => {
    if (route.request().method() === 'POST') await new Promise((done) => { setTimeout(done, 1500) })
    await route.continue()
  })
  await rep.evaluate(() => window.scrollTo({ top: 160, behavior: 'instant' }))
  const place = await rep.evaluate(() => window.scrollY)
  expect(place).toBeGreaterThan(40)
  await panel(rep).getByRole('button', { name: 'Save follow-up' }).click()
  await expect(panel(rep).getByRole('button', { name: 'Close record panel' })).toHaveAttribute('aria-disabled', 'true')
  await rep.keyboard.press('Escape')
  await expect(panel(rep).getByRole('status').filter({ hasText: 'Follow-up saved.' })).toBeVisible()
  await expect(panel(rep).locator('.record-facts')).toContainText('Words that nobody saved')
  await expect.poll(() => rep.evaluate(() => Math.round(window.scrollY))).toBe(place)
  await expect(panel(rep).getByRole('button', { name: 'Close record panel' })).toHaveAttribute('aria-disabled', 'false')
  await rep.keyboard.press('Escape')
  await expect(panel(rep)).toHaveCount(0)
  await expect(rep.getByText('Follow-up saved.')).toHaveCount(0)
})

test('Back goes to the record before a link, and leaves the list in one step', async ({ browser }) => {
  const rep = await signedIn(browser, 'melis.test@tuv-portal.local')
  const { company } = await newLead(rep, Date.now())

  // A message that was closed stays closed, also after a record and the way back.
  const message = rep.getByText('Inquiry recorded in the pipeline.')
  await expect(message).toBeVisible()
  await rep.getByRole('button', { name: 'Dismiss message' }).click()
  await expect(message).toHaveCount(0)
  await rep.locator('tr[data-open] a.square-button').first().click()
  await expect(panel(rep).locator('dl')).toBeVisible()
  await rep.goBack()
  await expect(panel(rep)).toHaveCount(0)
  await expect(message).toHaveCount(0)

  await rep.goto('/my-work')
  await rep.getByRole('navigation', { name: 'Primary navigation' }).getByRole('link', { name: 'Customers' }).click()
  await expect(rep.getByRole('heading', { level: 1 })).toHaveText('Customer directory')
  // The menu is wide while the pointer is over it.
  await rep.mouse.move(700, 300)
  // The words are still on their way when the record opens. Both stay.
  await rep.getByRole('searchbox', { name: 'Search' }).fill(company)
  await expect(rep.locator('tr[data-open]')).toHaveCount(1)
  await show(rep, rep.locator('tr[data-open]').first(), company)
  await panel(rep).getByRole('link', { name: /^INQ-/ }).click()
  await expect(panel(rep).locator('.record-number')).toHaveText(/^INQ-/)
  await expect(rep).toHaveURL(/open=lead:/)
  await rep.goBack()
  await expect(rep).toHaveURL(/open=customer:/)
  await expect(panel(rep)).toHaveCount(1)
  await rep.keyboard.press('Escape')
  await expect(panel(rep)).toHaveCount(0)
  await expect(rep.locator('tr[data-open] a.square-button')).toBeFocused()

  await rep.goto('/my-work')
  await rep.getByRole('navigation', { name: 'Primary navigation' }).getByRole('link', { name: 'Customers' }).click()
  await rep.mouse.move(700, 300)
  const rows = rep.locator('tr[data-open]')
  for (const row of [0, 1]) {
    await rows.nth(row).locator('a.square-button').click()
    await expect(panel(rep).locator('dl')).toBeVisible()
    await rep.keyboard.press('Escape')
    await expect(panel(rep)).toHaveCount(0)
  }
  await rep.goBack()
  await expect(rep).toHaveURL(/\/my-work/)
})

test('a narrow window switches the list under the panel off', async ({ browser }) => {
  const rep = await signedIn(browser, 'melis.test@tuv-portal.local', { width: 1024, height: 768 })
  await rep.goto('/customers')
  const rows = rep.locator('tr[data-open]')
  await rows.first().locator('a.square-button').click()
  await expect(panel(rep).locator('dl')).toBeVisible()
  await expect(rep.locator('#main-content')).toHaveAttribute('inert', '')
  // A press on a row under the panel opens that row. A press beside the rows closes the panel.
  const second = await rows.nth(1).boundingBox()
  await rep.mouse.click(second!.x + 6, second!.y + 6)
  await expect(rows.nth(1)).toHaveAttribute('data-current', 'true')
  const heading = await rep.locator('.page-heading').boundingBox()
  await rep.mouse.click(heading!.x + 4, heading!.y + heading!.height - 2)
  await expect(panel(rep)).toHaveCount(0)
  await expect(rep.locator('#main-content')).not.toHaveAttribute('inert', '')
})

test('typed words in the panel are asked about before they are lost, and fit a phone', async ({ browser }) => {
  const rep = await signedIn(browser, 'melis.test@tuv-portal.local', { width: 390, height: 844 })
  const stamp = Date.now()
  const { company } = await newLead(rep, stamp)
  await rep.goto(`/leads?q=${encodeURIComponent(company)}`)
  await show(rep, rep.getByRole('row').filter({ hasText: company }), company)
  expect(await rep.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
  const box = await panel(rep).boundingBox()
  expect(box?.width).toBe(390)
  await panel(rep).getByText('Next action and follow-up date').click()
  await panel(rep).getByLabel('Next action').fill('Words that nobody saved')
  await panel(rep).getByRole('link', { name: 'Open full page' }).click()
  await expect(rep.getByRole('dialog')).toBeVisible()
})
