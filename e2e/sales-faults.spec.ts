import { chooseCustomer } from './support/customer'
import { recordNewInquiry } from './support/inquiry'
import { outlookFile } from './support/outlook'
import { expect, test, type Browser, type Page } from './support/test'

const PASSWORD = process.env.ACADEMY_DEV_PASSWORD ?? 'portaldev123'

async function signIn(browser: Browser, email: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage()
  await page.goto('/login')
  await page.locator('input[name="email"]').fill(email)
  await page.locator('input[name="password"]').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
  return page
}

/** A lead of the sample customer without a contact, qualified and quoted with one line at the list price. */
async function quotedLead(rep: Page, requirement: string): Promise<{ lead: string; quote: string }> {
  await rep.goto('/sales?new=1')
  await rep.locator('select[name="channel"]').selectOption('referral')
  await chooseCustomer(rep, 'harborfoods-sample.test')
  await rep.locator('textarea[name="requirement_summary"]').fill(requirement)
  await recordNewInquiry(rep)
  await rep.getByRole('region', { name: 'Pipeline' }).getByRole('row').filter({ hasText: requirement }).getByRole('link', { name: /^INQ-/ }).click()
  await expect(rep).toHaveURL(/\/leads\/[0-9a-f-]{36}/)
  const lead = new URL(rep.url()).pathname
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
  return { lead, quote: new URL(rep.url()).pathname }
}

const saveDiscount = async (rep: Page, percent: string) => {
  await rep.locator('input[name="discount_percent"]').fill(percent)
  await rep.getByRole('button', { name: 'Save discount' }).click()
  await expect(rep.getByTestId('effective-discount')).toContainText(`Effective discount: ${percent}%`)
}

test('a Manager approves only the price on the screen', async ({ browser }) => {
  test.setTimeout(90_000)
  const [rep, manager] = await Promise.all([signIn(browser, 'melis.test@tuv-portal.local'), signIn(browser, 'pinky.test@tuv-portal.local')])
  const { quote } = await quotedLead(rep, `Stale price check ${Date.now()}`)
  await saveDiscount(rep, '12')
  // A discount percent above the limit reaches the Manager without a submit.
  await manager.goto('/notifications')
  await expect(manager.locator('#main-content')).toContainText('waits for your approval')
  await manager.goto(quote)
  await expect(manager.getByTestId('effective-discount')).toContainText('12%')

  await saveDiscount(rep, '40')
  await manager.getByRole('button', { name: 'Approve and issue' }).click()
  await expect(manager.getByText('This quotation changed after you opened the page. Review it again.')).toBeVisible()
  await expect(manager.getByTestId('effective-discount')).toContainText('40%')
  await saveDiscount(rep, '45')
  await manager.locator('form', { hasText: 'Reject price' }).locator('textarea[name="reason"]').fill('Too far below the list price')
  await manager.getByRole('button', { name: 'Reject price' }).click()
  await expect(manager.getByText('This quotation changed after you opened the page. Review it again.')).toBeVisible()
  await expect(manager.getByTestId('effective-discount')).toContainText('45%')
  await manager.getByRole('button', { name: 'Approve and issue' }).click()
  await expect(manager.getByText('Price approved and quotation issued.')).toBeVisible()
})

