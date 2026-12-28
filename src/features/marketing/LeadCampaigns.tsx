import { ActionForm } from '@/components/ui/ActionForm'
import { SortTable } from '@/components/ui/SortTable'
import { SubmitButton } from '@/components/ui/SubmitButton'
import { manilaTime } from './MarketingFrame'
import { setLeadCampaignAction } from './opsActions'
import { getCampaignOptions, getLeadTouches } from './opsQueries'

/**
 * Campaigns of one lead. The first campaign recorded is the acquisition campaign and carries the orders of the lead.
 * Later campaigns are contacts only. The lead source stays as it was recorded.
 * Renders nothing until the database holds campaigns.
 */
export async function LeadCampaigns({ inquiryId, mayRecord, mayManageMarketing }: { inquiryId: string; mayRecord: boolean; mayManageMarketing: boolean }) {
  const options = await getCampaignOptions()
  if (options === null) return null
  const touches = await getLeadTouches(inquiryId)
  const byId = new Map(options.map((item) => [item.id, item]))
  const primary = touches.find((touch) => touch.touch_type === 'primary')
  const taken = new Set(touches.map((touch) => touch.campaign_id))
  const open = options.filter((item) => !taken.has(item.id) && !['cancelled', 'archived'].includes(item.status))
  const back = `/leads/${inquiryId}`
  return (
    <section className="workspace-section" aria-labelledby="lead-campaigns">
      <div className="section-heading"><div><h2 id="lead-campaigns">Campaigns</h2><p>The first campaign recorded here is the one that brought the lead. Its orders count for that campaign once. The lead source above stays unchanged.</p></div></div>
      {touches.length ? <SortTable name="lead-campaigns" className="stack-table" columns={[{ label: 'Campaign', sort: 'campaign' }, { label: 'Link', sort: 'link' }, { label: 'Recorded', sort: 'recorded', kind: 'date' as const }, { label: 'Note' }, ...(mayManageMarketing ? [{ label: 'Action' }] : [])]} rows={touches.map((touch) => ({ id: touch.campaign_id, sort: { campaign: byId.get(touch.campaign_id)?.code, link: touch.touch_type === 'primary' ? 0 : 1, recorded: touch.created_at }, row: (<tr>
        <td data-label="Campaign">{byId.get(touch.campaign_id) ? `${byId.get(touch.campaign_id)?.code} · ${byId.get(touch.campaign_id)?.name}` : 'Campaign'}</td>
        <td data-label="Link">{touch.touch_type === 'primary' ? 'First campaign of the lead' : 'Later contact'}</td><td data-label="Recorded">{manilaTime(touch.created_at)}</td><td data-label="Note">{touch.note ?? <span className="muted">—</span>}</td>
        {mayManageMarketing ? <td data-label="Action"><ActionForm name={`lead-campaign-remove-${touch.campaign_id}`} action={setLeadCampaignAction} aria-label={`Remove ${byId.get(touch.campaign_id)?.code ?? 'campaign'}`}><input type="hidden" name="return_to" value={back} /><input type="hidden" name="inquiry_id" value={inquiryId} /><input type="hidden" name="campaign_id" value={touch.campaign_id} /><input type="hidden" name="remove" value="yes" /><SubmitButton className="button-secondary button-small">Remove</SubmitButton></ActionForm></td> : null}
      </tr>) }))} /> : <p className="muted">No campaign on record. In reports this lead counts as unattributed.</p>}
      {mayRecord && open.length ? <ActionForm name="lead-campaign-add" action={setLeadCampaignAction} className="workflow-form" aria-label="Record campaign"><input type="hidden" name="return_to" value={back} /><input type="hidden" name="inquiry_id" value={inquiryId} />
        <div className="field-grid field-grid-three">
          <label className="field"><span>Campaign</span><select name="campaign_id" required defaultValue=""><option value="" disabled>Choose campaign</option>{open.map((item) => <option key={item.id} value={item.id}>{item.code} · {item.name}</option>)}</select></label>
          <label className="field"><span>Note <small>optional, how you know</small></span><input name="note" maxLength={300} /></label>
        </div>
        {!primary ? <input type="hidden" name="primary" value="yes" /> : mayManageMarketing ? <label className="check-field"><input type="checkbox" name="primary" value="yes" /> <span>Make this the acquisition campaign in place of {byId.get(primary.campaign_id)?.code ?? 'the current one'}</span></label> : null}
        <SubmitButton className="button-secondary">{primary ? 'Record later contact' : 'Record acquisition campaign'}</SubmitButton>
      </ActionForm> : mayRecord && !options.length ? <p className="muted">Marketing has no campaign on record yet.</p> : null}
    </section>
  )
}
