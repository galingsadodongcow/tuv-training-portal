import { expect, test, type Browser, type Page } from './support/test'

const PASSWORD = process.env.ACADEMY_DEV_PASSWORD ?? 'portaldev123'
const ADMIN = 'alanclifford.filart@tuv.com'
const REP = 'melis.test@tuv-portal.local'
const OPERATIONS = 'joane.test@tuv-portal.local'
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

/** Reads a CSV file of the portal into rows of cells. The files here hold no quoted line breaks. */
function cells(text: string): string[][] {
  return text.replace(/^\uFEFF/, '').trim().split('\r\n').map((line) => {
    const out: string[] = []
    let current = ''
    let quoted = false
    for (let index = 0; index < line.length; index += 1) {
      const char = line[index]
      if (quoted) {
        if (char === '"' && line[index + 1] === '"') { current += '"'; index += 1 } else if (char === '"') quoted = false
        else current += char
      } else if (char === '"') quoted = true
      else if (char === ',') { out.push(current); current = '' } else current += char
    }
    out.push(current)
    return out
  })
}

const upload = (page: Page, name: string, lines: string[]) => page.locator('input[name="file"]').setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(lines.join('\r\n'), 'utf-8') })

test('a qualification file is read, previewed, recorded only for the chosen row, and rolled back', async ({ browser }) => {
  const ops = await signedInPage(browser, OPERATIONS)
  await ops.goto('/administration/imports')
  await expect(ops.getByRole('heading', { level: 1, name: 'Data imports' })).toBeVisible()
  const readiness = ops.getByRole('region', { name: 'Import readiness' })
  await expect(readiness.locator('tbody tr')).toHaveCount(5)
  await expect(readiness.getByRole('row', { name: /Customer SAP numbers/ })).toContainText('Administrator only')

  // The template has the header only. The sample holds invented rows.
  const template = await ops.request.get('/administration/imports/template?kind=trainer_qualifications')
  expect(cells(await template.text())).toEqual([['trainer_name', 'course_code', 'qualified_until']])
  const sample = cells(await (await ops.request.get('/administration/imports/template?kind=course_prices&sample=1')).text())
  expect(sample[0]).toEqual(['course_code', 'delivery_type', 'amount', 'currency', 'effective_from'])
  expect(sample.slice(1).every((row) => row[0].startsWith('SAMPLE-'))).toBe(true)

  // A trainer and a course of the portal with no qualification between them, taken from the matrix file.
  const matrix = cells(await (await ops.request.get('/administration/qualifications/export')).text()).slice(1)
  const pairs = new Set(matrix.map((row) => `${row[3]}|${row[0]}`))
  const trainers = [...new Set(matrix.filter((row) => row[5] === 'Valid').map((row) => row[3]))]
  const codes = [...new Set(matrix.map((row) => row[0]))]
  const free = trainers.flatMap((trainer) => codes.map((code) => [trainer, code])).find(([trainer, code]) => !pairs.has(`${trainer}|${code}`))
  expect(free, 'The seed needs one trainer and course without a qualification between them.').toBeTruthy()
  const [trainerName, courseCode] = free as string[]

  await readiness.getByRole('row', { name: /Trainer qualification mapping/ }).getByRole('link', { name: 'Open' }).click()
  await upload(ops, `qualifications-${stamp}.csv`, ['trainer_name,course_code,qualified_until', `${trainerName},${courseCode},2029-12-31`, `Nobody Known ${stamp},${courseCode},`, `${trainerName},${courseCode},31/12/2029`])
  await ops.getByRole('button', { name: 'Read the file' }).click()
  await expect(ops.getByText('File read. Nothing is recorded yet.')).toBeVisible()
  const batch = ops.getByRole('region', { name: /^SET-\d{5}: Trainer qualification mapping/ })
  const counts = batch.getByRole('navigation', { name: 'Rows by result' })
  await expect(counts.getByRole('link', { name: /All rows/ })).toHaveText('3 All rows')
  await expect(counts.getByRole('link', { name: /New/ })).toHaveText('1 New')
  await expect(counts.getByRole('link', { name: /No portal record/ })).toHaveText('1 No portal record')
  await expect(counts.getByRole('link', { name: /Not usable/ })).toHaveText('1 Not usable')
  // Only the recordable row has a box.
  await expect(batch.getByRole('checkbox', { name: /^Record row/ })).toHaveCount(1)
  await expect(batch.getByRole('row').filter({ hasText: `Nobody Known ${stamp}` })).toContainText('The import creates no trainer.')

  // The preview granted nothing.
  const before = cells(await (await ops.request.get('/administration/qualifications/export')).text())
  expect(before.some((row) => row[0] === courseCode && row[3] === trainerName)).toBe(false)

  // Recording needs a ticked row and the confirmation.
  const confirmed = batch.getByRole('checkbox', { name: /^I checked the ticked rows/ })
  await confirmed.check()
  await batch.getByRole('button', { name: 'Record the ticked rows' }).click()
  await expect(ops.getByText('Tick at least one row.')).toBeVisible()
  // Without the confirmation the browser stops the save, nothing is recorded, and the tick stays.
  await confirmed.uncheck()
  await batch.getByRole('checkbox', { name: 'Record row 2' }).check()
  await batch.getByRole('button', { name: 'Record the ticked rows' }).click()
  expect(await confirmed.evaluate((box: HTMLInputElement) => box.validity.valueMissing)).toBe(true)
  await expect(ops.getByText('1 row recorded.')).toHaveCount(0)
  await expect(batch.getByRole('checkbox', { name: 'Record row 2' })).toBeChecked()
  await confirmed.check()
  await batch.getByRole('button', { name: 'Record the ticked rows' }).click()
  await expect(ops.getByText('1 row recorded.')).toBeVisible()
  const after = cells(await (await ops.request.get('/administration/qualifications/export')).text())
  expect(after.find((row) => row[0] === courseCode && row[3] === trainerName)).toEqual(expect.arrayContaining(['2029-12-31', 'Valid']))
  await expect(batch.getByRole('row').filter({ hasText: '2029-12-31' }).first().locator('td[data-label="Outcome"]')).toHaveText('Recorded')

  // The rollback switches the new qualification off again.
  await batch.getByRole('button', { name: 'Roll back this import' }).click()
  await expect(ops.getByText('Import rolled back: 1 restored.')).toBeVisible()
  const undone = cells(await (await ops.request.get('/administration/qualifications/export')).text())
  expect(undone.find((row) => row[0] === courseCode && row[3] === trainerName)?.[5]).toBe('Switched off')
  await expect(batch.getByRole('button', { name: 'Roll back this import' })).toHaveCount(0)
})

