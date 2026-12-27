import { expect, test } from './support/test'

// A person who starts to type before the page scripts arrive keeps the field they are in.
// The sign-in page used to move the cursor back to Email at that moment, so a password typed early landed in the Email field
// and the browser then refused the form because Password was empty.

test('the sign-in page leaves the cursor where the person put it when the scripts arrive late', async ({ page }) => {
  let release: () => void = () => {}
  const held = new Promise<void>(resolve => { release = resolve })
  await page.route('**/*', async route => {
    if (route.request().resourceType() === 'script') await held
    await route.continue()
  })

  await page.goto('/login', { waitUntil: 'commit' })
  const email = page.locator('input[name="email"]')
  const password = page.locator('input[name="password"]')
  await expect(password).toBeVisible()
  await password.focus()

  release()
  await page.waitForLoadState('networkidle')
  await page.keyboard.type('typed-early')

  await expect(password).toBeFocused()
  await expect(password).toHaveValue('typed-early')
  await expect(email).toHaveValue('')
})

test('the sign-in page puts the cursor in Email when the person has not chosen a field', async ({ page }) => {
  await page.goto('/login')
  await expect(page.locator('input[name="email"]')).toBeFocused()
})
