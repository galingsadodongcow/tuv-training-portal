import { expect, test, type Browser, type Page } from './support/test'

const PASSWORD = process.env.ACADEMY_DEV_PASSWORD ?? 'portaldev123'
const ADMIN = 'alanclifford.filart@tuv.com'
const REP = 'melis.test@tuv-portal.local'
const stamp = `${Date.now()}`.slice(-7)

async function signedInPage(browser: Browser, email: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage()
  await page.goto('/login')
  await page.locator('input[name="email"]').fill(email)
  await page.locator('input[name="password"]').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
  return page
}

async function ask(page: Page, title: string, priority: string, date?: string) {
  await page.goto('/marketing/requests?new=1')
  const form = page.getByRole('form', { name: 'New request' })
  await form.locator('input[name="title"]').fill(title)
  await form.locator('select[name="kind"]').selectOption('social_post')
  await form.locator('select[name="priority"]').selectOption(priority)
  if (date) await form.locator('input[name="needed_by"]').fill(date)
  await form.getByRole('button', { name: 'Send request' }).click()
  await expect(page.locator('.notice').filter({ hasText: 'Request sent to Marketing.' })).toBeVisible()
}

test('Marketing asks a question, and the person who asked answers on the request', async ({ browser }) => {
  const [rep, marketing] = await Promise.all([signedInPage(browser, REP), signedInPage(browser, ADMIN)])
  const title = `Question flow ${stamp}`
  await ask(rep, title, 'normal')
  const line = (page: Page) => page.getByRole('row').filter({ hasText: title })

  await rep.goto(`/marketing/requests?q=${encodeURIComponent(title)}`)
  await line(rep).getByRole('link', { name: /^Open MKT-/ }).click()
  await expect(rep.getByText('With Marketing. Nothing to do for you.')).toBeVisible()
  await expect(rep.getByRole('form', { name: 'Answer Marketing' })).toHaveCount(0)

  await marketing.goto(`/marketing/requests?q=${encodeURIComponent(title)}`)
  await line(marketing).getByRole('link', { name: /^Open MKT-/ }).click()
  await marketing.getByRole('link', { name: 'Wait for information' }).click()
  const wait = marketing.getByRole('form', { name: 'Wait for information' })
  await wait.locator('textarea[name="note"]').fill('Which logo do we use?')
  await wait.getByRole('button', { name: 'Wait for information' }).click()
  await expect(marketing.getByRole('region', { name: 'Request' })).toContainText('Awaiting information')

  // The request stays among the open ones, and the button of the person who asked says what to do.
  await rep.goto(`/marketing/requests?q=${encodeURIComponent(title)}`)
  await expect(line(rep)).toContainText('Which logo do we use?')
  await line(rep).getByRole('link', { name: /^Answer MKT-/ }).click()
  const answer = rep.getByRole('form', { name: 'Answer Marketing' })
  await answer.locator('textarea[name="answer"]').fill('The blue logo from the shared folder.')
  await answer.getByRole('button', { name: 'Send the answer' }).click()
  await expect(rep.getByText('Answer sent. Marketing continues the work.')).toBeVisible()
  await expect(rep.getByRole('form', { name: 'Answer Marketing' })).toHaveCount(0)

  await marketing.reload()
  const history = marketing.getByRole('region', { name: 'History' })
  await expect(history.getByRole('cell', { name: 'Information given', exact: true })).toBeVisible()
  await expect(history).toContainText('The blue logo from the shared folder.')
})

test('priorities sort by weight, and an asked date stays agreed', async ({ browser }) => {
  const rep = await signedInPage(browser, REP)
  const word = `Weight ${stamp}`
  const date = new Date(Date.now() + 40 * 86_400_000).toISOString().slice(0, 10)
  for (const priority of ['low', 'critical', 'normal', 'high']) await ask(rep, `${word} ${priority}`, priority, date)
  await rep.goto(`/marketing/requests?q=${encodeURIComponent(word)}&sort=priority&dir=asc`)
  const rows = rep.getByRole('row').filter({ hasText: word })
  await expect(rows).toHaveCount(4)
  for (const [index, priority] of ['critical', 'high', 'normal', 'low'].entries()) await expect(rows.nth(index)).toContainText(`${word} ${priority}`)
  await expect(rows.first()).toContainText('Agreed date')
})

test('a person without Marketing access gets no import buttons', async ({ browser }) => {
  const rep = await signedInPage(browser, REP)
  await rep.goto('/marketing/reconciliation?view=imports')
  await expect(rep.getByRole('navigation', { name: 'Reconciliation views' })).toBeVisible()
  await expect(rep.getByRole('link', { name: /Load PIMCore products/ })).toHaveCount(0)
  await expect(rep.getByText('No file has been loaded yet.')).toHaveCount(0)
})
