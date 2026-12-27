// Shared helpers for the Wave 13 database-level checks. Local synthetic stack only.
import { createClient } from '@supabase/supabase-js'
import fs from 'node:fs'
import path from 'node:path'
import { execSync } from 'node:child_process'

export const API_URL = process.env.QA_SUPABASE_URL ?? 'http://127.0.0.1:54321'
export const DB = process.env.QA_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'
if (!/127\.0\.0\.1|localhost/.test(API_URL) || !/127\.0\.0\.1|localhost/.test(DB)) throw new Error('Wave 13 checks run against a local stack only.')
const KEY = process.env.QA_SUPABASE_KEY ?? execSync('supabase status -o env 2>/dev/null').toString().match(/PUBLISHABLE_KEY="?([^"\n]+)/)[1]
const PASSWORD = process.env.ACADEMY_DEV_PASSWORD ?? 'portaldev123'

export const EMAILS = {
  admin: 'alanclifford.filart@tuv.com', ops: 'alan.test@tuv-portal.local', ops2: 'joane.test@tuv-portal.local', rep: 'melis.test@tuv-portal.local',
  rep2: 'w13.sales2@qa-synthetic.test', sup: 'romely.test@tuv-portal.local', mgr: 'pinky.test@tuv-portal.local', mgr2: 'w13.ron@qa-synthetic.test',
  aud: 'qa-axe-bot@tuv-training-portal.netlify.app', repMkt: 'w13.sales.mkt@qa-synthetic.test', supMkt: 'w13.sup.mkt@qa-synthetic.test',
  opsMkt: 'w13.ops.mkt@qa-synthetic.test', admin2: 'w13.admin2@qa-synthetic.test', mgrMkt: 'w13.mgr.mkt@qa-synthetic.test', inactive: 'w13.inactive@qa-synthetic.test',
}

export async function as(who) {
  const client = createClient(API_URL, KEY, { db: { schema: 'academy_v2' }, auth: { persistSession: false, autoRefreshToken: false } })
  if (who === 'anon') return Object.assign(client, { who, uid: null })
  const { data, error } = await client.auth.signInWithPassword({ email: EMAILS[who], password: PASSWORD })
  if (error) throw new Error(`sign-in ${who}: ${error.message}`)
  return Object.assign(client, { who, uid: data.user.id })
}
export async function everyone(names = Object.keys(EMAILS)) {
  const out = {}
  for (const name of names) out[name] = await as(name)
  out.anon = await as('anon')
  return out
}
export const sql = (query) => {
  try { return execSync(`psql "${DB}" -v ON_ERROR_STOP=1 -At -F '|' -c "${query.replace(/"/g, '\\"')}"`, { stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim() }
  catch (error) { throw new Error(`SQL failed: ${String(error.stderr).slice(0, 300)} :: ${query.slice(0, 200)}`) }
}

const results = []
export function record(id, area, title, expected, actual, pass, extra = {}) {
  results.push({ id, area, title, expected, actual: String(actual).slice(0, 400), pass, ...extra })
  console.log(`${pass ? 'PASS' : 'FAIL'} ${id} ${title} | expected: ${expected} | actual: ${String(actual).slice(0, 220)}`)
}
/** An RPC or query that must be refused or must change nothing. */
export async function mustRefuse(id, area, title, promise) {
  const { data, error, count } = await promise
  const refused = Boolean(error) || (Array.isArray(data) && data.length === 0) || data === null && count === 0
  record(id, area, title, 'refused', error ? `refused: ${error.message}` : `ALLOWED: ${JSON.stringify(data).slice(0, 200)}`, refused)
  return { data, error }
}
export async function mustAllow(id, area, title, promise) {
  const { data, error } = await promise
  record(id, area, title, 'allowed', error ? `REFUSED: ${error.message}` : `ok ${JSON.stringify(data ?? '').slice(0, 120)}`, !error)
  return { data, error }
}
export function save(file) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(results, null, 1)) }
export const stamp = Date.now().toString().slice(-7)
