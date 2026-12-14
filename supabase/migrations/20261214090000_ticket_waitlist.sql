create schema if not exists lineup_private;
revoke all on schema lineup_private from public, anon, authenticated;
create table lineup_private.waitlist (
  id bigint generated always as identity primary key,
  event_id bigint not null references public.events on delete cascade,
  name text not null, email text not null, token uuid not null unique default gen_random_uuid(),
  state text not null default 'waiting' check (state in ('waiting','offered','expired','claimed')),
  deadline timestamptz, ticket_token uuid, notified boolean not null default false
);
create unique index waitlist_active_email on lineup_private.waitlist(event_id,email)
  where state in ('waiting','offered');
create index waitlist_queue on lineup_private.waitlist(event_id,state,id);
create table lineup_private.cancellations (
  token uuid primary key, event_id bigint not null references public.events on delete cascade
);

-- All seat transitions lock the event first, including ordinary registration.
create function lineup_private.refresh_queue(eid bigint) returns void
language plpgsql set search_path='' as $$
declare ev public.events; available integer;
begin
  select * into ev from public.events where id=eid for update;
  if not found then return; end if;
  update lineup_private.waitlist set state='expired'
    where event_id=eid and state in ('waiting','offered')
      and (deadline <= clock_timestamp() or ev.starts_at <= clock_timestamp() or ev.status <> 'approved');
  if ev.starts_at <= clock_timestamp() or ev.status <> 'approved' then return; end if;
  select greatest(0,v.capacity-(select count(*) from public.tickets where event_id=eid)
    -(select count(*) from lineup_private.waitlist where event_id=eid and state='offered'))
    into available from public.venues v where v.id=ev.venue_id;
  update lineup_private.waitlist set state='offered',
    deadline=least(ev.starts_at,clock_timestamp()+interval '24 hours')
    where id in (select id from lineup_private.waitlist where event_id=eid and state='waiting'
      order by id limit coalesce(available,0));
end; $$;

alter function public.register_for_event(bigint,text,text) set schema lineup_private;
revoke all on function lineup_private.register_for_event(bigint,text,text) from public,anon,authenticated;
create or replace function public.seats_left(p_event_id bigint) returns integer
language sql stable security definer set search_path='' as $$
  select greatest(0,v.capacity-(select count(*) from public.tickets where event_id=e.id)
    -(select count(*) from lineup_private.waitlist where event_id=e.id and
      (state='waiting' or (state='offered' and deadline>now()))))::integer
  from public.events e join public.venues v on v.id=e.venue_id where e.id=p_event_id and e.status='approved';
$$;
create function public.register_for_event(p_event_id bigint,p_name text,p_email text) returns uuid
language plpgsql security definer set search_path='' as $$
begin
  perform lineup_private.refresh_queue(p_event_id);
  if exists(select from lineup_private.waitlist where event_id=p_event_id and state='offered')
    and public.seats_left(p_event_id)=0 then raise exception 'Sorry, this event is full'; end if;
  if exists(select from lineup_private.waitlist where event_id=p_event_id and email=lower(trim(p_email))
    and state in ('waiting','offered')) then raise exception 'Use your private waitlist link to claim your seat'; end if;
  return lineup_private.register_for_event(p_event_id,p_name,p_email);
end; $$;

create function public.join_waitlist(p_event_id bigint,p_name text,p_email text) returns uuid
language plpgsql security definer set search_path='' as $$
declare t uuid; addr text:=lower(trim(p_email));
begin
  perform lineup_private.refresh_queue(p_event_id);
  if not exists(select from public.events where id=p_event_id and status='approved' and starts_at>clock_timestamp())
    then raise exception 'This event is closed'; end if;
  if public.seats_left(p_event_id)>0 then raise exception 'A seat is available. Refresh to register.'; end if;
  if nullif(trim(p_name),'') is null or coalesce(addr,'') !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'
    then raise exception 'Enter your name and a valid email'; end if;
  if exists(select from public.tickets where event_id=p_event_id and lower(email)=addr)
    then raise exception 'This email already has a ticket'; end if;
  insert into lineup_private.waitlist(event_id,name,email) values(p_event_id,trim(p_name),addr) returning token into t;
  return t;
