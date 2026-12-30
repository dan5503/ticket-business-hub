-- Verified seats: what Ticketmaster's seat map really had left, by section, from a once-a-day read-only check of about 10 shows.
-- Only groups of 2 or more are kept. The page compares them with resale each time it opens, so a pick drops off when resale falls.
create table public.seat_checks (
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  tm_id text not null, checked_at timestamptz not null default now(), seats_at timestamptz not null, lots jsonb not null default '[]',
  primary key (owner_id, tm_id));
alter table public.seat_checks enable row level security;
create policy seat_checks_read on public.seat_checks for select to authenticated using (owner_id = (select auth.uid()));
revoke all on public.seat_checks from anon, authenticated; grant select on public.seat_checks to authenticated;

-- every checked show, with each lot marked: 'all' = 20% or more under every resale ticket for the show, 'sec' = 25% or more under resale in its own section only, null = not cheaper.
-- What a seller can list at is the price before buyer fees, so resale here is always before fees: exact from Vivid, Ticketmaster and DataIQ's SeatGeek figure;
-- StubHub (x0.78) and SeatGeek without DataIQ (x0.8) only come with fees included, so those two are estimates.
create or replace function private.seat_view(o uuid) returns table (tm_id text, name text, venue text, city text, state text, d date, url text, seats_at timestamptz, lots jsonb, low numeric, sh numeric, sg numeric, tmr numeric, vv jsonb, s7 int, avg7 numeric, listed int, resale_at timestamptz, tms text)
language sql stable security definer set search_path = '' as $$
  with b as (select c.tm_id, c.seats_at, c.lots, m.d, m.x, m.at as rat, m.sid, round(nullif((m.x->>'sh_listing_get_in_price2')::numeric, 0) * 0.78, 2) sh,
        coalesce((select nullif((i.x->>'sg_get_in')::numeric, 0) from public.market_shows i where i.owner_id = o and i.src = 'iq' and i.tm_id = c.tm_id order by i.at desc limit 1), round(nullif((m.x->>'sg_listing_lowest_price_with_fees')::numeric, 0) * 0.8, 2)) sg, nullif((m.x->>'resale_minimum_price')::numeric, 0) tmr
      from public.seat_checks c join lateral (select s.* from public.market_shows s where s.owner_id = o and s.src = 'tm' and s.tm_id = c.tm_id order by s.at desc limit 1) m on true where c.owner_id = o and m.d > current_date),
  v as (select b.*, private.vivid_one(o, b.d, substr(b.x->>'event_date', 12, 5), regexp_replace(split_part(b.x->>'name', ':', 1), '\s+(with|w/)\s.*$', '', 'i'), b.x->>'city', private.vv_key(regexp_replace(b.x->>'venueName', '\s+-\s+Complex$', '', 'i'), b.x->>'city', b.x->>'venueStateCode')) vv from b),
  r as (select v.*, least(v.sh, v.sg, v.tmr, (v.vv->>'b')::numeric) low from v)
  select r.tm_id, r.x->>'name', r.x->>'venueName', r.x->>'city', r.x->>'venueStateCode', r.d, r.x->>'ticketmaster_url', r.seats_at,
    (select coalesce(jsonb_agg(l || jsonb_build_object('r', round((l->>'r')::numeric / 1.1925), 'k', case when (l->>'a')::numeric * 1.2 <= r.low then 'all' when (l->>'a')::numeric * 1.25 <= (l->>'r')::numeric / 1.1925 then 'sec' end) order by (l->>'a')::numeric, (l->>'n')::int desc), '[]') from jsonb_array_elements(r.lots) l),
    r.low, r.sh, r.sg, r.tmr, r.vv, (r.x->>'combined_sold_7d_total_sold')::int, (r.x->>'combined_sold_7d_avg_price')::numeric,
    (coalesce((r.x->>'sh_listing_tickets_count')::numeric, 0) + coalesce((r.x->>'sg_listing_num_tickets')::numeric, 0))::int, r.rat, r.sid
  from r $$;

create function public.seats_list() returns jsonb language sql stable security definer set search_path = '' set statement_timeout to '20s' as $$
  select coalesce(jsonb_agg(to_jsonb(v) || jsonb_build_object('iqs', (select s.sid from public.market_shows s where s.owner_id = auth.uid() and s.src = 'iq' and s.tm_id = v.tm_id limit 1),
      'my_n', h.my_n, 'my_roi', h.my_roi, 'plt_n', h.plt_n, 'plt_roi', h.plt_roi)), '[]')
  from private.seat_view(auth.uid()) v left join lateral (select a.* from public.artist_hist_cache a where a.k in (public.artist_norm(v.name), 'the ' || public.artist_norm(v.name), regexp_replace(public.artist_norm(v.name), '^the ', '')) order by coalesce(a.my_n, 0) desc limit 1) h on true
  where v.seats_at > now() - interval '48 hours' $$;

