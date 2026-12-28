export const LEARNING_TYPES = ['classroom', 'virtual', 'onsite', 'e_learning'] as const
export type LearningType = (typeof LEARNING_TYPES)[number]

export const LEARNING_TYPE_LABELS: Record<LearningType, string> = {
  classroom: 'Classroom',
  virtual: 'Virtual',
  onsite: 'Onsite',
  e_learning: 'E-learning',
}

export interface Category {
  id: string
  name: string
  parent_id: string | null
  is_active: boolean
  created_at?: string
}

export interface Course {
  id: string
  category_id: string
  code: string
  title: string
  duration_minutes: number
  default_capacity: number
  default_min_participants: number
  is_active: boolean
  created_at?: string
  /** Absent while the database does not hold the setting yet. */
  assessment_required?: boolean
  /** Approved attendance rule. Absent while the database does not hold it yet. */
  attendance_rule?: { minimumPercent: number | null; overrideAllowed: boolean; note: string | null }
}

export interface CoursePrice {
  id: string
  course_id: string
  learning_type: LearningType
  amount: number
  currency: string
  effective_from: string
  is_active: boolean
  created_at?: string
}

export interface Trainer {
  id: string
  name: string
  is_active: boolean
  created_at?: string
}

export interface TrainerCourse {
  id: string
  trainer_id: string
  course_id: string
  /** Last day the qualification holds. Null: no end date on record. */
  qualified_until: string | null
  is_active: boolean
  created_at?: string
}

export interface Venue {
  id: string
  name: string
  venue_type: 'physical' | 'virtual'
  capacity: number | null
  address: string | null
  is_active: boolean
  created_at?: string
}

export interface VenueRoom {
  id: string
  venue_id: string
  name: string
  capacity: number
  equipment: string | null
  is_active: boolean
  created_at?: string
}

export interface TrainerUnavailability {
  id: string
  trainer_id: string
  starts_at: string
  ends_at: string
  reason: string
  is_active: boolean
  created_at?: string
}

export interface TrainingCatalogue {
  categories: Category[]
  courses: Course[]
  prices: CoursePrice[]
  trainers: Trainer[]
  trainerCourses: TrainerCourse[]
  venues: Venue[]
  rooms: VenueRoom[]
  trainerUnavailability: TrainerUnavailability[]
}
