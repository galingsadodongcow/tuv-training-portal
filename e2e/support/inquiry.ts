import { expect, type Page } from './test'

/**
 * Sends the inquiry form for a requirement that is new on purpose. The sample customer already has
 * open leads from other tests, so the duplicate warning can show. Then confirm and send again.
 */
export async function recordNewInquiry(page: Page, message = 'Inquiry recorded in the pipeline.') {
  const send = page.getByRole('button', { name: 'Record inquiry' })
  const confirm = page.getByLabel('This is a new requirement, not a repeat')
  await send.click()
  await expect(page.getByText(message).or(confirm)).toBeVisible()
  if (await confirm.isVisible()) {
    await confirm.check()
    await send.click()
  }
  await expect(page.getByText(message)).toBeVisible()
}
