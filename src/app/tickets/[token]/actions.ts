'use server'

import { redirect } from 'next/navigation'
import { createPublicClient } from '@/lib/supabase/public'

export async function cancelTicket(token: string) {
  const db = await createPublicClient()
  const { error } = await db.rpc('cancel_ticket', { p_token: token })
  if (error) throw new Error('Cancellation failed. Please try again.')
  redirect('/tickets/' + token)
}
