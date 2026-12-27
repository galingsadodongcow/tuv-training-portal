export interface SurveyLinksState {
  links: { participantId: string; token: string }[]
  message: string | null
  error: string | null
}

export const NO_SURVEY_LINKS: SurveyLinksState = { links: [], message: null, error: null }
