/** A text for a "contains" filter of the API: wildcards typed by a person are read as plain characters. */
export function containsFilter(text: string): string {
  const plain = text.replace(/[\\%_]/g, (sign) => `\\${sign}`).replace(/\*/g, '_')
  return `"%${plain.replace(/[\\"]/g, (sign) => `\\${sign}`)}%"`
}
