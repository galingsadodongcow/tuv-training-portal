// Used in the browser, so this file brings nothing else with it.

/** One line under the search field: a page, a task or a record. */
export interface JumpItem {
  label: string
  /** Where the page stands in the menu, or what kind of record it is. */
  detail: string
  href: string
  /** Other words people use for it. */
  words?: string
}

const parts = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)

/** The pages that hold every typed word at the start of one of their words. A match in the name comes before one in the other words. */
export function matchPages(items: JumpItem[], typed: string, limit = 5): JumpItem[] {
  const asked = parts(typed)
  if (!asked.length) return []
  const scored = items.flatMap((item, index) => {
    const name = parts(item.label)
    const all = [...name, ...parts(item.detail), ...parts(item.words ?? '')]
    if (!asked.every((word) => all.some((own) => own.startsWith(word)))) return []
    const inName = asked.filter((word) => name.some((own) => own.startsWith(word))).length
    return [{ item, index, score: (item.label.toLowerCase().startsWith(typed.trim().toLowerCase()) ? 100 : 0) + inName }]
  })
  return scored.sort((a, b) => b.score - a.score || a.index - b.index).slice(0, limit).map((entry) => entry.item)
}
