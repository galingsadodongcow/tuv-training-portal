import { expect, test, type Browser, type Page } from './support/test'

// W13-013: an order does not wait for one absent person. The database rule file 0013 holds the exact rules.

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

/** A sent order for a new customer. `addressedTo` is part of an Operations person's name, or null for the shared queue. */
async function sentOrder(rep: Page, stamp: number, label: string, addressedTo: string | null): Promise<{ path: string; company: string }> {
  const company = `Queue ${label} ${stamp} Corp`
  await rep.goto('/customers?new=1')
  await rep.getByLabel('Company name').fill(company)
  await rep.locator('input[name="sap_customer_number"]').fill(String(stamp + label.length).slice(-8))
  await rep.getByRole('button', { name: 'Create customer' }).click()
  await expect(rep.getByRole('heading', { level: 1, name: company })).toBeVisible()
  const customerPath = new URL(rep.url()).pathname
  await rep.goto(`${customerPath}?tab=contacts&add=contact`)
  await rep.getByLabel('Full name').fill(`Queue Contact ${label} ${stamp}`)
  await rep.getByLabel('Email').fill(`queue.${label.toLowerCase()}.${stamp}@queue-sample.test`)
  await rep.getByRole('button', { name: 'Save contact' }).click()
  await expect(rep.getByText('Contact added.')).toBeVisible()

  await rep.getByRole('link', { name: 'New inquiry' }).first().click()
  await rep.locator('select[name="channel"]').selectOption('webshop')
  const contact = rep.locator('select[name="contact_id"]')
  await contact.selectOption({ index: 1 })
  const requirement = `Queue requirement ${label} ${stamp}`
  await rep.locator('textarea[name="requirement_summary"]').fill(requirement)
  await rep.getByRole('button', { name: 'Record inquiry' }).click()
  await expect(rep.getByText('Inquiry recorded in the pipeline.')).toBeVisible()
  const lead = rep.getByRole('region', { name: 'Pipeline' }).getByRole('row').filter({ hasText: requirement })
  await lead.getByRole('button', { name: 'Qualify' }).click()
  await expect(rep.getByText('Inquiry qualified and ready for quotation.')).toBeVisible()
  await lead.getByRole('button', { name: 'Create quote' }).click()
  await expect(rep).toHaveURL(/\/sales\/quotes\/[0-9a-f-]{36}/)

  const line = rep.locator('form', { hasText: 'Add line' })
  const course = line.locator('select[name="course_id"]')
  await course.selectOption(await course.locator('option').filter({ hasText: 'ISO-9001-IA ' }).first().getAttribute('value'))
  await line.locator('select[name="learning_type"]').selectOption('virtual')
  await line.locator('input[name="participant_count"]').fill('3')
  await line.locator('input[name="unit_price"]').fill('12500')
  await line.getByRole('button', { name: 'Add line' }).click()
  await expect(rep.getByText('Quotation line added.')).toBeVisible()
  await rep.getByRole('button', { name: 'Submit quotation' }).click()
  await expect(rep.getByText('Quotation submitted.')).toBeVisible()
  await rep.getByRole('button', { name: 'Record customer acceptance' }).click()
  await rep.getByRole('button', { name: 'Create order' }).click()
  await expect(rep).toHaveURL(/\/sales\/orders\/[0-9a-f-]{36}/)
  const path = new URL(rep.url()).pathname

  await rep.locator('input[name="requested_start_date"]').fill('2031-04-07')
  const person = rep.locator('select[name="operations_target_id"]')
  if (addressedTo) await person.selectOption(await person.locator('option').filter({ hasText: addressedTo }).first().getAttribute('value'))
  else await expect(person).toHaveValue('')
  await rep.locator('textarea[name="delivery_notes"]').fill(`Queue test ${label}: online delivery for three people.`)
  await rep.getByRole('button', { name: 'Save preparation' }).click()
  await expect(rep.getByText('Order preparation details saved.')).toBeVisible()
  await rep.getByRole('button', { name: 'Send to Operations' }).click()
  await expect(rep.getByText('Order sent to Operations.')).toBeVisible()
  return { path, company }
}

