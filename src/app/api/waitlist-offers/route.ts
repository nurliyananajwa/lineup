import { createClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/database.types'
import { sendWaitlistOffer } from '@/lib/email'

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET
  if (!secret || request.headers.get('authorization') !== 'Bearer ' + secret) {
    return new Response(null, { status: 401 })
  }
  const db = createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } })
  const { data, error } = await db.rpc('pending_waitlist_mail')
  if (error) return new Response(null, { status: 503 })
  const sent = await Promise.allSettled((data ?? []).map(async offer => {
    await sendWaitlistOffer(offer)
    const { error } = await db.rpc('mark_offer_sent', { p_token: offer.token })
    if (error) throw new Error('Could not acknowledge delivery.')
  }))
  return new Response(null, { status: sent.some(result => result.status === 'rejected') ? 503 : 204 })
}
