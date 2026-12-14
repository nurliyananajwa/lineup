# Lineup

Organizers submit events, admins approve them, and anyone can register and get a QR ticket.

A rebuild of an earlier CakePHP project on a modern stack, with the security rules enforced by the database itself.

## Live demo

**https://lineup-gilt.vercel.app**

Demo accounts are available for portfolio review. Obtain the current credentials
from the project owner; passwords are not published in this repository.

Attendees don't need an account: open any event on the home page and register.

## Stack

- **Next.js 16** (App Router, Server Actions, TypeScript) with Tailwind CSS
- **Supabase**: PostgreSQL, Auth, Storage, Row Level Security
- **Vercel** for hosting

## How the rules are enforced

All permissions live in Postgres (`supabase/migrations/`), not only in page code:

| Rule | How |
| --- | --- |
| Nobody can sign up as an admin | A trigger creates every profile as `organizer`; only an admin can change roles |
| Organizers can't approve their own events | RLS + a trigger block status/review changes by non-admins |
| The public only sees approved events | RLS policy on `events` |
| No double-booked venues | Postgres exclusion constraint on venue + time range |
| No overselling seats | `register_for_event()` locks the event row, checks capacity, one ticket per email |

## Run it locally

1. `npm install`
2. Copy `.env.example` to `.env.local` and fill in your Supabase URL and publishable key
3. Apply `supabase/migrations/*.sql` to your Supabase project
4. `npm run dev` and open http://localhost:3001

Keep `NEXT_PUBLIC_SITE_URL=http://localhost:3001` in `.env.local` for local links.
`npm run check` runs lint, type checking and the automated unit tests.

The event-save database update is included in
`supabase/migrations/20261125013020_system_reliability.sql` and has already been
applied to the connected Lineup project. Apply outstanding migrations only once.
Apply `supabase/changes/event_contact_privacy.sql` only after
every deployment using this database has the updated public-client queries.

To make yourself an admin, sign up, then run in the Supabase SQL editor:

```sql
update public.profiles set role = 'admin'
where id = (select id from auth.users where email = 'you@example.com');
```

## Status

v1 live: accounts and roles, venues, event submission with guests and posters, admin review, public event pages, registration and QR tickets.

v2 in progress: done so far are QR check-in at the door (camera scanner, manual fallback, live attendee count), CSV export of attendees, and emails (approval/rejection to organizers, ticket to attendees; enabled when RESEND_API_KEY is set). Next: PDF export and supporting documents.

### Ticket cancellation and waitlist offers

Apply the ticket waitlist migration before deploying this version. Attendees keep the private link shown after joining a full event. Offers last 24 hours or until the event starts, whichever comes first. An unused offer passes to the next attendee. Checked-in tickets and tickets for events that have started cannot be cancelled.

The offer worker runs every five minutes. Configure server-only `CRON_SECRET` and `SUPABASE_SERVICE_ROLE_KEY`, plus `RESEND_API_KEY`, a verified `EMAIL_FROM` and the public HTTPS `NEXT_PUBLIC_SITE_URL`. Use a hosting plan that supports this cron frequency or configure an equivalent scheduler to GET `/api/waitlist-offers` with the Authorization bearer secret. A 503 indicates a retryable failure. The private waitlist page can also refresh seat availability directly.
