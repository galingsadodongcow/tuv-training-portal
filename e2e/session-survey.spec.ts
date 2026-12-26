import { expect, test, type Browser, type Page } from '@playwright/test'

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

const inTwoWeeks = () => new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10)

test('a participant answers without an account and only operations and managers read it', async ({ browser }) => {
  test.setTimeout(90_000)
  const comment = `Clear examples ${Date.now()}`
  const [operations, manager, rep] = await Promise.all([
    signedInPage(browser, 'alan.test@tuv-portal.local'),
    signedInPage(browser, 'pinky.test@tuv-portal.local'),
    signedInPage(browser, 'melis.test@tuv-portal.local'),
  ])

  // The sample session needs to have started. A repeat run finds it started already.
  await operations.goto('/pnl')
  const href = await operations.getByRole('link', { name: 'SES-00001' }).first().getAttribute('href')
  const sessionId = href?.split('/').pop()
  // The session page opens on the tab that fits its status, so name the Plan tab.
  await operations.goto(`/training/sessions/${sessionId}?tab=plan`)
  // Pages stream in behind a loading screen, so wait for the controls before reading them.
  await expect(operations.getByRole('heading', { name: 'Session controls' })).toBeVisible()
  const start = operations.getByRole('button', { name: 'Start session' })
  if (await start.count()) {
    await start.click()
    await expect(operations.getByRole('button', { name: 'Complete session' })).toBeVisible()
  }

  const path = `/evaluations/${sessionId}`
  await operations.goto(path)
  await expect(operations.getByRole('heading', { level: 1 })).toBeVisible()
  const closeSurvey = operations.getByRole('button', { name: 'Close survey' })
  if (!await closeSurvey.count()) {
    await operations.locator('input[name="closes_on"]').fill(inTwoWeeks())
    await operations.getByRole('button', { name: /(Open|Reopen) survey/ }).click()
    await expect(operations.getByText('Survey open. Send the link to the participants.')).toBeVisible()
  }
  const link = new URL(await operations.getByLabel('Survey link').inputValue()).pathname
  expect(link).toMatch(/^\/survey\/[0-9a-f-]{36}$/)

  const participant = await (await browser.newContext()).newPage()
  await participant.goto(link)
  await expect(participant.getByRole('heading', { level: 1 })).toBeVisible()
  for (const name of ['course_rating', 'trainer_rating', 'materials_rating', 'logistics_rating']) {
    await participant.locator(`input[name="${name}"][value="5"]`).check()
  }
  await participant.locator('input[name="recommend_score"][value="9"]').check()
  await participant.locator('textarea[name="liked"]').fill(comment)
  await participant.getByRole('button', { name: 'Send answers' }).click()
  await expect(participant.getByRole('heading', { name: 'Thank you for your feedback' })).toBeVisible()

  // The link opens the survey and nothing else.
  await participant.goto('/evaluations')
  await expect(participant).toHaveURL(/\/login/)

  await manager.goto(path)
  await expect(manager.getByText(comment)).toBeVisible()
  await expect(manager.getByRole('button', { name: 'Close survey' })).toHaveCount(0)
  await rep.goto(path)
  await expect(rep).not.toHaveURL(/\/evaluations/)

  await operations.goto(path)
  await closeSurvey.click()
  await expect(operations.getByText('Survey closed.')).toBeVisible()
  await participant.goto(link)
  await expect(participant.getByRole('heading', { name: 'This survey is closed' })).toBeVisible()
})

test('an unknown survey link shows a plain message', async ({ page }) => {
  for (const token of ['not-a-token', '00000000-0000-4000-8000-000000000000']) {
    await page.goto(`/survey/${token}`)
    await expect(page.getByRole('heading', { name: 'This survey link does not work' })).toBeVisible()
  }
})
