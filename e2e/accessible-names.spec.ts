import { expect, test } from '@playwright/test'

const PASSWORD = process.env.LOCAL_TEST_PASSWORD || 'portaldev123'
const PAGES = ['/administration', '/marketing?tab=products', '/marketing?tab=webshop', '/marketing/requests', '/leads', '/order-queue', '/absence', '/training/readiness', '/administration/imports', '/data-quality/workspace']

test('spoken names hold the visible words, and table links are large enough for a finger', async ({ browser }) => {
  test.setTimeout(180_000)
  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage()
  await page.goto('/login')
  await page.locator('input[name="email"]').fill('alanclifford.filart@tuv.com')
  await page.locator('input[name="password"]').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('link', { name: 'TÜV Rheinland Academy Portal home' })).toBeVisible({ timeout: 30_000 })
  for (const path of PAGES) {
    await test.step(path, async () => {
      await page.goto(path)
      await expect(page.locator('main h1').first()).toBeVisible()
      const faults = await page.evaluate(() => {
        const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
        const names = [...document.querySelectorAll<HTMLElement>('main a[aria-label], main button[aria-label]')]
          .filter((item) => plain(item.innerText).length > 1 && !plain(item.getAttribute('aria-label') ?? '').includes(plain(item.innerText)))
          .map((item) => `name: "${item.innerText}" is spoken as "${item.getAttribute('aria-label')}"`)
        const small = [...document.querySelectorAll<HTMLElement>('main td a, main th a')]
          .filter((item) => item.getClientRects().length > 0)
          .filter((item) => { const box = item.getBoundingClientRect(); return box.width < 23.9 || box.height < 23.9 })
          .map((item) => `size: "${item.innerText}"`)
        return [...names, ...small]
      })
      expect(faults, path).toEqual([])
    })
  }
})
