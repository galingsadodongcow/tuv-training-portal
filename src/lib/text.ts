/** A name as it is stored: no space at the ends, one space between words. Pasted cells often carry more. */
export function tidyName(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim()
}
