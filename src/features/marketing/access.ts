import { canManageMarketingAs, canViewCampaigns } from '../../lib/permissions'
import type { Profile } from '../../types/auth'
import type { MarketingSection } from './MarketingNav'

/** Pages the navigation leaves out, because the page would only say that the role does not open it. */
export function hiddenMarketingPages(profile: Profile): MarketingSection[] {
  if (canManageMarketingAs(profile)) return []
  return canViewCampaigns(profile) ? ['imports'] : ['imports', 'changes', 'campaigns', 'performance', 'tracking', 'settings']
}
