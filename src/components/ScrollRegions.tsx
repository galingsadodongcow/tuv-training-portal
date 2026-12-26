'use client'

import { useEffect } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'

/**
 * A wide table scrolls sideways inside its box. A box that scrolls needs keyboard
 * focus, so that arrow keys reach the hidden columns. Boxes that fit stay out of the tab order.
 */
export function ScrollRegions() {
  const pathname = usePathname()
  const query = useSearchParams().toString()

  useEffect(() => {
    const mark = () => {
      for (const box of document.querySelectorAll<HTMLElement>('.table-wrap')) {
        const scrolls = box.scrollWidth > box.clientWidth + 1
        if (scrolls) {
          box.tabIndex = 0
          box.setAttribute('role', 'region')
          if (!box.hasAttribute('aria-label') && !box.hasAttribute('aria-labelledby')) {
            const heading = box.closest('section')?.querySelector('h2, h3')?.textContent?.trim()
            box.setAttribute('aria-label', heading ? `${heading}, table scrolls sideways` : 'Table, scrolls sideways')
            box.dataset.scrollLabel = 'auto'
          }
        } else if (box.getAttribute('role') === 'region' && box.tabIndex === 0) {
          box.removeAttribute('tabindex')
          box.removeAttribute('role')
          if (box.dataset.scrollLabel === 'auto') {
            box.removeAttribute('aria-label')
            delete box.dataset.scrollLabel
          }
        }
      }
    }
    mark()
    const observer = new ResizeObserver(mark)
    observer.observe(document.body)
    return () => observer.disconnect()
  }, [pathname, query])

  return null
}
