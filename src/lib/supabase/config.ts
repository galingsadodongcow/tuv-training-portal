// Each variable is read by its full name so the Next.js build can inline it
// for the browser. A computed `process.env[name]` lookup is not inlined.
function required(name: string, value: string | undefined): string {
  if (!value) {
    throw new Error(`${name} is not configured. Copy .env.example to .env.local.`)
  }
  return value
}

export function supabaseConfig() {
  return {
    url: required('NEXT_PUBLIC_SUPABASE_URL', process.env.NEXT_PUBLIC_SUPABASE_URL),
    // Older deployments name the same public key NEXT_PUBLIC_SUPABASE_ANON_KEY.
    publishableKey: required(
      'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    ),
    schema: 'academy_v2' as const,
  }
}
