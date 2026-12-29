-- Selling on resale while primary still has seats. Built from every TicketMetric answer already saved, so it costs no searches of its own.
-- A show counts when 40+ primary seats are left, 15+ resale tickets sold in 7 days, and the cheapest resale ticket anywhere
-- (Vivid before fees, StubHub, SeatGeek, Ticketmaster resale) is at least 15% above the cheapest primary ticket with fees.
create table public.mover_alerts (owner_id uuid not null default auth.uid() references auth.users on delete cascade, tm_id text not null, name text, first_at timestamptz not null default now(), pushed_at timestamptz, primary key (owner_id, tm_id));
alter table public.mover_alerts enable row level security;
create policy "own rows" on public.mover_alerts for select to authenticated using (owner_id = (select auth.uid()));
revoke all on public.mover_alerts from anon; revoke insert, update, delete on public.mover_alerts from authenticated;

create function private.movers(o uuid) returns table (tm_id text, name text, venue text, city text, state text, d date, t text, url text, left_n int, lo numeric, hi numeric, low numeric, room numeric, sh numeric, sg numeric, tmr numeric, s3 int, s7 int, s30 int, avg7 numeric, listed int, vel numeric, at timestamptz, vk text, vv jsonb, my_n int, my_roi numeric, plt_n int, plt_roi numeric, strong boolean)
language sql stable security definer set search_path = '' as $$
  with b as materialized (select s.tm_id, s.d, s.at, s.x, (s.x->>'primaryTicketsCount')::numeric p, (s.x->>'tm_price_min')::numeric lo, (s.x->>'combined_sold_7d_total_sold')::numeric s7,
      nullif((s.x->>'sh_listing_get_in_price2')::numeric, 0) sh, nullif((s.x->>'sg_listing_lowest_price_with_fees')::numeric, 0) sg, nullif((s.x->>'resale_minimum_price')::numeric, 0) tmr,
      coalesce((s.x->>'sh_listing_tickets_count')::numeric, 0) + coalesce((s.x->>'sg_listing_num_tickets')::numeric, 0) listed
    from public.market_shows s where s.owner_id = o and s.src = 'tm' and s.d > current_date + 1 and s.at > now() - interval '5 days' and s.tm_id is not null and s.nk not like 'parking%'
      and (s.x->>'primaryTicketsCount')::numeric >= 40 and (s.x->>'tm_price_min')::numeric > 0 and (s.x->>'combined_sold_7d_total_sold')::numeric >= 15
      and s.x->>'venueStateCode' = any(string_to_array('AL,AK,AZ,AR,CA,CO,CT,DE,DC,FL,GA,HI,ID,IL,IN,IA,KS,KY,LA,ME,MD,MA,MI,MN,MS,MO,MT,NE,NV,NH,NJ,NM,NY,NC,ND,OH,OK,OR,PA,RI,SC,SD,TN,TX,UT,VT,VA,WA,WV,WI,WY,AB,BC,MB,NB,NL,NS,ON,PE,QC,SK', ','))),
  c as (select b.*, private.vv_key(regexp_replace(b.x->>'venueName', '\s+-\s+Complex$', '', 'i'), b.x->>'city', b.x->>'venueStateCode') vk from b where least(b.sh, b.sg, b.tmr) >= b.lo * 1.15),
  v as (select c.*, private.vivid_one(o, c.d, substr(c.x->>'event_date', 12, 5), regexp_replace(split_part(c.x->>'name', ':', 1), '\s+(with|w/)\s.*$', '', 'i'), c.x->>'city', c.vk) vv from c),
  r as (select v.*, least(v.sh, v.sg, v.tmr, (v.vv->>'b')::numeric) low from v)
  select r.tm_id, r.x->>'name', r.x->>'venueName', r.x->>'city', r.x->>'venueStateCode', r.d, substr(r.x->>'event_date', 12, 5), r.x->>'ticketmaster_url', r.p::int, r.lo, (r.x->>'tm_price_max')::numeric, r.low, round(r.low / r.lo - 1, 3), r.sh, r.sg, r.tmr,
    (r.x->>'combined_sold_3d_total_sold')::int, r.s7::int, (r.x->>'combined_sold_30d_total_sold')::int, (r.x->>'combined_sold_7d_avg_price')::numeric, r.listed::int, round(r.s7 / nullif(r.listed, 0), 4), r.at, r.vk, r.vv, h.my_n::int, h.my_roi, h.plt_n::int, h.plt_roi,
    r.low >= r.lo * 1.25 and r.s7 >= 30 and r.s7 >= r.listed * 0.01
  from r left join lateral (select a.* from public.artist_hist_cache a where a.k in (public.artist_norm(r.x->>'name'), 'the ' || public.artist_norm(r.x->>'name'), regexp_replace(public.artist_norm(r.x->>'name'), '^the ', '')) order by coalesce(a.my_n, 0) desc limit 1) h on true
  where r.low >= r.lo * 1.15 $$;

