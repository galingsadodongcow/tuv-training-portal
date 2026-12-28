import { chooseCustomer } from './support/customer'
import { deliveredSession, saved } from './support/deliveredSession'
import { recordNewInquiry } from './support/inquiry'
import { expect, test, type Browser, type Page } from './support/test'

// Wave 13N: the six business rules approved on 28 December 2026.

const PASSWORD = process.env.ACADEMY_DEV_PASSWORD ?? 'portaldev123'
const REP = 'melis.test@tuv-portal.local'
const SUPERVISOR = 'romely.test@tuv-portal.local'
const OPS = 'alan.test@tuv-portal.local'
const MANAGER = 'pinky.test@tuv-portal.local'
const ADMIN = 'alanclifford.filart@tuv.com'

async function signIn(browser: Browser, email: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage()
  await page.goto('/login')
  await page.locator('input[name="email"]').fill(email)
  await page.locator('input[name="password"]').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
  return page
}

async function newLead(rep: Page, requirement: string): Promise<string> {
  await rep.goto('/sales?new=1')
  await rep.locator('select[name="channel"]').selectOption('referral')
  await chooseCustomer(rep, 'harborfoods-sample.test')
  await rep.locator('textarea[name="requirement_summary"]').fill(requirement)
  await recordNewInquiry(rep)
  await rep.getByRole('region', { name: 'Pipeline' }).getByRole('row').filter({ hasText: requirement }).getByRole('link', { name: /^INQ-/ }).click()
  await expect(rep).toHaveURL(/\/leads\/[0-9a-f-]{36}/)
  // The address changes before the lead is read. Leaving then cuts the request, and Next.js answers a cut
  // request with a full navigation back to the lead, which stops the next goto.
  await expect(rep.getByRole('heading', { level: 1, name: /^INQ-/ })).toBeVisible()
  return new URL(rep.url()).pathname
}

test('the owner closes a lost lead with a reason, and a declined quotation closes its lead', async ({ browser }) => {
  test.setTimeout(120_000)
  const rep = await signIn(browser, REP)
  const main = rep.locator('#main-content')

  await newLead(rep, `Lost lead check ${Date.now()}`)
  await rep.getByText('Close this lead as lost', { exact: true }).click()
  await rep.locator('form', { hasText: 'Close as lost' }).locator('textarea[name="reason"]').fill('The customer has no budget this year')
  await rep.getByRole('button', { name: 'Close as lost' }).click()
  await saved(rep, 'Lead closed as lost.')
  await expect(main).toContainText('The customer has no budget this year')
  await expect(rep.getByText('Close this lead as lost', { exact: true })).toHaveCount(0)

  const lead = await newLead(rep, `Declined quote check ${Date.now()}`)
  await rep.getByRole('button', { name: 'Qualify' }).click()
  await rep.getByRole('button', { name: 'Create quote' }).click()
  await expect(rep).toHaveURL(/\/sales\/quotes\/[0-9a-f-]{36}/)
  const line = rep.locator('form', { hasText: 'Add line' })
  const course = line.locator('select[name="course_id"]')
  await course.selectOption(await course.locator('option').filter({ hasText: 'ISO-9001-IA ' }).first().getAttribute('value'))
  await line.locator('select[name="learning_type"]').selectOption('virtual')
  await expect(line.getByTestId('list-price-hint')).toHaveText('Approved list price: ₱12,500.00 per participant.')
  await line.locator('input[name="participant_count"]').fill('4')
  await line.locator('input[name="unit_price"]').fill('12,500.00')
  await line.getByRole('button', { name: 'Add line' }).click()
  await expect(rep.getByText('Quotation line added.')).toBeVisible()
  await rep.getByRole('button', { name: 'Submit quotation' }).click()
  await expect(rep.getByText('Quotation submitted. Its status is Sent.')).toBeVisible()
  await rep.getByText('The customer declined', { exact: true }).click()
  await rep.locator('form', { hasText: 'Record as declined' }).locator('textarea[name="reason"]').fill('Another provider was faster')
  await rep.getByRole('button', { name: 'Record as declined' }).click()
  await saved(rep, 'Quotation recorded as declined.')
  await expect(main).toContainText('Declined because: Another provider was faster')
  await rep.goto(lead)
  await expect(main).toContainText('Another provider was faster')
  await expect(main).toContainText('lost')
})

