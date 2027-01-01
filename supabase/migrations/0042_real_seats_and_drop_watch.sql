-- Verified seats: section counts can include fans' resale at face value ("18 left" was 0 from Ticketmaster), so a pick now also needs Ticketmaster's own
-- stock number (prim) to cover the block. Small leftovers never count, and a check older than about a day is not shown.
alter table public.seat_checks add column if not exists prim int;
create or replace function private.save_seat_check(p_tm text, p_seats_at timestamptz, p_lots text, p_prim int) returns text language plpgsql security definer set search_path = '' as $$
declare o uuid := (select s.owner_id from public.inventory_sources s limit 1); r text; good int;
begin
  if p_prim is null or p_prim < 0 then return 'not saved: needs primary_now from the stock summary'; end if;
  r := private.save_seat_check(p_tm, p_seats_at, p_lots);
  if r not like 'saved%' then return r; end if;
  update public.seat_checks set prim = p_prim where owner_id = o and tm_id = p_tm;
  select count(*) into good from private.seat_view(o) v, jsonb_array_elements(v.lots) l where v.tm_id = p_tm and l->>'k' is not null;
  return format('saved, %s real groups below resale (Ticketmaster has %s of its own left)', good, p_prim);
end $$;
revoke all on function private.save_seat_check(text, timestamptz, text, int) from public, anon, authenticated;
do $do$ declare d text; p text[]; begin
  d := pg_get_functiondef('private.seat_view(uuid)'::regprocedure);
  foreach p slice 1 in array array[['c.seats_at, c.lots, m.d', 'c.seats_at, c.lots, c.prim, m.d'],
    [$a$and ((l->>'n')::int >= 8 or ((l->>'n')::int >= 2 and l->>'s' ~* '(^|[^a-z])(ga|lawn|general|pack)([^a-z]|$)')) then 'all' when (l->>'a')::numeric * 2 <= r.low and (r.x->>'combined_sold_7d_total_sold')::numeric >= 30 then 'few' end$a$,
     $a$and (l->>'n')::int >= 8 and r.prim >= (l->>'n')::int then 'all' end$a$]] loop
    if position(p[1] in d) = 0 then raise exception 'seat_view changed: %', p[1]; end if; d := replace(d, p[1], p[2]);
  end loop; execute d;
  d := pg_get_functiondef('private.seat_queue(integer)'::regprocedure);
  if position('(s.left_n >= 60 or (s.net >= s.lo * 2 and s.s7 >= 30))' in d) = 0 then raise exception 'seat_queue changed'; end if;
  execute replace(d, '(s.left_n >= 60 or (s.net >= s.lo * 2 and s.s7 >= 30))', 's.left_n >= 60');
  d := pg_get_functiondef('public.seats_list()'::regprocedure);
  if position('48 hours' in d) = 0 then raise exception 'seats_list changed'; end if;
  execute replace(d, '48 hours', '26 hours');
end $do$;

-- Sold out on Ticketmaster (20 or fewer left) but selling on resale, and followed by Lion Checker: did it drop more seats yet, how many, at what price, and when?
-- A show that already dropped is listed only when its drop price beat resale by 20% or more.
create or replace function public.drop_watch() returns jsonb language sql stable security definer set search_path = '' set statement_timeout to '20s' as $$
  with m as materialized (select distinct on (s.tm_id) s.tm_id, s.d, s.at, s.sid, s.x->>'name' as name, s.x->>'venueName' as venue, s.x->>'city' as city, s.x->>'venueStateCode' as state, s.x->>'ticketmaster_url' as url,
        (s.x->>'primaryTicketsCount')::numeric as left_n, (s.x->>'resale_tickets_count')::numeric as rc, (s.x->>'combined_sold_7d_total_sold')::int as s7, nullif((s.x->>'tm_price_min')::numeric, 0) as pmin,
        least(nullif((s.x->>'sh_listing_get_in_price2')::numeric, 0) * 0.78, nullif((s.x->>'sg_listing_lowest_price_with_fees')::numeric, 0) * 0.8, nullif((s.x->>'resale_minimum_price')::numeric, 0)) as net
      from public.market_shows s where s.owner_id = auth.uid() and s.src = 'tm' and s.tm_id is not null and s.d > current_date order by s.tm_id, s.at desc),
    dr as (select event_id, sum(qty)::int as q, max(ts) as last, min(price) as lo, max(price) as hi from public.lc_drops
      where owner_id = auth.uid() and coalesce(offer_type, '') !~* 'vip|package|single|limited|side view|obstruct|platinum|parking' group by 1),
    j as (select m.*, dr.q, dr.last, dr.lo, dr.hi, row_number() over (partition by public.artist_norm(m.name), dr.q is null order by m.s7 desc) as a from m left join dr on dr.event_id = m.tm_id
      where m.left_n <= 20 and m.s7 >= 20 and m.net is not null and exists (select 1 from public.lc_event_map e where e.event_id = m.tm_id)
        and case when dr.q is not null then m.net >= dr.lo * 1.2 else m.pmin is null or m.net >= m.pmin * 1.2 end)
  select jsonb_build_object('feed_at', (select max(f.updated_at) from public.lc_feed f where f.owner_id = auth.uid()), 'since', (select min(d.ts) from public.lc_drops d where d.owner_id = auth.uid()),
    'rows', (select coalesce(jsonb_agg(to_jsonb(z) - 'a' order by (z.q is null), z.s7 desc), '[]') from (select * from j where q is not null or a <= 2 order by (q is null), s7 desc limit 30) z)) $$;
revoke all on function public.drop_watch() from public, anon; grant execute on function public.drop_watch() to authenticated;
do $do$ declare d text := pg_get_functiondef('public.hub_health()'::regprocedure); a text := 'Open Chrome and make sure you are still signed in to lionchecker.primelioninc.com.'; begin
  if position(a in d) = 0 then raise exception 'hub_health changed'; end if;
  execute replace(d, a, 'You were probably signed out. Open lionchecker.primelioninc.com in Chrome and sign in. Drops and all automatic resale lookups wait for this.');
end $do$;
