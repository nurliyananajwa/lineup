import { Suspense } from 'react'
import { notFound, redirect } from 'next/navigation'
import Loading from '@/components/Loading'
import { createPublicClient } from '@/lib/supabase/public'
import { formatDateTime } from '@/lib/format'

async function ClaimStatus({ params }: PageProps<'/tickets/waitlist/[token]'>) {
  const { token } = await params
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(token)) notFound()
  const db = await createPublicClient()
  const { data, error } = await db.rpc('waitlist_status', { p_token: token })
  if (error) throw new Error('Could not check your waitlist status.')
  const offer = data?.[0]
  if (!offer) notFound()

  async function claim() {
    'use server'
    const db = await createPublicClient()
    const { data: ticket, error } = await db.rpc('claim_offer', { p_token: token })
    if (error) throw new Error('Could not claim the ticket. Please try again.')
    redirect(ticket ? '/tickets/' + ticket : '/tickets/waitlist/' + token)
  }

  return <section className="card mx-auto max-w-md space-y-4">
    <h1 className="text-2xl font-bold">{offer.event_name}</h1>
    {offer.state === 'waiting' && <p>You’re on the waitlist. Save this private link and refresh it to check for a seat.</p>}
    {offer.state === 'expired' && <p>Your waitlist offer has expired.</p>}
    {offer.state === 'offered' && <p>A seat is yours to claim until {formatDateTime(offer.deadline!)}.</p>}
    {(offer.state === 'offered' || offer.state === 'claimed') && <form action={claim}>
      <button className="btn-primary">{offer.state === 'claimed' ? 'Open my ticket' : 'Claim my seat'}</button>
    </form>}
  </section>
}

export default function WaitlistPage(props: PageProps<'/tickets/waitlist/[token]'>) {
  return <Suspense fallback={<Loading />}><ClaimStatus {...props} /></Suspense>
}
