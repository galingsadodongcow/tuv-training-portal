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

/** The text of the save result. Read after each save, so a result from an earlier save never passes for this one. */
async function saved(page: Page, text: string | RegExp) {
  await expect(page.locator('.notice').filter({ hasText: text })).toBeVisible()
}

test('a request gets an owner, a service level, evidence and a verified completion', async ({ browser }) => {
  const [rep, marketing] = await Promise.all([signedInPage(browser, REP), signedInPage(browser, ADMIN)])
  const title = `Promote the sample course ${stamp}`

  await rep.goto('/marketing/requests?new=1')
  const create = rep.getByRole('form', { name: 'New request' })
  await create.locator('input[name="title"]').fill(title)
  await create.locator('select[name="kind"]').selectOption('social_post')
  await create.locator('select[name="priority"]').selectOption('high')
  await create.getByRole('button', { name: 'Send request' }).click()
  await saved(rep, 'Request sent to Marketing.')

  // New work arrives without an owner, with a due date from the service level.
  await marketing.goto(`/marketing/requests?view=unassigned&q=${encodeURIComponent(title)}`)
  const row = () => marketing.getByRole('row').filter({ hasText: title })
  await expect(row()).toContainText('Unassigned')
  await expect(row()).toContainText('Service level: 1 business day')
  await expect(row().getByRole('button', { name: /^Start/ })).toHaveCount(0)
  await row().getByRole('link', { name: /^Assign MKT-/ }).click()
  const plan = marketing.getByRole('form', { name: 'Plan request' })
  await plan.locator('select[name="assignee"]').selectOption({ index: 1 })
  await plan.getByRole('button', { name: 'Save plan' }).click()
  await saved(marketing, 'Owner, priority and due date saved.')

  await marketing.goto(`/marketing/requests?q=${encodeURIComponent(title)}`)
  await expect(row()).not.toContainText('Unassigned')
  await row().getByRole('button', { name: /^Start MKT-/ }).click()
  await saved(marketing, 'Request started.')
  await expect(row()).toContainText('In progress')

  await row().getByRole('link', { name: /^Open MKT-/ }).click()
  await expect(marketing.getByRole('heading', { level: 1 })).toContainText(title)
  // A completion needs its evidence.
  await marketing.getByRole('link', { name: 'Complete', exact: true }).click()
  const complete = marketing.getByRole('form', { name: 'Complete the request' })
  await expect(complete.locator('textarea[name="evidence"]')).toHaveAttribute('required', '')
  await complete.locator('textarea[name="evidence"]').fill('Post scheduled in the planning sheet, row 12.')
  await complete.getByRole('button', { name: 'Complete the request' }).click()
  await saved(marketing, 'Request completed.')
  await expect(marketing.getByText('Post scheduled in the planning sheet, row 12.').first()).toBeVisible()

  await marketing.getByRole('link', { name: 'Verify', exact: true }).click()
  await marketing.getByRole('form', { name: 'Verify the completion' }).getByRole('button', { name: 'Verify the completion' }).click()
  await saved(marketing, 'Completion verified.')

  const history = marketing.getByRole('region', { name: 'History' })
  for (const step of ['Request created', 'Owner set', 'Work started', 'Completed', 'Completion verified']) await expect(history.getByRole('cell', { name: step, exact: true })).toBeVisible()

  // A reopening needs a reason and clears the completion.
  await marketing.getByRole('link', { name: 'Reopen', exact: true }).click()
  const reopen = marketing.getByRole('form', { name: 'Reopen the request' })
  await reopen.locator('textarea[name="note"]').fill('The date of the post changed.')
  await reopen.getByRole('button', { name: 'Reopen the request' }).click()
  await saved(marketing, 'Request reopened.')
  await expect(marketing.getByRole('region', { name: 'Request' }).getByText('In progress')).toBeVisible()

  // The requester follows the request and has no Marketing steps.
  await rep.goto(`/marketing/requests?view=all&q=${encodeURIComponent(title)}`)
  await expect(rep.getByRole('row').filter({ hasText: title })).toContainText('In progress')
  await expect(rep.getByRole('row').filter({ hasText: title }).getByRole('link', { name: /^(Assign|Plan) / })).toHaveCount(0)
})

