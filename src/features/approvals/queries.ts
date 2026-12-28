import { getBidRequests } from '@/features/bids/queries'
import { getDeliveryWorkspace } from '@/features/delivery/queries'
import { getSessionPnls } from '@/features/pnl/queries'
import { getCommercialWorkspace } from '@/features/sales/queries'
import { approvalInbox } from './inbox'

/** Every decision that waits for management. The page and the number in the menu read the same list. */
export async function getApprovalInbox() {
  const [commercial, bids, pnls, delivery] = await Promise.all([
    getCommercialWorkspace('customers', 'inquiries', 'quotations', 'profiles'), getBidRequests(), getSessionPnls(), getDeliveryWorkspace(),
  ])
  const personNames = new Map(commercial.profiles.map((item) => [item.id, item.full_name]))
  const items = approvalInbox({
    quotations: commercial.quotations, inquiries: commercial.inquiries, bids, pnls, delivery,
    customerNames: new Map(commercial.customers.map((item) => [item.id, item.name])),
    personNames,
  }, new Date())
  return { items, personNames }
}
