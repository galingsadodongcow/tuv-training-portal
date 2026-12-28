import { expect, test, type Browser, type Page } from './support/test'

// The certificate path of one session of its own, from a new draft to issued certificates:
// Operations prepares, a manager decides on missed time and signs off, Operations issues.

const PASSWORD = process.env.ACADEMY_DEV_PASSWORD ?? 'portaldev123'
const ADMIN = 'alanclifford.filart@tuv.com'
const MANAGER = 'pinky.test@tuv-portal.local'

// A fresh week for each run, far in the future and apart from the other tests.
const week = Math.floor(Date.now() / 60_000) % 2000
const day = new Date(Date.UTC(2121, 0, 6 + week * 7)).toISOString().slice(0, 10) // 6 Jan 2121 is a Monday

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

const saved = (page: Page, text: string | RegExp) => expect(page.getByRole('status').filter({ hasText: text })).toBeVisible()

test('missed time waits for the manager, and no certificate is issued before the sign-off', async ({ browser }) => {
  test.setTimeout(180_000)
  const admin = await signedIn(browser, ADMIN)
  const trainer = `Trainer Signoff ${Date.now()}`

  // A trainer who may teach the course, and a draft session with that trainer.
  await admin.goto('/administration?tab=trainers&add=trainer')
  await admin.locator('form', { hasText: 'Create trainer' }).locator('input[name="name"]').fill(trainer)
  await admin.getByRole('button', { name: 'Create trainer' }).click()
  await expect(admin.getByRole('row').filter({ hasText: trainer })).toBeVisible()
  await admin.getByRole('link', { name: `Add qualification for ${trainer}` }).click()
  await choose(admin, 'Add qualification', 'trainer_id', trainer)
  await choose(admin, 'Add qualification', 'course_id', 'ISO-9001-IA')
  await admin.getByRole('button', { name: 'Add qualification' }).click()
  await expect(admin.getByRole('row').filter({ hasText: trainer })).toContainText('ISO-9001-IA')

  await admin.goto('/training')
  const create = admin.locator('form', { hasText: 'Create draft session' })
  await choose(admin, 'Create draft session', 'course_id', 'ISO-9001-IA ')
  await create.locator('select[name="learning_type"]').selectOption('virtual')
  await choose(admin, 'Create draft session', 'trainer_id', trainer)
  await choose(admin, 'Create draft session', 'venue_id', 'Microsoft Teams Classroom')
  await create.locator('input[name="capacity"]').fill('20')
  await create.locator('input[name="starts_at"]').fill(`${day}T08:30`)
  await create.locator('input[name="ends_at"]').fill(`${day}T16:30`)
  await create.getByRole('button', { name: 'Create draft session' }).click()
  await expect(admin.getByText('Session created as draft inventory.')).toBeVisible()
  // The answer can show a moment before the address changes.
  await expect(admin).toHaveURL(/\/training\/sessions\/[0-9a-f-]{36}/)
  const id = new URL(admin.url()).pathname.split('/').pop()!
  const number = (await admin.locator('.page-heading').innerText()).match(/SES-\d{5}/)![0]
  const path = `/training/sessions/${id}`

  // Two seats are enough for Go on this session.
  await admin.goto(`/training?view=month&date=${day}&session=${id}`)
  const seats = admin.getByRole('complementary').filter({ hasText: 'Open full session page' }).locator('form', { hasText: 'Venue and seats' })
  await expect(admin.locator('.td[data-ready]')).toBeVisible()
  await seats.locator('input[name="minimum_participants"]').fill('2')
  await seats.getByRole('button', { name: 'Save venue and seats' }).click()
  await saved(admin, 'Venue and seats saved.')

  // Two named participants with confirmed seats.
  let customerName = ''
  for (const name of ['Signoff Full Days', 'Signoff Missed Time']) {
    await admin.goto(`${path}?tab=participants`)
    const add = admin.locator('form', { hasText: 'Add to roster' })
    const customer = add.locator('select[name="customer_id"]')
    await customer.selectOption({ index: 1 })
    customerName = (await customer.locator('option').nth(1).innerText()).trim()
    await add.locator('input[name="full_name"]').fill(name)
    await add.getByRole("button", { name: "Add to roster" }).click()
    await expect(admin.getByRole('row').filter({ hasText: name })).toBeVisible()
    await admin.getByRole('row').filter({ hasText: name }).getByRole('button', { name: 'Confirm seat' }).click()
    // Wait for the save itself. The button also leaves the page while the save runs, and a move away then cancels it.
    await saved(admin, /Registration confirmed/)
    await expect(admin.getByRole('row').filter({ hasText: name }).getByRole('button', { name: 'Confirm seat' })).toHaveCount(0)
  }

  await admin.goto(`${path}?tab=plan`)
  await admin.getByRole('button', { name: 'Record Go' }).click()
  await saved(admin, /Go decision recorded/)
  await admin.getByRole('button', { name: 'Start session' }).click()
  await expect(admin.getByRole('button', { name: 'Complete session' })).toBeVisible()

  // One participant attended all days, one missed time. The course has no assessment.
  await admin.goto(`${path}?tab=attendance`)
  const row = (page: Page, name: string) => page.locator('tr[data-participant]').filter({ hasText: name })
  const missed = row(admin, 'Signoff Missed Time')
  await missed.locator('[data-field="attendance"]').selectOption('partial')
  await missed.locator('[data-field="minutes"]').fill('200')
  await admin.getByRole('button', { name: 'Mark all present' }).click()
  await expect(row(admin, 'Signoff Full Days').locator('[data-field="assessment"]')).toHaveValue('not_required')
  await expect(missed.locator('[data-field="attendance"]')).toHaveValue('partial')
  await admin.getByRole('button', { name: 'Save attendance' }).click()
  await saved(admin, 'Attendance saved for 2 participants.')
  await admin.getByRole('button', { name: 'Complete session' }).click()
  await expect(admin.getByRole('button', { name: 'Ask for sign-off' })).toBeVisible()

  // One minute short of the full time, marked present: the minutes decide, so the row is partial and waits for a manager.
  const full = Number(await missed.locator('[data-field="minutes"]').getAttribute('max'))
  await missed.locator('[data-field="attendance"]').selectOption('present')
  await missed.locator('[data-field="minutes"]').fill(String(full - 1))
  await missed.locator('[data-field="detail"]').selectOption('early_departure')
  await admin.getByRole('button', { name: 'Save attendance' }).click()
  await saved(admin, '1 participant marked present attended less than the full time and now shows as partial.')
  await expect(missed.locator('[data-field="attendance"]')).toHaveValue('partial')
  await expect(missed.locator('[data-field="detail"]')).toHaveValue('early_departure')
  await expect(admin.getByTestId('attendance-rule')).toContainText('a certificate needs the full')

  // Operations cannot issue or decide. It asks for the sign-off.
  const certificates = (page: Page) => page.locator('section[aria-labelledby="certificate-title"]')
  await expect(certificates(admin).getByRole('row').filter({ hasText: 'Signoff Missed Time' })).toContainText('A manager decides')
  await expect(certificates(admin).getByRole('row').filter({ hasText: 'Signoff Missed Time' })).toContainText('Pending Manager review')
  await expect(certificates(admin).getByRole('row').filter({ hasText: 'Signoff Full Days' })).toContainText('Eligible for certification')
  await expect(admin.getByRole('button', { name: /Issue/ })).toHaveCount(0)
  await expect(admin.getByText('Grant certificate')).toHaveCount(0)
  await admin.getByRole('button', { name: 'Ask for sign-off' }).click()
  await expect(admin.locator('.next-action')).toContainText('Waiting for sign-off')
  await expect(admin.getByRole('button', { name: /Issue|Sign off/ })).toHaveCount(0)

  // The manager finds both requests on the reports page, grants the certificate and signs.
  const manager = await signedIn(browser, MANAGER)
  await manager.goto('/overview')
  await expect(manager.locator('section[aria-labelledby="missed-time-title"]').getByRole('row').filter({ hasText: number })).toContainText('Signoff Missed Time')
  await manager.locator('section[aria-labelledby="certificate-signoff-title"]').getByRole('link', { name: number }).click()
  await expect(manager.locator('.next-action')).toContainText('1 participant missed time and waits for your decision')
  await certificates(manager).locator('summary', { hasText: 'Grant certificate' }).click()
  await certificates(manager).locator('input[name="reason"]').fill('Missed half a day, covered in a catch-up session')
  await certificates(manager).getByRole('button', { name: 'Grant certificate' }).click()
  await saved(manager, 'Certificate granted.')
  await expect(certificates(manager).getByRole('row').filter({ hasText: 'Signoff Missed Time' })).toContainText('Granted after missed time')
  await manager.getByRole('button', { name: 'Sign off 2 certificates' }).click()
  await saved(manager, 'Certificates signed off.')
  await expect(manager.getByRole('button', { name: /Issue/ })).toHaveCount(0)

  // Now Operations issues both.
  await admin.goto(`${path}?tab=attendance`)
  await expect(admin.locator('.next-action')).toContainText('signed off')
  await admin.getByRole('button', { name: 'Issue all eligible certificates' }).click()
  await saved(admin, /2 eligible certificates issued/)
  await expect(certificates(admin).getByRole('link', { name: /^CERT-\d+$/ })).toHaveCount(2)

  // The certificate of a public session opens, names the customer and the trainer, and downloads.
  await certificates(admin).getByRole('link', { name: /^CERT-\d+$/ }).first().click()
  await expect(admin.getByRole('heading', { level: 1, name: /^CERT-\d+$/ })).toBeVisible()
  await expect(admin.getByRole('region', { name: 'Certificate preview' })).toContainText(`Delivered for ${customerName}`)
  await expect(admin.getByText(trainer)).toBeVisible()
  const pdf = await admin.request.get((await admin.getByRole('link', { name: 'Download PDF' }).getAttribute('href'))!)
  expect(pdf.status()).toBe(200)
  expect((await pdf.body()).subarray(0, 5).toString()).toBe('%PDF-')
})

test('the attendance rule of a course is set in Setup with the name of its approver', async ({ browser }) => {
  test.setTimeout(90_000)
  const admin = await signedIn(browser, ADMIN)

  // A course no other test uses. Set a rule and put it back.
  const setRule = async (percent: string, allowed: string, note: string) => {
    await admin.goto('/administration?tab=catalogue&q=ESG-FOUND')
    await admin.getByRole('link', { name: /attendance rule for/ }).first().click()
    const form = admin.getByRole('form', { name: 'Set attendance rule' })
    await form.locator('input[name="minimum_percent"]').fill(percent)
    await form.locator('select[name="override_allowed"]').selectOption(allowed)
    await form.locator('input[name="note"]').fill(note)
    await form.getByRole('button', { name: 'Save attendance rule' }).click()
    await saved(admin, 'Attendance rule saved.')
  }
  await setRule('100', 'false', 'Browser test of the rule form')
  await expect(admin.getByRole('link', { name: /attendance rule for/ }).first()).toHaveText('100%, no override')
  await setRule('', 'true', 'Browser test put the rule back')
  await expect(admin.getByRole('link', { name: /attendance rule for/ }).first()).toHaveText('Not set')
})
