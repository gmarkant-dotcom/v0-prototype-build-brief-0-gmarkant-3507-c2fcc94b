import { createServerClient } from '@supabase/ssr'
import { AuthError } from '@supabase/supabase-js'
import { cookies } from 'next/headers'
import { owesCode, sessionOwesCode } from '@/lib/two-step'

/**
 * Especially important if using Fluid compute: Don't put this client in a
 * global variable. Always create a new client within each function when using
 * it.
 *
 * getUser() answers "nobody" while a person who uses two-step sign-in still owes the code (lib/two-step.ts),
 * so every route that asks who is calling refuses them, and none has to remember to.
 */
export async function createClient() {
  const cookieStore = await cookies()

  const client = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll()
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options),
            )
          } catch {
            // The "setAll" method was called from a Server Component.
            // This can be ignored if you have middleware refreshing
            // user sessions.
          }
        },
      },
    },
  )

  const getUser = client.auth.getUser.bind(client.auth)
  client.auth.getUser = async (jwt) => {
    const answer = await getUser(jwt)
    if (!answer.data.user) return answer
    const owes = jwt ? owesCode(answer.data.user, jwt) : await sessionOwesCode(client, answer.data.user)
    return owes ? { data: { user: null }, error: new AuthError('The code from the authenticator app is still needed.', 401, 'insufficient_aal') } : answer
  }
  return client
}
