'use client'

/** Ticks or clears every box with the given name in the form around the button. */
export function CheckAll({ name, children = 'Tick all on this page' }: { name: string; children?: string }) {
  return (
    <button type="button" className="button button-quiet button-small" onClick={(event) => {
      const boxes = Array.from(event.currentTarget.form?.querySelectorAll<HTMLInputElement>(`input[type="checkbox"][name="${name}"]`) ?? [])
      const all = boxes.length > 0 && boxes.every((box) => box.checked)
      for (const box of boxes) box.checked = !all
    }}>{children}</button>
  )
}
