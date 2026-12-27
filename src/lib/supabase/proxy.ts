import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { supabaseConfig } from './config'

export async function updateSession(request: NextRequest) {
  let response = NextResponse.next({ request })
  const { url, publishableKey, schema } = supabaseConfig()

  const supabase = createServerClient(url, publishableKey, {
    db: { schema },
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
        response = NextResponse.next({ request })
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options))
      },
    },
  })

  const { data } = await supabase.auth.getClaims()
  const isPublic = request.nextUrl.pathname === '/login' || request.nextUrl.pathname === '/reset-password'

  // Participants open surveys without an account; staff may open the same link while signed in.
  const isSurvey = request.nextUrl.pathname.startsWith('/survey/')

  if (!data?.claims && !isPublic && !isSurvey) {
    // A save after the sign-in ended is refused here. A redirect would send it on to the sign-in page,
    // where the framework sometimes still ran it and then left the page, with the entries on it.
    if (request.headers.has('next-action')) return new NextResponse('Your sign-in has ended.', { status: 401, headers: { 'content-type': 'text/plain' } })
    const url = request.nextUrl.clone()
    url.pathname = '/login'
    url.search = ''
    // 303 turns any other request that sends data into a normal page read.
    return NextResponse.redirect(url, request.method === 'GET' || request.method === 'HEAD' ? 307 : 303)
  }

  if (data?.claims && isPublic) {
    const url = request.nextUrl.clone()
    url.pathname = '/'
    url.search = ''
    return NextResponse.redirect(url)
  }

  return response
}
