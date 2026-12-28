# Wave 13 QA assets

Independent assessment scripts. They change no application code.
Every script refuses a database address other than the local Supabase stack.

| Path | Purpose |
| --- | --- |
| `playwright.local.config.ts` | Runs the e2e suite against a local production build with a given Chromium binary |
| `scripts/role-sweep.cjs` | 12 synthetic accounts x 42 routes: landing page, menu, access, console errors, axe (WCAG 2.2 AA) |
| `scripts/journeys.mjs`, `journeys-b.mjs` | Business journeys through the database API, one signed-in client per person |
| `scripts/edge.mjs` | Races, boundary values, absence and administrator checks |
| `scripts/audit-protect.mjs` | Audit trail protection per role |
| `scripts/ui-probes.cjs` | Browser probes: double click, offline, expired sign-in, long text, Back and Forward |
| `unit/boundaries.test.ts` | Threshold, business-day, attribution and margin hand counts (`pnpm exec vitest run -c qa/wave13/vitest.config.ts`). Two tests fail on purpose. They record open findings. |
| `scale/seed.sql`, `remove.sql`, `measure.cjs` | Synthetic volume (1,000 to 25,000 records) and page timing. Local only. |
| `../../e2e/wave13-screens.spec.ts` | Menu pages of six roles at eight screen sizes and three zoom levels. Fails on phone controls below 24 px. This is an open finding. |

Setup: local Supabase stack, `.cursor/local-supabase/setup.sh`, `pnpm build:next`, `pnpm exec next start`.
