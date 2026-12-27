import { RecordSelect } from '@/components/ui/RecordSelect'
import { SubmitButton } from '@/components/ui/SubmitButton'
import { ActionForm } from '@/components/ui/ActionForm'
import { CAMPAIGN_CHANNELS, CAMPAIGN_STATUSES, CAMPAIGN_STATUS_LABELS, type Campaign } from './campaigns'
import { saveCampaignAction } from './opsActions'
import type { Person } from './opsTypes'
import type { MarketingList } from './settings'
import { TrackingBuilder } from './TrackingBuilder'

/** The campaign master record. One form creates and edits. */
export function CampaignForm({ campaign, people, returnTo, me, lists }: { campaign?: Campaign; people: Person[]; returnTo: string; me: string; lists?: Record<MarketingList, string[]> }) {
  // Values from Marketing settings are suggestions. The field stays free text, so an older campaign keeps its text.
  const suggest = (list: MarketingList) => lists?.[list].length ? <datalist id={`campaign-${list}`}>{lists[list].map((label) => <option key={label} value={label} />)}</datalist> : null
  const listId = (list: MarketingList) => (lists?.[list].length ? `campaign-${list}` : undefined)
  const value = <Key extends keyof Campaign>(key: Key) => (campaign?.[key] ?? '') as string | number
  return (
    <ActionForm name={campaign ? `campaign-${campaign.id}` : 'campaign-new'} action={saveCampaignAction} className="workflow-form" aria-label={campaign ? 'Edit campaign' : 'New campaign'}>
      <input type="hidden" name="return_to" value={returnTo} />
      {campaign ? <><input type="hidden" name="campaign_id" value={campaign.id} /><input type="hidden" name="version" value={campaign.version} /></> : null}
      <fieldset className="form-group"><legend>Campaign</legend><div className="field-grid field-grid-three">
        <label className="field"><span>Name</span><input name="name" minLength={3} maxLength={160} required defaultValue={value('name')} /></label>
        <label className="field"><span>Code <small>letters, digits and hyphens, used once</small></span><input name="code" minLength={3} maxLength={40} required defaultValue={value('code')} /></label>
        <label className="field"><span>Status</span><RecordSelect name="status" defaultValue={campaign?.status ?? 'draft'}>{CAMPAIGN_STATUSES.map((key) => <option key={key} value={key}>{CAMPAIGN_STATUS_LABELS[key]}</option>)}</RecordSelect></label>
        <label className="field"><span>Channel</span><RecordSelect name="channel" required defaultValue={campaign?.channel ?? ''}><option value="" disabled>Choose channel</option>{Object.entries(CAMPAIGN_CHANNELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</RecordSelect></label>
        <label className="field"><span>Owner</span><RecordSelect name="owner_id" defaultValue={campaign ? campaign.owner_id ?? '' : me}><option value="">No owner</option>{people.map((person) => <option key={person.id} value={person.id}>{person.full_name}</option>)}</RecordSelect></label>
        <label className="field"><span>Type <small>optional</small></span><input name="campaign_type" maxLength={80} list={listId('campaign_type')} defaultValue={value('campaign_type')} />{suggest('campaign_type')}</label>
        <label className="field"><span>Start date <small>optional</small></span><input name="starts_on" type="date" defaultValue={value('starts_on')} /></label>
        <label className="field"><span>End date <small>optional</small></span><input name="ends_on" type="date" defaultValue={value('ends_on')} /></label>
        <label className="field"><span>Country or market <small>optional</small></span><input name="market" maxLength={80} list={listId('market')} defaultValue={value('market')} />{suggest('market')}</label>
        <label className="field"><span>Business stream <small>optional</small></span><input name="business_stream" maxLength={80} list={listId('business_stream')} defaultValue={value('business_stream')} />{suggest('business_stream')}</label>
        <label className="field field-wide"><span>Objective <small>optional</small></span><input name="objective" maxLength={300} defaultValue={value('objective')} /></label>
        <label className="field field-wide"><span>Target audience <small>optional</small></span><input name="target_audience" maxLength={300} defaultValue={value('target_audience')} /></label>
        <label className="field field-wide"><span>Description <small>optional</small></span><textarea name="description" rows={2} maxLength={2000} defaultValue={value('description')} /></label>
      </div></fieldset>
      <fieldset className="form-group"><legend>Budget</legend><div className="field-grid field-grid-three">
        <label className="field"><span>Planned budget <small>optional</small></span><input name="planned_budget" inputMode="decimal" maxLength={16} defaultValue={value('planned_budget')} /></label>
        <label className="field"><span>Actual spend <small>optional</small></span><input name="actual_spend" inputMode="decimal" maxLength={16} defaultValue={value('actual_spend')} /></label>
        <label className="field"><span>Currency</span><input name="currency" minLength={3} maxLength={3} required defaultValue={campaign?.currency ?? 'PHP'} /></label>
      </div></fieldset>
      <fieldset className="form-group"><legend>Landing page and tracking</legend>
        <TrackingBuilder baseName="landing_url" base={campaign?.landing_url ?? ''} initial={{ utm_source: campaign?.utm_source ?? '', utm_medium: campaign?.utm_medium ?? '', utm_campaign: campaign?.utm_campaign ?? '', utm_content: campaign?.utm_content ?? '', utm_term: campaign?.utm_term ?? '' }} />
      </fieldset>
      <fieldset className="form-group"><legend>References in other systems</legend><div className="field-grid field-grid-three">
        <label className="field"><span>Eloqua campaign <small>optional</small></span><input name="eloqua_ref" maxLength={120} defaultValue={value('eloqua_ref')} /></label>
        <label className="field"><span>Salesforce campaign <small>optional</small></span><input name="salesforce_ref" maxLength={120} defaultValue={value('salesforce_ref')} /></label>
        <label className="field"><span>Other reference <small>optional</small></span><input name="external_ref" maxLength={120} defaultValue={value('external_ref')} /></label>
        <label className="field field-wide"><span>Remarks <small>optional</small></span><textarea name="remarks" rows={2} maxLength={2000} defaultValue={value('remarks')} /></label>
      </div><p className="muted">References are notes for people. The portal sends nothing to Eloqua, Salesforce or any other system.</p></fieldset>
      <SubmitButton>{campaign ? 'Save campaign' : 'Create campaign'}</SubmitButton>
    </ActionForm>
  )
}
