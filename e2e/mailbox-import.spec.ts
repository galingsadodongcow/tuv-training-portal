import { burn } from '@kenjiuno/msgreader/lib/Burner.js'
import { TypeEnum } from '@kenjiuno/msgreader/lib/Reader.js'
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

// All customer details are made up. This repository is public.
function outlookFile(subject: string, lines: string[]) {
  const text = (name: string, value: string) => {
    const bytes = new Uint8Array(Buffer.from(value, 'utf16le'))
    return { name, type: TypeEnum.DOCUMENT, binaryProvider: () => bytes, length: bytes.length }
  }
  const file = burn([
    { name: 'Root Entry', type: TypeEnum.ROOT, length: 0, children: [1, 2] },
    text('__substg1.0_0037001F', subject),
    text('__substg1.0_1000001F', lines.join('\r\n')),
  ])
  return { name: 'email.msg', mimeType: 'application/vnd.ms-outlook', buffer: Buffer.from(file) }
}

async function readEmail(page: Page, file: ReturnType<typeof outlookFile>) {
  await page.goto('/leads/import')
  await page.locator('input[type="file"]').setInputFiles(file)
  await page.getByRole('button', { name: 'Read email' }).click()
}

test('a webshop order is imported, taken by a rep, quoted, and reassigned', async ({ browser }) => {
  const booking = String(Date.now())
  const company = `Example College ${booking}`
  const file = outlookFile(`Details of your booking ${booking}`, [
    `Below you will receive all the details you need for your booking ${booking}:`, '',
    'Address of your company / authority', company, '1 Sample St', '1000 Manila', '',
    'Your contact data', 'Alex Santos', '09170000000', 'alex@example.com', '',
    'Your VAT ID: 000', '', 'Payment method: Invoice', '',
    'ISO 9001 Awareness (Event number: UNKNOWN-1)', '',
    '02/15/2027 – 02/15/2027', 'Virtual Classroom', 'Virtual learning', '₱5,000.00', 'Net price (plus VAT)', '₱5,600.00', 'Gross price (including VAT)',
    '1 Participants', 'Participant:', 'Alex Santos, E-Mail-Adresse: alex@example.com, Remark: ', '',
    'Sample e-learning (Event number: UNKNOWN-2)', '',
    'Always available', 'Online', 'E-learning', '₱50,000.00', 'Net price (plus VAT)', '₱56,000.00', 'Gross price (including VAT)',
    '1 Participants', 'Participant:', 'Alex Santos, E-Mail-Adresse: alex@example.com, Remark: ', '',
    'Order total: ₱55,000.00 excl. VAT, ₱61,600.00 incl. VAT', '',
  ])
  const [melis, rome, joane, pinky] = await Promise.all(['melis', 'romely', 'joane', 'pinky'].map((name) => signIn(browser, `${name}.test@tuv-portal.local`)))

  await readEmail(melis, file)
  await expect(melis.getByRole('heading', { name: '2. Check the webshop order' })).toBeVisible()
  await expect(melis.locator('input[name="customer_name"]')).toHaveValue(company)
  await melis.locator('select[name="course_id"]').nth(1).selectOption({ index: 1 })
  await melis.getByRole('button', { name: 'Save webshop order' }).click()
  await expect(melis.getByText('Webshop order saved.')).toBeVisible()
  const leadPath = new URL(melis.url()).pathname

  // The same booking is refused the second time.
  await readEmail(melis, file)
  await melis.getByRole('button', { name: 'Save webshop order' }).click()
  await expect(melis.getByText(/already in the portal as INQ-/)).toBeVisible()

  // Melis takes it. Other people keep seeing it, with her name and without her actions.
  await melis.goto(leadPath)
  await melis.getByRole('button', { name: /^Take this lead, INQ-/ }).click()
  await expect(melis.getByText('The lead is yours.')).toBeVisible()
  for (const page of [joane, pinky]) {
    await page.goto(leadPath)
    await expect(page.getByRole('complementary', { name: 'Lead actions' })).toContainText('Melis — Sales')
    await expect(page.getByRole('button', { name: /^Take this lead|Create quote|Save owner/ })).toHaveCount(0)
    await expect(page.getByRole('region', { name: 'Webshop order' })).toContainText(booking)
  }
  // Participant contact details stay with the owner, supervisors, Administrators and Operations.
  await expect(joane.getByRole('region', { name: 'Webshop order' }).getByRole('table')).toContainText('alex@example.com')
  await expect(pinky.getByRole('region', { name: 'Webshop order' }).getByRole('table')).not.toContainText('alex@example.com')

  // The quotation starts with the matched e-learning course and flags the missing one.
  await melis.goto(leadPath)
  await expect(melis.getByRole('region', { name: 'Webshop order' }).getByRole('table')).toContainText('alex@example.com')
  await melis.getByRole('button', { name: 'Create quote' }).click()
  await expect(melis.getByRole('region', { name: 'Commercial lines' })).toContainText('E-learning')
  await expect(melis.getByText('The webshop order total is ₱55,000.00 excluding VAT. This quotation adds up to ₱50,000.00.')).toBeVisible()

  // Rome reassigns after the quotation exists, and the quotation moves to the new owner.
  await rome.goto(leadPath)
  await rome.getByText('Reassign').click()
  await rome.getByRole('combobox', { name: /^New owner/ }).selectOption({ label: await rome.locator('.topbar-user span').first().innerText() })
  await rome.getByRole('button', { name: 'Save owner' }).click()
  await expect(rome.getByText('Lead assigned.')).toBeVisible()
  await rome.getByRole('link', { name: /^Open Q-/ }).click()
  await expect(rome.getByText(/^Owned by Romely/)).toBeVisible()

  // Melis is now another rep: the lead stays visible, the work does not.
  await melis.goto(leadPath)
  await expect(melis.getByRole('complementary', { name: 'Lead actions' })).toContainText('Romely')
  await expect(melis.getByRole('region', { name: 'Webshop order' })).toContainText(booking)
  await expect(melis.getByRole('region', { name: 'Webshop order' }).getByRole('table')).not.toContainText('alex@example.com')
  await expect(melis.getByRole('button', { name: /^Take this lead|Create quote|Save owner/ })).toHaveCount(0)
  await expect(melis.getByRole('link', { name: /^Open Q-/ })).toHaveCount(0)
})

