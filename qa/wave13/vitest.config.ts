import { defineConfig } from 'vitest/config'

// Wave 13 boundary checks. Run with: pnpm exec vitest run -c qa/wave13/vitest.config.ts
export default defineConfig({ test: { environment: 'node', include: ['qa/wave13/unit/**/*.test.ts'] } })
