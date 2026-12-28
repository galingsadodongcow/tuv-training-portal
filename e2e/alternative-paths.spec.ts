import { expect, test, type Browser, type Page } from './support/test'

// The paths beside the main journey: a rejected discount, missing master data, an order returned by Operations,
// a cancelled order, a full session with a waitlist, a transfer, and a cancelled session.

const PASSWORD = process.env.ACADEMY_DEV_PASSWORD ?? 'portaldev123'

// A fresh day for each run, far in the future, so repeat runs never share a trainer day.
const slot = Math.floor(Date.now() / 60_000) % 3000
function day(offset: number): string {
  const date = new Date(Date.UTC(2051, 0, 2 + slot * 2 + offset))
  return date.toISOString().slice(0, 10)
}

async function signedIn(browser: Browser, email: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage()
  await page.goto('/login')
  await page.locator('input[name="email"]').fill(email)
  await page.locator('input[name="password"]').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
  return page
}

async function choose(page: Page, form: string, name: string, label: string) {
  const select = page.locator('form', { hasText: form }).locator(`select[name="${name}"]`)
  await select.selectOption(await select.locator('option').filter({ hasText: label }).first().getAttribute('value'))
}

/** Creates an online session with the given seats and returns its number and path. */
async function createSession(page: Page, date: string, seats: number): Promise<{ number: string; path: string }> {
  await page.goto('/training')
  const form = page.locator('form', { hasText: 'Create draft session' })
  await choose(page, 'Create draft session', 'course_id', 'ISO-9001-IA ')
  await form.locator('select[name="learning_type"]').selectOption('virtual')
  await choose(page, 'Create draft session', 'venue_id', 'Microsoft Teams Classroom')
  await form.locator('input[name="capacity"]').fill(String(seats))
  await form.locator('input[name="minimum_participants"]').fill('1')
  await form.locator('input[name="starts_at"]').fill(`${date}T08:30`)
  await form.locator('input[name="ends_at"]').fill(`${date}T16:30`)
  await form.getByRole('button', { name: 'Create draft session' }).click()
  await expect(page.getByText('Session created as draft inventory.')).toBeVisible()
  const number = (await page.locator('body').innerText()).match(/SES-\d{5}/)?.[0]
  expect(number).toBeTruthy()
  return { number: number!, path: new URL(page.url()).pathname }
}

async function addParticipant(page: Page, name: string) {
  const form = page.locator('form', { hasText: 'Add to roster' })
  await choose(page, 'Add to roster', 'customer_id', 'Harbor Foods')
  await form.locator('input[name="full_name"]').fill(name)
  await form.getByRole('button', { name: 'Add to roster' }).click()
  await expect(page.getByRole('row').filter({ hasText: name })).toBeVisible()
}