test('a campaign holds its tracking address, and a lead counts for one campaign only', async ({ browser }) => {
  const [rep, marketing] = await Promise.all([signedInPage(browser, REP), signedInPage(browser, ADMIN)])
  const code = `E2E-${stamp}`

  await marketing.goto('/marketing/campaigns?new=1')
  const form = marketing.getByRole('form', { name: 'New campaign' })
  await form.locator('input[name="name"]').fill(`Sample awareness push ${stamp}`)
  await form.locator('input[name="code"]').fill(code)
  await form.locator('select[name="channel"]').selectOption('linkedin')
  await form.locator('input[name="actual_spend"]').fill('1000')
  await form.locator('input[name="landing_url"]').fill('https://academy.example.com/sample?lang=en&utm_source=old')
  await form.locator('input[name="utm_source"]').fill('LinkedIn')
  await form.locator('input[name="utm_medium"]').fill('Paid Social')
  await form.locator('input[name="utm_campaign"]').fill(code)
  // The address is built while typing: other parameters stay, and each tracking value appears once.
  const built = `https://academy.example.com/sample?lang=en&utm_source=linkedin&utm_medium=paid-social&utm_campaign=${code.toLowerCase()}`
  await expect(form.locator('.tracking-url code')).toHaveText(built)
  await form.getByRole('button', { name: 'Create campaign' }).click()
  await saved(marketing, 'Campaign created.')
  await expect(marketing).toHaveURL(/\/marketing\/campaigns\/[0-9a-f-]{36}/)
  await expect(marketing.getByRole('region', { name: 'Campaign', exact: true }).locator('.link-code')).toHaveText(built)
  const campaignUrl = marketing.url().split('?')[0]

  // The same code a second time is refused, and the typed values stay.
  await marketing.goto('/marketing/campaigns?new=1')
  await form.locator('input[name="name"]').fill('Second campaign with the same code')
  await form.locator('input[name="code"]').fill(code)
  await form.locator('select[name="channel"]').selectOption('email')
  await form.getByRole('button', { name: 'Create campaign' }).click()
  await saved(marketing, 'That code or link is already in use. Choose another.')
  await expect(form.locator('input[name="name"]')).toHaveValue('Second campaign with the same code')

  // Marketing records the campaign on a lead. The first campaign of a lead is its acquisition campaign. The lead source stays.
  await marketing.goto('/leads')
  // The journey test runs at the same time and counts the campaigns of its own newest lead, so leave that lead alone.
  await marketing.locator('main tbody tr').filter({ hasNotText: /Journey \d+/ }).locator('a.table-link[href^="/leads/"]').first().click()
  await expect(marketing).toHaveURL(/\/leads\/[0-9a-f-]{36}/)
  const leadUrl = marketing.url().split('?')[0]
  const section = marketing.getByRole('region', { name: 'Campaigns' })
  const record = section.getByRole('form', { name: 'Record campaign' })
  await expect(record).toBeVisible()
  const first = (await section.getByText('First campaign of the lead', { exact: true }).count()) === 0
  await record.locator('select[name="campaign_id"]').selectOption({ label: `${code} · Sample awareness push ${stamp}` })
  await record.getByRole('button', { name: /^Record/ }).click()
  await saved(marketing, 'Campaign recorded on the lead. The lead source is unchanged.')
  await expect(section.getByRole('row').filter({ hasText: code })).toContainText(first ? 'First campaign of the lead' : 'Later contact')
  // Sales reads the campaign on the lead.
  await rep.goto(leadUrl)
  await expect(rep.getByRole('region', { name: 'Campaigns' }).getByRole('row').filter({ hasText: code })).toBeVisible()

  // The campaign page lists the lead. A later contact does not add to the campaign's own leads.
  await marketing.goto(campaignUrl)
  const results = marketing.getByRole('region', { name: 'Results' })
  await expect(results.getByRole('row').filter({ hasText: first ? 'First campaign of the lead' : 'Later contact' })).toBeVisible()
  await expect(results.getByRole('cell').first()).toHaveText(first ? '1' : '0')
  await expect(results.locator(`a[href="${new URL(leadUrl).pathname}"]`)).toBeVisible()

  // A saved tracking address for one placement.
  await marketing.getByRole('link', { name: 'New tracking address' }).click()
  const link = marketing.getByRole('form', { name: 'New tracking address' })
  await link.locator('input[name="label"]').fill('Carousel post')
  await link.locator('input[name="utm_content"]').fill('Carousel 1')
  await link.getByRole('button', { name: 'Save tracking address' }).click()
  await saved(marketing, 'Tracking link saved. Nothing was published.')
  await expect(marketing.getByRole('region', { name: 'Saved tracking addresses' }).getByRole('row').filter({ hasText: 'Carousel post' })).toContainText('utm_content=carousel-1')

  // Performance: unavailable figures say why. Nothing is invented.
  await marketing.goto(`/marketing/campaigns?view=performance&q=${code}`)
  const line = marketing.getByRole('row').filter({ hasText: code })
  await expect(line).toContainText('No committed order is linked to this campaign.')
  await expect(marketing.getByRole('navigation', { name: 'Attribution' })).toContainText('unattributed')

  // A sales rep opens no campaign budget.
  await rep.goto('/marketing/campaigns')
  await expect(rep.getByText('Campaign records hold budgets.')).toBeVisible()
  await rep.goto(campaignUrl)
  await expect(rep).toHaveURL(/\/marketing\/campaigns$/)
})

