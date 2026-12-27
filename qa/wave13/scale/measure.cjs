/* eslint-disable @typescript-eslint/no-require-imports */
// Wave 13 timing at a given data volume. Local stack only. Usage: node measure.cjs <label> <outFile>
const { chromium } = require('playwright')
const fs = require('fs')
const { execSync } = require('child_process')
const [, , label, outFile] = process.argv
const BASE = 'http://127.0.0.1:3000'
const sql = (q) => execSync(`psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -At -c "${q}"`).toString().trim()
const PAGES = {
  'alanclifford.filart@tuv.com': ['/customers', '/customers?q=Scale+Customer+000777', '/customers?sort=name&dir=desc', '/customers?page=3', '/leads?owner=all&status=all', '/leads?owner=all&status=all&q=requirement+777', '/sales', '/sales?tab=quotations', '/sales?tab=orders', '/participants', '/participants?q=Participant+777', '/training', '/training?view=list', '/training/readiness', '/overview', '/overview?tab=reports', '/audit', '/marketing', '/marketing?tab=enrollment', '/marketing/campaigns', '/marketing/verification', '/data-quality', '/pnl', '/certificates', '/my-work', '/sales?new=1'],
  'melis.test@tuv-portal.local': ['/my-work', '/leads', '/sales', '/customers', '/training'],
  'alan.test@tuv-portal.local': ['/my-work', '/participants', '/training', '/overview'],
  'pinky.test@tuv-portal.local': ['/overview', '/overview?tab=reports', '/pnl'],
}
;(async () => {
  const browser = await chromium.launch()
  const rows = []
  for (const [email, pages] of Object.entries(PAGES)) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page = await context.newPage()
    await page.goto(BASE + '/login'); await page.locator('input[name="email"]').fill(email); await page.locator('input[name="password"]').fill('portaldev123')
    await page.getByRole('button', { name: 'Sign in' }).click(); await page.getByRole('button', { name: 'Sign out' }).waitFor()
    const cdp = await context.newCDPSession(page)
    for (const route of pages) {
      const samples = []
      let info = {}
      for (let run = 0; run < 3; run++) {
        const start = Date.now()
        const response = await page.goto(BASE + route, { waitUntil: 'load', timeout: 120000 }).catch((e) => ({ status: () => 'ERR ' + String(e).slice(0, 80), headers: () => ({}) }))
        await page.waitForLoadState('networkidle', { timeout: 60000 }).catch(() => {})
        const total = Date.now() - start
        const nav = await page.evaluate(() => { const n = performance.getEntriesByType('navigation')[0]; return n ? { ttfb: Math.round(n.responseStart), dom: Math.round(n.responseEnd), load: Math.round(n.loadEventEnd), bytes: n.transferSize, decoded: n.decodedBodySize } : {} }).catch(() => ({}))
        samples.push({ total, ...nav, status: response.status() })
        if (run === 2) {
          const heap = await cdp.send('Runtime.getHeapUsage').catch(() => ({}))
          info = await page.evaluate(() => ({ nodes: document.getElementsByTagName('*').length, tableRows: document.querySelectorAll('main table tbody tr').length, summary: [...document.querySelectorAll('main .list-summary, main .pagination, main [class*="count"], main p')].map((e) => e.innerText).filter((t) => /\d+ to \d+ of|of \d[\d,]* /.test(t)).slice(0, 2).join(' | ').slice(0, 160), error: /could not be loaded|went wrong/i.test(document.body.innerText) })).catch(() => ({}))
          info.heapMB = heap.usedSize ? Math.round(heap.usedSize / 1048576) : null
        }
      }
      const med = (key) => samples.map((s) => s[key]).sort((a, b) => a - b)[1]
      rows.push({ label, role: email.split('@')[0], route, status: samples[2].status, firstByteMs: med('ttfb'), serverDoneMs: med('dom'), loadMs: med('load'), settledMs: med('total'), htmlKB: Math.round((samples[2].decoded || 0) / 1024), ...info })
      console.log(label, email.split('.')[0], route, 'serverDone', med('dom'), 'load', med('load'), 'html', Math.round((samples[2].decoded || 0) / 1024) + 'KB', 'nodes', info.nodes, 'rows', info.tableRows, info.summary || '', info.error ? 'ERROR PAGE' : '')
    }
    if (email.startsWith('alanclifford')) {
      for (const kind of ['participants', 'sessions', 'certificates']) {
        const start = Date.now()
        const r = await context.request.get(`${BASE}/api/exports/${kind}`, { timeout: 120000 })
        const body = await r.text()
        const lines = body.trim().split('\n').length - 1
        const expected = kind === 'participants' ? sql('select count(*) from academy_v2.participants') : kind === 'sessions' ? sql('select count(*) from academy_v2.sessions') : sql("select count(*) from academy_v2.participants where certificate_status in ('issued','revoked')")
        rows.push({ label, role: 'administrator', route: `/api/exports/${kind}`, status: r.status(), totalMs: Date.now() - start, htmlKB: Math.round(body.length / 1024), exportRows: lines, databaseRows: Number(expected) })
        console.log(label, 'export', kind, r.status(), Date.now() - start, 'ms', lines, 'rows vs database', expected)
      }
    }
    await context.close()
  }
  fs.writeFileSync(outFile, JSON.stringify(rows, null, 1))
  await browser.close()
})()
