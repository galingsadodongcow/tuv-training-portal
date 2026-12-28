import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ActionForm } from '@/components/ui/ActionForm'
import { EmptyState } from '@/components/ui/EmptyState'
import { SortTable } from '@/components/ui/SortTable'
import { SubmitButton } from '@/components/ui/SubmitButton'
import { CAMPAIGN_CHANNELS } from '@/features/marketing/campaigns'
import { manilaTime, MarketingFrame } from '@/features/marketing/MarketingFrame'
import { PendingDatabase } from '@/features/marketing/MarketingNav'
import { getMarketingPeople, getNonWorkingDays, hasMarketingOps } from '@/features/marketing/opsQueries'
import { changeLines, currentValue, defaultValue, LIST_LABELS, MARKETING_LISTS, sameValue, serviceText, SETTING_FIELDS, SETTING_KEYS, SETTING_LABELS, type MarketingList, type SettingKey } from '@/features/marketing/settings'
import { recalculateDueDatesAction, saveListValueAction, saveSettingAction } from '@/features/marketing/settingsActions'
import { countServiceLevelRequests, getListValues, getMarketingSettings, getSettingHistory, hasMarketingSettings } from '@/features/marketing/settingsQueries'
import { PRIORITY_LABELS, PRIORITY_ORDER } from '@/features/marketing/sla'
import { formatCalendarDay } from '@/features/delivery/calendar'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canManageMarketingAs, canViewCampaigns } from '@/lib/permissions'

export const metadata = { title: 'Marketing settings' }

const PATH = '/marketing/settings'
type Query = Partial<Record<'edit' | 'recalculate' | 'list' | 'message' | 'error', string>>

const NOTES: Record<SettingKey, string> = {
  promotion_thresholds: 'A public session below its minimum gets its promotion urgency from the days to its start. The capacity status comes from the share of confirmed seats. Training readiness uses the same day limits.',
  service_days: 'Business days from the request date to the due date, in Philippine time. Weekends and the non-working days never count.',
  verification: 'Sessions that start within this window are due for a webshop check every day. Later sessions stay weekly, products monthly.',
}

