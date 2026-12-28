import { outlookFile } from './support/outlook'
import { expect, test, type Browser, type Page } from './support/test'

// Alerts of the sales form (Request a Proposal, Register for a Training). All people, companies and numbers are made up.

const PASSWORD = process.env.ACADEMY_DEV_PASSWORD ?? 'portaldev123'

async function signIn(browser: Browser, email: string): Promise<Page> {
  // Only Chromium lets a test read the real clipboard. In the other engines the page writes to a stand-in.
  const real = browser.browserType().name() === 'chromium'
  const context = await browser.newContext(real ? { permissions: ['clipboard-read', 'clipboard-write'] } : {})
  if (!real) await context.addInitScript(() => {
    let held = ''
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => { held = text }, readText: async () => held } })
  })
  const page = await context.newPage()
  await page.goto('/login')
  await page.locator('input[name="email"]').fill(email)
  await page.locator('input[name="password"]').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
  return page
}
const people = { melis: 'melis.test@tuv-portal.local', rome: 'romely.test@tuv-portal.local', joane: 'joane.test@tuv-portal.local', pinky: 'pinky.test@tuv-portal.local', admin: 'alanclifford.filart@tuv.com' }

/** A made-up last name for one run. Digits inside a name read as a phone number or ask for a check. */
const letters = (stamp: number) => `Q${String(stamp).replace(/\d/g, (digit) => 'abcdefghij'[Number(digit)])}`

async function readAlert(page: Page, file: ReturnType<typeof outlookFile>) {
  await page.goto('/leads/import')
  await page.locator('input[type="file"]').setInputFiles(file)
  await page.getByRole('button', { name: 'Read email' }).click()
}

interface Request { type: 'Registration' | 'Proposal request'; company: string; title: string; people?: string[]; extra?: string[]; tin?: string; code?: string }
/**
 * The alert as Eloqua sends it: a label, its value on the next line, and no line for an empty value.
 * Line breaks inside a value become spaces, so the two blocks and the list of names stand on one line each.
 */
function alertFile({ type, company, title, people = [], extra = [], tin = '123-456-789-00000', code = 'UNASSIGNED' }: Request) {
  const domain = `${company.replace(/\W/g, '').toLowerCase()}.example`
  return outlookFile(`${type} | ${company} | ${title}`, [
    'Eloqua Notification System', 'Your personal notification of activity on your website.', 'First Name', 'Ana', 'Last Name', 'Cruz', 'Email Address', `ana@${domain}`, 'Company', company,
    'Form Name', 'TRPH-sales-training-request', 'URL Of Form', `https://form.example/training-registration?rep=${code}`, 'Data Provided in Form',
    'nextSteps', '1. Review this request and contact the customer. 2. Confirm the booking: fees, schedule, and participants.',
    'requestSummary', [`Request type: ${type}`, `Training title: ${title}`, 'Mode of training: Face-to-Face/Onsite', ...extra,
      ...(people.length ? ['Participants: ', ...people] : []), 'Food restrictions: No shellfish', 'Sales representative: Sample Rep'].join(' '),
    'financeSummary', [`Company name: ${company}`, `Registered business name: ${company} Corporation`, `TIN: ${tin}`, 'Address: 12 Sample Street', 'City: Makati', 'Postal code: 1200', 'Country: Philippines',
      'Tax classification: Zero Rated', 'Registering agency: PEZA', 'Certificate number: SAMPLE-001', 'Contact person: Ana Cruz', 'Designation: Training Manager', `Email: ana@${domain}`, 'Phone: +63 917 000 0000', 'Sales representative: Sample Rep'].join(' '),
    'Request type', type, 'Company Name', company, 'Registered Business Name (if different)', `${company} Corporation`, 'Country', 'PH', 'First Name', 'Ana', 'Last Name', 'Cruz', 'E-Mail', `ana@${domain}`, 'Designation', '07',
    'Training Title', title, 'Preferred Schedule', 'Number of Participants', ...(people.length ? ['Participants', people.join(' ')] : ['Participants']), 'Food restrictions', 'No shellfish', 'Other requests (seat arrangement, accessibility)',
    'salesRep', code, 'sourceUrl', `rep=${code}&utm_source=newsletter&utm_campaign=q1`, 'Opt-In', 'on', 'Data Protection', 'on', 'All rights reserved.', '',
  ])
}

