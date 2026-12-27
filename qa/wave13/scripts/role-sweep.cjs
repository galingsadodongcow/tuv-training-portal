/* eslint-disable @typescript-eslint/no-require-imports */
// Wave 13 role sweep. Signs each synthetic account in, in a browser context of its own,
// opens every route, and records where the person lands, what they see, errors, timing and axe results.
// Usage: node role-sweep.cjs <outDir> [baseUrl]
const { chromium } = require('playwright')
const fs = require('fs')
const path = require('path')
const { execSync } = require('child_process')

const OUT = process.argv[2] || '/tmp/qa/out/sweep'
const BASE = process.argv[3] || 'http://127.0.0.1:3000'
const PASSWORD = process.env.ACADEMY_DEV_PASSWORD || 'portaldev123'
const DB = process.env.QA_DB_URL || 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'
const AXE = fs.readFileSync(process.env.QA_AXE_PATH || '/tmp/qa/node_modules/axe-core/axe.min.js', 'utf8')

const ACCOUNTS = [
  ['administrator', 'alanclifford.filart@tuv.com'],
  ['operations', 'alan.test@tuv-portal.local'],
  ['sales', 'melis.test@tuv-portal.local'],
  ['supervisor', 'romely.test@tuv-portal.local'],
  ['manager', 'pinky.test@tuv-portal.local'],
  ['auditor', 'qa-axe-bot@tuv-training-portal.netlify.app'],
  ['sales+marketing', 'w13.sales.mkt@qa-synthetic.test'],
  ['supervisor+marketing', 'w13.sup.mkt@qa-synthetic.test'],
  ['operations+marketing', 'w13.ops.mkt@qa-synthetic.test'],
  ['manager+marketing', 'w13.mgr.mkt@qa-synthetic.test'],
  ['inactive', 'w13.inactive@qa-synthetic.test'],
  ['new-account', 'w13.new@qa-synthetic.test'],
]

const one = (sql) => execSync(`psql "${DB}" -Atc "${sql}"`).toString().trim().split('\n')[0] || ''
const ids = {
  session: one('select id from academy_v2.sessions order by created_at limit 1'),
  customer: one('select id from academy_v2.customers order by created_at limit 1'),
  lead: one('select id from academy_v2.inquiries order by created_at limit 1'),
  quote: one('select id from academy_v2.quotations order by created_at limit 1'),
  order: one('select id from academy_v2.orders order by created_at limit 1'),
  rfq: one('select id from academy_v2.bid_requests order by created_at limit 1'),
  campaign: one('select id from academy_v2.campaigns order by created_at limit 1'),
  request: one('select id from academy_v2.marketing_requests order by created_at limit 1'),
}
const ROUTES = [
  '/my-work', '/overview', '/overview?tab=reports', '/leads', '/leads/import', `/leads/${ids.lead}`, '/sales', `/sales/quotes/${ids.quote}`, `/sales/orders/${ids.order}`,
  '/rfq', ids.rfq && `/rfq/${ids.rfq}`, '/customers', `/customers/${ids.customer}`, '/training', '/training/readiness', `/training/sessions/${ids.session}`,
  `/training/sessions/${ids.session}/import`, '/participants', '/certificates', '/evaluations', `/evaluations/${ids.session}`, '/pnl', `/pnl/${ids.session}`,
  '/marketing', '/marketing/requests', ids.request && `/marketing/requests/${ids.request}`, '/marketing/campaigns', ids.campaign && `/marketing/campaigns/${ids.campaign}`,
  '/marketing/verification', '/marketing/reconciliation', '/marketing/settings', '/data-quality', '/data-quality/remediation', '/audit',
  '/administration', '/administration/imports', '/administration/qualifications', '/administration/role-preview',
  '/api/exports/leads', '/training/readiness/export', '/data-quality/remediation/export', '/administration/qualifications/export',
].filter(Boolean)