-- which shows the daily check should open: up to 4 that are on the list now (are those seats still there?), then the best new gaps, no more than 2 per artist
create or replace function private.seat_queue(p_n int default 10) returns table (tm_id text, name text, city text, d date, resale_from numeric) language sql stable security definer set search_path = '' as $$
  with me as (select s.owner_id o from public.inventory_sources s limit 1),
  keep as (select v.tm_id, v.name, v.city, v.d, v.low, 0 grp, row_number() over (order by v.s7 desc) n from me, private.seat_view(me.o) v where v.d > current_date + 1 and v.seats_at < now() - interval '12 hours' and exists (select 1 from jsonb_array_elements(v.lots) l where l->>'k' is not null)),
  n0 as (select s.*, least((s.vv->>'b')::numeric, s.tmr, s.sg * 0.8, s.sh * 0.78) net from me, private.spreads(me.o) s),
  sp as (select s.*, row_number() over (partition by public.artist_norm(s.name) order by s.net / s.lo desc) a from me, n0 s
    where s.net >= s.lo * 1.2 and s.s7 >= 10 and s.at > now() - interval '40 hours' and not exists (select 1 from public.seat_checks c where c.owner_id = me.o and c.tm_id = s.tm_id and c.seats_at > now() - interval '3 days')
      and not exists (select 1 from public.tm_marks k where k.owner_id = me.o and k.k = 'mv|' || s.tm_id and k.mark = 'pass')),
  fresh as (select s.tm_id, s.name, s.city, s.d, s.net low, 1 grp, row_number() over (order by least(s.net / s.lo - 1, 1) * ln(1 + s.s7) * case when s.vel >= 0.03 then 1.5 when s.vel < 0.007 then 0.5 else 1 end desc) n from sp s where s.a <= 2)
  select q.tm_id, q.name, q.city, q.d, q.low from (select * from keep where n <= 4 union all select * from fresh where fresh.tm_id not in (select k.tm_id from keep k where k.n <= 4)) q order by q.grp, q.n limit least(greatest(p_n, 1), 12) $$;

-- p_lots: one line per section and price, "section|price with fees|ticket price|how many|cheapest resale with fees in that section (blank if none)"
create function private.save_seat_check(p_tm text, p_seats_at timestamptz, p_lots text) returns text language plpgsql security definer set search_path = '' as $$
declare o uuid := (select s.owner_id from public.inventory_sources s limit 1); ln text; f text[]; j jsonb := '[]'; bad int := 0; small int := 0; good int;
begin
  if not exists (select 1 from public.market_shows s where s.owner_id = o and s.tm_id = p_tm) then return 'not saved: unknown show id'; end if;
  if p_seats_at is null or p_seats_at > now() + interval '10 minutes' or p_seats_at < now() - interval '1 day' then return 'not saved: seat time must be within the last day'; end if;
  foreach ln in array regexp_split_to_array(coalesce(p_lots, ''), E'\n') loop
    continue when btrim(ln) = ''; f := string_to_array(btrim(ln), '|');
    if cardinality(f) <> 5 or btrim(f[1]) = '' or btrim(f[2]) !~ '^\d+(\.\d+)?$' or btrim(f[3]) !~ '^\d+(\.\d+)?$' or btrim(f[4]) !~ '^\d+$' or btrim(f[5]) !~ '^(\d+(\.\d+)?)?$' then bad := bad + 1; continue; end if;
    if f[2]::numeric < f[3]::numeric or f[3]::numeric <= 0 then bad := bad + 1; continue; end if;
    if f[4]::int < 2 then small := small + 1; continue; end if;
    j := j || jsonb_build_object('s', left(btrim(f[1]), 40), 'a', f[2]::numeric, 'b', f[3]::numeric, 'n', f[4]::int, 'r', nullif(btrim(f[5]), '')::numeric);
  end loop;
  if bad > 0 then return format('not saved: %s lines were not in the right shape', bad); end if;
  insert into public.seat_checks (owner_id, tm_id, seats_at, lots) values (o, p_tm, p_seats_at, j) on conflict (owner_id, tm_id) do update set checked_at = now(), seats_at = excluded.seats_at, lots = excluded.lots;
  select count(*) into good from private.seat_view(o) v, jsonb_array_elements(v.lots) l where v.tm_id = p_tm and l->>'k' is not null;
  return format('saved %s groups, %s below resale, %s singles left out', jsonb_array_length(j), good, small);
end $$;
revoke all on function private.seat_view(uuid), private.seat_queue(int), private.save_seat_check(text, timestamptz, text) from public, anon, authenticated;
revoke all on function public.seats_list() from public, anon; grant execute on function public.seats_list() to authenticated;
