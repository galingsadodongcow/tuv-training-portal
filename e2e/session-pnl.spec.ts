import { expect, test, type Browser, type Page } from './support/test'

const PASSWORD = process.env.ACADEMY_DEV_PASSWORD ?? 'portaldev123'

async function signedInPage(browser: Browser, email: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage()
  await page.goto('/login')
  await page.locator('input[name="email"]').fill(email)
  await page.locator('input[name="password"]').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
  return page
}

const ADMIN = 'alanclifford.filart@tuv.com'
// A fresh week for each run, far in the future and apart from the other tests.
const week = Math.floor(Date.now() / 60_000) % 2000
const day = new Date(Date.UTC(2161, 0, 5 + week * 7)).toISOString().slice(0, 10) // 5 Jan 2161 is a Monday

async function choose(page: Page, form: string, name: string, label: string) {
  const select = page.locator('form', { hasText: form }).locator(`select[name="${name}"]`)
  await select.selectOption(await select.locator('option').filter({ hasText: label }).first().getAttribute('value'))
}
const saved = (page: Page, text: string | RegExp) => expect(page.getByRole('status').filter({ hasText: text })).toBeVisible()

/** A delivered session of its own: trainer, two confirmed participants, attendance, completed. Returns the session id. */
async function completedSession(admin: Page): Promise<string> {
  const trainer = `Trainer PnL ${Date.now()}`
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
  const id = new URL(admin.url()).pathname.split('/').pop()!
  const path = `/training/sessions/${id}`

  await admin.goto(`/training?view=month&date=${day}&session=${id}`)
  const seats = admin.getByRole('complementary').filter({ hasText: 'Open full session page' }).locator('form', { hasText: 'Venue and seats' })
  await expect(admin.locator('.td[data-ready]')).toBeVisible()
  await seats.locator('input[name="minimum_participants"]').fill('2')
  await seats.getByRole('button', { name: 'Save venue and seats' }).click()
  await saved(admin, 'Venue and seats saved.')

  for (const name of ['PnL Person One', 'PnL Person Two']) {
    await admin.goto(`${path}?tab=participants`)
    const add = admin.locator('form', { hasText: 'Full name' })
    await add.locator('select[name="customer_id"]').selectOption({ index: 1 })
    await add.locator('input[name="full_name"]').fill(name)
    await add.getByRole('button', { name: 'Add to roster' }).click()
    await expect(admin.getByRole('row').filter({ hasText: name })).toBeVisible()
    await admin.getByRole('row').filter({ hasText: name }).getByRole('button', { name: 'Confirm seat' }).click()
    await saved(admin, /Registration confirmed/)
    await expect(admin.getByRole('row').filter({ hasText: name }).getByRole('button', { name: 'Confirm seat' })).toHaveCount(0)
  }

  await admin.goto(`${path}?tab=plan`)
  await admin.getByRole('button', { name: 'Record Go' }).click()
  await saved(admin, /Go decision recorded/)
  await admin.getByRole('button', { name: 'Start session' }).click()
  await expect(admin.getByRole('button', { name: 'Complete session' })).toBeVisible()
  await admin.goto(`${path}?tab=attendance`)
  await admin.getByRole('button', { name: 'Mark all present' }).click()
  await admin.getByRole('button', { name: 'Save attendance' }).click()
  await saved(admin, 'Attendance saved for 2 participants.')
  await admin.getByRole('button', { name: 'Complete session' }).click()
  await expect(admin.getByRole('button', { name: 'Ask for sign-off' })).toBeVisible()
  return id
}

test('before delivery the figures are a forecast and nobody signs', async ({ browser }) => {
  test.setTimeout(90_000)
  const [sales, operations, manager] = await Promise.all([
    signedInPage(browser, 'romely.test@tuv-portal.local'),
    signedInPage(browser, 'alan.test@tuv-portal.local'),
    signedInPage(browser, 'pinky.test@tuv-portal.local'),
  ])
  await sales.goto('/pnl')
  const row = sales.locator('#pnl-all').locator('xpath=ancestor::section').getByRole('row').filter({ hasText: 'Not completed' }).first()
  await row.getByRole('link', { name: /^SES-/ }).click()
  await expect(sales).toHaveURL(/\/pnl\/[0-9a-f-]{36}$/)
  const path = new URL(sales.url()).pathname

  // A formatted amount from a spreadsheet keeps its value.
  await sales.locator('input[name="revenue"]').fill('100,000.00')
  await sales.getByRole('button', { name: 'Save revenue forecast' }).click()
  await expect(sales.getByRole('status')).toContainText('Revenue confirmed.')
  await expect(sales.getByRole('cell', { name: '₱100,000.00', exact: true }).first()).toBeVisible()

  await operations.goto(path)
  for (const [name, amount] of [['trainer_cost', '24,000'], ['venue_cost', '10000'], ['materials_cost', '5000'], ['other_cost', '1000']]) {
    await operations.locator(`input[name="${name}"]`).fill(amount)
  }
  await operations.getByRole('button', { name: 'Save cost forecast' }).click()
  await expect(operations.getByRole('status')).toContainText('Costs confirmed.')
  await expect(operations.getByTestId('pnl-basis')).toHaveText('Forecast PnL')

  // Both figures are in, the session is not delivered: the Manager sees the margin and has nothing to sign.
  await manager.goto(path)
  await expect(manager.getByText('₱60,000.00 (60%)')).toBeVisible()
  await expect(manager.getByRole('button', { name: 'Sign PnL' })).toHaveCount(0)
  await expect(manager.getByTestId('pnl-gaps')).toContainText('The session is not completed yet.')
  await expect(manager.getByTestId('pnl-stage')).not.toHaveAttribute('data-stage', 'pending_manager')
})

