import { parseOpen, recordHref } from './open'

/**
 * The small square button at the start of a row. It opens the record beside the list.
 * It carries the address of the full page, so it also works before the scripts of the page have loaded, and in a new tab.
 */
export function OpenButton({ open, label }: { open: string; label: string }) {
  const record = parseOpen(open)
  return record ? <a role="button" aria-expanded="false" className="square-button" href={recordHref(record)} data-open={open} aria-label={`Show ${label} beside the list`} title="Show beside the list"><span aria-hidden="true">+</span></a> : null
}