test('a listing is verified only with evidence, and a discrepancy stays open until it is resolved', async ({ browser }) => {
  const marketing = await signedInPage(browser, ADMIN)
  const number = 'SES-00002'
  await marketing.goto(`/marketing?tab=webshop&q=${number}`)
  await marketing.getByRole('row').filter({ hasText: number }).getByRole('link', { name: `Docebo listing for ${number}` }).click()
  const listing = marketing.getByRole('form', { name: 'Record Docebo listing' })
  await listing.locator('input[name="docebo_id"]').fill(`DOC-${stamp}`)
  await listing.getByRole('button', { name: /^(Mark live|Save)/ }).first().click()
  await saved(marketing, 'Docebo session saved.')

  const page = `/marketing/verification?q=${number}`
  await marketing.goto(page)
  const row = () => marketing.getByRole('row').filter({ hasText: number })
  // Recorded by a person is not verified.
  await expect(row()).not.toContainText('Manually verified')
  await marketing.getByRole('link', { name: 'Record a check' }).click()
  const check = marketing.getByRole('form', { name: 'Record a check' })
  await check.getByRole('checkbox', { name: `Tick ${number}` }).check()
  await check.locator('input[name="evidence"]').fill('Compared the listing page with the calendar: date and venue match.')
  await check.getByRole('button', { name: 'Record check' }).click()
  await saved(marketing, 'Check recorded for 1 record.')
  await marketing.goto(page)
  await expect(row()).toContainText('Manually verified')
  await expect(row()).toContainText('Compared the listing page with the calendar')

  await marketing.getByRole('link', { name: 'Record a check' }).click()
  await check.getByRole('checkbox', { name: `Tick ${number}` }).check()
  await check.locator('select[name="result"]').selectOption('discrepancy')
  await check.locator('input[name="evidence"]').fill('Listing page checked again today.')
  await check.locator('input[name="note"]').fill('The webshop shows the old venue.')
  await check.getByRole('button', { name: 'Record check' }).click()
  await saved(marketing, 'Discrepancy recorded for 1 record.')
  await marketing.goto(page)
  await expect(row()).toContainText('Publication discrepancy')
  await expect(row()).toContainText('The webshop shows the old venue.')

  await row().getByRole('link', { name: `Resolve discrepancy of ${number}` }).click()
  const resolve = marketing.getByRole('form', { name: 'Resolve discrepancy' })
  await resolve.locator('textarea[name="note"]').fill('Venue corrected in Docebo by Marketing.')
  await resolve.getByRole('button', { name: 'Resolve discrepancy' }).click()
  await saved(marketing, 'Discrepancy resolved.')
  await expect(row()).not.toContainText('Publication discrepancy')
  await expect(row()).toContainText('Resolved')

  // Marketing takes the listing off again. The session is back on the list of sessions to publish, where other tests expect one.
  await marketing.goto(`/marketing?tab=webshop&q=${number}`)
  await marketing.getByRole('row').filter({ hasText: number }).getByRole('link', { name: `Docebo listing for ${number}` }).click()
  await listing.getByRole('button', { name: 'Mark not live' }).click()
  await saved(marketing, 'Docebo session saved.')
  await marketing.goto(page)
  await expect(row()).toContainText('Pending publication')
})