test('after delivery both teams confirm, a manager returns and then signs the final PnL', async ({ browser }) => {
  test.setTimeout(240_000)
  const [admin, sales, operations, manager] = await Promise.all([
    signedInPage(browser, ADMIN),
    signedInPage(browser, 'romely.test@tuv-portal.local'),
    signedInPage(browser, 'alan.test@tuv-portal.local'),
    signedInPage(browser, 'pinky.test@tuv-portal.local'),
  ])
  const path = `/pnl/${await completedSession(admin)}`

  const confirmRevenue = async (amount: string) => {
    await sales.goto(path)
    await sales.locator('input[name="revenue"]').fill(amount)
    await sales.locator('textarea[name="difference_reason"]').fill('Two direct registrations invoiced through SAP')
    await sales.getByRole('button', { name: 'Confirm revenue' }).click()
    await expect(sales.getByRole('status')).toContainText('Revenue confirmed.')
  }
  const confirmCosts = async () => {
    await operations.goto(path)
    for (const [name, amount] of [['trainer_cost', '24000'], ['venue_cost', '10000'], ['materials_cost', '5000'], ['other_cost', '1000']]) {
      await operations.locator(`input[name="${name}"]`).fill(amount)
    }
    await operations.getByRole('button', { name: 'Confirm costs' }).click()
    await expect(operations.getByRole('status')).toContainText('ready for sign-off')
  }

  // The session has no order. Revenue above the order value needs a stated reason.
  await sales.goto(path)
  await expect(sales.getByTestId('pnl-stage')).toHaveText('Pending confirmation')
  await expect(sales.getByTestId('pnl-order-value')).toHaveText('₱0.00')
  await sales.locator('input[name="revenue"]').fill('100000')
  await sales.getByRole('button', { name: 'Confirm revenue' }).click()
  await expect(sales.locator('.notice, [role="alert"]').filter({ hasText: 'State the reason for the difference' })).toBeVisible()

  // Neither team sees the other team's form, and the manager cannot sign early.
  await confirmRevenue('100000')
  await expect(sales.getByRole('button', { name: 'Confirm costs' })).toHaveCount(0)
  await manager.goto(path)
  await expect(manager.getByRole('button', { name: 'Sign PnL' })).toHaveCount(0)
  await confirmCosts()
  await expect(operations.getByRole('button', { name: 'Confirm revenue' })).toHaveCount(0)
  await expect(operations.getByTestId('pnl-basis')).toHaveText('Actual PnL')

  await manager.goto('/overview')
  await expect(manager.getByRole('link', { name: /for your sign-off/ })).toBeVisible()
  await manager.goto(path)
  await expect(manager.getByTestId('pnl-stage')).toHaveText('Pending Manager approval')
  await expect(manager.getByText('₱60,000.00 (60%)')).toBeVisible()
  await expect(manager.getByTestId('pnl-difference')).toHaveText('₱100,000.00')
  await expect(manager.getByText('Reason: Two direct registrations invoiced through SAP')).toBeVisible()

  // Figures that change after the manager opened the page cannot be signed unseen.
  await confirmRevenue('90000')
  await manager.getByRole('button', { name: 'Sign PnL' }).click()
  await expect(manager.getByText('The figures changed after you opened this page. Review them again')).toBeVisible()

  await manager.locator('textarea[name="reason"]').fill('Check the venue cost')
  await manager.getByRole('button', { name: 'Return PnL' }).click()
  await expect(manager.getByText('PnL returned to Sales and Operations.')).toBeVisible()

  await confirmRevenue('90000')
  await expect(sales.getByText('Check the venue cost')).toBeVisible()
  await confirmCosts()
  await manager.goto(path)
  await manager.getByRole('button', { name: 'Sign PnL' }).click()
  await expect(manager.getByText('PnL signed.')).toBeVisible()
  await expect(manager.getByTestId('pnl-stage')).toHaveText('Approved final PnL')

  await sales.goto(path)
  await expect(sales.getByRole('button', { name: 'Confirm revenue' })).toHaveCount(0)
})

test('a sales rep has no access to PnL', async ({ browser }) => {
  const rep = await signedInPage(browser, 'melis.test@tuv-portal.local')
  await expect(rep.getByRole('link', { name: 'PnL' })).toHaveCount(0)
  await rep.goto('/pnl')
  await expect(rep).not.toHaveURL(/\/pnl/)
})
