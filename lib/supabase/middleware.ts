import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { sessionOwesCode } from '@/lib/two-step'

export async function createMiddlewareClient(request: NextRequest) {
  let supabaseResponse = NextResponse.next({
    request,
  })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value),
          )
          supabaseResponse = NextResponse.next({
            request,
          })
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, {
              ...options,
              // Ensure cookies persist across deployments
              sameSite: 'lax',
              secure: process.env.NODE_ENV === 'production',
              // Must stay readable by the browser client (@supabase/ssr manages the
              // session via document.cookie on the client) — httpOnly here blocks
              // createBrowserClient from ever seeing the session, causing
              // AuthSessionMissingError immediately after login.
              maxAge: 60 * 60 * 24 * 7, // 7 days
            }),
          )
        },
      },
    },
  )

  // IMPORTANT: Always call getUser() to refresh the session
  // This keeps the session alive and updates the auth cookies
  const {
    data: { user },
  } = await supabase.auth.getUser()

  // Two-step sign-in: the password was right, and the code has not been given yet.
  const owesCode = user ? await sessionOwesCode(supabase, user) : false

  return { supabase, user, owesCode, supabaseResponse }
}