test('Sales corrects a company and a contact, and only the Sales Supervisor archives them', async ({ browser }) => {
  test.setTimeout(120_000)
  const stamp = Date.now()
  const rep = await signIn(browser, REP)
  await rep.goto('/customers?new=1')
  const create = rep.locator('form', { hasText: 'Email domain' }).filter({ has: rep.locator('input[name="sap_customer_number"]') })
  await create.locator('input[name="name"]').fill(`Quillon Works ${stamp}`)
  await create.locator('input[name="email_domain"]').fill(`quillon${stamp}.test`)
  await create.getByRole('button', { name: 'Create customer' }).click()
  await expect(rep).toHaveURL(/\/customers\/[0-9a-f-]{36}/)
  const path = new URL(rep.url()).pathname

  await rep.getByRole('link', { name: 'Edit details' }).click()
  await rep.locator('input[name="industry"]').fill('Marine paint')
  await rep.getByRole('button', { name: 'Save details' }).click()
  await saved(rep, 'Company details saved.')
  await expect(rep.locator('#main-content')).toContainText('Marine paint')
  await expect(rep.getByText('Archive this company', { exact: true })).toHaveCount(0)

  await rep.goto(`${path}?tab=contacts&add=contact`)
  await rep.locator('input[name="full_name"]').fill('Quilla Test')
  await rep.locator('input[name="email"]').fill(`quilla@quillon${stamp}.test`)
  await rep.getByRole('button', { name: 'Save contact' }).click()
  const row = rep.getByRole('row').filter({ hasText: 'Quilla Test' })
  await expect(row).toBeVisible()
  await row.getByRole('link', { name: 'Edit' }).click()
  await rep.locator('input[name="job_title"]').fill('Quality lead')
  await rep.getByRole('button', { name: 'Save contact' }).click()
  await saved(rep, 'Contact saved.')
  await expect(row).toContainText('Quality lead')

  const supervisor = await signIn(browser, SUPERVISOR)
  await supervisor.goto(path)
  await supervisor.getByText('Archive this company', { exact: true }).click()
  await supervisor.getByRole('button', { name: 'Archive company' }).click()
  await saved(supervisor, 'Company archived.')
  await supervisor.getByText('Restore this company', { exact: true }).click()
  await supervisor.getByRole('button', { name: 'Restore company' }).click()
  await saved(supervisor, 'Company restored.')
})

test('a corrected name replaces the issued certificate, a corrected phone does not', async ({ browser }) => {
  test.setTimeout(240_000)
  const [admin, manager] = await Promise.all([signIn(browser, ADMIN), signIn(browser, MANAGER)])
  const day = new Date(Date.UTC(2162, 0, 4 + (Math.floor(Date.now() / 60_000) % 2000) * 7)).toISOString().slice(0, 10)
  const path = `/training/sessions/${await deliveredSession(admin, day, ['Nora Mispelt', 'Omar Right'])}`

  // Each step waits for its own save. A move away while a save runs cancels it.
  await admin.getByRole('button', { name: 'Ask for sign-off' }).click()
  await saved(admin, 'Sign-off requested.')
  await manager.goto(`${path}?tab=attendance`)
  await manager.getByRole('button', { name: 'Sign off 2 certificates' }).click()
  await saved(manager, 'Certificates signed off.')
  await admin.goto(`${path}?tab=attendance`)
  await admin.getByRole('button', { name: 'Issue all eligible certificates' }).click()
  await saved(admin, /2 eligible certificates issued/)

  const correct = async (who: string, field: string, text: string) => {
    await admin.goto(`${path}?tab=participants`)
    const row = admin.getByRole('row').filter({ hasText: who })
    await row.getByText('Correct details', { exact: true }).click()
    const form = row.locator('form', { hasText: 'Save correction' })
    await form.locator(`input[name="${field}"]`).fill(text)
    await form.locator('input[name="reason"]').fill('The participant sent a correction')
    await form.getByRole('button', { name: 'Save correction' }).click()
  }
  await correct('Nora Mispelt', 'phone', '+63 917 000 0000')
  await saved(admin, 'Details corrected. The reason is in the audit trail.')
  await correct('Nora Mispelt', 'full_name', 'Nora Misspelt')
  await saved(admin, /Certificate \S+ is revoked\. The new certificate is \S+\. Send the new one/)
  await expect(admin.getByRole('row').filter({ hasText: 'Nora Misspelt' })).toBeVisible()
})