test('an export file is read, reviewed, recorded and rolled back, and the reconciliation groups the gaps', async ({ browser, browserName }) => {
  // Three uploads, three reviews and three rollbacks in one scenario. On a loaded runner the steps pass and their sum
  // goes over the usual 30 seconds (seen once on WebKit, 27 Dec 2026), so this test gets the longer budget.
  test.slow()
  const marketing = await signedInPage(browser, ADMIN)
  await marketing.goto('/marketing/reconciliation')
  const classes = marketing.getByRole('navigation', { name: 'Sessions by class' })
  await expect(classes.getByRole('link', { name: /to work on/ })).toBeVisible()
  // Sessions that are not on sale are no publication failure.
  await expect(classes.getByRole('link', { name: /unpublished public training/ })).toBeVisible()
  await marketing.getByRole('navigation', { name: 'Reconciliation views' }).getByRole('link', { name: 'By course' }).click()
  await expect(marketing.getByRole('heading', { level: 2, name: 'Sessions grouped by course' })).toBeVisible()

  // Synthetic file: one row for a portal course, one unknown code, one repeated ID, one row without an ID.
  await marketing.goto('/marketing?tab=enrollment&q=SES-00002')
  const courseCode = (await marketing.getByRole('row').filter({ hasText: 'SES-00002' }).locator('td[data-label="Course"] .cell-subtitle').innerText()).split(' · ')[0].trim()
  const productId = `PIM-${stamp}`
  const csv = `Product ID;SKU;Name;Published\r\n${productId};${courseCode};Sample course;yes\r\n${productId}-X;ZZ-NOT-A-COURSE;Unknown;yes\r\n${productId};${courseCode};Sample course again;yes\r\n;${courseCode};No id;yes\r\n`
  await marketing.goto('/marketing/reconciliation?view=imports&upload=pimcore_products')
  const upload = marketing.getByRole('form', { name: 'Load PIMCore products' })
  await upload.locator('input[name="file"]').setInputFiles({ name: 'synthetic-pimcore.csv', mimeType: 'text/csv', buffer: Buffer.from(csv, 'utf8') })
  await upload.getByRole('button', { name: 'Read file' }).click()
  await saved(marketing, 'File read. Nothing is recorded yet.')
  const results = marketing.getByRole('navigation', { name: 'Rows by result' })
  await expect(results.getByRole('link', { name: /^4 rows/ })).toBeVisible()
  await expect(results.getByRole('link', { name: /^1 matched/ })).toBeVisible()
  await expect(results.getByRole('link', { name: /^1 no portal record found/ })).toBeVisible()
  await expect(results.getByRole('link', { name: /^1 repeated in the file/ })).toBeVisible()
  await expect(results.getByRole('link', { name: /^1 row not usable/ })).toBeVisible()
  // The file itself: its name, and the three rows that were left out.
  const reportLink = marketing.getByRole('link', { name: 'Download 3 rows not recorded' })
  const report = await marketing.request.get((await reportLink.getAttribute('href'))!)
  expect(report.status()).toBe(200)
  expect(report.headers()['content-disposition']).toMatch(/^attachment; filename="IMP-\d{5}-not-recorded\.csv"$/)
  const reportText = await report.text()
  expect(reportText).toContain('ZZ-NOT-A-COURSE')
  expect(reportText.trim().split('\r\n')).toHaveLength(4)
  // WebKit under Playwright on Linux receives the file (200, attachment) and raises no download event, so the click is checked on the other engines.
  if (browserName !== 'webkit') {
    const download = marketing.waitForEvent('download')
    await reportLink.click()
    expect((await download).suggestedFilename()).toMatch(/^IMP-\d{5}-not-recorded\.csv$/)
  }

  await marketing.getByRole('button', { name: 'Record all ready rows' }).click()
  await saved(marketing, '1 record recorded from the file.')
  await marketing.goto(`/marketing?tab=products&q=${courseCode}`)
  await expect(marketing.getByRole('row').filter({ hasText: productId })).toBeVisible()

  // The same file again records nothing twice.
  await marketing.goto('/marketing/reconciliation?view=imports&upload=pimcore_products')
  await upload.locator('input[name="file"]').setInputFiles({ name: 'synthetic-pimcore.csv', mimeType: 'text/csv', buffer: Buffer.from(csv, 'utf8') })
  await upload.getByRole('button', { name: 'Read file' }).click()
  await saved(marketing, 'File read. Nothing is recorded yet.')
  await expect(results.getByRole('link', { name: /^0 matched/ })).toBeVisible()
  await expect(results.getByRole('link', { name: /^1 already on record/ })).toBeVisible()

  // The first import rolls back to what was on record before.
  await marketing.getByRole('region', { name: 'Import history' }).getByRole('row').filter({ has: marketing.getByRole('cell', { name: 'Recorded', exact: true }) }).first().getByRole('link', { name: /^IMP-/ }).click()
  await marketing.getByRole('link', { name: 'Roll back this import' }).click()
  // One question stands between the click and the roll back.
  await marketing.getByRole('button', { name: 'Yes, roll back' }).click()
  await saved(marketing, 'Import rolled back for 1 record.')
  await marketing.goto(`/marketing?tab=products&q=${courseCode}`)
  await expect(marketing.getByRole('row').filter({ hasText: productId })).toHaveCount(0)

  // Import integrity. A second product ID for the same course, with an empty publication cell.
  const load = async (name: string, text: string) => {
    await marketing.goto('/marketing/reconciliation?view=imports&upload=pimcore_products')
    await upload.locator('input[name="file"]').setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(text, 'utf8') })
    await upload.getByRole('button', { name: 'Read file' }).click()
    await saved(marketing, 'File read. Nothing is recorded yet.')
  }
  await load('synthetic-pimcore-live.csv', `Product ID;SKU;Published\r\n${productId};${courseCode};yes\r\n`)
  await marketing.getByRole('button', { name: 'Record all ready rows' }).click()
  await saved(marketing, '1 record recorded from the file.')

  await load('synthetic-pimcore-renumbered.csv', `Product ID;SKU;Published\r\n${productId}-NEW;${courseCode};\r\n`)
  await expect(results.getByRole('link', { name: /^1 differs from the portal, needs a decision/ })).toBeVisible()
  await expect(results.getByRole('link', { name: /^0 matched/ })).toBeVisible()
  // Recording everything leaves the conflicting row out: the identifier on record stays.
  await marketing.getByRole('button', { name: 'Record all ready rows' }).click()
  await saved(marketing, '0 records recorded from the file. 1 row waits for a decision or a confirmation.')
  await marketing.goto(`/marketing?tab=products&q=${courseCode}`)
  await expect(marketing.getByRole('row').filter({ hasText: `${productId}-NEW` })).toHaveCount(0)
  await marketing.goBack()
  // Side by side, then a decision with its reason.
  await marketing.getByRole('link', { name: 'Decide row 2' }).click()
  const compare = marketing.getByRole('region', { name: /^Row 2 of IMP-/ })
  await expect(compare.getByRole('row', { name: /PIMCore product ID/ })).toContainText(productId)
  await expect(compare.getByRole('row', { name: /PIMCore product ID/ })).toContainText('Differs from the portal')
  await expect(compare.getByRole('row', { name: /Publication status/ })).toContainText('Not in the file, stays unverified')
  const decide = marketing.getByRole('form', { name: 'Decide row 2' })
  await decide.getByRole('radio', { name: /Confirm the mapping/ }).check()
  await decide.getByLabel(/^Reason/).fill('Synthetic check: the product was renumbered')
  await decide.getByRole('button', { name: 'Record the decision' }).click()
  await saved(marketing, 'Decision recorded. The row is ready to record.')
  await marketing.getByRole('checkbox', { name: 'Tick row 2' }).check()
  await marketing.getByRole('button', { name: 'Record ticked rows' }).click()
  await saved(marketing, '1 record recorded from the file.')
  // The empty publication cell left the live record live, and the check counts as partial.
  await marketing.goto(`/marketing/verification?kind=products&state=all&q=${courseCode}`)
  const verified = marketing.getByRole('row').filter({ hasText: `${productId}-NEW` })
  await expect(verified).toContainText('Recorded as live')
  await expect(verified).toContainText('Partially verified')
  await expect(verified).toContainText('publication status')

  // An explicit "no" is a proposed deactivation and needs its own confirmation.
  await load('synthetic-pimcore-off.csv', `Product ID;SKU;Published\r\n${productId}-NEW;${courseCode};no\r\n`)
  await expect(results.getByRole('link', { name: /^1 would switch a live record off/ })).toBeVisible()
  await marketing.getByRole('button', { name: 'Record all ready rows' }).click()
  await saved(marketing, '0 records recorded from the file. 1 row waits for a decision or a confirmation.')
  await marketing.getByRole('checkbox', { name: /^I confirm: switch off the live records/ }).check()
  await marketing.getByRole('button', { name: 'Record all ready rows' }).click()
  await saved(marketing, '1 record recorded from the file.')

  // The three imports roll back in turn, newest first, to the state before them.
  for (let step = 0; step < 3; step += 1) {
    await marketing.goto('/marketing/reconciliation?view=imports')
    await marketing.getByRole('region', { name: 'Import history' }).getByRole('row').filter({ has: marketing.getByRole('cell', { name: 'Recorded', exact: true }) }).first().getByRole('link', { name: /^IMP-/ }).click()
    await marketing.getByRole('link', { name: 'Roll back this import' }).click()
    await marketing.getByRole('button', { name: 'Yes, roll back' }).click()
    await saved(marketing, 'Import rolled back for 1 record.')
  }
  await marketing.goto(`/marketing?tab=products&q=${courseCode}`)
  await expect(marketing.getByRole('row').filter({ hasText: productId })).toHaveCount(0)

  // A spreadsheet file is refused with the way out.
  await marketing.goto('/marketing/reconciliation?view=imports&upload=docebo_sessions')
  const sessions = marketing.getByRole('form', { name: 'Load Docebo sessions' })
  await sessions.locator('input[name="file"]').setInputFiles({ name: 'export.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from('PK\u0003\u0004', 'utf8') })
  await sessions.getByRole('button', { name: 'Read file' }).click()
  await saved(marketing, 'Save the sheet as CSV in Excel, then load the CSV file.')
})

