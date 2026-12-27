/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/no-unused-vars */
// Wave 13 behavior probes in the browser: what happens when people do not follow the intended path.
// Local synthetic stack only. Usage: node ui-probes.cjs <outDir>
const { chromium } = require('playwright')
const fs = require('fs')
const path = require('path')
const { execSync } = require('child_process')
const OUT = process.argv[2] || '/tmp/qa/out/probes'
const BASE = 'http://127.0.0.1:3000'
const DB = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'
const sql = (q) => execSync(`psql "${DB}" -At -c "${q.replace(/"/g, '\\"')}"`).toString().trim()
const stamp = Date.now().toString().slice(-7)
const results = []
const record = (id, title, expected, actual, pass, kind = 'check') => { results.push({ id, title, expected, actual: String(actual).slice(0, 500), pass, kind }); console.log(`${pass ? 'PASS' : 'FAIL'} ${id} ${title} | ${String(actual).slice(0, 260)}`) }

async function signedIn(browser, email, options = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', ...options })
  const page = await context.newPage()
  page.dialogs = []
  page.on('dialog', async (d) => { page.dialogs.push(`${d.type()}: ${d.message()}`); await d.dismiss().catch(() => {}) })
  await page.goto(BASE + '/login')
  await page.locator('input[name="email"]').fill(email)
  await page.locator('input[name="password"]').fill('portaldev123')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.getByRole('button', { name: 'Sign out' }).waitFor()
  return page
}
const shot = (page, name) => page.screenshot({ path: path.join(OUT, name + '.png') })
const settle = (page) => page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {})

