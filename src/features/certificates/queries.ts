import { getDeliveryWorkspace } from '@/features/delivery/queries'
import { createClient } from '@/lib/supabase/server'
import { certificateRecord } from './record'

/** One issued or revoked certificate with its facts, for the page and the PDF. Null when there is none. */
export async function getCertificate(participantId: string) {
  const workspace = await getDeliveryWorkspace()
  const participant = workspace.participants.find((item) => item.id === participantId && ['issued', 'revoked'].includes(item.certificate_status))
  if (!participant?.certificate_number) return null
  const trainerId = workspace.sessions.find((item) => item.id === participant.session_id)?.trainer_id
  let trainerName: string | null = null
  if (trainerId && !workspace.trainers.some((item) => item.id === trainerId)) {
    const supabase = await createClient()
    const { data } = await supabase.from('trainers').select('name').eq('id', trainerId).maybeSingle()
    trainerName = (data?.name as string | undefined) ?? null
  }
  const record = certificateRecord(workspace, participant, trainerName)
  const decision = workspace.certificateDecisions.find((item) => item.participant_id === participant.id)
  const granted = decision ? `Granted after missed time by ${workspace.profiles.find((item) => item.id === decision.decided_by)?.full_name ?? 'a Manager'}: ${decision.reason}` : null
  return record ? { ...record, certificateNumber: participant.certificate_number, granted } : null
}
