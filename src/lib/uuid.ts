const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** True for a text that is safe to compare with an id column. */
export const isUuid = (text: string | null | undefined): text is string => UUID.test(text ?? '')
