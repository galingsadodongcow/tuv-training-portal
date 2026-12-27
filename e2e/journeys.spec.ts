import { expect, test, type Browser, type Page } from './support/test'

// One business journey across Sales, management and Operations:
// new customer, contact, lead, quotation, discount approval, order, handoff, and the way back
// from the order to the customer workspace.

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

test('a new customer goes from first contact to an order accepted by Operations', async ({ browser }) => {
  test.setTimeout(180_000)
  const [rep, manager, operations] = await Promise.all([
    signedIn(browser, 'melis.test@tuv-portal.local'),
    signedIn(browser, 'pinky.test@tuv-portal.local'),
    signedIn(browser, 'alan.test@tuv-portal.local'),
  ])
  const stamp = Date.now()
  const company = `Journey ${stamp} Trading`
  const person = `Journey Contact ${stamp}`
  const requirement = `Journey requirement ${stamp}`

  // Customer and contact.
  await rep.goto('/customers?new=1')
  await rep.getByLabel('Company name').fill(company)
  await rep.getByRole('button', { name: 'Create customer' }).click()
  await expect(rep.getByRole('heading', { level: 1, name: company })).toBeVisible()
  const customerPath = new URL(rep.url()).pathname
  await rep.goto(`${customerPath}?tab=contacts&add=contact`)
  await rep.getByLabel('Full name').fill(person)
  await rep.getByLabel('Email').fill(`contact${stamp}@journey-sample.test`)
  await rep.getByRole('button', { name: 'Save contact' }).click()
  await expect(rep.getByText('Contact added.')).toBeVisible()

  // Lead, opened from the customer, with the customer already chosen.
  await rep.getByRole('link', { name: 'New inquiry' }).first().click()
  await expect(rep.locator('input[name="customer_lookup"]')).toHaveValue(new RegExp(`^${company}`))
  // The contact list holds this customer's people only.
  await expect(rep.locator('select[name="contact_id"] option')).toHaveCount(2)
  await rep.locator('select[name="channel"]').selectOption('webshop')
  // The handoff to Operations later needs a customer contact on the order.
  const contact = rep.locator('select[name="contact_id"]')
  await contact.selectOption(await contact.locator('option').filter({ hasText: person }).first().getAttribute('value'))
  await rep.locator('textarea[name="requirement_summary"]').fill(requirement)
  await rep.getByRole('button', { name: 'Record inquiry' }).click()
  await expect(rep.getByText('Inquiry recorded in the pipeline.')).toBeVisible()
  const lead = rep.getByRole('region', { name: 'Pipeline' }).getByRole('row').filter({ hasText: requirement })
  await lead.getByRole('button', { name: 'Qualify' }).click()
  await expect(rep.getByText('Inquiry qualified and ready for quotation.')).toBeVisible()
  await lead.getByRole('button', { name: 'Create quote' }).click()
  await expect(rep).toHaveURL(/\/sales\/quotes\/[0-9a-f-]{36}/)
  const quotePath = new URL(rep.url()).pathname

  // Quotation at the approved list price with a discount above 10%: the manager decides, the rep does not.
  // Since Wave 13A the limit counts the net price against the list price.
  const line = rep.locator('form', { hasText: 'Add line' })
  const course = line.locator('select[name="course_id"]')
  await course.selectOption(await course.locator('option').filter({ hasText: 'ISO-9001-IA ' }).first().getAttribute('value'))
  await line.locator('select[name="learning_type"]').selectOption('virtual')
  await line.locator('input[name="participant_count"]').fill('8')
  await line.locator('input[name="unit_price"]').fill('12500')
  await line.getByRole('button', { name: 'Add line' }).click()
  await expect(rep.getByText('Quotation line added.')).toBeVisible()
  await rep.locator('input[name="discount_percent"]').fill('12.5')
  await rep.getByRole('button', { name: 'Save discount' }).click()
  await expect(rep.getByText('the Business Owner approves discounts above 10%')).toBeVisible()
  await expect(rep.getByRole('button', { name: 'Approve and issue' })).toHaveCount(0)

  await manager.goto(quotePath)
  await manager.getByRole('button', { name: 'Approve and issue' }).click()
  await expect(manager.getByText('Discount approved and quotation issued.')).toBeVisible()

  // Order: figures come from the quotation, 8 x 12,500 (the approved list price) less 12.5%.
  await rep.reload()
  await rep.getByRole('button', { name: 'Record customer acceptance' }).click()
  await rep.getByRole('button', { name: 'Create order' }).click()
  await expect(rep).toHaveURL(/\/sales\/orders\/[0-9a-f-]{36}/)
  const orderPath = new URL(rep.url()).pathname
  await expect(rep.getByText('Order created with customer, course, quantity, price, and owner prefilled.')).toBeVisible()
  await expect(rep.locator('.total-final')).toContainText('87,500')

  // The customer workspace now shows the order and asks for the SAP number.
  await rep.goto(customerPath)
  await expect(rep.getByRole('navigation', { name: 'Needs attention' })).toContainText('SAP number missing')
  await rep.getByRole('region', { name: 'SAP customer number' }).getByRole('link', { name: /SAP number$/ }).click()
  await rep.locator('input[name="sap_customer_number"]').fill(String(stamp).slice(-8))
  await rep.getByRole('button', { name: 'Save SAP number' }).click()
  await expect(rep.getByText('SAP customer number saved.')).toBeVisible()

  // From the customer to the order and back to the same tab.
  await rep.getByRole('navigation', { name: 'Customer sections' }).getByRole('link', { name: /Orders/ }).click()
  await rep.getByRole('row').getByRole('link', { name: /^ORD-|^SO-|^O-/ }).first().click()
  await expect(rep).toHaveURL(new RegExp(`${orderPath}$`))
  await expect(rep.getByRole('link', { name: new RegExp(`Back to ${company}`) })).toBeVisible()

  // Handoff: Sales prepares and sends, Operations accepts.
  await rep.locator('input[name="requested_start_date"]').fill('2031-03-03')
  const owner = rep.locator('select[name="operations_target_id"]')
  await owner.selectOption(await owner.locator('option').filter({ hasText: 'Operations' }).first().getAttribute('value'))
  await rep.locator('textarea[name="delivery_notes"]').fill('Journey test: online delivery for eight people.')
  await rep.getByRole('button', { name: 'Save preparation' }).click()
  await expect(rep.getByText('Order preparation details saved.')).toBeVisible()
  await rep.getByRole('button', { name: 'Send to Operations' }).click()
  await expect(rep.getByText('Order sent to Operations.')).toBeVisible()
  // The time of the handoff shows in Manila time, whatever the clock of the server.
  const sentAt = rep.locator('dl.detail-grid > div').filter({ has: rep.locator('dt', { hasText: 'Sent to Operations' }) }).locator('dd')
  const shown = Date.parse(`${(await sentAt.innerText()).replace(/\u202f/g, ' ')} GMT+0800`)
  expect(Math.abs(Date.now() - shown)).toBeLessThan(5 * 60_000)
  await expect(rep.getByRole('button', { name: 'Accept handoff' })).toHaveCount(0)

  // My Work offers the links by kind of work only when more than one kind is open, so open the queue by its address.
  await operations.goto('/my-work?queue=handoffs')
  const handoff = operations.getByRole('row').filter({ hasText: company })
  await expect(handoff).toHaveCount(1)
  await expect(handoff.getByRole('link', { name: /^Review handoff/ })).toHaveAttribute('href', orderPath)
  await operations.goto(orderPath)
  await operations.getByRole('button', { name: 'Accept handoff' }).click()
  await expect(operations.getByText('Handoff accepted. Operations now owns delivery.')).toBeVisible()

  await rep.getByRole('link', { name: new RegExp(`Back to ${company}`) }).click()
  await expect(rep).toHaveURL(new RegExp(`${customerPath}\\?tab=orders`))

  // Marketing: the lead came from a campaign. Hand count: 1 lead, 1 order, 87,500 booked for 8,750 spent.
  const marketing = await signedIn(browser, 'alanclifford.filart@tuv.com')
  const code = `JRN-${stamp}`
  await marketing.goto('/marketing/campaigns?new=1')
  const campaign = marketing.getByRole('form', { name: 'New campaign' })
  await campaign.locator('input[name="name"]').fill(`Journey campaign ${stamp}`)
  await campaign.locator('input[name="code"]').fill(code)
  await campaign.locator('select[name="channel"]').selectOption('linkedin')
  await campaign.locator('input[name="actual_spend"]').fill('8750')
  await campaign.getByRole('button', { name: 'Create campaign' }).click()
  await expect(marketing.getByText('Campaign created.')).toBeVisible()
  await marketing.goto(`/leads?status=all&q=${encodeURIComponent(company)}`)
  await marketing.getByRole('row').filter({ hasText: company }).getByRole('link', { name: /^INQ-/ }).first().click()
  const record = marketing.getByRole('region', { name: 'Campaigns' }).getByRole('form', { name: 'Record campaign' })
  await record.locator('select[name="campaign_id"]').selectOption({ label: `${code} · Journey campaign ${stamp}` })
  await record.getByRole('button', { name: /^Record/ }).click()
  await expect(marketing.getByText('Campaign recorded on the lead. The lead source is unchanged.')).toBeVisible()
  await marketing.goto(`/marketing/campaigns?view=performance&q=${code}`)
  const figures = marketing.getByRole('row').filter({ hasText: code })
  const figure = (label: string) => figures.locator(`td[data-label="${label}"]`)
  await expect(figure('Leads')).toHaveText('1')
  await expect(figure('Orders')).toHaveText('1')
  await expect(figure('Booking value')).toContainText('87,500')
  await expect(figure('Lead-to-customer conversion')).toContainText('100%')
  await expect(figure('Cost per order')).toContainText('8,750')
  await expect(figure('Booking value per spend')).toContainText('10.00 to 1')
})