test('a rejected discount stops the quotation, and a returned order goes back to Sales with its reason', async ({ browser }) => {
  test.setTimeout(180_000)
  const [rep, manager, operations] = await Promise.all([
    signedIn(browser, 'melis.test@tuv-portal.local'),
    signedIn(browser, 'pinky.test@tuv-portal.local'),
    signedIn(browser, 'alan.test@tuv-portal.local'),
  ])
  const stamp = Date.now()
  const requirement = `Alternative path ${stamp}`

  // A new customer with one contact and no SAP number yet.
  const company = `Alternative ${stamp} Trading`
  await rep.goto('/customers?new=1')
  await rep.getByLabel('Company name').fill(company)
  await rep.getByRole('button', { name: 'Create customer' }).click()
  await expect(rep.getByRole('heading', { level: 1, name: company })).toBeVisible()
  const customerPath = new URL(rep.url()).pathname
  await rep.goto(`${customerPath}?tab=contacts&add=contact`)
  await rep.getByLabel('Full name').fill(`Alternative Contact ${stamp}`)
  await rep.getByLabel('Email').fill(`contact${stamp}@alternative-sample.test`)
  await rep.getByRole('button', { name: 'Save contact' }).click()
  await expect(rep.getByText('Contact added.')).toBeVisible()
  await rep.getByRole('link', { name: 'New inquiry' }).first().click()
  await expect(rep.locator('input[name="customer_lookup"]')).toHaveValue(new RegExp(`^${company}`))
  await rep.locator('select[name="channel"]').selectOption('webshop')
  await rep.locator('select[name="contact_id"]').selectOption({ index: 1 })
  await rep.locator('textarea[name="requirement_summary"]').fill(requirement)
  await rep.getByRole('button', { name: 'Record inquiry' }).click()
  await expect(rep.getByText('Inquiry recorded in the pipeline.')).toBeVisible()
  const lead = rep.getByRole('region', { name: 'Pipeline' }).getByRole('row').filter({ hasText: requirement })
  await lead.getByRole('button', { name: 'Qualify' }).click()
  await expect(rep.getByText('Inquiry qualified and ready for quotation.')).toBeVisible()
  await lead.getByRole('button', { name: 'Create quote' }).click()
  await expect(rep).toHaveURL(/\/sales\/quotes\/[0-9a-f-]{36}/)
  const quotePath = new URL(rep.url()).pathname

  const line = rep.locator('form', { hasText: 'Add line' })
  const course = line.locator('select[name="course_id"]')
  await course.selectOption(await course.locator('option').filter({ hasText: 'ISO-9001-IA ' }).first().getAttribute('value'))
  await line.locator('select[name="learning_type"]').selectOption('virtual')
  await line.locator('input[name="participant_count"]').fill('6')
  await line.locator('input[name="unit_price"]').fill('12500')
  await line.getByRole('button', { name: 'Add line' }).click()
  await expect(rep.getByText('Quotation line added.')).toBeVisible()
  await rep.locator('input[name="discount_percent"]').fill('15')
  await rep.getByRole('button', { name: 'Save discount' }).click()
  await expect(rep.getByText('A Manager decides this price')).toBeVisible()

  // The manager rejects, with a reason. The rep sees the rejection and what to do next, and no acceptance is offered.
  const reason = `Margin too thin ${stamp}`
  await manager.goto(quotePath)
  await manager.locator('form', { hasText: 'Reject price' }).locator('textarea[name="reason"]').fill(reason)
  await manager.getByRole('button', { name: 'Reject price' }).click()
  await expect(manager.locator('.notice')).toContainText('Price rejected.')
  await rep.goto(quotePath)
  await expect(rep.getByRole('main')).toContainText('Raise the net price to within 10% of the list price, then submit again.')
  // The rep reads the manager's reason, who decided and what was asked.
  const decision = rep.getByRole('note', { name: 'Discount decision' })
  await expect(decision).toContainText(reason)
  await expect(decision).toContainText('Pinky')
  await expect(decision).toContainText('15% below list was asked')
  await expect(decision).toContainText('submit the quotation again')
  await expect(rep.getByRole('button', { name: 'Record customer acceptance' })).toHaveCount(0)

  // The rep lowers the discount to the level Sales may give, and the quotation moves on.
  await rep.locator('input[name="discount_percent"]').fill('5')
  await rep.getByRole('button', { name: 'Save discount' }).click()
  await expect(rep.getByRole('main')).toContainText('Discount (5%)')
  await rep.getByRole('button', { name: 'Submit quotation' }).click()
  await expect(rep.getByText('Quotation submitted.')).toBeVisible()
  await rep.getByRole('button', { name: 'Record customer acceptance' }).click()
  await rep.getByRole('button', { name: 'Create order' }).click()
  await expect(rep).toHaveURL(/\/sales\/orders\/[0-9a-f-]{36}/)
  const orderPath = new URL(rep.url()).pathname

  await rep.locator('input[name="requested_start_date"]').fill('2031-05-05')
  const owner = rep.locator('select[name="operations_target_id"]')
  await owner.selectOption(await owner.locator('option').filter({ hasText: 'Operations' }).first().getAttribute('value'))
  await rep.locator('textarea[name="delivery_notes"]').fill('Alternative path test: six people online.')
  await rep.getByRole('button', { name: 'Save preparation' }).click()
  await expect(rep.getByText('Order preparation details saved.')).toBeVisible()
  // Missing master data: without an SAP customer number the order does not go to Operations.
  await rep.getByRole('button', { name: 'Send to Operations' }).click()
  await expect(rep.getByRole('alert').filter({ hasText: 'Record the SAP customer number before sending this order to Operations' })).toBeVisible()
  await rep.goto(`${customerPath}?edit=sap`)
  await rep.locator('input[name="sap_customer_number"]').fill(String(stamp).slice(-8))
  await rep.getByRole('button', { name: 'Save SAP number' }).click()
  await expect(rep.getByText('SAP customer number saved.')).toBeVisible()
  await rep.goto(orderPath)
  await rep.getByRole('button', { name: 'Send to Operations' }).click()
  await expect(rep.getByText('Order sent to Operations.')).toBeVisible()

  // Operations returns the order. A return without a reason is not sent.
  const returnReason = `Start date clashes ${stamp}`
  await operations.goto(orderPath)
  const returnForm = operations.locator('form', { hasText: 'Return to Sales' })
  await operations.getByRole('button', { name: 'Return to Sales' }).click()
  await expect(operations.getByText('Order returned to Sales for correction.')).toHaveCount(0)
  await returnForm.locator('textarea[name="reason"]').fill(returnReason)
  await operations.getByRole('button', { name: 'Return to Sales' }).click()
  // Since Wave 13B Operations keeps sight of an order it returned, so the result shows on the order.
  await expect(operations.getByText('Order returned to Sales for correction.')).toBeVisible()
  await expect(operations).toHaveURL(new RegExp(`${orderPath}\\?`))
  await operations.goto('/order-queue?view=returned')
  await expect(operations.getByRole('row').filter({ hasText: company })).toContainText(returnReason)

  // Sales reads the reason, corrects and sends again. Operations accepts.
  await rep.goto(orderPath)
  await expect(rep.getByRole('main')).toContainText(returnReason)
  await rep.locator('input[name="requested_start_date"]').fill('2031-06-09')
  await rep.getByRole('button', { name: 'Save preparation' }).click()
  await expect(rep.getByText('Order preparation details saved.')).toBeVisible()
  await rep.getByRole('button', { name: 'Send to Operations' }).click()
  await expect(rep.getByText('Order sent to Operations.')).toBeVisible()
  await operations.goto(orderPath)
  await operations.getByRole('button', { name: 'Accept handoff' }).click()
  await expect(operations.getByText('Handoff accepted. Operations now owns delivery.')).toBeVisible()

  // The order is cancelled with a reason, and no further step is offered.
  await operations.locator('summary', { hasText: 'Cancel order' }).click()
  await operations.locator('form', { hasText: 'Cancel and release seats' }).locator('textarea[name="reason"]').fill(`Customer withdrew ${stamp}`)
  await operations.getByRole('button', { name: 'Cancel and release seats' }).click()
  await expect(operations.getByText('Order cancelled and its public-session reservations released.')).toBeVisible()
  await expect(operations.getByRole('button', { name: 'Start fulfillment' })).toHaveCount(0)
  await expect(operations.getByRole('button', { name: 'Cancel and release seats' })).toHaveCount(0)
})

