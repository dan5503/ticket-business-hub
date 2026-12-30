-- held tickets were counted twice when the sheet and Discord spell the artist the same way
do $do$ declare d text; a text := 'unnest(array[i.artist, i.discord_artist]) a'; begin
  d := pg_get_functiondef((select oid from pg_proc where proname = 'tm_deals_list'));
  if position(a in d) = 0 then raise exception 'list changed'; end if;
  execute replace(d, a, 'unnest(case when i.discord_artist is null or private.tm_key(i.artist) = private.tm_key(i.discord_artist) then array[i.artist] else array[i.artist, i.discord_artist] end) a');
end $do$;
-- your own tickets for every live deal and every "Selling, seats left" show: bought, sold, left, and each sale. Same artist, same date.
create function public.my_tickets() returns jsonb language sql stable security definer set search_path = '' set statement_timeout to '15s' as $$
  with ev as materialized (select distinct t.id, private.tm_key(x) kk, left(t.local_at, 10)::date d from public.tm_deals t, unnest(t.artists || t.name) x where t.owner_id = auth.uid() and t.gone_at is null and t.starts_at > now()
      union select s.tm_id, private.tm_key(s.x->>'name'), s.d from public.market_shows s where s.owner_id = auth.uid() and s.src = 'tm' and s.tm_id is not null and s.d >= current_date),
    inv as materialized (select i.id, private.tm_key(a) kk, i.event_date d, i.quantity q, coalesce(i.cost_per * i.quantity, i.total_cost) c, i.remaining_qty r, coalesce(i.remaining_cost, 0) rc from public.inventory_outlook i, unnest(array[i.artist, i.discord_artist]) a where i.owner_id = auth.uid() and i.event_date >= current_date and a is not null),
    sal as materialized (select s.id, private.tm_key(s.artist) kk, s.event_date d, s.quantity q, s.total_sale sale, s.total_cost c, s.profit p, coalesce(s.sold_at, s.sold_date::timestamptz) at, s.marketplace m from public.sales_counted s where s.owner_id = auth.uid() and s.event_date >= current_date),
    b as (select id, sum(q) q, round(sum(c), 2) c, sum(r) r, round(sum(rc), 2) rc from (select distinct ev.id, inv.id iid, inv.q, inv.c, inv.r, inv.rc from ev join inv on inv.kk = ev.kk and inv.d = ev.d where length(ev.kk) >= 3) z group by 1),
    v as (select id, sum(q) q, round(sum(sale), 2) sale, round(sum(c), 2) c, round(sum(p), 2) p, jsonb_agg(jsonb_build_object('at', at, 'q', q, 'm', m, 'e', round(sale / nullif(q, 0), 2), 'c', round(c / nullif(q, 0), 2), 'p', p) order by at desc) l
      from (select distinct ev.id, sal.id sid, sal.q, sal.sale, sal.c, sal.p, sal.at, sal.m from ev join sal on sal.kk = ev.kk and sal.d = ev.d where length(ev.kk) >= 3) z group by 1)
  select coalesce(jsonb_object_agg(id, jsonb_strip_nulls(jsonb_build_object('bq', b.q, 'bc', b.c, 'left', b.r, 'lc', b.rc, 'sq', v.q, 'sale', v.sale, 'sc', v.c, 'p', v.p, 'list', v.l))), '{}') from b full join v using (id) $$;
revoke all on function public.my_tickets() from public, anon; grant execute on function public.my_tickets() to authenticated;
