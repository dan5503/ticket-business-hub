-- one calculation feeds every inventory number. Fill blanks in the sheet from the order's own sales, undo "price per ticket" cells that hold the whole order's price,
-- and don't let a free parking pass sold on an order use up one of its seats.
do $do$ declare d text := pg_get_viewdef('public.inventory_live'::regclass); r text[]; pairs text[][] := array[
  ['sum(COALESCE(sales.quantity, 0)) AS sold_qty,', 'sum(CASE WHEN sales.artist ~* ''\mparking\M'' AND COALESCE(sales.total_cost, 0) = 0 THEN 0 ELSE COALESCE(sales.quantity, 0) END) AS sold_qty, max(sales.event_date) AS ev, mode() WITHIN GROUP (ORDER BY sales.artist) AS art, max(sales.venue) AS ven, round(sum(sales.total_cost) / NULLIF(sum(sales.quantity), 0), 2) AS cp,'],
  ['WHERE (sales.order_number IS NOT NULL)', 'WHERE sales.order_number IS NOT NULL AND sales.canceled_at IS NULL'],
  ['p_1.cost_per,', 'CASE WHEN p_1.quantity > 1 AND p_1.cost_per > 0 AND p_1.cost_per = p_1.total_cost THEN round(p_1.total_cost / p_1.quantity, 2) ELSE p_1.cost_per END AS cost_per,'],
  ['p.artist,', 'COALESCE(NULLIF(btrim(p.artist), ''''), s.art) AS artist,'],
  ['p.venue,', 'COALESCE(p.venue, s.ven) AS venue,'],
  ['p.event_date,', 'COALESCE(p.event_date, s.ev) AS event_date,'],
  ['p.cost_per,' || chr(10) || '    p.account', 'COALESCE(p.cost_per, CASE WHEN p.quantity > 0 THEN round(p.total_cost / p.quantity, 2) END, s.cp)::numeric(12,2) AS cost_per,' || chr(10) || '    p.account'],
  ['ELSE NULL::numeric' || chr(10) || '        END, (0)::numeric)', 'ELSE NULL::numeric' || chr(10) || '        END, s.cp, (0)::numeric)']];
begin
  foreach r slice 1 in array pairs loop
    if position(r[1] in d) = 0 then raise exception 'not found: %', r[1]; end if;
    d := replace(d, r[1], r[2]);
  end loop;
  execute 'create or replace view public.inventory_live with (security_invoker = true) as ' || d;
end $do$;
-- orders for upcoming shows whose sheet row doesn't agree with your sales. Runs live, so a line goes away once the sheet is fixed.
create function public.inventory_issues() returns jsonb language sql stable security definer set search_path = '' set statement_timeout to '15s' as $$
  with s as (select order_number o, max(artist) a, max(event_date) d, max(venue) v, sum(quantity) q, max(sold_at) at from public.sales_counted
      where owner_id = auth.uid() and event_date >= current_date and order_number is not null and not (artist ~* '\mparking\M' and coalesce(total_cost, 0) = 0) group by 1),
    p as (select order_number o, max(artist) a, max(event_date) d, max(account) acct, sum(coalesce(quantity, 0)) q, bool_or(cost_per is null and total_cost is null) nc from public.purchases where owner_id = auth.uid() and order_number is not null group by 1),
    c as (select order_number from public.canceled_orders where owner_id = auth.uid()),
    x as (select case when p.o is null then 'missing' when p.q = 0 then 'blank' when s.q > p.q then 'more' when p.d is null then 'nodate' when p.d <> s.d then 'date' end k, s.o, coalesce(p.a, s.a) a, s.v, s.d, p.d sd, p.q bought, s.q sold, p.acct from s left join p using (o)
      union all select 'nocost', p.o, p.a, null, p.d, p.d, p.q, null, p.acct from p where p.d >= current_date and p.nc and p.q > 0)
  select coalesce(jsonb_agg(to_jsonb(x) order by array_position(array['more', 'missing', 'nodate', 'date', 'nocost', 'blank'], k), a, d), '[]') from x where k is not null and o not in (select order_number from c where order_number is not null) $$;
revoke all on function public.inventory_issues() from public, anon; grant execute on function public.inventory_issues() to authenticated;