test('a SAP number file fills an empty number and never replaces one', async ({ browser }) => {
  const rep = await signedInPage(browser, REP)
  const name = `Import Check ${stamp}`
  await rep.goto('/customers?new=1')
  await rep.locator('input[name="name"]').fill(name)
  await rep.getByRole('button', { name: 'Create customer' }).click()
  await expect(rep.getByText('Customer created. Add the primary contact next.')).toBeVisible()

  const admin = await signedInPage(browser, ADMIN)
  await admin.goto('/administration/imports?kind=customer_sap_numbers')
  await upload(admin, `sap-${stamp}.csv`, ['customer_name,sap_customer_number', `${name},5${stamp}`, `${name} Unknown,6${stamp}`, `${name},`])
  await admin.getByRole('button', { name: 'Read the file' }).click()
  await expect(admin.getByText('File read. Nothing is recorded yet.')).toBeVisible()
  const batch = admin.getByRole('region', { name: /^SET-\d{5}: Customer SAP numbers/ })
  await expect(batch.getByRole('checkbox', { name: /^Record row/ })).toHaveCount(1)
  await expect(batch.getByRole('row').filter({ hasText: `6${stamp}` })).toContainText('The import creates no customer.')
  await batch.getByRole('checkbox', { name: 'Record row 2' }).check()
  await batch.getByRole('checkbox', { name: /^I checked the ticked rows/ }).check()
  await batch.getByRole('button', { name: 'Record the ticked rows' }).click()
  await expect(admin.getByText('1 row recorded.')).toBeVisible()
  await admin.goto(`/customers?q=${encodeURIComponent(name)}`)
  await expect(admin.getByRole('row').filter({ hasText: name })).toContainText(`5${stamp}`)

  // A second file with another number for the same customer goes to review. No box, nothing to record.
  await admin.goto('/administration/imports?kind=customer_sap_numbers')
  await upload(admin, `sap-${stamp}-b.csv`, ['customer_name,sap_customer_number', `${name},7${stamp}`])
  await admin.getByRole('button', { name: 'Read the file' }).click()
  await expect(admin.getByText('File read. Nothing is recorded yet.')).toBeVisible()
  await expect(batch.getByRole('row').filter({ hasText: `7${stamp}` })).toContainText('Nothing is replaced.')
  await expect(batch.getByRole('checkbox', { name: /^Record row/ })).toHaveCount(0)
  await expect(batch).toContainText('No row of this file is recordable.')

  // Operations does not reach SAP number imports.
  const ops = await signedInPage(browser, OPERATIONS)
  await ops.goto('/administration/imports?kind=customer_sap_numbers')
  await expect(ops.locator('input[name="file"]')).toHaveCount(0)
  // Sales does not reach the imports at all.
  await rep.goto('/administration/imports')
  await expect(rep).not.toHaveURL(/imports/)
})

