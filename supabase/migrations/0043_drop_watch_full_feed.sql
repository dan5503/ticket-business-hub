-- lc_drops holds only the drops picked as possible buys, so "no drop seen yet" was wrong for shows that dropped at a high price.
-- Count every seat in the Lion Checker restock feed once, however often it came back, without wheelchair rows, plus the older picks, and say whether any were at least 20% under resale.
create or replace function public.drop_watch() returns jsonb language sql stable security definer set search_path = '' set statement_timeout to '20s' as $$
  with m as materialized (select distinct on (s.tm_id) s.tm_id, s.d, s.at, s.sid, s.x->>'name' as name, s.x->>'venueName' as venue, s.x->>'city' as city, s.x->>'venueStateCode' as state, s.x->>'ticketmaster_url' as url,
        (s.x->>'primaryTicketsCount')::numeric as left_n, (s.x->>'resale_tickets_count')::numeric as rc, (s.x->>'combined_sold_7d_total_sold')::int as s7, nullif((s.x->>'tm_price_min')::numeric, 0) as pmin,
        least(nullif((s.x->>'sh_listing_get_in_price2')::numeric, 0) * 0.78, nullif((s.x->>'sg_listing_lowest_price_with_fees')::numeric, 0) * 0.8, nullif((s.x->>'resale_minimum_price')::numeric, 0)) as net
      from public.market_shows s where s.owner_id = auth.uid() and s.src = 'tm' and s.tm_id is not null and s.d > current_date order by s.tm_id, s.at desc),
    c as materialized (select m.* from m where m.left_n <= 20 and m.s7 >= 20 and m.net is not null and exists (select 1 from public.lc_event_map e where e.event_id = m.tm_id)),
    f as materialized (select f.event_id, to_timestamp(f.ts) as ts, f.rec from public.lc_feed f where f.owner_id = auth.uid() and f.rec->>'k' = 'restock' and f.event_id in (select tm_id from c)),
    lot as (select f.event_id, f.ts, l->>'s' as sec, l->>'r' as rw, l->>'a' as a, l->>'z' as z, least((l->>'n')::int, 60) as n, (l->>'p')::numeric / 100 as p, l->>'t' as t from f, jsonb_array_elements(case when jsonb_typeof(f.rec->'ln') = 'array' then f.rec->'ln' else '[]' end) l),
    raw as (select l.event_id, l.ts, l.sec, l.rw, l.sec || ':' || l.rw || ':' || case when l.a ~ '^\d{1,6}$' and l.z ~ '^\d{1,6}$' then (l.a::int + i * greatest(1, (l.z::int - l.a::int) / greatest(l.n - 1, 1)))::text else l.a || '+' || i end as seat, 1 as n, l.p, l.t from lot l, generate_series(0, l.n - 1) i
      union all select f.event_id, f.ts, f.rec->'ga'->>'s', null, 'GA ' || coalesce(f.rec->'ga'->>'sec', ''), (f.rec->'ga'->>'n')::int, (f.rec->'ga'->>'p')::numeric / 100, f.rec->'ga'->>'t' from f where jsonb_typeof(f.rec->'ga') = 'object'
      union all select d.event_id, d.ts, d.section, d.row_name, x, 1, d.price, d.offer_type from public.lc_drops d, unnest(d.seats) x where d.owner_id = auth.uid() and d.event_id in (select tm_id from c)),
    seat as (select event_id, seat, max(n) as n, (array_agg(p order by ts desc) filter (where p is not null))[1] as p, max(ts) as ts from raw
      where coalesce(t, '') !~* 'vip|package|limited|side view|obstruct|parking|wheelchair|accessible' and coalesce(rw, '') !~* '^(wc|ada|hc|whc)' and coalesce(sec, '') !~* 'ada$|^wc|wheelchair' group by 1, 2),
    dr as (select c.tm_id, sum(s.n)::int as q, max(s.ts) as last, min(s.p) as lo, max(s.p) as hi,
        sum(s.n) filter (where s.p * 1.2 <= c.net)::int as gq, max(s.ts) filter (where s.p * 1.2 <= c.net) as glast, min(s.p) filter (where s.p * 1.2 <= c.net) as glo, max(s.p) filter (where s.p * 1.2 <= c.net) as ghi
      from c join seat s on s.event_id = c.tm_id group by 1),
    j as (select c.*, dr.q, dr.last, dr.lo, dr.hi, dr.gq, dr.glast, dr.glo, dr.ghi, row_number() over (partition by public.artist_norm(c.name), (dr.gq is null) order by c.s7 desc) as a from c left join dr on dr.tm_id = c.tm_id
      where dr.gq is not null or c.pmin is null or c.net >= c.pmin * 1.2)
  select jsonb_build_object('feed_at', (select max(f.updated_at) from public.lc_feed f where f.owner_id = auth.uid()), 'since', (select min(d.ts) from public.lc_drops d where d.owner_id = auth.uid()),
    'rows', (select coalesce(jsonb_agg(to_jsonb(z) - 'a' order by (z.gq is null), (z.q is null), z.s7 desc), '[]') from (select * from j where gq is not null or a <= 2 order by (gq is null), (q is null), s7 desc limit 30) z)) $$;
revoke all on function public.drop_watch() from public, anon; grant execute on function public.drop_watch() to authenticated;