test('a colleague takes over a handoff addressed to an absent person, and nobody accepts it twice', async ({ browser }) => {
  test.setTimeout(240_000)
  const [rep, away, colleague] = await Promise.all([
    signedIn(browser, 'melis.test@tuv-portal.local'),
    signedIn(browser, 'alan.test@tuv-portal.local'),
    signedIn(browser, 'joane.test@tuv-portal.local'),
  ])
  const stamp = Date.now()
  const named = await sentOrder(rep, stamp, 'Named', 'Alan')
  const shared = await sentOrder(rep, stamp, 'Shared', null)

  // The colleague sees both in the shared queue, with who holds each one.
  await colleague.goto('/order-queue')
  const queue = colleague.getByRole('table', { name: /Order queue/ })
  await expect(queue.getByRole('row').filter({ hasText: named.company })).toContainText('Alan')
  await expect(queue.getByRole('row').filter({ hasText: shared.company })).toContainText('Shared queue')
  await colleague.goto('/order-queue?view=unassigned')
  await expect(colleague.getByRole('row').filter({ hasText: shared.company })).toHaveCount(1)
  await expect(colleague.getByRole('row').filter({ hasText: named.company })).toHaveCount(0)

  // Both people open the named handoff. The colleague takes it over, with a reason.
  await away.goto(named.path)
  await expect(away.getByRole('button', { name: 'Accept handoff' })).toBeVisible()
  await colleague.goto(named.path)
  await expect(colleague.getByRole('button', { name: 'Accept handoff' })).toHaveCount(0)
  await colleague.locator('form', { hasText: 'Take over and accept' }).locator('textarea[name="reason"]').fill(`On leave this week ${stamp}`)
  await colleague.getByRole('button', { name: 'Take over and accept' }).click()
  await expect(colleague.getByText('Handoff accepted. Operations now owns delivery.')).toBeVisible()
  await expect(colleague.getByRole('region', { name: 'Handoff facts' })).toContainText('Joane')

  // The first person still has the old page open and presses Accept. One acceptance only.
  await away.getByRole('button', { name: 'Accept handoff' }).click()
  await expect(away.locator('.notice')).toContainText('This order is not pending Operations review')

  // The shared handoff needs no reason.
  await colleague.goto(shared.path)
  await colleague.getByRole('button', { name: 'Accept handoff' }).click()
  await expect(colleague.getByText('Handoff accepted. Operations now owns delivery.')).toBeVisible()

  // The accepted order moves to a colleague with a reason, and the queue shows the new holder.
  await colleague.locator('summary', { hasText: 'Move this order to a colleague' }).click()
  const move = colleague.locator('form', { hasText: 'Save and record' })
  await move.locator('select[name="owner_id"]').selectOption(await move.locator('select[name="owner_id"] option').filter({ hasText: 'Alan —' }).first().getAttribute('value'))
  await move.locator('textarea[name="reason"]').fill(`Back from leave ${stamp}`)
  await move.getByRole('button', { name: 'Save and record' }).click()
  await expect(colleague.getByText('Responsibility changed and recorded in the audit trail.')).toBeVisible()
  await away.goto('/order-queue?view=mine')
  await expect(away.getByRole('row').filter({ hasText: shared.company })).toContainText('You')

  // Sales does not see the Operations queue page.
  await rep.goto('/order-queue')
  await expect(rep).not.toHaveURL(/order-queue/)
})

test('a returned order stays visible to Operations', async ({ browser }) => {
  test.setTimeout(180_000)
  const [rep, operations] = await Promise.all([signedIn(browser, 'melis.test@tuv-portal.local'), signedIn(browser, 'joane.test@tuv-portal.local')])
  const stamp = Date.now()
  const order = await sentOrder(rep, stamp, 'Return', null)
  await operations.goto(order.path)
  await operations.locator('form', { hasText: 'Return to Sales' }).locator('textarea[name="reason"]').fill(`Venue address missing ${stamp}`)
  await operations.getByRole('button', { name: 'Return to Sales' }).click()
  await expect(operations.locator('.notice')).toBeVisible()
  await operations.goto('/order-queue?view=returned')
  const row = operations.getByRole('row').filter({ hasText: order.company })
  await expect(row).toContainText(`Venue address missing ${stamp}`)
  await expect(row).toContainText('Sales')
})
