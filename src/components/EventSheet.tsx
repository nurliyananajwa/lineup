'use client'

import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import Link from 'next/link'
import Icon from '@/components/workspace/Icon'
import { createEventSheet, type EventSheet as Sheet } from '@/lib/event-sheet'
import type { LandingEvent } from '@/lib/landing-event'
import styles from '@/app/landing.module.css'

const calm = '(prefers-reduced-motion: reduce)'
const watchCalm = (changed: () => void) => {
  const query = window.matchMedia(calm)
  query.addEventListener('change', changed)
  return () => query.removeEventListener('change', changed)
}

export default function EventSheet({ events, samples, failed }: { events: LandingEvent[]; samples: boolean; failed: boolean }) {
  const section = useRef<HTMLElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const head = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const sheet = useRef<Sheet>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const [drawn, setDrawn] = useState(false)
  const [category, setCategory] = useState<string | null>(null)
  const [selected, setSelected] = useState<LandingEvent>()
  const still = useSyncExternalStore(watchCalm, () => window.matchMedia(calm).matches, () => true)

  const categories = new Map<string, number>()
  for (const event of events) {
    if (event.category) categories.set(event.category, (categories.get(event.category) ?? 0) + 1)
  }
  const shown = category === null ? events : events.filter(event => event.category === category)
  const any = events.length > 0

  useEffect(() => {
    if (still || !any) return
    const made = createEventSheet({
      canvas: canvas.current!, section: section.current!, head: head.current!, list: list.current!,
      onReady: () => setDrawn(true),
      onLost: () => setDrawn(false),
    })
    sheet.current = made
    return () => {
      made?.destroy()
      sheet.current = null
      setDrawn(false)
    }
  }, [still, any])

  useEffect(() => { sheet.current?.refresh() }, [category])

  function choose(next: string | null) {
    setCategory(next)
    // A shorter list could leave the reader below it, so return to its start.
    if (section.current && section.current.getBoundingClientRect().top < 0) {
      section.current.scrollIntoView({ behavior: 'instant' })
    }
  }

  return (
    <>
      <section ref={section} className={styles.scene} id="events" aria-labelledby="upcoming-events-title" data-drawn={drawn}>
        {any && !still && <canvas ref={canvas} className={styles.stage} aria-hidden="true" />}
        <div ref={head} className={styles.sceneHead}>
          <h2 id="upcoming-events-title">Upcoming events</h2>
          {categories.size > 1 && (
            <div className={styles.filters} role="group" aria-label="Filter events by category">
              <button type="button" aria-pressed={category === null} onClick={() => choose(null)}>
                All <span>{events.length}</span>
              </button>
              {Array.from(categories, ([label, count]) => (
                <button type="button" key={label} aria-pressed={category === label} onClick={() => choose(label)}>
                  {label} <span>{count}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        {failed && <p className={`alert-error ${styles.notice}`}>Couldn&apos;t load upcoming events. Please try again.</p>}
        {!failed && !any && <p className={styles.notice}>No upcoming events yet. Check back soon.</p>}
        {any && <p className="sr-only" role="status">{shown.length} {shown.length === 1 ? 'event' : 'events'} shown</p>}
        {any && (
          <ul ref={list} className={styles.sheet} role="list" aria-label="Upcoming events">
            {shown.map(event => (
              <li className={styles.sheetCard} key={event.id}>
                <div className={styles.sheetPoster} data-sheet-poster="">
                  <span data-sheet-text="">{event.name}</span>
                  {event.poster && (
                    // The canvas reuses this image, which needs a CORS response.
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={event.poster} alt="" crossOrigin="anonymous" loading="lazy" />
                  )}
                </div>
                <div className={styles.sheetCaption}>
                  <h3 data-sheet-text="">{event.name}</h3>
                  <p data-sheet-text="">{event.time}</p>
                  <p data-sheet-text="">{[event.venue, event.category].filter(Boolean).join(', ')}</p>
                  <span className={styles.sheetArrow} data-sheet-arrow="" aria-hidden="true" />
                </div>
                {event.href ? (
                  <Link className={styles.sheetLink} href={event.href} aria-label={`View event: ${event.name}`} />
                ) : (
                  <button type="button" className={styles.sheetLink} aria-label={`Preview event: ${event.name}`} onClick={() => {
                    setSelected(event)
                    dialog.current?.showModal()
                  }} />
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      {samples && (
        <dialog ref={dialog} className={styles.eventDialog} aria-labelledby="landing-dialog-title"
          onClick={click => { if (click.target === click.currentTarget) dialog.current?.close() }}>
          <div>
            <div className={styles.dialogHead}>
              <span>Sample event</span>
              <button type="button" onClick={() => dialog.current?.close()} aria-label="Close event preview"><Icon name="x" /></button>
            </div>
            <h2 id="landing-dialog-title">{selected?.name}</h2>
            <p>{selected?.time} · {selected?.venue}</p>
            <p>{selected?.description}</p>
          </div>
        </dialog>
      )}
    </>
  )
}
