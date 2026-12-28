export const ROLES = ['administrator', 'operations', 'sales', 'manager', 'auditor'] as const

export type Role = (typeof ROLES)[number]

export interface Profile {
  id: string
  full_name: string
  role: Role
  is_active: boolean
  is_sales_supervisor: boolean
  /** Marketing capability on top of the role. Absent until the database holds it, then false by default. */
  is_marketing?: boolean
  /** Code in this person's link of the sales form. Read only for the Users page, absent until the database holds it. */
  sales_form_code?: string | null
  /** Read only for the Users page, which sorts by it. */
  created_at?: string
  /** Sales colleagues this person covers for today. The database checks the same cover on every change. */
  covers?: string[]
}
