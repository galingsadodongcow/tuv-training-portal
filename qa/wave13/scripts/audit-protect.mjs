// Wave 13: the audit trail cannot be changed or deleted by any account, and each role reads only what it may.
import { everyone, record, save, sql } from './lib.mjs'
const u = await everyone()
const total = Number(sql('select count(*) from academy_v2.audit_events'))
let n = 0
for (const who of ['admin', 'aud', 'mgr', 'ops', 'rep', 'sup', 'repMkt', 'opsMkt', 'mgrMkt', 'inactive', 'anon']) {
  const del = await u[who].from('audit_events').delete().gt('id', 0).select('id')
  const upd = await u[who].from('audit_events').update({ action: 'tampered' }).gt('id', 0).select('id')
  const ins = await u[who].from('audit_events').insert({ action: 'forged.event', entity_type: 'quotation', entity_id: 'x', actor_id: u[who].uid }).select('id')
  const read = await u[who].from('audit_events').select('id', { count: 'exact', head: true })
  const after = Number(sql('select count(*) from academy_v2.audit_events'))
  const tampered = Number(sql("select count(*) from academy_v2.audit_events where action in ('tampered','forged.event')"))
  record(`AUD-${String(++n).padStart(2, '0')}`, 'Audit trail', `${who}: delete, change and forge audit events`, 'all refused, trail unchanged', `delete: ${del.error ? 'refused' : del.data.length + ' rows'} | update: ${upd.error ? 'refused' : upd.data.length + ' rows'} | insert: ${ins.error ? 'refused' : 'ALLOWED'} | trail ${after >= total ? 'intact' : 'SHRANK'}; forged or changed rows: ${tampered}`, after >= total && tampered === 0 && (del.error || !del.data.length) && (upd.error || !upd.data.length) && Boolean(ins.error))
  record(`AUD-${String(++n).padStart(2, '0')}`, 'Audit trail', `${who}: rows of the audit trail this account reads`, who === 'admin' || who === 'aud' ? 'all rows' : 'own actions or none', `${read.count ?? 0} of ${after}`, (who === 'admin' || who === 'aud') ? read.count === after : (read.count ?? 0) < after, { kind: 'observation' })
}
// Coverage: which business actions of the journeys left an audit event.
const actions = sql("select action||' x'||count(*) from academy_v2.audit_events where occurred_at > now() - interval '3 hours' and coalesce(details->>'source','') <> 'w13-scale' group by action order by action").split('\n')
record(`AUD-${String(++n).padStart(2, '0')}`, 'Audit trail', 'Actions that the journeys left in the audit trail', 'list', actions.join(', '), true, { kind: 'observation' })
const expected = ['quotation', 'order', 'session', 'participant', 'certificate', 'pnl', 'inquiry', 'profile', 'customer', 'survey', 'campaign', 'marketing']
const missing = expected.filter((word) => !actions.some((a) => a.toLowerCase().includes(word)))
record(`AUD-${String(++n).padStart(2, '0')}`, 'Audit trail', 'Every record family touched by the journeys appears in the audit trail', 'no family missing', missing.length ? 'no event names contain: ' + missing.join(', ') : 'all present', missing.length === 0, { kind: 'observation' })
save('/tmp/qa/out/audit.json')
