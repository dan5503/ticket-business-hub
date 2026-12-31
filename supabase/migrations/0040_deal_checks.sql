-- Is an emailed deal really there? 'live' = the offer's own tickets were seen on Ticketmaster's seat map, 'gone' = not there any more (checked, or the user said so), 'unsure' = looked, couldn't tell.
create table public.deal_checks (
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  email_id bigint not null references public.deal_emails (id) on delete cascade, status text not null check (status in ('live', 'gone', 'unsure')),
  note text, by_user boolean not null default true, checked_at timestamptz not null default now(), primary key (owner_id, email_id));
alter table public.deal_checks enable row level security;
create policy deal_checks_own on public.deal_checks for all to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
revoke all on public.deal_checks from anon, authenticated; grant select, insert, update, delete on public.deal_checks to authenticated;

-- which emailed deals the daily check should look at: ending within 3 days or new, with the Ticketmaster show they belong to
create function private.deal_queue(p_n int default 6) returns table (email_id bigint, event text, city text, dates text, discount text, codes text[], tm_id text, tm_show text) language sql stable security definer set search_path = '' as $$
  with me as (select s.owner_id o from public.inventory_sources s limit 1),
  e as (select e.*, substring(e.buy_link from '/event/([0-9A-F]{16})') direct from me, public.deal_emails e where e.owner_id = me.o and e.kind = 'deal' and not e.done and coalesce(e.discount, '') || coalesce(e.event_name, '') !~* 'concert\s*cash'
      and (e.ends_at between now() and now() + interval '3 days' or (e.received_at > now() - interval '3 days' and coalesce(e.ends_at, now() + interval '1 day') > now()))
      and not exists (select 1 from public.deal_checks c where c.owner_id = me.o and c.email_id = e.id and (c.by_user or c.status = 'gone' or c.checked_at > now() - interval '18 hours')))
  select e.id, coalesce(e.event_name, e.artists[1], e.subject), e.city, e.event_dates, e.discount, e.codes, coalesce(e.direct, m.tm_id), case when e.direct is null then m.nm end
  from me, e left join lateral (select s.tm_id, concat_ws(' · ', s.x->>'name', s.x->>'city', s.d::text) nm from public.market_shows s where e.direct is null and s.owner_id = me.o and s.src = 'tm' and s.tm_id is not null and s.d > current_date and s.d < current_date + 400
      and exists (select 1 from unnest(e.artists) a where length(a) > 3 and s.x->>'name' ilike '%' || a || '%') and (e.city is null or e.city ilike (s.x->>'city') || '%') order by s.d limit 1) m on true
  where coalesce(e.direct, m.tm_id) is not null order by e.ends_at nulls last, e.received_at desc limit least(greatest(p_n, 1), 8) $$;

create function private.save_deal_check(p_id bigint, p_status text, p_note text) returns text language plpgsql security definer set search_path = '' as $$
declare o uuid := (select s.owner_id from public.inventory_sources s limit 1); begin
  if p_status not in ('live', 'gone', 'unsure') or not exists (select 1 from public.deal_emails e where e.id = p_id and e.owner_id = o) then return 'not saved'; end if;
  insert into public.deal_checks as c (owner_id, email_id, status, note, by_user) values (o, p_id, p_status, left(p_note, 200), false)
    on conflict (owner_id, email_id) do update set status = excluded.status, note = excluded.note, by_user = false, checked_at = now() where not c.by_user;
  return 'saved'; end $$;
revoke all on function private.deal_queue(int), private.save_deal_check(bigint, text, text) from public, anon, authenticated;