test('the qualification matrix shows cover by course, trainers and end dates', async ({ browser }) => {
  const ops = await signedInPage(browser, OPERATIONS)
  await ops.goto('/administration?tab=trainers')
  await ops.getByRole('link', { name: 'Qualification matrix' }).click()
  await expect(ops.getByRole('heading', { level: 1, name: 'Trainer qualification matrix' })).toBeVisible()
  const region = ops.getByRole('region', { name: 'By course' })
  const cover = region.getByRole('navigation', { name: 'Courses by cover' }).getByRole('link')
  await expect(cover).toHaveCount(3)
  const counted = (await cover.locator('strong').allInnerTexts()).map(Number)
  // The three cover classes add up to the active courses named above the list.
  await expect(region).toContainText(`${counted.reduce((sum, value) => sum + value, 0)} active courses`)
  // A cover count narrows the list to its class.
  const chosen = counted.findIndex((value) => value > 0)
  const label = ['No qualified trainer', 'One trainer, no backup', 'Two or more trainers'][chosen]
  await cover.nth(chosen).click()
  await expect(ops).toHaveURL(/coverage=(none|single|covered)/)
  const shown = await region.locator('td[data-label="Cover"]').allInnerTexts()
  expect(shown.length).toBeGreaterThan(0)
  for (const text of shown) expect(text).toBe(label)

  await ops.getByRole('navigation', { name: 'Views' }).getByRole('link', { name: 'By trainer' }).click()
  await expect(ops.getByRole('region', { name: 'By trainer' }).getByRole('columnheader', { name: 'May teach' })).toBeVisible()
  await ops.getByRole('navigation', { name: 'Views' }).getByRole('link', { name: 'Ending soon' }).click()
  await expect(ops.getByRole('region', { name: 'Ending soon' })).toContainText(/within 90 days/)

  // A manager reads the matrix and gets no way to change or import.
  const manager = await signedInPage(browser, 'pinky.test@tuv-portal.local')
  await manager.goto('/administration/qualifications')
  await expect(manager.getByRole('heading', { level: 1, name: 'Trainer qualification matrix' })).toBeVisible()
  await expect(manager.getByRole('link', { name: 'Import a mapping' })).toHaveCount(0)
})
