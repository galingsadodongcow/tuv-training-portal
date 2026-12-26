import { expect, type Page } from '@playwright/test'

/**
 * Chooses a customer in the New inquiry form: types a search text that matches one company,
 * waits until the list offers that one line, then takes it.
 */
export async function chooseCustomer(page: Page, search: string) {
  const lookup = page.locator('input[name="customer_lookup"]')
  await lookup.fill(search)
  const offered = page.locator('datalist option')
  await expect(offered).toHaveCount(1)
  await lookup.fill(await offered.first().getAttribute('value') ?? '')
  await expect(page.locator('select[name="contact_id"]')).toBeEnabled()
}