exception when unique_violation then raise exception 'This email is already on the waitlist';
end; $$;

create function public.cancel_ticket(p_token uuid) returns text
language plpgsql security definer set search_path='' as $$
declare eid bigint;
begin
  select event_id into eid from public.tickets where token=p_token;
  if eid is not null then
    perform 1 from public.events where id=eid for update;
    delete from public.tickets t using public.events e where t.token=p_token and t.event_id=e.id
      and not t.attended and e.starts_at>clock_timestamp();
    if found then
      insert into lineup_private.cancellations values(p_token,eid);
      perform lineup_private.refresh_queue(eid);
      return 'cancelled';
    end if;
  end if;
  if exists(select from lineup_private.cancellations where token=p_token) then return 'cancelled'; end if;
  return 'unavailable';
end; $$;

create function public.ticket_cancelled(p_token uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select from lineup_private.cancellations where token=p_token);
$$;
create function public.waitlist_status(p_token uuid) returns table(state text,deadline timestamptz,event_name text)
language plpgsql security definer set search_path='' as $$
declare eid bigint;
begin
  select event_id into eid from lineup_private.waitlist where token=p_token;
  if eid is null then return; end if;
  perform lineup_private.refresh_queue(eid);
  return query select w.state,w.deadline,e.name from lineup_private.waitlist w
    join public.events e on e.id=w.event_id where w.token=p_token;
end; $$;
create function public.claim_offer(p_token uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare row_data lineup_private.waitlist; t uuid;
begin
  select * into row_data from lineup_private.waitlist where token=p_token;
  if not found then return null; end if;
  perform lineup_private.refresh_queue(row_data.event_id);
  select * into row_data from lineup_private.waitlist where token=p_token;
  if row_data.state='claimed' then return row_data.ticket_token; end if;
  if row_data.state<>'offered' or row_data.deadline<=clock_timestamp() then return null; end if;
  t:=lineup_private.register_for_event(row_data.event_id,row_data.name,row_data.email);
  update lineup_private.waitlist set state='claimed',ticket_token=t where token=p_token;
  return t;
end; $$;

-- Private worker RPCs; the mail provider deduplicates retries using the offer token.
create function public.pending_waitlist_mail() returns table(token uuid,email text,event_name text,deadline timestamptz)
language plpgsql security definer set search_path='' as $$
declare eid bigint;
begin
  for eid in select distinct w.event_id from lineup_private.waitlist w where w.state in ('waiting','offered') order by 1 loop
    perform lineup_private.refresh_queue(eid);
  end loop;
  return query select w.token,w.email,e.name,w.deadline from lineup_private.waitlist w
    join public.events e on e.id=w.event_id where w.state='offered' and not w.notified order by w.id limit 50;
end; $$;
create function public.mark_offer_sent(p_token uuid) returns void
language sql security definer set search_path='' as $$
  update lineup_private.waitlist set notified=true where token=p_token and state='offered';
$$;
revoke all on function public.pending_waitlist_mail(),public.mark_offer_sent(uuid) from public,anon,authenticated;
grant execute on function public.pending_waitlist_mail(),public.mark_offer_sent(uuid) to service_role;
revoke all on function public.register_for_event(bigint,text,text),public.cancel_ticket(uuid),public.ticket_cancelled(uuid),public.claim_offer(uuid),public.waitlist_status(uuid),public.join_waitlist(bigint,text,text) from public;
grant execute on function public.register_for_event(bigint,text,text),public.cancel_ticket(uuid),public.ticket_cancelled(uuid),public.claim_offer(uuid),public.waitlist_status(uuid),public.join_waitlist(bigint,text,text) to anon,authenticated;