test('a full session waitlists the next person, a transfer frees the seat, and a cancelled session closes', async ({ browser }) => {
  test.setTimeout(180_000)
  const operations = await signedIn(browser, 'alan.test@tuv-portal.local')
  const stamp = Date.now()
  const full = await createSession(operations, day(0), 1)
  const other = await createSession(operations, day(1), 5)
  const first = `Seat Holder ${stamp}`
  const second = `Waiting Person ${stamp}`

  // One seat: the first person takes it, the second waits.
  await operations.goto(`${full.path}?tab=participants`)
  await addParticipant(operations, first)
  await addParticipant(operations, second)
  const firstRow = operations.getByRole('row').filter({ hasText: first })
  const secondRow = operations.getByRole('row').filter({ hasText: second })
  await expect(firstRow.locator('.workflow-status')).toHaveText(/registered/i)
  await expect(secondRow.locator('.workflow-status')).toHaveText(/waitlisted/i)

  // The first person moves to the other session. The waiting person gets the seat.
  await firstRow.locator('summary', { hasText: 'Transfer' }).click()
  const target = firstRow.locator('select[name="target_session_id"]')
  await target.selectOption(await target.locator('option').filter({ hasText: other.number }).first().getAttribute('value'))
  await firstRow.getByRole('button', { name: 'Transfer' }).click()
  await expect(operations.getByText('Participant transferred.')).toBeVisible()
  await expect(firstRow.locator('.workflow-status')).toHaveText(/transferred/i)
  await expect(secondRow.locator('.workflow-status')).not.toHaveText(/waitlisted/i)
  await operations.goto(`${other.path}?tab=participants`)
  await expect(operations.getByRole('row').filter({ hasText: first })).toBeVisible()

  // W13-001: the participant import page opens, checks a file and adds the rows.
  const imported = `Imported Person ${stamp}`
  // React shows streamed content on the next animation frame. WebKit sometimes paints none while scripts are held back,
  // so this page takes its frames from a timer. The test is about the pasted text, not about painting.
  await operations.addInitScript(() => {
    if (location.pathname.endsWith('/import')) window.requestAnimationFrame = (callback) => window.setTimeout(() => callback(performance.now()), 16)
  })
  // The scripts are held back first, as on a slow connection. Text pasted before they run must still count.
  let release = () => {}
  const held = new Promise<void>((resolve) => { release = resolve })
  await operations.route('**/*', async (route) => {
    if (route.request().resourceType() === 'script') await held
    await route.continue()
  })
  await operations.goto(`${other.path}/import`, { waitUntil: 'commit' })
  await expect(operations.getByRole('heading', { name: 'Import participants' })).toBeVisible()
  await operations.locator('textarea[name="csv"]').fill(`full_name,email\n${imported},imported.${stamp}@example.test\n,missing.name@example.test`)
  await expect(operations.getByRole('button', { name: 'Preview and validate' })).toBeDisabled()
  release()
  await expect(operations.getByRole('button', { name: 'Preview and validate' })).toBeEnabled()
  await operations.unroute('**/*')
  await operations.getByRole('button', { name: 'Preview and validate' }).click()
  // A row without a name stops the import. Nothing is added.
  await expect(operations.getByRole('row').filter({ hasText: 'Missing' })).toBeVisible()
  await expect(operations.getByRole('button', { name: 'Import valid rows' })).toHaveCount(0)
  // A clean file without a customer stops at the preview, with the reason.
  await operations.locator('textarea[name="csv"]').fill(`full_name,email\n${imported},imported.${stamp}@example.test`)
  await operations.getByRole('button', { name: 'Preview and validate' }).click()
  await expect(operations.getByText('Choose the customer or a seat allocation for these participants.')).toBeVisible()
  await expect(operations.getByRole('button', { name: 'Import valid rows' })).toHaveCount(0)
  const importCustomer = operations.locator('form.import-form select[name="customer_id"]')
  await importCustomer.selectOption(await importCustomer.locator('option').filter({ hasText: 'Harbor Foods' }).first().getAttribute('value'))
  await operations.getByRole('button', { name: 'Preview and validate' }).click()
  await operations.getByRole('button', { name: 'Import valid rows' }).click()
  await expect(operations.getByText('1 participants imported.')).toBeVisible()
  await operations.goto(`${other.path}?tab=participants`)
  await expect(operations.getByRole('row').filter({ hasText: imported })).toBeVisible()

  // A cancellation needs a reason. After it the session takes no new participant.
  await operations.goto(`${full.path}?tab=plan`)
  await operations.locator('summary', { hasText: 'Cancel session' }).click()
  const cancel = operations.locator('form', { hasText: 'Cancel session' }).last()
  await cancel.getByRole('button', { name: 'Cancel session' }).click()
  await expect(operations.getByText('Session cancelled with an audit reason.')).toHaveCount(0)
  await cancel.locator('textarea[name="reason"]').fill(`Trainer unavailable ${stamp}`)
  await cancel.getByRole('button', { name: 'Cancel session' }).click()
  await expect(operations.getByText('Session cancelled with an audit reason.')).toBeVisible()
  await operations.goto(`${full.path}?tab=participants`)
  await expect(operations.getByRole('button', { name: 'Add to roster' })).toHaveCount(0)

  // W13-003: the cancellation releases the person who held the seat. The record stays, with one open follow-up.
  await expect(operations.getByRole('region', { name: 'Participant roster' }).getByRole('row').filter({ hasText: second }).locator('.workflow-status')).toHaveText(/cancelled/i)
  const released = operations.getByTestId('cancellation-followups')
  await expect(released).toContainText('No order was cancelled and no refund was made.')
  const releasedRow = released.getByRole('row').filter({ hasText: second })
  await expect(releasedRow).toContainText('Follow-up open')
  await expect(releasedRow).toContainText('Was registered')
  // The follow-up needs a note, then closes.
  await releasedRow.locator('select[name="outcome"]').selectOption('customer_declined')
  await releasedRow.locator('input[name="note"]').fill(`Customer waits for the next date ${stamp}`)
  await releasedRow.getByRole('button', { name: 'Close follow-up' }).click()
  await expect(operations.getByText('Follow-up closed and recorded in the audit trail.')).toBeVisible()
  await expect(released.getByRole('row').filter({ hasText: second })).toContainText('Customer declined')
  await expect(released).toContainText('Every follow-up is closed.')
})