create function public.movers_list() returns jsonb language sql stable security definer set search_path = '' set statement_timeout to '15s' as $$
  select coalesce(jsonb_agg(to_jsonb(m) - 'vk' || jsonb_build_object('first', a.first_at) order by m.strong desc, least(m.room, 1) * ln(1 + m.s7) * case when m.vel >= 0.03 then 1.5 when m.vel < 0.007 then 0.5 else 1 end desc), '[]')
  from private.movers(auth.uid()) m left join public.mover_alerts a on a.owner_id = auth.uid() and a.tm_id = m.tm_id $$;
revoke all on function public.movers_list() from public, anon; grant execute on function public.movers_list() to authenticated;

-- remembers when each strong one first showed up, so the twice-a-day scan can alert once
create function private.movers_note() returns void language sql security definer set search_path = '' as $$
  insert into public.mover_alerts (owner_id, tm_id, name) select o.owner_id, m.tm_id, m.name from (select distinct owner_id from public.market_settings) o, lateral private.movers(o.owner_id) m where m.strong on conflict do nothing $$;
select cron.schedule('movers-note', '*/20 * * * *', 'select private.movers_note()');
create view public.movers_pending with (security_invoker = true) as
  select a.tm_id, a.first_at, a.pushed_at, m.name, m.venue, m.city, m.state, m.d event_date, m.left_n primary_left, m.lo primary_from, m.low resale_from, round(100 * m.room) room_pct, m.s7 sold_7d, m.avg7 avg_sold, m.vv->>'b' vivid_before_fees, m.my_n, m.my_roi, m.plt_n, m.plt_roi, m.url
  from public.mover_alerts a join lateral private.movers(a.owner_id) m on m.tm_id = a.tm_id and m.strong where a.pushed_at is null;
revoke all on public.movers_pending from anon, authenticated;

do $do$ declare d text; a text; begin
  d := pg_get_functiondef((select oid from pg_proc where proname = 'vv_take_with_key')); a := 'is distinct from ''pass'' group by 1)';
  if position(a in d) = 0 then raise exception 'take changed'; end if;
  execute replace(d, a, 'is distinct from ''pass'' group by 1 union all select m.vk, case when bool_or(m.strong) then 8 else 5 end, count(*) from private.movers(o) m group by 1)');
  d := pg_get_functiondef((select oid from pg_proc where proname = 'next_market_search')); a := 'select coalesce((select jsonb_build_object(''q'', '''', ''venue'', c) from city, due where due.y),';
  if position(a in d) = 0 then raise exception 'next changed'; end if;
  -- one in six keeps the movers' numbers fresh
  execute replace(d, a, 'select coalesce((select jsonb_build_object(''q'', left(btrim(regexp_replace(regexp_replace(split_part(m.name, '':'', 1), ''\s*\(.*$'', ''''), ''^the\s+'', '''', ''i'')), 100), ''venue'', null) from private.movers(o) m where m.at < now() - interval ''25 hours'' and (select count(*) % 6 = 2 from tried where reason = ''auto'' and created_at >= private.ny_day()) order by m.strong desc, m.s7 desc limit 1), (select jsonb_build_object(''q'', '''', ''venue'', c) from city, due where due.y),');
end $do$;
select private.movers_note();