export default async function MarketingSettingsPage({ searchParams }: { searchParams: Promise<Query> }) {
  const profile = await getCurrentProfile()
  // Who reads campaigns reads the settings that drive the Marketing views.
  if (!profile?.is_active || !canViewCampaigns(profile)) redirect('/marketing')
  const [query, ops, ready] = await Promise.all([searchParams, hasMarketingOps(), hasMarketingSettings()])
  const frame = { profile, active: 'settings' as const, ops, title: 'Settings', lead: 'Thresholds, service levels and lists behind the Marketing views. Every change needs a reason and stays in the history.', message: query.message, error: query.error }
  if (!ops || !ready) {
    return <MarketingFrame {...frame}>
      <PendingDatabase what="Settings need three new tables. Until then the approved values apply: 60, 30, 14 and 7 days, 80 and 90 percent, service levels of 0, 1, 3 and 5 business days, and a 14-day verification window." />
    </MarketingFrame>
  }
  const mayManage = canManageMarketingAs(profile)
  const [settings, history, values, days, people, onServiceLevel] = await Promise.all([getMarketingSettings(), getSettingHistory(), getListValues(), getNonWorkingDays(), getMarketingPeople(), countServiceLevelRequests()])
  const editing = mayManage && SETTING_KEYS.includes(query.edit as SettingKey) ? query.edit as SettingKey : null
  const openList = MARKETING_LISTS.includes(query.list as MarketingList) ? query.list as MarketingList : null
  const name = new Map(people.map((person) => [person.id, person.full_name]))
  const who = (id: string | null) => (id ? name.get(id) ?? 'A colleague' : 'Unknown')

  return (
    <MarketingFrame {...frame}>
      {SETTING_KEYS.map((key) => {
        const value = currentValue(settings, key)
        const standard = sameValue(value, defaultValue(key))
        return (
          <section key={key} className="workspace-section" aria-labelledby={`${key}-title`}>
            <div className="section-heading"><div><h2 id={`${key}-title`}>{SETTING_LABELS[key]}</h2><p>{NOTES[key]}</p></div>
              {mayManage ? editing === key ? <Link className="button button-quiet button-small" href={PATH} scroll={false}>Close</Link> : <Link className="button button-secondary button-small" href={`${PATH}?edit=${key}`} scroll={false}>Change</Link> : null}</div>
            {editing === key ? (
              <ActionForm name={`marketing-setting-${key}`} action={saveSettingAction} className="workflow-form" aria-label={`Change ${SETTING_LABELS[key].toLowerCase()}`}>
                <input type="hidden" name="key" value={key} /><input type="hidden" name="version" value={settings.versions[key]} />
                <div className="field-grid field-grid-three">
                  {SETTING_FIELDS[key].map((field) => <label key={field.name} className="field"><span>{field.label} <small>{field.unit}</small></span><input name={field.name} type="number" inputMode="numeric" min={0} max={999} step={1} required defaultValue={value[field.name]} /></label>)}
                </div>
                <label className="field"><span>Reason for the change</span><textarea name="reason" rows={2} minLength={5} maxLength={500} required /></label>
                <p className="muted">{key === 'service_days' ? 'Dates already on requests stay. Agreed dates never move.' : 'The pages use the new values from the next load. No record changes.'}</p>
                <SubmitButton>Save</SubmitButton>
              </ActionForm>
            ) : (
              <dl className="detail-grid">
                {SETTING_FIELDS[key].map((field) => <div key={field.name}><dt>{field.label}</dt><dd>{key === 'service_days' ? serviceText(value[field.name]) : `${value[field.name]} ${field.unit}`}</dd></div>)}
                <div><dt>Source</dt><dd>{standard ? 'Approved on 27 December 2026' : `Changed, version ${settings.versions[key]}`}</dd></div>
              </dl>
            )}
            {key === 'service_days' && mayManage ? (
              query.recalculate === '1' ? (
                <ActionForm name="marketing-recalculate" action={recalculateDueDatesAction} className="workflow-form" aria-label="Recalculate due dates">
                  <p>{onServiceLevel} open {onServiceLevel === 1 ? 'request has' : 'requests have'} a date from the service level. The recalculation gives each the date the current service levels and non-working days produce, counted from its request date. Agreed dates and closed requests stay.</p>
                  <label className="field"><span>Reason for the recalculation</span><textarea name="reason" rows={2} minLength={5} maxLength={500} required /></label>
                  <label className="check-field"><input type="checkbox" name="confirm" value="yes" /> <span>Move the due dates of open requests to the current service levels.</span></label>
                  <div className="button-row"><SubmitButton>Recalculate due dates</SubmitButton><Link className="button button-quiet" href={PATH} scroll={false}>Cancel</Link></div>
                </ActionForm>
              ) : <p><Link className="button button-secondary button-small" href={`${PATH}?recalculate=1`} scroll={false}>Recalculate due dates of open requests</Link></p>
            ) : null}
          </section>
        )
      })}

      <section className="workspace-section" aria-labelledby="days-title">
        <div className="section-heading"><div><h2 id="days-title">Non-working days</h2><p>{days.length === 0 ? 'No day is listed. Service levels skip Saturdays and Sundays only.' : `${days.length} ${days.length === 1 ? 'day is' : 'days are'} listed besides Saturdays and Sundays.`} An administrator keeps the list. Each change is in the audit trail.</p></div>
          {profile.role === 'administrator' ? <Link className="button button-secondary button-small" href="/marketing/requests?days=1">Open the list</Link> : null}</div>
        {days.length ? <p>{days.map((item) => `${formatCalendarDay(item.day, { day: 'numeric', month: 'short', year: 'numeric' })}${item.label ? ` (${item.label})` : ''}`).join(', ')}</p> : null}
      </section>

      <section className="workspace-section" aria-labelledby="lists-title">
        <div className="section-heading"><div><h2 id="lists-title">Lists for campaigns</h2><p>Values the campaign form suggests. A campaign keeps the text it holds when a value is switched off. Nothing is deleted.</p></div></div>
        {MARKETING_LISTS.map((list) => {
          const items = values.filter((value) => value.list === list)
          const active = items.filter((value) => value.is_active)
          return (
            <div key={list} className="subsection">
              <div className="section-heading"><div><h3 id={`list-${list}`}>{LIST_LABELS[list]}</h3><p>{items.length === 0 ? 'No value yet. The field stays free text.' : `${active.length} in use${items.length > active.length ? `, ${items.length - active.length} switched off` : ''}.`}</p></div>
                {mayManage ? openList === list ? <Link className="button button-quiet button-small" href={PATH} scroll={false}>Close</Link> : <Link className="button button-secondary button-small" href={`${PATH}?list=${list}`} scroll={false}>Manage</Link> : null}</div>
              {openList === list && mayManage ? <>
                <ActionForm name={`marketing-list-${list}`} action={saveListValueAction} className="workflow-form" aria-label={`Add to ${LIST_LABELS[list].toLowerCase()}`}>
                  <input type="hidden" name="list" value={list} />
                  <div className="field-grid field-grid-three"><label className="field"><span>New value</span><input name="label" minLength={2} maxLength={60} required /></label></div>
                  <SubmitButton>Add value</SubmitButton>
                </ActionForm>
                {items.length ? <SortTable name={`marketing-list-${list}`} labelledBy={`list-${list}`} className="stack-table" columns={[{ label: 'Value', sort: 'value' }, { label: 'State', sort: 'state' }, { label: 'Action' }]} rows={items.map((item) => ({ id: item.id, sort: { value: item.label, state: item.is_active ? 0 : 1 }, row: (<tr><td data-label="Value">{item.label}</td><td data-label="State"><span className={`status ${item.is_active ? 'status-active' : 'status-draft'}`}>{item.is_active ? 'In use' : 'Switched off'}</span></td>
                    <td data-label="Action"><ActionForm name={`marketing-list-value-${item.id}`} action={saveListValueAction} aria-label={`${item.is_active ? 'Switch off' : 'Switch on'} ${item.label}`}><input type="hidden" name="list" value={list} /><input type="hidden" name="id" value={item.id} /><input type="hidden" name="is_active" value={item.is_active ? 'false' : 'true'} /><SubmitButton className="button-secondary button-small">{item.is_active ? 'Switch off' : 'Switch on'}</SubmitButton></ActionForm></td></tr>) }))} /> : null}
              </> : active.length ? <p>{active.map((item) => item.label).join(', ')}</p> : null}
            </div>
          )
        })}
        <div className="subsection">
          <div className="section-heading"><div><h3>Channels</h3><p>A fixed list. The reports group leads and orders by these values, so a new channel needs a database change.</p></div></div>
          <p>{Object.values(CAMPAIGN_CHANNELS).join(', ')}</p>
        </div>
      </section>

      <section className="workspace-section" aria-labelledby="history-title">
        <div className="section-heading"><div><h2 id="history-title">History of the settings</h2><p>List values and non-working days are in the audit trail.</p></div></div>
        {history.length === 0 ? <EmptyState>No setting was changed. The approved values of 27 December 2026 apply.</EmptyState> : (
          <SortTable name="settings-history" labelledBy="history-title" className="stack-table" columns={[{ label: 'When', sort: 'when', kind: 'date' }, { label: 'Setting', sort: 'setting' }, { label: 'Change' }, { label: 'Reason' }, { label: 'By', sort: 'by' }]} usual="when.desc" rows={history.map((entry) => ({ id: entry.id, sort: { when: entry.changed_at, setting: SETTING_LABELS[entry.key as SettingKey] ?? entry.key, by: who(entry.changed_by) }, row: (<tr><td data-label="When">{manilaTime(entry.changed_at)}</td><td data-label="Setting">{SETTING_LABELS[entry.key as SettingKey] ?? entry.key}</td>
                <td data-label="Change"><ul className="plain-list">{(SETTING_KEYS.includes(entry.key as SettingKey) ? changeLines(entry.key as SettingKey, entry.old_value, entry.new_value) : []).map((line) => <li key={line}>{line}</li>)}</ul></td>
                <td data-label="Reason">{entry.reason}</td><td data-label="By">{who(entry.changed_by)}</td></tr>) }))} />
        )}
      </section>
      <p className="muted">Priorities in use: {PRIORITY_ORDER.map((key) => PRIORITY_LABELS[key]).join(', ')}.</p>
    </MarketingFrame>
  )
}
