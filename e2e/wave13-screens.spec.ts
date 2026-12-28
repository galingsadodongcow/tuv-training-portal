import { expect, test, type Page } from './support/test'

// Wave 13 screen check: every role, every menu page, eight screen sizes and three zoom levels.
// A page fails when it scrolls sideways, loses its heading, shows the error page, or (on phones) offers a control
// smaller than 24 by 24 CSS pixels (WCAG 2.2, 2.5.8). Zoom is emulated by dividing the 1366 by 768 window by the zoom factor,
// which gives the same CSS width a browser gives at that zoom. Engines other than Chromium run in the cross-browser workflow.

const PASSWORD = process.env.ACADEMY_DEV_PASSWORD ?? 'portaldev123'

const ROLES: Record<string, { email: string; pages: string[] }> = {
  administrator: { email: 'alanclifford.filart@tuv.com', pages: ['/administration', '/my-work', '/leads', '/sales', '/rfq', '/customers', '/training', '/training/readiness', '/participants', '/evaluations', '/pnl', '/overview', '/overview?tab=reports', '/audit', '/data-quality', '/data-quality/remediation', '/marketing', '/marketing/requests', '/marketing/campaigns', '/marketing/verification', '/marketing/reconciliation', '/marketing/settings', '/administration/imports', '/administration/qualifications'] },
  operations: { email: 'alan.test@tuv-portal.local', pages: ['/my-work', '/leads', '/training', '/training/readiness', '/participants', '/evaluations', '/pnl', '/overview', '/customers', '/administration', '/data-quality', '/marketing'] },
  sales: { email: 'melis.test@tuv-portal.local', pages: ['/my-work', '/leads', '/sales', '/sales?new=1', '/rfq', '/training', '/participants', '/customers', '/marketing'] },
  supervisor: { email: 'romely.test@tuv-portal.local', pages: ['/my-work', '/leads', '/sales', '/overview', '/pnl', '/rfq', '/customers'] },
  manager: { email: 'pinky.test@tuv-portal.local', pages: ['/overview', '/overview?tab=reports', '/leads', '/pnl', '/rfq', '/training', '/participants', '/evaluations', '/data-quality', '/marketing'] },
  auditor: { email: 'qa-axe-bot@tuv-training-portal.netlify.app', pages: ['/overview', '/leads', '/pnl', '/rfq', '/audit', '/training', '/participants', '/evaluations', '/data-quality', '/marketing'] },
}

const SIZES: { name: string; width: number; height: number; phone?: boolean }[] = [
  { name: '1920x1080', width: 1920, height: 1080 },
  { name: '1536x864', width: 1536, height: 864 },
  { name: '1366x768', width: 1366, height: 768 },
  { name: '1280x720', width: 1280, height: 720 },
  { name: '1024x768', width: 1024, height: 768 },
  { name: '768x1024', width: 768, height: 1024 },
  { name: '390x844', width: 390, height: 844, phone: true },
  { name: '360x800', width: 360, height: 800, phone: true },
  { name: '1366x768 at 125%', width: Math.round(1366 / 1.25), height: Math.round(768 / 1.25) },
  { name: '1366x768 at 150%', width: Math.round(1366 / 1.5), height: Math.round(768 / 1.5) },
  { name: '1366x768 at 200%', width: Math.round(1366 / 2), height: Math.round(768 / 2) },
]

async function inspect(page: Page, phone: boolean) {
  return page.evaluate((isPhone) => {
    const root = document.documentElement
    const sideways = root.scrollWidth - root.clientWidth
    const heading = document.querySelector('main h1')
    const headingBox = heading?.getBoundingClientRect()
    const small: string[] = []
    if (isPhone) {
      for (const element of document.querySelectorAll<HTMLElement>('main button, main a.button, main summary, main select, main input:not([type="hidden"])')) {
        const box = element.getBoundingClientRect()
        if (box.width === 0 || box.height === 0) continue
        if (box.width < 24 || box.height < 24) small.push(`${element.tagName.toLowerCase()} "${(element.innerText || element.getAttribute('aria-label') || element.getAttribute('name') || '').trim().slice(0, 30)}" ${Math.round(box.width)}x${Math.round(box.height)}`)
      }
    }
    return {
      sideways,
      heading: heading ? (heading as HTMLElement).innerText.trim() : null,
      headingInView: Boolean(headingBox && headingBox.width > 0 && headingBox.right <= root.clientWidth + 1),
      errorPage: /The page could not be loaded/.test(document.body.innerText),
      small: small.slice(0, 5),
    }
  }, phone)
}

for (const [role, { email, pages }] of Object.entries(ROLES)) {
  test(`Wave 13 screens: ${role} pages fit eight screen sizes and three zoom levels`, async ({ browser }, testInfo) => {
    test.setTimeout(900_000)
    const context = await browser.newContext()
    const page = await context.newPage()
    await page.goto('/login')
    await page.locator('input[name="email"]').fill(email)
    await page.locator('input[name="password"]').fill(PASSWORD)
    await page.getByRole('button', { name: 'Sign in' }).click()
    await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible({ timeout: 30_000 })

    const problems: string[] = []
    let checked = 0
    for (const size of SIZES) {
      await page.setViewportSize({ width: size.width, height: size.height })
      for (const path of pages) {
        // Training and Readiness load a second time to write a default filter into the address (W13-050).
        // Firefox and WebKit abort a page load that meets this second load. Let the page settle and try again.
        for (let attempt = 1; ; attempt += 1) {
          try {
            await page.goto(path)
            break
          } catch (error) {
            if (attempt === 3 || !/NS_BINDING_ABORTED|interrupted/i.test(String(error))) throw error
            await page.waitForLoadState('load')
          }
        }
        await expect(page.locator('#main-content')).toBeVisible()
        const found = await inspect(page, Boolean(size.phone))
        checked += 1
        if (found.errorPage) problems.push(`${size.name} ${path}: error page`)
        if (found.sideways > 1) problems.push(`${size.name} ${path}: scrolls sideways by ${found.sideways}px`)
        if (!found.heading || !found.headingInView) problems.push(`${size.name} ${path}: page heading missing or cut`)
        for (const control of found.small) problems.push(`${size.name} ${path}: control below 24px: ${control}`)
      }
    }
    await testInfo.attach('wave13-screens.json', { body: JSON.stringify({ role, checked, problems }, null, 1), contentType: 'application/json' })
    expect(problems, `${checked} page views checked`).toEqual([])
  })
}