test('an order without a contact gets one, and Send to Operations keeps what was typed', async ({ browser }) => {
  test.setTimeout(90_000)
  const rep = await signIn(browser, 'melis.test@tuv-portal.local')
  const { lead, quote } = await quotedLead(rep, `Missing contact check ${Date.now()}`)
  await expect(rep.getByText('No customer contact yet.')).toBeVisible()
  await rep.getByRole('button', { name: 'Submit quotation' }).click()
  await expect(rep.getByText('Quotation submitted. Its status is Sent.')).toBeVisible()
  await rep.getByRole('button', { name: 'Record customer acceptance' }).click()
  await rep.getByRole('button', { name: 'Create order' }).click()
  await expect(rep).toHaveURL(/\/sales\/orders\/[0-9a-f-]{36}/)
  const order = new URL(rep.url()).pathname

  await rep.locator('input[name="requested_start_date"]').fill('2031-04-07')
  await rep.locator('textarea[name="delivery_notes"]').fill('First version of the delivery notes.')
  await rep.getByRole('button', { name: 'Save preparation' }).click()
  await expect(rep.getByText('Order preparation details saved.')).toBeVisible()

  // Without a contact the send is refused, and the typed text is saved all the same.
  await rep.locator('textarea[name="delivery_notes"]').fill('Second version, typed just before the send.')
  await rep.getByRole('button', { name: 'Send to Operations' }).click()
  await expect(rep.getByText(/Your entries are saved\. The order is not sent yet\./)).toBeVisible()
  await rep.getByLabel('Customer contact').selectOption({ index: 1 })
  await rep.getByRole('button', { name: 'Save contact' }).click()
  await expect(rep.getByText('Contact saved.')).toBeVisible()

  // The sample customer has no SAP number until a test records one, and this test does not count on another.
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
  await rep.locator('textarea[name="delivery_notes"]').fill('Third version, sent without a separate save.')
  await rep.getByRole('button', { name: 'Send to Operations' }).click()
  await expect(rep.getByText('Order sent to Operations.')).toBeVisible()
  await expect(rep.getByRole('region', { name: 'Handoff facts' })).toContainText('Third version, sent without a separate save.')

  // One contact for the whole chain, and Sales follows the order until Operations accepts it.
  for (const path of [lead, quote]) {
    await rep.goto(path)
    await expect(rep.getByText('No customer contact yet.')).toHaveCount(0)
  }
  await rep.goto(`/my-work?view=waiting`)
  await rep.getByRole('searchbox', { name: 'Search' }).fill('Harbor')
  await expect(rep.locator(`a.table-link[href="${order}"]`)).toBeVisible()
})

test('Request approval sends the amount on the screen', async ({ browser }) => {
  test.setTimeout(90_000)
  const rep = await signIn(browser, 'melis.test@tuv-portal.local')
  const requirement = `RFQ typed amount ${Date.now()}`
  await rep.goto('/sales?new=1')
  await rep.locator('select[name="channel"]').selectOption('shared_mailbox')
  await chooseCustomer(rep, 'harborfoods-sample.test')
  await rep.locator('textarea[name="requirement_summary"]').fill(requirement)
  await recordNewInquiry(rep)
  await rep.goto('/rfq?new=1')
  const inquiry = rep.locator('select[name="inquiry_id"]')
  await inquiry.selectOption(await inquiry.locator('option').filter({ hasText: requirement }).getAttribute('value') ?? '')
  await rep.locator('input[name="due_on"]').fill('2030-02-28')
  await rep.locator('textarea[name="scope"]').fill('Two batches of ISO 9001 training')
  await rep.getByRole('button', { name: 'Record request' }).click()
  await rep.locator('input[name="response_amount"]').fill('300,000.00')
  await rep.getByRole('button', { name: 'Save response' }).click()
  await expect(rep.getByText('Response saved.')).toBeVisible()
  await rep.locator('input[name="response_amount"]').fill('255,000')
  await rep.getByRole('button', { name: 'Request approval' }).click()
  await expect(rep.getByText('Sent for approval.')).toBeVisible()
  await expect(rep.getByRole('region', { name: 'Response' })).toContainText('₱255,000.00')
})

