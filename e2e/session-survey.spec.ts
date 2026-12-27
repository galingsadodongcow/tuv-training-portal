import { expect, test, type Browser, type Page } from './support/test'
import { deliveredSession, saved } from './support/deliveredSession'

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

// A fresh week for each run, apart from the other tests.
const week = Math.floor(Date.now() / 60_000) % 2000
const day = new Date(Date.UTC(2211, 0, 7 + week * 7)).toISOString().slice(0, 10) // 7 Jan 2211 is a Monday

test('each participant answers once with a personal link, and results open after the close', async ({ browser }) => {
  test.setTimeout(240_000)
  const comment = `Clear examples ${Date.now()}`
  const [operations, manager, rep] = await Promise.all([
    signedInPage(browser, 'alanclifford.filart@tuv.com'),
    signedInPage(browser, 'pinky.test@tuv-portal.local'),
    signedInPage(browser, 'melis.test@tuv-portal.local'),
  ])
  const names = ['Survey Person One', 'Survey Person Two', 'Survey Person Three']
  const path = `/evaluations/${await deliveredSession(operations, day, names)}`

  await operations.goto(path)
  await operations.locator('input[name="closes_on"]').fill(inTwoWeeks())
  await operations.getByRole('button', { name: 'Open survey' }).click()
  await saved(operations, 'Survey open. Make the links next.')
  await operations.getByRole('button', { name: 'Make 3 links' }).click()
  await saved(operations, '3 links made.')
  const links: string[] = []
  for (const name of names) {
    const link = new URL(await operations.getByRole('textbox', { name }).inputValue()).pathname
    expect(link).toMatch(/^\/survey\/[0-9a-f-]{36}$/)
    links.push(link)
  }
  expect(new Set(links).size).toBe(3)

  // The links show once. A lost one is replaced, and the earlier one stops working.
  await operations.reload()
  await expect(operations.getByText('3 of 3 participants have a link.')).toBeVisible()
  await expect(operations.getByRole('textbox', { name: names[0] })).toHaveCount(0)
  await operations.locator('summary', { hasText: 'Replace a lost link' }).click()
  await operations.locator('select[name="participant_id"]').selectOption({ label: names[2] })
  await operations.getByRole('button', { name: 'Make a new link' }).click()
  await saved(operations, 'New link made.')
  const replaced = links[2]
  links[2] = new URL(await operations.getByRole('textbox', { name: names[2] }).inputValue()).pathname

  const participant = await (await browser.newContext()).newPage()
  await participant.goto(replaced)
  await expect(participant.getByRole('heading', { name: 'This survey link does not work' })).toBeVisible()
  const answer = async (link: string, text: string) => {
    await participant.goto(link)
    for (const name of ['course_rating', 'trainer_rating', 'materials_rating', 'logistics_rating']) {
      await participant.locator(`input[name="${name}"][value="5"]`).check()
    }
    await participant.locator('input[name="recommend_score"][value="9"]').check()
    await participant.locator('textarea[name="liked"]').fill(text)
    await participant.getByRole('button', { name: 'Send answers' }).click()
    await expect(participant.getByRole('heading', { name: 'Thank you for your feedback' })).toBeVisible()
  }
  await answer(links[0], comment)
  await participant.goto(links[0])
  await expect(participant.getByRole('heading', { name: 'You answered this survey already' })).toBeVisible()
  // On a phone: nothing sideways, and an answer without a rating stays on the page with the entries.
  await participant.setViewportSize({ width: 390, height: 844 })
  await participant.goto(links[1])
  expect(await participant.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1)
  await participant.locator('input[name="course_rating"][value="5"]').check()
  await participant.getByRole('button', { name: 'Send answers' }).click()
  await expect(participant.getByRole('heading', { name: 'Thank you for your feedback' })).toHaveCount(0)
  expect(await participant.locator('input[name="trainer_rating"]').first().evaluate((field: HTMLInputElement) => field.validity.valueMissing)).toBe(true)
  await expect(participant.locator('input[name="course_rating"][value="5"]')).toBeChecked()
  await answer(links[1], 'Second answer')

  // The link opens the survey and nothing else.
  await participant.goto('/evaluations')
  await expect(participant).toHaveURL(/\/login/)

  // While the survey is open nobody reads an answer.
  await manager.goto(path)
  await expect(manager.getByText('2 of 3 answered')).toBeVisible()
  await expect(manager.getByText('Results show after the survey closes')).toBeVisible()
  await expect(manager.getByText(comment)).toHaveCount(0)
  await answer(links[2], 'Third answer')

  await operations.goto(path)
  await operations.getByRole('button', { name: 'Close survey' }).click()
  await saved(operations, 'Survey closed.')
  await expect(operations.getByText('The results are open, so this survey stays closed.')).toBeVisible()
  await manager.goto(path)
  await expect(manager.getByText(comment)).toBeVisible()
  await expect(manager.getByText('3 of 3 answered')).toBeVisible()
  await expect(manager.getByRole('button', { name: 'Close survey' })).toHaveCount(0)
  await rep.goto(path)
  await expect(rep).not.toHaveURL(/\/evaluations/)
})

test('an unknown survey link shows a plain message', async ({ page }) => {
  for (const token of ['not-a-token', '00000000-0000-4000-8000-000000000000']) {
    await page.goto(`/survey/${token}`)
    await expect(page.getByRole('heading', { name: 'This survey link does not work' })).toBeVisible()
  }
})
