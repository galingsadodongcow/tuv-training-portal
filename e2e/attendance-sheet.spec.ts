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

async function sampleSessionPath(page: Page): Promise<string> {
  await page.goto('/pnl')
  const href = await page.getByRole('link', { name: 'SES-00001' }).first().getAttribute('href')
  return `/training/sessions/${href?.split('/').pop()}`
}

test('one save records attendance for the roster, and a refused row keeps its reason and entries', async ({ browser }) => {
  test.setTimeout(120_000)
  const operations = await signedInPage(browser, 'alan.test@tuv-portal.local')
  const path = await sampleSessionPath(operations)

  // The sample session needs to have started. A repeat run, or another test, may have started it.
  await operations.goto(`${path}?tab=attendance`)
  await expect(operations.getByRole('heading', { name: 'Attendance sheet' })).toBeVisible()
  const start = operations.getByRole('button', { name: 'Start session' })
  if (await start.count()) await start.click()
  await expect(operations.getByRole('button', { name: 'Complete session' })).toBeVisible()
  await operations.goto(`${path}?tab=attendance`)

  const rows = operations.locator('tr[data-participant]')
  await expect(rows.nth(1)).toBeVisible()
  const first = rows.nth(0)
  const firstId = await first.getAttribute('data-participant')
  const field = (row: typeof first, name: string) => row.locator(`[data-field="${name}"]`)
  const save = operations.getByRole('button', { name: 'Save attendance' })

  // An absent participant cannot pass. The database refuses that row, and the others still save.
  await field(first, 'attendance').selectOption('absent')
  await expect(field(first, 'minutes')).toHaveValue('0')
  await field(first, 'assessment').selectOption('passed')
  await operations.getByRole('button', { name: 'Mark all present' }).click()
  await expect(field(first, 'attendance')).toHaveValue('absent')
  await expect(field(rows.nth(1), 'attendance')).toHaveValue('present')
  await expect(field(rows.nth(1), 'minutes')).not.toHaveValue('')
  await operations.getByRole('button', { name: 'Set to passed' }).click()
  await field(rows.nth(1), 'score').fill((50 + Math.floor(Math.random() * 5000) / 100).toFixed(2))
  await save.dblclick()

  const refused = operations.locator(`tr[data-participant="${firstId}"]`)
  await expect(refused.locator('.row-problem')).toContainText('An absent participant cannot pass the assessment')
  await expect(operations.getByRole('alert').filter({ hasText: 'Not saved: 1 participant' })).toBeVisible()
  await expect(operations).toHaveURL(/tab=attendance/)
  // The row stays where it was, with what was typed.
  await expect(rows.nth(0)).toHaveAttribute('data-participant', firstId ?? '')
  await expect(field(refused, 'attendance')).toHaveValue('absent')
  await expect(field(refused, 'assessment')).toHaveValue('passed')
  await expect(field(rows.nth(1), 'attendance')).toHaveValue('present')

  // Correct the row and save again. Then a save without changes writes nothing.
  await field(refused, 'assessment').selectOption('not_required')
  // A new score makes this a change on a repeat run too, when the row is already corrected.
  await field(refused, 'score').fill((Math.floor(Math.random() * 4000) / 100).toFixed(2))
  await save.click()
  await expect(operations.getByRole('status').filter({ hasText: /Attendance saved for \d+ participants?\./ })).toBeVisible()
  await expect(refused.locator('.row-problem')).toHaveCount(0)
  await expect(field(refused, 'assessment')).toHaveValue('not_required')
  await save.click()
  await expect(operations.getByRole('status').filter({ hasText: 'Nothing to save. No row was changed.' })).toBeVisible()

  // A colleague saves while this sheet stays open. The page reads the record again without a
  // reload, and every field follows it, the dropdowns too.
  const second = rows.nth(1)
  const full = await field(second, 'minutes').getAttribute('max') ?? ''
  const colleague = await signedInPage(browser, 'joane.test@tuv-portal.local')
  await colleague.goto(`${path}?tab=attendance`)
  const theirs = colleague.locator(`tr[data-participant="${await second.getAttribute('data-participant')}"]`)
  await field(theirs, 'attendance').selectOption('partial')
  await field(theirs, 'minutes').fill('75')
  await colleague.getByRole('button', { name: 'Save attendance' }).click()
  await expect(colleague.getByRole('status').filter({ hasText: 'Attendance saved for 1 participant.' })).toBeVisible()
  // This person still sees the old row and changes only the first one. The colleague's row stays.
  await expect(field(second, 'attendance')).toHaveValue('present')
  await field(refused, 'score').fill((40 + Math.floor(Math.random() * 900) / 100).toFixed(2))
  await save.click()
  await expect(operations.getByRole('status').filter({ hasText: 'Attendance saved for 1 participant.' })).toBeVisible()
  await expect(field(second, 'minutes')).toHaveValue('75')
  await expect(field(second, 'attendance')).toHaveValue('partial')

  // The colleague changes it once more, and now this person changes the same row: refused with the reason.
  await field(theirs, 'minutes').fill('90')
  await colleague.getByRole('button', { name: 'Save attendance' }).click()
  await expect(field(theirs, 'minutes')).toHaveJSProperty('defaultValue', '90')
  await field(second, 'minutes').fill('60')
  await save.click()
  await expect(second.locator('.row-problem')).toContainText('A colleague recorded partial, 90 minutes, after you opened this sheet.')
  await expect(field(second, 'minutes')).toHaveValue('60')

  // Saving again replaces it, now that the person knows.
  await save.click()
  await expect(operations.getByRole('status').filter({ hasText: 'Attendance saved for 1 participant.' })).toBeVisible()
  await expect(field(second, 'minutes')).toHaveValue('60')

  // An open sheet without entries of its own follows the record when the tab is opened again.
  await colleague.goto(`${path}?tab=attendance`)
  await expect(field(theirs, 'attendance')).toHaveValue('partial')
  // A field that joins an open page counts as typed for the browser, although nobody typed. Same here.
  await field(theirs, 'minutes').evaluate((control: HTMLInputElement) => { control.value = String(control.value) })
  await field(second, 'attendance').selectOption('present')
  await field(second, 'minutes').fill(full)
  await save.click()
  await expect(field(second, 'minutes')).toHaveJSProperty('defaultValue', full)
  await colleague.getByRole('navigation', { name: 'Session sections' }).locator('[aria-current="page"]').click()
  await expect(field(theirs, 'minutes')).toHaveValue(full)
  await expect(field(theirs, 'attendance')).toHaveValue('present')
  // The form resets its fields after a save. The dropdown keeps the stored value then too.
  await field(theirs, 'attendance').evaluate((control: HTMLSelectElement) => control.form?.reset())
  await expect(field(theirs, 'attendance')).toHaveValue('present')

  // The other tabs keep their place in the address.
  await operations.getByRole('link', { name: /^Participants \(\d+\)$/ }).click()
  await expect(operations).toHaveURL(/tab=participants/)
  await expect(operations.getByRole('heading', { name: 'Participant roster' })).toBeVisible()
  await operations.reload()
  await expect(operations.getByRole('heading', { name: 'Participant roster' })).toBeVisible()

  // A manager reads the results and gets no way to change them.
  const manager = await signedInPage(browser, 'pinky.test@tuv-portal.local')
  await manager.goto(`${path}?tab=attendance`)
  await expect(manager.getByRole('heading', { name: 'Attendance sheet' })).toBeVisible()
  await expect(manager.getByRole('cell', { name: 'Absence' }).first()).toBeVisible()
  await expect(manager.getByRole('button', { name: 'Save attendance' })).toHaveCount(0)
  await expect(manager.locator('tr[data-participant]')).toHaveCount(0)
})