test('a refused inquiry keeps its contact, and the follow-up of a lead moves on', async ({ browser }) => {
  const rep = await signIn(browser, 'melis.test@tuv-portal.local')
  const requirement = `Refused contact check ${Date.now()}`
  await rep.goto('/sales?new=1')
  await rep.locator('select[name="channel"]').selectOption('referral')
  await chooseCustomer(rep, 'harborfoods-sample.test')
  const contact = rep.locator('select[name="contact_id"]')
  await contact.selectOption({ index: 1 })
  const chosen = await contact.inputValue()
  await rep.locator('textarea[name="requirement_summary"]').fill(requirement)
  await rep.locator('input[name="next_action"]').fill('ok')
  const confirm = rep.getByLabel('This is a new requirement, not a repeat')
  const refusal = rep.getByText('Write the next action in 3 to 300 characters.')
  await rep.getByRole('button', { name: 'Record inquiry' }).click()
  await expect(refusal.or(confirm)).toBeVisible()
  if (await confirm.isVisible()) { await confirm.check(); await rep.getByRole('button', { name: 'Record inquiry' }).click() }
  await expect(refusal).toBeVisible()
  await expect(contact).toHaveValue(chosen)
  await rep.locator('input[name="next_action"]').fill('Call the customer')
  await rep.locator('input[name="follow_up_on"]').fill('2026-01-05')
  await recordNewInquiry(rep)

  await rep.getByRole('region', { name: 'Pipeline' }).getByRole('row').filter({ hasText: requirement }).getByRole('link', { name: /^INQ-/ }).click()
  await expect(rep.getByText('No customer contact yet.')).toHaveCount(0)
  // The date has passed, so the form stands open.
  const next = rep.locator('form', { hasText: 'Save follow-up' })
  await next.locator('input[name="next_action"]').fill('Send the offer')
  await next.locator('input[name="follow_up_on"]').fill('2031-01-06')
  await next.getByRole('button', { name: 'Save follow-up' }).click()
  await expect(rep.getByText('Follow-up saved.')).toBeVisible()
  await expect(rep.getByRole('region', { name: 'Lead details' })).toContainText('Send the offer')
  await expect(rep.getByRole('region', { name: 'Lead details' })).toContainText('Jan 6, 2031')
})

test('a second Outlook file on the same page brings its own customer and contact', async ({ browser }) => {
  const page = await signIn(browser, 'melis.test@tuv-portal.local')
  const stamp = Date.now()
  const enquiry = (company: string, first: string) => outlookFile('New request', [
    'New request for an in-house seminar or for a bookable seminar date: ', 'Sample Transition', '', 'Interested in: In-house offer', '', 'Number of participants: 8', '',
    'Address of your company / authority \t', `Company\t ${company}\t `, 'Street\t 2 Sample Park\t ', 'ZIP Code\t 4000\t ', 'City\t Cavite\t ', 'Country\t PH\t ', '',
    'Your contact details \t', `Firstname\t ${first}\t `, 'Lastname\t Reyes\t ', `E-mail\t ${first.toLowerCase()}@example.com\t `, 'Phone\t 09180000000\t ', '',
  ])
  await page.goto('/leads/import')
  for (const [company, first] of [[`Alpha Example ${stamp}`, 'Robin'], [`Bravo Sample ${stamp}`, 'Jamie']]) {
    await page.locator('input[type="file"]').setInputFiles(enquiry(company, first))
    await page.getByRole('button', { name: 'Read email' }).click()
    await expect(page.locator('input[name="customer_name"]')).toHaveValue(company)
    await expect(page.locator('input[name="contact_name"]')).toHaveValue(`${first} Reyes`)
    await expect(page.locator('input[name="contact_email"]')).toHaveValue(`${first.toLowerCase()}@example.com`)
  }
})

test('an unknown record keeps the menu and says what to do', async ({ browser }) => {
  const page = await signIn(browser, 'pinky.test@tuv-portal.local')
  await page.goto('/leads/00000000-0000-4000-8000-000000000000')
  await expect(page.getByRole('heading', { name: 'This page is not available to you' })).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'Primary navigation' })).toBeVisible()
  // A role that reads leads without Sales access gets no export that is refused.
  await page.goto('/leads')
  await expect(page.getByRole('link', { name: /^Export/ })).toHaveCount(0)
})