test('more seats move the waitlist up, and a person moved forward gets the next seat', async ({ browser }) => {
  test.setTimeout(180_000)
  const operations = await signedIn(browser, 'alan.test@tuv-portal.local')
  const stamp = Date.now()
  const session = await createSession(operations, day(0), 1)
  const names = ['Seated', 'Second', 'Third', 'Fourth'].map((name) => `${name} Person ${stamp}`)
  const row = (index: number) => operations.getByRole('row').filter({ hasText: names[index] })
  await operations.goto(`${session.path}?tab=participants`)
  for (const name of names) await addParticipant(operations, name)
  await expect(row(3)).toContainText('Place 3 in line')

  // A full session: the last person moves to the front, with a reason. Nobody is overbooked.
  await row(3).locator('summary', { hasText: 'Move forward' }).click()
  await row(3).locator('form', { hasText: 'A free seat is given at once' }).locator('input[name="reason"]').fill('Certificate expires this month')
  await row(3).getByRole('button', { name: 'Move forward' }).click()
  await expect(operations.getByText('No seat is free. The person is first in line')).toBeVisible()
  await expect(row(3)).toContainText('Place 1 in line, moved forward')
  await expect(row(1)).toContainText('Place 2 in line')

  // W13-009: one more seat goes to the first in line. Nobody re-enters a person.
  const id = session.path.split('/').pop()
  await operations.goto(`/training?view=month&date=${day(0)}&session=${id}`)
  // Firefox drops an entry made in the moment the page becomes interactive, so wait for the ready mark.
  await expect(operations.locator('.td[data-ready]')).toBeVisible()
  const panel = operations.getByRole('complementary').filter({ hasText: 'Open full session page' })
  await panel.locator('input[name="capacity"]').fill('2')
  await panel.getByRole('button', { name: 'Save venue and seats' }).click()
  await expect(operations.getByRole('status').filter({ hasText: /saved|updated|changed/i }).first()).toBeVisible()
  await operations.goto(`${session.path}?tab=participants`)
  await expect(row(3).locator('.workflow-status')).toHaveText(/registered/i)
  await expect(row(1)).toContainText('Place 1 in line')
  await expect(row(2)).toContainText('Place 2 in line')
})