test('a training request is imported as an online enquiry', async ({ browser }) => {
  const company = `Example Works ${Date.now()}`
  const page = await signIn(browser, 'melis.test@tuv-portal.local')
  await readEmail(page, outlookFile('New request', [
    'New request for an in-house seminar or for a bookable seminar date: ', 'Sample Transition', '',
    'Interested in: In-house offer', '', 'Number of participants: 80', '',
    'Your questions or requests: ', 'Which dates are available?', '',
    'I would like an individual adjustment of the course: No', '',
    'Address of your company / authority \t', `Company\t ${company}\t `, 'Street\t 2 Sample Park\t ', 'ZIP Code\t 4000\t ', 'City\t Cavite\t ', 'Country\t PH\t ', '',
    'Where should the course take place? \t', 'Selection\t Address as above\t ', '',
    'Your contact details \t', 'Firstname\t Robin\t ', 'Lastname\t Reyes\t ', 'E-mail\t robin@example.com\t ', 'Phone\t 09180000000\t ', '',
  ]))
  await page.getByRole('button', { name: 'Save online enquiry' }).click()
  await expect(page.getByText('Online enquiry saved.')).toBeVisible()
  await expect(page.getByRole('heading', { name: company })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Online enquiry' })).toContainText('Which dates are available?')
})

test('a file that is not an Outlook message is refused', async ({ browser }) => {
  const page = await signIn(browser, 'melis.test@tuv-portal.local')
  await readEmail(page, { name: 'note.msg', mimeType: 'text/plain', buffer: Buffer.from('hello') })
  await expect(page.getByText('Choose an Outlook message file (.msg).')).toBeVisible()
})