test('own staff join an internal session under one company, without a customer choice', async ({ browser }) => {
  test.setTimeout(90_000)
  const page = await signIn(browser, OPS)
  await page.goto('/training')
  const form = page.locator('form', { hasText: 'Create draft session' })
  await form.locator('select[name="offering_type"]').selectOption('internal')
  await form.locator('select[name="course_id"]').selectOption({ index: 1 })
  await form.locator('select[name="learning_type"]').selectOption('virtual')
  await form.locator('select[name="venue_id"]').selectOption(await form.locator('select[name="venue_id"] option').filter({ hasText: 'virtual' }).first().getAttribute('value'))
  await form.locator('input[name="capacity"]').fill('5')
  await form.locator('input[name="minimum_participants"]').fill('1')
  const day = new Date(Date.now() + (2600 + (Math.floor(Date.now() / 60_000) % 900)) * 86_400_000).toISOString().slice(0, 10)
  await form.locator('input[name="starts_at"]').fill(`${day}T09:00`)
  await form.locator('input[name="ends_at"]').fill(`${day}T17:00`)
  await form.getByRole('button', { name: 'Create draft session' }).click()
  await expect(page).toHaveURL(/\/training\/sessions\/[0-9a-f-]{36}/)
  const path = new URL(page.url()).pathname
  for (const name of ['Ines Colleague', 'Jon Colleague']) {
    await page.goto(`${path}?tab=participants`)
    const add = page.locator('form', { hasText: 'Add to roster' })
    await expect(add).toContainText('TÜV Rheinland, own staff')
    await add.locator('input[name="full_name"]').fill(name)
    await add.getByRole('button', { name: 'Add to roster' }).click()
    await expect(page.getByRole('row').filter({ hasText: name })).toBeVisible()
  }

  // The company of the own staff needs no SAP number, so its page does not ask for one.
  const rep = await signIn(browser, REP)
  await rep.goto(`/customers?q=${encodeURIComponent('TÜV Rheinland')}`)
  await rep.getByRole('link', { name: 'TÜV Rheinland', exact: true }).first().click()
  await expect(rep.getByRole('heading', { name: 'Company details' })).toBeVisible()
  await expect(rep.getByText('Add SAP number')).toHaveCount(0)
  await expect(rep.getByRole('heading', { name: 'SAP customer number' })).toHaveCount(0)
})

test('a request with a due date in the past shows a warning and is recorded', async ({ browser }) => {
  test.setTimeout(90_000)
  const rep = await signIn(browser, REP)
  const requirement = `Late RFQ check ${Date.now()}`
  await newLead(rep, requirement)
  await rep.goto('/rfq')
  await rep.getByRole('link', { name: 'Record a request' }).click()
  const inquiry = rep.locator('select[name="inquiry_id"]')
  await inquiry.selectOption(await inquiry.locator('option').filter({ hasText: requirement }).getAttribute('value') ?? '')
  const warning = rep.getByText('This due date is in the past. Check the date with the customer.')
  await rep.locator('input[name="due_on"]').fill('2031-01-31')
  await expect(warning).toHaveCount(0)
  await rep.locator('input[name="due_on"]').fill('2026-01-31')
  await expect(warning).toBeVisible()
  await rep.locator('textarea[name="scope"]').fill('One batch, request received late')
  await rep.getByRole('button', { name: 'Record request' }).click()
  await expect(rep.getByText('Request recorded. Prepare the response next.')).toBeVisible()
})

