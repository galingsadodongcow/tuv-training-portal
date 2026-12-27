/** Days back in which an open lead of the same customer counts as a possible duplicate. */
export const DUPLICATE_LEAD_DAYS = 30
export const OPEN_LEAD_STATUSES = ['new', 'qualified', 'quoted'] as const

export interface SimilarLead {
  id: string
  inquiry_number: number
  course_id: string | null
  owner_id: string | null
  status: string
  requirement_summary: string
  created_at: string
}

/**
 * Open leads of one customer that a new inquiry possibly repeats: the same course, or a lead
 * where one of the two has no course yet. Another course is another requirement.
 */
export function similarLeads(leads: SimilarLead[], courseId: string | null): SimilarLead[] {
  return leads.filter((lead) => !lead.course_id || !courseId || lead.course_id === courseId)
}

/** The first moment that still counts, as an ISO time. */
export function duplicateLeadsSince(now: Date): string {
  return new Date(now.getTime() - DUPLICATE_LEAD_DAYS * 86_400_000).toISOString()
}