test('the enrollment view shows promotion urgency, capacity and waitlist apart, each with its reason', async ({ browser }) => {
  const marketing = await signedInPage(browser, ADMIN)
  await marketing.goto('/marketing')
  await expect(marketing.getByRole('navigation', { name: 'Promotion urgency' })).toBeVisible()
  await marketing.goto('/marketing?tab=enrollment')
  await expect(marketing.getByRole('columnheader', { name: 'Promotion' })).toBeVisible()
  await expect(marketing.getByRole('columnheader', { name: 'Capacity' })).toBeVisible()
  const first = marketing.locator('tbody tr').first()
  await expect(first.locator('td[data-label="Promotion"] .cell-subtitle')).toContainText(/confirmed against a minimum of|no usable/)
  await expect(first.locator('td[data-label="Capacity"] .cell-subtitle')).toContainText(/seats confirmed|no usable|above the capacity/)
  // A figure and its list follow one rule.
  const urgency = marketing.getByRole('navigation', { name: 'Promotion urgency' }).getByRole('link').first()
  const figure = Number((await urgency.locator('strong').innerText()).trim())
  await urgency.click()
  await expect(marketing).toHaveURL(/urg=/)
  await expect(marketing.locator('.pager-count')).toContainText(figure === 0 ? 'No sessions' : ` of ${figure} sessions`)
})
