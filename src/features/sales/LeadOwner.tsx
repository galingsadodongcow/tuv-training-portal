import { Button } from '@/components/ui/Button'
import { canAssignLeads, canTakeLeads } from '@/lib/permissions'
import type { Profile } from '@/types/auth'
import { assignInquiryAction, claimInquiryAction } from './actions'
import { canReassignInquiry, displayNumber, isUnassignedLead } from './rules'
import type { CommercialProfile, Inquiry } from './types'

/** The owner's name, plus the owner changes this person is allowed to make. */
export function LeadOwner({ inquiry, profile, salesProfiles, returnTo }: {
  inquiry: Inquiry
  profile: Profile
  salesProfiles: CommercialProfile[]
  returnTo: string
}) {
  const number = displayNumber('INQ', inquiry.inquiry_number)
  const owner = salesProfiles.find((item) => item.id === inquiry.owner_id)
  const hidden = <><input type="hidden" name="inquiry_id" value={inquiry.id} /><input type="hidden" name="return_to" value={returnTo} /></>
  const assign = <form action={assignInquiryAction} className="row-actions">{hidden}<select name="owner_id" aria-label={`${inquiry.owner_id ? 'New owner' : 'Sales owner'} for ${number}`} required defaultValue={inquiry.owner_id ?? ''}><option value="" disabled>Choose owner</option>{salesProfiles.map((item) => <option key={item.id} value={item.id}>{item.full_name}</option>)}</select><Button className="button-quiet button-small" type="submit">{inquiry.owner_id ? 'Save owner' : 'Assign'}</Button></form>
  return <>
    {inquiry.owner_id ? owner?.full_name ?? 'Former sales member' : 'Unassigned'}
    {isUnassignedLead(inquiry) && canTakeLeads(profile) ? <form action={claimInquiryAction}>{hidden}<Button className="button-small" type="submit" aria-label={`Take ${number}`}>Take this lead</Button></form> : null}
    {canAssignLeads(profile) && canReassignInquiry(inquiry) ? inquiry.owner_id ? <details><summary>Reassign</summary>{assign}</details> : assign : null}
  </>
}
