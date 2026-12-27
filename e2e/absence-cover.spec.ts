import { expect, test, type Browser, type Page } from './support/test'

// Absence and cover. The database rule file 0025 holds the exact rules, including the days and the refused roles.

const PASSWORD = process.env.ACADEMY_DEV_PASSWORD ?? 'portaldev123'

async function signedIn(browser: Browser, email: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage()
  await page.goto('/login')
  await page.locator('input[name="email"]').fill(email)
  await page.locator('input[name="password"]').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
  return page
}

const manilaDay = (offset: number) => new Date(Date.now() + 8 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10)

test('a sales member names a cover, sees it on My Work, and ends it', async ({ browser }) => {
  const [supervisor, rep] = await Promise.all([signedIn(browser, 'romely.test@tuv-portal.local'), signedIn(browser, 'melis.test@tuv-portal.local')])
  await rep.goto('/preferences')
  await rep.getByRole('link', { name: 'Plan an absence' }).click()
  await expect(rep.getByRole('heading', { level: 1, name: 'Absence and cover' })).toBeVisible()
  // A run that stopped halfway leaves a cover behind.
  const mine = rep.getByRole('table', { name: 'Covers' }).getByRole('row').filter({ hasText: 'Sales work' }).getByRole('button', { name: /^End the cover/ })
  if (await mine.count()) { await mine.first().click(); await expect(rep.getByText('Cover ended.')).toBeVisible() }

  const plan = rep.getByRole('form', { name: 'Plan a cover' })
  // The list holds colleagues with the same role, and not the person who is away.
  const colleagues = plan.locator('select[name="delegate_id"] option')
  await expect(colleagues.filter({ hasText: 'Romely' })).toHaveCount(1)
  await expect(colleagues.filter({ hasText: 'Pinky' })).toHaveCount(0)
  await expect(colleagues.filter({ hasText: 'Melis' })).toHaveCount(0)
  await plan.locator('select[name="delegate_id"]').selectOption({ label: await colleagues.filter({ hasText: 'Romely' }).innerText() })
  await plan.locator('input[name="ends_on"]').fill(manilaDay(2))
  await plan.getByRole('button', { name: 'Save cover' }).click()
  await expect(rep.getByText('Cover saved. It ends by itself after the last day.')).toBeVisible()
  await expect(rep.getByRole('table', { name: 'Covers' }).getByRole('row').filter({ hasText: 'Running' }).filter({ hasText: 'You' })).toHaveCount(1)

  // A second cover for the same days is refused with the reason, and the entries stay in the form.
  await plan.locator('select[name="delegate_id"]').selectOption({ label: await colleagues.filter({ hasText: 'Romely' }).innerText() })
  await plan.locator('input[name="ends_on"]').fill(manilaDay(1))
  await plan.getByRole('button', { name: 'Save cover' }).click()
  await expect(rep.getByText('A colleague already covers this work in that period.')).toBeVisible()
  await expect(plan.locator('input[name="ends_on"]')).toHaveValue(manilaDay(1))

  await supervisor.goto('/my-work')
  const note = supervisor.getByRole('status').filter({ hasText: 'You cover for' })
  await expect(note).toContainText('Melis')
  await note.getByRole('link', { name: 'Open their leads' }).click()
  await expect(supervisor).toHaveURL(/\/leads\?owner=[0-9a-f-]{36}/)
  await rep.goto('/my-work')
  await expect(rep.getByRole('status').filter({ hasText: 'covers for you until' })).toBeVisible()

  await rep.goto('/absence')
  await mine.first().click()
  await expect(rep.getByText('Cover ended.')).toBeVisible()
  await supervisor.goto('/my-work')
  await expect(supervisor.getByRole('heading', { level: 1, name: 'To do' })).toBeVisible()
  await expect(supervisor.getByText('You cover for')).toHaveCount(0)
})

test('the auditor reads covers and plans none', async ({ browser }) => {
  const auditor = await signedIn(browser, 'qa-axe-bot@tuv-training-portal.netlify.app')
  await auditor.goto('/absence')
  await expect(auditor.getByText('You read the covers here.')).toBeVisible()
  await expect(auditor.getByRole('button', { name: 'Save cover' })).toHaveCount(0)
})
