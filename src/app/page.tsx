import { Suspense } from 'react'
import EventSheet from '@/components/EventSheet'
import Icon from '@/components/workspace/Icon'
import { sampleLandingEvents } from '@/lib/landing-preview'
import type { LandingEvent } from '@/lib/landing-event'
import styles from './landing.module.css'
import Loading from '@/components/Loading'
import { createPublicClient } from '@/lib/supabase/public'
import { formatRange } from '@/lib/format'

export const metadata = { title: 'Discover events · Lineup' }

async function HomePageContent() {
  const supabase = await createPublicClient()
  const { data: events, error } = await supabase
    .from('events')
    .select('id, name, starts_at, ends_at, content_type, poster_url, venues(name)')
    .eq('status', 'approved')
    .gte('ends_at', new Date().toISOString())
    .order('starts_at')

  const live: LandingEvent[] = (events ?? []).map(event => ({
    id: String(event.id), name: event.name, time: formatRange(event.starts_at, event.ends_at),
    venue: event.venues?.name ?? '', poster: event.poster_url, href: `/events/${event.id}`,
    category: event.content_type?.trim() || undefined,
  }))
  // Vercel previews fall back to samples too, so the design can be reviewed while
  // the database has no future events. Production only ever shows real ones.
  const samples = process.env.NODE_ENV === 'development'
    || (process.env.VERCEL_ENV === 'preview' && live.length === 0)

  return (
    <>
      <section className={styles.hero} aria-labelledby="landing-title">
        <div className={styles.heroCopy}>
          <h1 id="landing-title">Find your<br />next <span>event.</span></h1>
          <p>Discover events, reserve your spot, and get your QR ticket with Lineup.</p>
          <a className={styles.primary} href="#events">Explore events <Icon name="arrow-right" /></a>
        </div>
        <div className={styles.heroArt} aria-hidden="true">
          <div className={styles.heroPhoto} />
        </div>
      </section>

      <EventSheet events={samples ? sampleLandingEvents() : live} samples={samples} failed={Boolean(error) && !samples} />
    </>
  )
}

// The public client makes this query request-time so the dates stay current.
export default function HomePage() {
  return (
    <Suspense fallback={<Loading />}>
      <HomePageContent />
    </Suspense>
  )
}