test('a registration becomes a lead, a quotation at list price, an order, and names on the roster', async ({ browser }) => {
  test.setTimeout(240_000)
  const [melis, rome, joane, pinky, admin] = await Promise.all([people.melis, people.rome, people.joane, people.pinky, people.admin].map((email) => signIn(browser, email)))
  const stamp = Date.now()
  const tag = letters(stamp)
  const company = `Sample Foods ${stamp}`
  const code = `QA${String(stamp).slice(-8)}`
  const names = [`Juan, Dela Cruz ${tag}, juan@sample.example`, `Maria Santos ${tag}, maria@sample.example`, `Pedro Reyes ${tag}`]
  const registration = alertFile({ type: 'Registration', company, title: 'HACCP Level 3 for Food Manufacturing Training', people: names, extra: ['Training start date: 02/01/2027'], code })

  // The Administrator gives the rep the code of the form link.
  await admin.goto('/administration?tab=users&q=Melis')
  await admin.getByRole('link', { name: /^Change access for Melis/ }).click()
  await admin.getByLabel(/^Sales form code/).fill(code.toLowerCase())
  await admin.getByRole('button', { name: 'Save access' }).click()
  await expect(admin.getByText('User access updated and audited.')).toBeVisible()

  // The supervisor checks the alert. Course, session, names and billing details are filled in.
  await readAlert(rome, registration)
  await expect(rome.getByRole('heading', { name: '2. Check the registration' })).toBeVisible()
  await expect(rome.getByText('This lead goes to Melis — Sales, from the code in the form link.')).toBeVisible()
  await expect(rome.getByLabel('Portal course').locator('option:checked')).toContainText('HACCP-L3')
  await expect(rome.getByLabel(/^Classroom or onsite/)).toHaveValue('classroom')
  await expect(rome.locator('select[name="session_id"]').locator('option:checked')).toHaveText('Feb 1, 2027 · SES-00002')
  await expect(rome.getByLabel('Name of participant 1')).toHaveValue(`Juan Dela Cruz ${tag}`)
  await expect(rome.getByLabel('Email of participant 3')).toHaveValue('')
  await rome.getByLabel('Name of participant 3').fill(`Pedro P. Reyes ${tag}`)
  await expect(rome.getByLabel(/^TIN/)).toHaveValue('123-456-789')
  await expect(rome.getByLabel('Certificate number')).toHaveValue('SAMPLE-001')
  await rome.getByRole('button', { name: 'Save registration' }).click()
  await expect(rome.getByText('Registration saved. The sales owner is set.')).toBeVisible()
  const leadPath = new URL(rome.url()).pathname

  // The rep holds the same alert. It is refused.
  await readAlert(melis, registration)
  await melis.getByRole('button', { name: 'Save registration' }).click()
  await expect(melis.getByText(/This form request is already in the portal under INQ-/)).toBeVisible()

  // Names stay with Sales and Operations. Every role reads the request itself.
  for (const [page, sees] of [[joane, true], [pinky, false]] as const) {
    await page.goto(leadPath)
    const panel = page.getByRole('region', { name: 'Sales form: registration' })
    await expect(panel).toContainText('HACCP Level 3 for Food Manufacturing Training')
    await expect(panel.getByText('No shellfish')).toHaveCount(sees ? 1 : 0)
    await expect(panel.getByText(`Maria Santos ${tag}`)).toHaveCount(sees ? 1 : 0)
    if (!sees) await expect(panel.getByText('The sales owner, the Sales Supervisor, Operations and an Administrator see the names.')).toBeVisible()
  }
  const customerPath = await pinky.getByRole('region', { name: 'Lead details' }).getByRole('link', { name: company }).getAttribute('href') ?? ''
  for (const page of [joane, pinky]) {
    await page.goto(customerPath)
    await expect(page.getByRole('heading', { level: 1, name: company })).toBeVisible()
    await expect(page.getByRole('region', { name: 'Billing details' })).toHaveCount(0)
    await expect(page.getByText('123-456-789')).toHaveCount(0)
  }

  // A registration needs no Qualify step, neither beside the list nor on its page. The quotation holds the list price and the session.
  await melis.goto(`/leads?open=lead:${leadPath.split('/').at(-1)}`)
  const beside = melis.locator('.record-panel')
  await expect(beside).toContainText('Sales form registration')
  await expect(beside.getByRole('button', { name: 'Create quote' })).toBeVisible()
  await expect(beside.getByRole('button', { name: 'Qualify' })).toHaveCount(0)
  await melis.goto(leadPath)
  await expect(melis.getByRole('button', { name: 'Qualify' })).toHaveCount(0)
  await melis.getByRole('button', { name: 'Create quote' }).click()
  const lines = melis.getByRole('region', { name: 'Commercial lines' })
  await expect(lines.getByRole('row').nth(1)).toContainText('SES-00002')
  await expect(lines.getByTestId('line-list-price')).toHaveAttribute('data-list-price', '14500')
  await expect(lines.locator('.total-final')).toContainText('43,500')
  await melis.getByRole('button', { name: 'Submit quotation' }).click()
  await melis.getByRole('button', { name: 'Record customer acceptance' }).click()
  await melis.getByRole('button', { name: 'Create order' }).click()
  await expect(melis).toHaveURL(/\/sales\/orders\/[0-9a-f-]{36}/)
  const orderPath = new URL(melis.url()).pathname

  // Finance gets the customer details without the training, and the portal keeps the date.
  const billing = melis.getByRole('region', { name: 'Billing details' })
  await expect(billing).toContainText('123-456-789-00000')
  await billing.getByRole('button', { name: 'Copy for Finance' }).click()
  await expect(billing.getByText('Copied. Paste it in your email to Finance.')).toBeVisible()
  await expect(billing).toContainText('by Melis — Sales')
  const copied = await melis.evaluate(() => navigator.clipboard.readText())
  expect(copied).toContain(`Company name: ${company}\nRegistered business name: ${company} Corporation\nTIN: 123-456-789-00000\n`)
  expect(copied).toContain('Sales representative: Melis — Sales')
  expect(copied).not.toContain('HACCP')

  // SAP number, handoff, and the names move to the roster with one press.
  await melis.goto(`${customerPath}?edit=sap`)
  await melis.locator('input[name="sap_customer_number"]').fill(String(stamp).slice(-8))
  await melis.getByRole('button', { name: 'Save SAP number' }).click()
  await expect(melis.getByText('SAP customer number saved.')).toBeVisible()
  await expect(melis.getByRole('button', { name: 'Copy for Finance' })).toHaveCount(0)
  await melis.goto(orderPath)
  await expect(melis.getByRole('button', { name: /names to the roster/ })).toHaveCount(0)
  await expect(melis.locator('input[name="requested_start_date"]')).toHaveValue('2027-02-01')
  await melis.locator('textarea[name="delivery_notes"]').fill('Sales form test: three people, one without an email.')
  await melis.getByRole('button', { name: 'Send to Operations' }).click()
  await expect(melis.getByText('Order sent to Operations.')).toBeVisible()
  await joane.goto(orderPath)
  await joane.getByRole('button', { name: 'Accept handoff' }).click()
  await expect(joane.getByText('Handoff accepted. Operations now owns delivery.')).toBeVisible()
  await joane.getByRole('button', { name: 'Add 3 names to the roster' }).click()
  await expect(joane.getByText('3 names added to the roster.')).toBeVisible()
  await expect(joane.getByRole('region', { name: 'Sales form: registration' }).getByText('On the roster')).toHaveCount(3)
  await joane.getByRole('link', { name: 'Open the roster of SES-00002' }).click()
  await expect(joane).toHaveURL(/\/training\/sessions\//)

  // A later registration for the same course brings names for the order. The portal asks before it opens a second lead.
  await readAlert(melis, alertFile({ type: 'Registration', company, title: 'HACCP Level 3 for Food Manufacturing Training', people: [`Lea Lim ${tag}, lea@sample.example`], extra: ['Training start date: 02/01/2027'], code }))
  await expect(melis.getByRole('group', { name: 'What does this registration bring?' })).toBeVisible()
  await expect(melis.getByRole('radio', { checked: true })).toHaveCount(0)
  await melis.getByRole('radio', { name: 'Names for an existing order of this customer.' }).check()
  await expect(melis.locator('select[name="order_line_id"]').locator('option:checked')).toContainText('HACCP-L3')
  await melis.getByRole('button', { name: 'Save the names with the order' }).click()
  await expect(melis.getByText('1 participant name saved with this order.')).toBeVisible()
  await expect(melis).toHaveURL(new RegExp(orderPath))
  await expect(melis.getByRole('region', { name: 'Names from the sales form' })).toContainText(`Lea Lim ${tag}`)

  // The order holds three seats, so the fourth person waits, and the list says so.
  await joane.goto(orderPath)
  await joane.getByRole('button', { name: 'Add 1 name to the roster' }).click()
  await expect(joane.getByText('1 name added to the waiting list, because the order has no free seat.')).toBeVisible()
  await expect(joane.getByRole('region', { name: 'Names from the sales form' }).getByRole('row').filter({ hasText: `Lea Lim ${tag}` })).toContainText('Waiting list')

  // The audit trail says who saved and copied the details, and holds no tax number.
  await admin.goto('/audit?action=customer.billing_copied_for_finance')
  await expect(admin.getByRole('row').filter({ hasText: 'Billing copied for finance' }).first()).toContainText('Melis — Sales')
  await admin.goto('/audit?action=customer.billing_saved')
  await expect(admin.getByRole('row').filter({ hasText: 'Billing' }).first()).toBeVisible()
  await expect(admin.getByText('123-456-789')).toHaveCount(0)
})

test('a proposal without a sales code joins the open queue, and other billing details need a choice', async ({ browser }) => {
  test.setTimeout(120_000)
  const melis = await signIn(browser, people.melis)
  const company = `Sample Works ${Date.now()}`
  const proposal = (title: string, tin: string) => alertFile({ type: 'Proposal request', company, title, tin, extra: ['Preferred schedule: Week of 1 March 2027', 'Number of participants: 25'] })

  await readAlert(melis, proposal('ISO 9001 Internal Auditor', '123-456-789-00000'))
  await expect(melis.getByRole('heading', { name: '2. Check the proposal request' })).toBeVisible()
  await expect(melis.getByText('The form link had no sales code. The lead goes to the open queue.')).toBeVisible()
  await expect(melis.getByLabel(/^Classroom or onsite/)).toHaveValue('onsite')
  // The title comes close to a course and does not equal it, so a person decides.
  await expect(melis.getByLabel('Portal course')).toHaveValue('')
  const closest = melis.getByLabel('Portal course').locator('optgroup[label="Closest to the form"] option')
  await expect(closest.first()).toContainText('ISO-9001-IA')
  await melis.getByLabel('Portal course').selectOption(await closest.first().getAttribute('value'))
  await melis.getByRole('button', { name: 'Save proposal request' }).click()
  await expect(melis.getByText('Proposal request saved. It waits in the open queue for a sales owner.')).toBeVisible()
  await expect(melis.getByText('Sales form', { exact: true })).toBeVisible()
  await melis.getByRole('button', { name: /^Take this lead/ }).click()
  await expect(melis.getByRole('button', { name: 'Qualify' })).toBeVisible()

  await readAlert(melis, proposal('Food Safety Day', '999-456-789-00001'))
  await expect(melis.getByText('This customer has an open lead from the last 30 days.')).toBeVisible()
  await melis.getByLabel('Portal course').selectOption('none')
  await melis.getByRole('button', { name: 'Save proposal request' }).click()
  await expect(melis.getByText('Not saved yet. This customer has other billing details on record. Choose which ones to keep, then save again.')).toBeVisible()
  const choice = melis.getByRole('group', { name: 'This customer has other billing details on record' })
  await expect(choice).toContainText('123-456-789')
  // The question belongs to this customer. Another one gets no choice about these details.
  await melis.locator('select[name="customer_id"]').selectOption('')
  await expect(choice).toHaveCount(0)
  await melis.locator('select[name="customer_id"]').selectOption({ label: company })
  await expect(melis.getByLabel('Portal course')).toHaveValue('none')
  await melis.getByRole('radio', { name: 'Replace them with the details of this form.' }).check()
  await melis.getByRole('button', { name: 'Save proposal request' }).click()
  await expect(melis.getByText('Proposal request saved.')).toBeVisible()

  await melis.getByRole('region', { name: 'Lead details' }).getByRole('link', { name: company }).click()
  const billing = melis.getByRole('region', { name: 'Billing details' })
  await expect(billing).toContainText('999-456-789-00001')
  await billing.getByRole('button', { name: 'Copy for Finance' }).click()
  await expect(billing).toContainText('by Melis — Sales')
  await billing.getByRole('link', { name: 'Edit billing details' }).click()
  await melis.getByLabel(/^TIN/).fill('12-3')
  await melis.getByRole('button', { name: 'Save billing details' }).click()
  await expect(melis.getByText('Enter the TIN as nine digits, for example 123-456-789.')).toBeVisible()
  await melis.getByLabel(/^TIN/).fill('111-222-333')
  await melis.getByLabel('Tax classification').selectOption('vat_liable')
  await expect(melis.getByLabel('Certificate number')).toHaveCount(0)
  await melis.getByRole('button', { name: 'Save billing details' }).click()
  await expect(melis.getByText('Billing details saved.')).toBeVisible()
  await expect(billing).toContainText('111-222-333-00001')
  await expect(billing).toContainText('VAT-registered (12% VAT)')
  await expect(billing).toContainText('The details changed after the last copy')
})

test('a registration for the order of a colleague asks first, and leaves the billing details on record', async ({ browser }) => {
  test.setTimeout(180_000)
  const [melis, rome] = await Promise.all([people.melis, people.rome].map((email) => signIn(browser, email)))
  const stamp = Date.now()
  const tag = letters(stamp)
  const company = `Sample Cargo ${stamp}`
  const registration = (name: string, tin: string, day = '02/01/2027') => alertFile({ type: 'Registration', company, title: 'HACCP Level 3 for Food Manufacturing Training', tin, people: [`${name} ${tag}`], extra: [`Training start date: ${day}`] })

  await readAlert(rome, registration('Juan Dela Cruz', '123-456-789-00000'))
  await rome.getByRole('button', { name: 'Save registration' }).click()
  await rome.getByRole('button', { name: /^Take this lead/ }).click()
  await rome.getByRole('button', { name: 'Create quote' }).click()
  await rome.getByRole('button', { name: 'Submit quotation' }).click()
  await rome.getByRole('button', { name: 'Record customer acceptance' }).click()
  await rome.getByRole('button', { name: 'Create order' }).click()
  await expect(rome).toHaveURL(/\/sales\/orders\/[0-9a-f-]{36}/)

  // Melis does not see that order. The portal names it, and saves nothing before the answer.
  await readAlert(melis, registration('Maria Santos', '999-456-789-00001', '02/03/2027'))
  await expect(melis.getByRole('group', { name: 'What does this registration bring?' })).toHaveCount(0)
  await melis.getByLabel('Name of participant 1').fill(`Maria S. Santos ${tag}`)
  // A session sets the start date. Without the session, the date of the form is back.
  const session = melis.locator('select[name="session_id"]')
  await expect(session).toHaveValue('')
  await session.selectOption({ label: 'Feb 1, 2027 · SES-00002' })
  await expect(melis.locator('input[name="starts_on"]')).toHaveValue('2027-02-01')
  await session.selectOption('')
  await expect(melis.locator('input[name="starts_on"]')).toHaveValue('2027-02-03')
  await melis.getByRole('button', { name: 'Save registration' }).click()
  const question = melis.getByRole('group', { name: /^Do these names belong to ORD-\d{5} of Romely — Sales Supervisor\?$/ })
  await expect(question).toBeVisible()
  // The question belongs to this course. Another course gets its own check.
  const course = melis.getByLabel('Portal course')
  const chosen = await course.inputValue()
  await course.selectOption('none')
  await expect(question).toHaveCount(0)
  await course.selectOption(chosen)
  await question.getByRole('checkbox', { name: 'No, this is a new request.' }).check()

  // A lost connection keeps the corrected check on the screen.
  await melis.route('**/leads/import', (route) => route.request().method() === 'POST' ? route.abort() : route.continue())
  await melis.getByRole('button', { name: 'Save registration' }).click()
  await expect(melis.getByText('Not saved. The server did not answer. Check your connection and save again. Your entries are still here.')).toBeVisible()
  await expect(melis.getByLabel('Name of participant 1')).toHaveValue(`Maria S. Santos ${tag}`)
  await melis.unroute('**/leads/import')
  await melis.getByRole('button', { name: 'Save registration' }).click()
  await expect(melis.getByText(/Registration saved\..*The form has other billing details than the record: TIN, branch code\./)).toBeVisible()

  // The record of the customer stays with the details that Finance knows.
  await rome.goto(new URL(melis.url()).pathname)
  const panel = rome.getByRole('region', { name: 'Sales form: registration' })
  await expect(panel).toContainText('The form had other billing details than the record: TIN, branch code.')
  await rome.getByRole('region', { name: 'Lead details' }).getByRole('link', { name: company }).click()
  await expect(rome.getByRole('region', { name: 'Billing details' })).toContainText('123-456-789-00000')
})
