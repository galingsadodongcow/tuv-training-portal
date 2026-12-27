import type { WorkArea } from '@/lib/permissions'

// One outline set, 20 px, drawn on a 24 unit grid with a 1.75 stroke.
const PATHS: Record<WorkArea, string[]> = {
  'order-queue': ['M4 5h16', 'M4 10h16', 'M4 15h10', 'M17 15l2 2 3-4', 'M4 20h10'],
  approvals: ['M4 4h16v16H4z', 'M8 12.5l3 3 5.5-6.5'],
  'my-work': ['M9 6h11', 'M9 12h11', 'M9 18h11', 'M3.5 6l1.2 1.2L7 5', 'M3.5 12l1.2 1.2L7 11', 'M3.5 18l1.2 1.2L7 17'],
  leads: ['M3 13l2.5-8h13L21 13', 'M3 13v6h18v-6', 'M3 13h5l1.5 3h5L16 13h5'],
  sales: ['M6 3h9l4 4v14H6z', 'M15 3v4h4', 'M9 12h7', 'M9 16h7'],
  rfq: ['M8 4h8v3H8z', 'M8 5.5H5V21h14V5.5h-3', 'M9 12h6', 'M9 16h4'],
  customers: ['M4 21V5h10v16', 'M14 10h6v11', 'M2 21h20', 'M7.5 9h3', 'M7.5 13h3', 'M7.5 17h3'],
  training: ['M4 6h16v15H4z', 'M4 10h16', 'M8 3v5', 'M16 3v5'],
  participants: ['M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z', 'M2.5 20c.6-3.4 3.2-5.5 6.5-5.5s5.9 2.1 6.5 5.5', 'M16 4.5a3.5 3.5 0 0 1 0 6.5', 'M18 14.8c2 .7 3.2 2.5 3.6 5.2'],
  evaluations: ['M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.8z'],
  pnl: ['M4 20V10', 'M10 20V4', 'M16 20v-7', 'M21 20H3'],
  overview: ['M3 20h18', 'M4 16l5-5 4 3 7-8', 'M15.5 6H20v4.5'],
  audit: ['M12 3l8 3v6c0 4.5-3.2 7.8-8 9-4.8-1.2-8-4.5-8-9V6z', 'M8.5 12l2.5 2.5 4.5-5'],
  administration: ['M4 7h9', 'M17 7h3', 'M4 17h3', 'M11 17h9', 'M15 9.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z', 'M9 19.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z'],
  // A list with a check mark: records to put right.
  'data-quality': ['M4 5h11', 'M4 11h7', 'M4 17h7', 'M14 15.5l2.5 2.5 4.5-5.5'],
  marketing: ['M4 10v4h3l8 4V6l-8 4z', 'M18 9.5a3.5 3.5 0 0 1 0 5', 'M7 14l1.5 5h2.5L9.5 14'],
}

export function NavIcon({ area }: { area: WorkArea }) {
  return (
    <svg className="nav-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {PATHS[area].map((d) => <path key={d} d={d} />)}
    </svg>
  )
}