test('the participants list sorts, searches as you type and keeps its state in the address', async ({ browser }) => {
  test.setTimeout(60_000)
  const page = await signedInPage(browser, 'alan.test@tuv-portal.local')
  await page.goto('/participants')
  const names = page.locator('tbody tr td:first-child .cell-title')
  await expect(names.first()).toBeVisible()
  const ascending = await names.allInnerTexts()
  expect(ascending.length).toBeGreaterThan(1)

  await page.getByRole('columnheader', { name: 'Participant' }).getByRole('link').click()
  await expect(page).toHaveURL(/sort=name&dir=desc/)
  await expect(page.getByRole('columnheader', { name: 'Participant' })).toHaveAttribute('aria-sort', 'descending')
  // The list holds more than one page once other tests add people, so the check reads the order on the page itself.
  const order = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' })
  await expect(async () => {
    const descending = await names.allInnerTexts()
    expect(descending).toEqual([...descending].sort((a, b) => order(b, a)))
    expect(order(descending[0], ascending[ascending.length - 1])).toBeGreaterThanOrEqual(0)
  }).toPass()
  expect([...ascending].sort(order)).toEqual(ascending)

  // Typing filters the list without a button, and the field keeps the focus.
  const search = page.getByRole('searchbox', { name: 'Search' })
  await search.pressSequentially(ascending[0])
  await expect(page).toHaveURL(/q=/)
  await expect(names).toHaveCount(1)
  await expect(search).toBeFocused()
  await expect(page).toHaveURL(/sort=name&dir=desc/)

  await page.reload()
  await expect(names).toHaveCount(1)
  await expect(page.getByRole('searchbox', { name: 'Search' })).toHaveValue(ascending[0])

  await page.getByRole('link', { name: 'Reset' }).click()
  await expect(names).toHaveCount(ascending.length)
  await expect(page.getByRole('searchbox', { name: 'Search' })).toHaveValue('')

  // A count in the summary line filters the list.
  await page.getByRole('navigation', { name: 'Participant counts' }).getByRole('link', { name: /Waitlisted/ }).click()
  await expect(page).toHaveURL(/status=waitlisted/)
  await expect(page.locator('select[name="status"]')).toHaveValue('waitlisted')
})
