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

test('sales asks marketing for support and marketing answers', async ({ browser }) => {
  test.setTimeout(60_000)
  const title = `Post for ISO class ${Date.now()}`
  const [rep, operations, marketing] = await Promise.all([
    signedInPage(browser, 'melis.test@tuv-portal.local'),
    signedInPage(browser, 'alan.test@tuv-portal.local'),
    signedInPage(browser, 'alanclifford.filart@tuv.com'),
  ])
  await rep.goto('/marketing')
  await rep.getByRole('link', { name: 'Ask Marketing' }).click()
  const ask = rep.getByRole('form', { name: 'New request' })
  await ask.locator('input[name="title"]').fill(title)
  await ask.locator('select[name="kind"]').selectOption('social_post')
  await ask.locator('input[name="needed_by"]').fill('2030-01-31')
  await ask.getByRole('button', { name: 'Send request' }).click()
  await expect(rep.getByText('Request sent to Marketing.')).toBeVisible()
  // The form closes after the save, and the request is in the rep's queue.
  await expect(rep.getByRole('button', { name: 'Send request' })).toHaveCount(0)
  await expect(rep.getByRole('row').filter({ hasText: title })).toHaveCount(1)
  await rep.goto('/marketing?tab=webshop')
  await expect(rep.getByRole('link', { name: /Docebo listing for/ })).toHaveCount(0)

  // Each requester follows only their own requests.
  await operations.goto('/marketing?tab=queue&view=all')
  await expect(operations.getByText(title)).toHaveCount(0)

  // A link to the first queue opens the action queue with its search.
  await marketing.goto(`/marketing?tab=queue&q=${encodeURIComponent(title)}`)
  await expect(marketing).toHaveURL(/\/marketing\/requests\?q=/)
  const row = () => marketing.getByRole('row').filter({ hasText: title })
  await expect(row()).toContainText('Agreed date')
  await row().getByRole('link', { name: /^Assign MKT-/ }).click()
  const plan = marketing.getByRole('form', { name: 'Plan request' })
  await plan.locator('select[name="assignee"]').selectOption({ index: 1 })
  await plan.getByRole('button', { name: 'Save plan' }).click()
  await expect(marketing.getByText('Owner, priority and due date saved.')).toBeVisible()
  await row().getByRole('button', { name: /^Start/ }).click()
  await expect(marketing.getByText('Request started.')).toBeVisible()
  await expect(row().getByText('In progress')).toBeVisible()
  await row().getByRole('link', { name: /^Open MKT-/ }).click()
  await marketing.getByRole('link', { name: 'Complete', exact: true }).click()
  const close = marketing.getByRole('form', { name: 'Complete the request' })
  await close.locator('textarea[name="evidence"]').fill('LinkedIn page, planned posts')
  await close.locator('textarea[name="note"]').fill('Scheduled on LinkedIn')
  await close.getByRole('button', { name: 'Complete the request' }).click()
  await expect(marketing.getByText('Request completed.')).toBeVisible()
  // A closed request leaves the open view and stays in the list of completed ones.
  await marketing.goto(`/marketing/requests?q=${encodeURIComponent(title)}`)
  await expect(row()).toHaveCount(0)
  await marketing.goto(`/marketing?tab=queue&view=done&q=${encodeURIComponent(title)}`)
  await expect(row().getByText('Completed', { exact: true })).toBeVisible()

  await rep.goto('/marketing?tab=queue&view=all')
  await expect(rep.getByRole('row').filter({ hasText: title })).toContainText('Scheduled on LinkedIn')
})

