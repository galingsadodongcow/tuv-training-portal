import { buildCertificatePdf } from '@/features/certificates/pdf'
import { getCertificate } from '@/features/certificates/queries'
import { getCurrentProfile } from '@/lib/auth/profile'
import { canViewDelivery } from '@/lib/permissions'

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const profile = await getCurrentProfile()
  if (!profile?.is_active) return new Response('Authentication required.', { status: 401 })
  if (!canViewDelivery(profile.role)) return new Response('Not permitted.', { status: 403 })
  const record = await getCertificate((await params).id)
  if (!record) return new Response('Certificate not found.', { status: 404 })
  const bytes = buildCertificatePdf({
    certificateNumber: record.certificateNumber,
    participantName: record.participant.full_name,
    courseCode: record.course.code,
    courseTitle: record.course.title,
    customerName: record.customer.name,
    sessionNumber: record.sessionNumber,
    trainerName: record.trainer.name,
    completedAt: record.completedAt,
    issuedAt: record.issuedAt,
    revoked: record.participant.certificate_status === 'revoked',
  })
  const body = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
  return new Response(body, { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${record.certificateNumber}.pdf"`, 'Cache-Control': 'private, no-store' } })
}
