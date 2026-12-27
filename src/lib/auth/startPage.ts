import { createClient } from '@/lib/supabase/server'
import { startPath } from '@/lib/permissions'
import type { Profile } from '@/types/auth'

/** The start page a person chose. Null without a choice, or before the database holds the update. */
export async function getChosenStartPage(profileId: string): Promise<string | null> {
  const { data } = await (await createClient()).from('user_preferences').select('start_page').eq('profile_id', profileId).maybeSingle()
  return (data?.start_page as string | null | undefined) ?? null
}

export async function getStartPath(profile: Profile) {
  return startPath(profile, await getChosenStartPage(profile.id))
}