test('marketing marks a public session live once its product and listing exist', async ({ browser }) => {
  const marketing = await signedInPage(browser, 'alanclifford.filart@tuv.com')
  const webshop = '/marketing?tab=webshop&q=SES-00003'
  await marketing.goto(webshop)
  const row = marketing.getByRole('row').filter({ hasText: 'SES-00003' })
  const title = await row.locator('.cell-title').first().innerText()
  const products = `/marketing?tab=products&q=${encodeURIComponent(title)}`
  const listingForm = marketing.getByRole('form', { name: 'Record Docebo listing' })
  const productForm = marketing.getByRole('form', { name: 'Record PIMCore product' })
  const openListing = () => row.getByRole('link', { name: 'Docebo listing for SES-00003' }).click()
  const openProduct = () => marketing.getByRole('row').filter({ hasText: title }).getByRole('link', { name: /PIMCore product for/ }).click()

  // A repeat run starts with both records live.
  await openListing()
  await expect(listingForm).toBeVisible()
  if (await listingForm.getByRole('button', { name: 'Mark not live' }).count()) {
    await listingForm.getByRole('button', { name: 'Mark not live' }).click()
    await expect(marketing.getByText('Docebo session saved.')).toBeVisible()
  }
  await marketing.goto(products)
  await openProduct()
  await expect(productForm).toBeVisible()
  if (await productForm.getByRole('button', { name: 'Mark not live' }).count()) {
    await productForm.getByRole('button', { name: 'Mark not live' }).click()
    await expect(marketing.getByText('PIMCore product saved.')).toBeVisible()
  }
  await marketing.goto(webshop)
  await expect(row).toContainText('Publish the PIMCore product')
  await expect(row).toContainText('Publish the Docebo session')

  // One form at a time, and each save returns to the list it was opened from.
  await marketing.goto(products)
  await openProduct()
  await productForm.locator('input[name="pimcore_id"]').fill('PIM-1001')
  await productForm.getByRole('button', { name: 'Mark live' }).click()
  await expect(marketing.getByText('PIMCore product saved.')).toBeVisible()
  await expect(productForm).toHaveCount(0)
  await expect(marketing).toHaveURL(/tab=products/)

  await marketing.goto(webshop)
  await expect(row).not.toContainText('Publish the PIMCore product')
  await openListing()
  await listingForm.locator('input[name="docebo_id"]').fill('DOC-2002')
  await listingForm.getByRole('button', { name: 'Mark live' }).click()
  await expect(marketing.getByText('Docebo session saved.')).toBeVisible()
  await expect(row).toContainText('DOC-2002')
  await expect(row).not.toContainText('Publish the Docebo session')
})

test('the overview counts lead to the filtered lists, and the enrollment view explains each session', async ({ browser }) => {
  const marketing = await signedInPage(browser, 'alanclifford.filart@tuv.com')
  await marketing.goto('/marketing')
  await expect(marketing.getByRole('heading', { level: 1, name: 'Marketing today' })).toBeVisible()
  // No row of forms: the overview holds no form that saves. "Sort by" only changes the order.
  await expect(marketing.locator('main form:not([role="search"])')).toHaveCount(0)

  await marketing.getByRole('navigation', { name: 'Webshop work' }).getByRole('link', { name: /sessions? to list on Docebo/ }).click()
  await expect(marketing).toHaveURL(/tab=webshop/)
  await expect(marketing).toHaveURL(/gap=listing/)
  await expect(marketing.getByRole('heading', { level: 1, name: 'Webshop' })).toBeVisible()

  // Another group first, then its page.
  await marketing.getByRole('navigation', { name: 'Marketing sections' }).getByRole('link', { name: 'Today and priorities' }).click()
  await marketing.getByRole('navigation', { name: 'Marketing sections' }).getByRole('link', { name: /^Enrollment/ }).click()
  await expect(marketing.getByRole('columnheader', { name: /Still needed/ })).toBeVisible()
  await marketing.getByRole('navigation', { name: 'Enrollment counts' }).getByRole('link', { name: /below minimum/ }).click()
  await expect(marketing).toHaveURL(/cls=below_minimum/)
  await marketing.reload()
  await expect(marketing.locator('select[name="cls"]')).toHaveValue('below_minimum')

  await marketing.getByRole('navigation', { name: 'Marketing sections' }).getByRole('link', { name: 'Plan' }).click()
  await expect(marketing.getByRole('heading', { level: 3 })).toHaveCount(8)
})