;(async () => {
  fs.mkdirSync(OUT, { recursive: true })
  const browser = await chromium.launch()
  const results = []
  for (const [persona, email] of ACCOUNTS) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
    const page = await context.newPage()
    let consoleErrors = []
    let failed = []
    page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 300)) })
    page.on('pageerror', (e) => consoleErrors.push('pageerror: ' + String(e).slice(0, 300)))
    page.on('response', (r) => { if (r.status() >= 400) failed.push(`${r.status()} ${r.request().method()} ${r.url().replace(BASE, '').slice(0, 160)}`) })
    await page.goto(BASE + '/login')
    await page.locator('input[name="email"]').fill(email)
    await page.locator('input[name="password"]').fill(PASSWORD)
    const t0 = Date.now()
    await page.getByRole('button', { name: 'Sign in' }).click()
    await page.waitForLoadState('networkidle').catch(() => {})
    await page.waitForTimeout(500)
    const landing = { persona, email, landingUrl: page.url().replace(BASE, ''), signInMs: Date.now() - t0, h1: await page.locator('h1').first().textContent().catch(() => null) }
    landing.nav = await page.locator('nav.sidebar a.nav-link').evaluateAll((els) => els.map((a) => `${a.textContent.trim()}=${a.getAttribute('href')}`)).catch(() => [])
    await page.screenshot({ path: path.join(OUT, `${persona}__landing.png`) })
    results.push({ type: 'landing', ...landing })
    for (const route of ROUTES) {
      consoleErrors = []; failed = []
      const start = Date.now()
      let status = null, download = false
      try {
        const response = await page.goto(BASE + route, { waitUntil: 'load', timeout: 45000 })
        status = response ? response.status() : null
      } catch (error) {
        if (/Download is starting/.test(String(error))) download = true
        else status = 'ERR ' + String(error).slice(0, 120)
      }
      const loadMs = Date.now() - start
      if (download) {
        const r = await context.request.get(BASE + route)
        results.push({ type: 'route', persona, route, status: r.status(), download: true, contentType: r.headers()['content-type'], bytes: (await r.body()).length, loadMs })
        continue
      }
      await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {})
      const finalUrl = page.url().replace(BASE, '')
      const isHtml = await page.locator('body').count()
      const info = isHtml ? await page.evaluate(() => {
        const main = document.querySelector('main') || document.body
        const text = main.innerText.replace(/\s+/g, ' ').trim()
        return {
          h1: (document.querySelector('h1') || {}).innerText || null,
          title: document.title,
          textStart: text.slice(0, 260),
          textLength: text.length,
          overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          forms: document.querySelectorAll('main form').length,
          buttons: [...document.querySelectorAll('main button, main a.button')].map((b) => b.innerText.trim()).filter(Boolean).slice(0, 40),
          tables: document.querySelectorAll('main table').length,
          rows: document.querySelectorAll('main table tbody tr').length,
        }
      }) : {}
      let axe = null
      if (isHtml && finalUrl.split('?')[0] === route.split('?')[0]) {
        try {
          await page.evaluate(AXE)
          const r = await page.evaluate(async () => await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } }))
          axe = r.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length, sample: v.nodes[0] && v.nodes[0].target.join(' ').slice(0, 120) }))
        } catch (e) { axe = 'axe failed: ' + String(e).slice(0, 100) }
        const safe = route.replace(/[^a-z0-9]+/gi, '_').replace(/[0-9a-f]{8}_[0-9a-f_]{27}/, 'id').slice(0, 60)
        await page.screenshot({ path: path.join(OUT, `${persona}__${safe}.png`), fullPage: false })
      }
      results.push({ type: 'route', persona, route: route.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/, ':id'), status, finalUrl: finalUrl.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/, ':id'), redirected: finalUrl.split('?')[0] !== route.split('?')[0], loadMs, ...info, axe, consoleErrors, failed })
    }
    await context.close()
    console.log('done', persona)
  }
  fs.writeFileSync(path.join(OUT, 'sweep.json'), JSON.stringify({ ids, results }, null, 1))
  await browser.close()
})()