;(async () => {
  fs.mkdirSync(OUT, { recursive: true })
  const browser = await chromium.launch()
  const rep = await signedIn(browser, 'melis.test@tuv-portal.local')

  // U01 double-click on Create customer
  const company = `W13 Double ${stamp} Corp`
  await rep.goto(BASE + '/customers?new=1')
  await rep.getByLabel('Company name').fill(company)
  await rep.getByRole('button', { name: 'Create customer' }).dblclick()
  await settle(rep)
  record('U01', 'Double-click on Create customer makes one customer', '1', sql(`select count(*) from academy_v2.customers where name='${company}'`), sql(`select count(*) from academy_v2.customers where name='${company}'`) === '1')

  // U02 the same company name entered again
  await rep.goto(BASE + '/customers?new=1')
  await rep.getByLabel('Company name').fill(company.toUpperCase() + ' ')
  await rep.getByRole('button', { name: 'Create customer' }).click()
  await settle(rep)
  const dupCount = sql(`select count(*) from academy_v2.customers where lower(btrim(name))=lower('${company}')`)
  const dupText = (await rep.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 300)
  await shot(rep, 'U02-duplicate-customer')
  record('U02', 'The same company name in other letter case is caught as a duplicate', '1 customer and a message', `${dupCount} customer(s) | ${dupText}`, dupCount === '1')

  // U03 a near duplicate: Inc. versus Incorporated
  await rep.goto(BASE + '/customers?new=1')
  await rep.getByLabel('Company name').fill(`W13 Double ${stamp} Corporation`)
  await rep.getByRole('button', { name: 'Create customer' }).click()
  await settle(rep)
  const near = (await rep.locator('main').innerText()).replace(/\s+/g, ' ')
  record('U03', 'A near duplicate (Corp and Corporation) shows a possible match before saving', 'a warning that lists the similar customer', /similar|possible|already|match|looks like/i.test(near.slice(0, 600)) ? 'warning shown: ' + near.slice(0, 200) : 'saved without a warning: ' + near.slice(0, 120), /similar|possible|already|match|looks like/i.test(near.slice(0, 600)), 'usability')

  // U04 long name, markup and Excel paste
  const hostile = `W13 <img src=x onerror="window.__xss=1"> O'Brien & Söhne "Ñ" 株式会社 ${stamp}`
  await rep.goto(BASE + '/customers?new=1')
  await rep.getByLabel('Company name').fill(hostile)
  await rep.getByRole('button', { name: 'Create customer' }).click()
  await settle(rep)
  const xss = await rep.evaluate(() => window.__xss === 1)
  const h1 = await rep.locator('h1').first().innerText().catch(() => '')
  record('U04', 'Markup and special characters in a name are shown as text', 'name shown as typed, no script runs', `script ran: ${xss} | heading: ${h1}`, !xss && h1.includes("O'Brien & Söhne"))
  await rep.goto(BASE + '/customers?new=1')
  await rep.getByLabel('Company name').fill('W13 ' + 'Long'.repeat(100) + stamp)
  await rep.getByRole('button', { name: 'Create customer' }).click()
  await settle(rep)
  const longText = (await rep.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 220)
  const overflow = await rep.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  await shot(rep, 'U05-long-name')
  record('U05', 'A 400-character company name is refused with a clear message or shown without breaking the page', 'clear limit message, or no sideways scroll', `overflow ${overflow}px | ${longText}`, overflow <= 0)
  await rep.goto(BASE + '/customers?new=1')
  await rep.getByLabel('Company name').fill(`W13 Excel ${stamp}\tManila\t5 seats`)
  await rep.getByRole('button', { name: 'Create customer' }).click()
  await settle(rep)
  const excel = sql(`select count(*) from academy_v2.customers where name like 'W13 Excel ${stamp}%' and name ~ E'\\\\t'`)
  record('U06', 'A row pasted from Excel (cells joined by tabs) does not store tab characters in the name', '0 names with a tab', `${excel} name(s) stored with tab characters`, excel === '0', 'usability')

  // U07 double-click on Record inquiry
  const requirement = `W13 double inquiry ${stamp}`
  const customerPath = sql(`select '/customers/'||id from academy_v2.customers where name='${company}' limit 1`)
  await rep.goto(BASE + customerPath)
  await rep.getByRole('link', { name: 'New inquiry' }).first().click()
  await rep.locator('select[name="channel"]').selectOption('referral')
  await rep.locator('textarea[name="requirement_summary"]').fill(requirement)
  await rep.getByRole('button', { name: 'Record inquiry' }).dblclick()
  await settle(rep)
  const inquiries = sql(`select count(*) from academy_v2.inquiries where requirement_summary='${requirement}'`)
  record('U07', 'Double-click on Record inquiry makes one lead', '1', inquiries, inquiries === '1')

  // U08 browser Back after saving, then Forward
  await rep.goBack(); await settle(rep)
  const backUrl = rep.url().replace(BASE, '')
  const kept = await rep.locator('textarea[name="requirement_summary"]').inputValue().catch(() => '(no form)')
  await rep.goForward(); await settle(rep)
  const afterBack = sql(`select count(*) from academy_v2.inquiries where requirement_summary='${requirement}'`)
  record('U08', 'Back and Forward after a save do not save again', '1 lead', `${afterBack} lead(s); Back went to ${backUrl}, form held: "${kept.slice(0, 40)}"`, afterBack === '1')

  // U09 the same inquiry typed again (duplicate follow-up risk)
  await rep.goto(BASE + customerPath)
  await rep.getByRole('link', { name: 'New inquiry' }).first().click()
  await rep.locator('select[name="channel"]').selectOption('referral')
  await rep.locator('textarea[name="requirement_summary"]').fill(requirement)
  await rep.getByRole('button', { name: 'Record inquiry' }).click()
  await settle(rep)
  const second = sql(`select count(*) from academy_v2.inquiries where requirement_summary='${requirement}'`)
  const secondText = (await rep.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 200)
  record('U09', 'The same inquiry for the same customer entered again gets a duplicate warning', 'a warning before a second lead', `${second} lead(s) with identical text for one customer | ${secondText}`, second === '1', 'usability')

  // U10 unsaved text, then a menu click
  await rep.goto(BASE + customerPath)
  await rep.getByRole('link', { name: 'New inquiry' }).first().click()
  await rep.locator('textarea[name="requirement_summary"]').fill('W13 unsaved text that took a while to type')
  rep.dialogs.length = 0
  await rep.locator('nav.sidebar a.nav-link', { hasText: 'Customers' }).click()
  await settle(rep)
  const leftTo = rep.url().replace(BASE, '')
  await rep.goBack(); await settle(rep)
  const restored = await rep.locator('textarea[name="requirement_summary"]').inputValue().catch(() => '(no form)')
  record('U10', 'Leaving a half-filled inquiry form warns, or the text is still there on Back', 'warning or text kept', `dialogs: ${rep.dialogs.length}; went to ${leftTo}; after Back the field holds "${restored}"`, rep.dialogs.length > 0 || restored.includes('W13 unsaved'), 'usability')

  // U11 connection lost on save
  await rep.goto(BASE + customerPath)
  await rep.getByRole('link', { name: 'New inquiry' }).first().click()
  await rep.locator('select[name="channel"]').selectOption('referral')
  await rep.locator('textarea[name="requirement_summary"]').fill(`W13 offline inquiry ${stamp}`)
  await rep.context().setOffline(true)
  await rep.getByRole('button', { name: 'Record inquiry' }).click()
  await rep.waitForTimeout(4000)
  const offlineText = (await rep.locator('body').innerText().catch(() => '(page gone)')).replace(/\s+/g, ' ')
  const offlineKept = await rep.locator('textarea[name="requirement_summary"]').inputValue().catch(() => '(no form)')
  await shot(rep, 'U11-offline-save')
  await rep.context().setOffline(false)
  const savedOffline = sql(`select count(*) from academy_v2.inquiries where requirement_summary='W13 offline inquiry ${stamp}'`)
  record('U11', 'A save without a connection tells the person and keeps the typed text', 'message shown, text kept, nothing saved', `saved: ${savedOffline}; field holds "${offlineKept}"; message: ${/connection|offline|network|try again|could not/i.test(offlineText) ? 'yes' : 'NO MESSAGE'} | ${offlineText.slice(0, 160)}`, savedOffline === '0' && offlineKept.includes('offline inquiry') && /connection|offline|network|try again|could not/i.test(offlineText), 'usability')

  // U12 the sign-in ends while a form is open
  await rep.goto(BASE + customerPath)
  await rep.getByRole('link', { name: 'New inquiry' }).first().click()
  await rep.locator('select[name="channel"]').selectOption('referral')
  await rep.locator('textarea[name="requirement_summary"]').fill(`W13 expired session inquiry ${stamp}`)
  await rep.context().clearCookies()
  await rep.getByRole('button', { name: 'Record inquiry' }).click()
  await settle(rep)
  const expiredUrl = rep.url().replace(BASE, '')
  const expiredText = (await rep.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 200)
  await shot(rep, 'U12-expired-session')
  const savedExpired = sql(`select count(*) from academy_v2.inquiries where requirement_summary='W13 expired session inquiry ${stamp}'`)
  const expiredMessage = await rep.locator('main .alert, main [role="alert"], main [role="status"]').allInnerTexts().then((t) => t.join(' | ')).catch(() => '')
  record('U12', 'A save after the sign-in ended saves nothing and keeps the typed text', 'nothing saved, text kept', `saved: ${savedExpired}; stayed on ${expiredUrl}`, savedExpired === '0')
  record('U12b', 'A save after the sign-in ended says that the person must sign in again', 'a message that names the sign-in', `message shown: "${expiredMessage}"`, /sign in|signed out|session/i.test(expiredMessage), 'usability')
  await rep.context().close()

  // U13 signed-out visitor on a protected page and on an export
  const visitor = await (await browser.newContext()).newPage()
  const r1 = await visitor.goto(BASE + '/pnl')
  const r2 = await visitor.request.get(BASE + '/api/exports/participants', { maxRedirects: 0 })
  const body = (await r2.text()).slice(0, 80)
  record('U13', 'A signed-out visitor reaches no page and no export', 'sign-in page, export refused or redirected', `/pnl -> ${visitor.url().replace(BASE, '')} (${r1.status()}); export -> ${r2.status()} ${r2.headers()['location'] || ''} ${r2.headers()['content-type'] || ''}`, /login/.test(visitor.url()) && (r2.status() === 401 || /login/.test(r2.headers()['location'] || '')) && !/participant/i.test(body))
  await visitor.context().close()

  // U14 filter context on the lead list
  const sup = await signedIn(browser, 'romely.test@tuv-portal.local')
  await sup.goto(BASE + '/leads')
  const searchBox = sup.locator('main input[type="search"], main input[name="q"], main input[name="search"]').first()
  if (await searchBox.count()) {
    await searchBox.fill('W13'); await searchBox.press('Enter'); await settle(sup)
    const filtered = sup.url().replace(BASE, '')
    const firstLead = sup.locator('main a[href^="/leads/"]').first()
    await firstLead.click(); await settle(sup)
    const recordUrl = sup.url().replace(BASE, '')
    const backLink = sup.locator('main a', { hasText: /back|leads/i }).first()
    const backHref = await backLink.getAttribute('href').catch(() => null)
    await sup.goBack(); await settle(sup)
    record('U14', 'From a filtered lead list, open a lead and come back to the same filter', 'filter kept by browser Back and by the page link', `list ${filtered} -> ${recordUrl} -> Back gives ${sup.url().replace(BASE, '')}; page link goes to ${backHref}`, sup.url().replace(BASE, '') === filtered && String(backHref).includes('W13'), 'usability')
  } else record('U14', 'Lead list has a search box', 'search box', 'no search box found', false, 'usability')

  // U15 keyboard: skip link and focus
  await sup.goto(BASE + '/my-work')
  await sup.keyboard.press('Tab')
  const first = await sup.evaluate(() => document.activeElement && (document.activeElement.innerText || document.activeElement.getAttribute('aria-label')))
  await sup.keyboard.press('Enter')
  const focusMain = await sup.evaluate(() => document.activeElement && document.activeElement.id)
  record('U15', 'First Tab reaches "Skip to main content" and Enter moves focus to the content', 'skip link, then main-content', `first focus: ${first}; after Enter: ${focusMain}`, /skip/i.test(String(first)) && focusMain === 'main-content')
  await sup.context().close()

  // U16 manager: steps from sign-in to a pending discount decision
  const pending = sql("select count(*) from academy_v2.quotations where approval_status='pending'")
  const mgr = await signedIn(browser, 'pinky.test@tuv-portal.local')
  const overview = (await mgr.locator('main').innerText()).replace(/\s+/g, ' ')
  await shot(mgr, 'U16-manager-landing')
  const approvalLinks = await mgr.locator('main a').evaluateAll((els) => els.filter((a) => /approv|discount|sign|decide|waiting/i.test(a.innerText)).map((a) => `${a.innerText.trim().slice(0, 50)} -> ${a.getAttribute('href')}`).slice(0, 8))
  record('U16', 'The manager landing page shows what waits for a decision, one click away', 'pending items listed with links', `${pending} pending discount(s) in the database | links: ${approvalLinks.join(' ; ') || 'none'} | page starts: ${overview.slice(0, 200)}`, approvalLinks.length > 0, 'effort')
  await mgr.context().close()

  fs.writeFileSync(path.join(OUT, 'probes.json'), JSON.stringify(results, null, 1))
  await browser.close()
})().catch((e) => { console.error('PROBE CRASH', e); fs.writeFileSync(path.join(OUT, 'probes.json'), JSON.stringify(results, null, 1)); process.exit(1) })
