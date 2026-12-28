'use client'

import { useEffect, useRef } from 'react'
import { orderValue, type Direction, type SortChoice } from '@/lib/listState'

/**
 * The "Sort by" list in a filter row. It works on every screen, also on a phone, where the column
 * headings are hidden. The filter form around it sends the choice. The usual order stays out of the address.
 */
export function SortSelect({ state, usual, choices }: { state: { sort: string; dir: Direction }; usual: string; choices: readonly SortChoice[] }) {
  const select = useRef<HTMLSelectElement>(null)
  const order = orderValue(state)
  const current = order === usual ? '' : order
  // Another view on the same page brings other orders. Its list starts new, or the browser keeps an option of the old one.
  const orders = [usual, ...choices.map(([value]) => value)].join()
  // A column heading or the Back button changes the order too. A kept dropdown does not follow its default value.
  // The first run leaves it alone: a choice made before this script was ready is still in it, and the form sends it.
  const shown = useRef(current)
  useEffect(() => {
    if (shown.current === current) return
    shown.current = current
    if (select.current) select.current.value = current
  }, [current])
  return (
    <label className="field sort-field"><span>Sort by</span><select key={orders} ref={select} name="sort" defaultValue={current}>
      {choices.map(([value, label]) => <option key={value} value={value === usual ? '' : value}>{label}</option>)}
      {choices.some(([value]) => value === order) ? null : <option value={current}>Column heading</option>}
    </select></label>
  )
}