test('an order that lost its seats in a cancelled session gets seats on another one', async ({ browser }) => {
  test.setTimeout(200_000)
  const [rep, operations] = await Promise.all([signIn(browser, REP), signIn(browser, OPS)])
  const day = new Date(Date.UTC(2071, 0, 2 + (Math.floor(Date.now() / 60_000) % 3000))).toISOString().slice(0, 10)
  const publishSession = async (date: string) => {
    await operations.goto('/training')
    const form = operations.locator('form', { hasText: 'Create draft session' })
    const pick = async (name: string, label: string) => {
      const select = form.locator(`select[name="${name}"]`)
      await select.selectOption(await select.locator('option').filter({ hasText: label }).first().getAttribute('value'))
    }
    await pick('course_id', 'ISO-9001-IA ')
    await form.locator('select[name="learning_type"]').selectOption('virtual')
    await pick('venue_id', 'Microsoft Teams Classroom')
    await form.locator('input[name="capacity"]').fill('8')
    await form.locator('input[name="minimum_participants"]').fill('1')
    await form.locator('input[name="starts_at"]').fill(`${date}T08:30`)
    await form.locator('input[name="ends_at"]').fill(`${date}T16:30`)
    await form.getByRole('button', { name: 'Create draft session' }).click()
    await expect(operations).toHaveURL(/\/training\/sessions\/[0-9a-f-]{36}/)
    const path = new URL(operations.url()).pathname
    await operations.goto(`${path}?tab=plan`)
    await operations.getByRole('button', { name: 'Publish for Sales' }).click()
    await expect(operations.getByRole('button', { name: 'Withdraw from Sales' })).toBeVisible()
    return path
  }
  const session = await publishSession(day)

  await newLead(rep, `Lost seats check ${Date.now()}`)
  await rep.getByRole('button', { name: 'Qualify' }).click()
  await rep.getByRole('button', { name: 'Create quote' }).click()
  await expect(rep).toHaveURL(/\/sales\/quotes\/[0-9a-f-]{36}/)
  const line = rep.locator('form', { hasText: 'Add line' })
  const course = line.locator('select[name="course_id"]')
  await course.selectOption(await course.locator('option').filter({ hasText: 'ISO-9001-IA ' }).first().getAttribute('value'))
  await line.locator('select[name="learning_type"]').selectOption('virtual')
  await line.locator('input[name="participant_count"]').fill('3')
  await line.locator('input[name="unit_price"]').fill('12,500.00')
  await line.locator('select[name="delivery_intent"]').selectOption('existing_session')
  await line.locator('select[name="session_id"]').selectOption(session.split('/').pop()!)
  await line.getByRole('button', { name: 'Add line' }).click()
  await expect(rep.getByText('Quotation line added.')).toBeVisible()
  await rep.getByRole('button', { name: 'Submit quotation' }).click()
  await expect(rep.getByText('Quotation submitted. Its status is Sent.')).toBeVisible()
  await rep.getByRole('button', { name: 'Record customer acceptance' }).click()
  await rep.getByRole('button', { name: 'Create order' }).click()
  await expect(rep).toHaveURL(/\/sales\/orders\/[0-9a-f-]{36}/)
  const order = new URL(rep.url()).pathname
  const number = (await rep.locator('.page-heading').innerText()).match(/ORD-\d+/)![0]
  await rep.getByLabel('Customer contact').selectOption({ index: 1 })
  await rep.getByRole('button', { name: 'Save contact' }).click()
  await expect(rep.getByText('Contact saved.')).toBeVisible()
  await rep.locator('input[name="requested_start_date"]').fill(day)
  await rep.locator('textarea[name="delivery_notes"]').fill('Three people on a public session.')
  await rep.getByRole('button', { name: 'Save preparation' }).click()
  await expect(rep.getByText('Order preparation details saved.')).toBeVisible()
  const facts = rep.getByRole('region', { name: 'Handoff facts' })
  if (await facts.getByText('Missing').count()) {
    await facts.getByRole('link').last().click()
    await expect(rep).toHaveURL(/\/customers\/[0-9a-f-]{36}/)
    await rep.goto(`${new URL(rep.url()).pathname}?edit=sap`)
    await rep.locator('input[name="sap_customer_number"]').fill('7700103')
    await rep.getByRole('button', { name: 'Save SAP number' }).click()
    await expect(rep.getByText('SAP customer number saved.')).toBeVisible()
    await rep.goto(order)
  }
  await rep.getByRole('button', { name: 'Send to Operations' }).click()
  await expect(rep.getByText('Order sent to Operations.')).toBeVisible()
  await operations.goto(order)
  await operations.getByRole('button', { name: 'Accept handoff' }).click()
  await expect(operations.getByText('Handoff accepted. Operations now owns delivery.')).toBeVisible()
  await operations.getByRole('button', { name: 'Start fulfillment' }).click()
  await expect(operations.getByRole('button', { name: 'Start fulfillment' })).toHaveCount(0)

  await operations.goto(`${session}?tab=plan`)
  await operations.locator('summary', { hasText: 'Cancel session' }).click()
  const cancel = operations.locator('form', { hasText: 'Cancel session' }).last()
  await cancel.locator('textarea[name="reason"]').fill('The trainer is ill')
  await cancel.getByRole('button', { name: 'Cancel session' }).click()
  await saved(operations, 'Session cancelled with an audit reason.')
  await operations.goto(`${session}?tab=participants`)
  await expect(operations.getByRole('region', { name: 'Orders that lost their seats' })).toContainText(`${number} · Harbor Foods — Sample · 3 seats`)

  await operations.goto(`/my-work?q=${number}`)
  const work = operations.locator('#main-content')
  await expect(work).toContainText('The session was cancelled. Agree on new dates with the customer and book the line again.')
  await expect(work).not.toContainText('Training is being delivered.')

  // Operations publishes a second session and books the line there from the order.
  const later = new Date(Date.parse(day) + 86_400_000).toISOString().slice(0, 10)
  const second = await publishSession(later)
  await operations.goto(order)
  const rebook = operations.getByRole('region', { name: 'Book another session' })
  await expect(rebook).toContainText('3 seats')
  await rebook.locator('select[name="session_id"]').selectOption(second.split('/').pop()!)
  await rebook.getByRole('button', { name: 'Book these seats' }).click()
  await saved(operations, 'Seats booked on the new session. Register the people there again.')
  await expect(operations.getByRole('region', { name: 'Order lines' })).toContainText('3 confirmed · 0 waiting')
  await expect(rebook).toHaveCount(0)
  await operations.goto(`${session}?tab=participants`)
  await expect(operations.getByRole('region', { name: 'Orders that lost their seats' })).toHaveCount(0)
  await rep.goto(order)
  await expect(rep.getByRole('region', { name: 'Order lines' })).toContainText('3 confirmed · 0 waiting')
  await expect(rep.getByRole('region', { name: 'Book another session' })).toHaveCount(0)
})
