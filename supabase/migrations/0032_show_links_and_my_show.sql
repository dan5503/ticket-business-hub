-- each saved show keeps its own DataIQ / TicketMetric id so the hub can open its page in one click; my_show = your tickets for any one show, past or upcoming
do $do$ declare d text := pg_get_functiondef('private.market_short'::regproc); begin
  if position($a$jsonb_build_object('id', e->'tm_id',$a$ in d) = 0 or position($a$jsonb_build_object('id', e->'tm_event_id',$a$ in d) = 0 then raise exception 'market_short changed'; end if;
  d := replace(d, $a$jsonb_build_object('id', e->'tm_id',$a$, $b$jsonb_build_object('sid', e->'id', 'ln', e->'name', 'id', e->'tm_id',$b$);
  execute replace(d, $a$jsonb_build_object('id', e->'tm_event_id',$a$, $b$jsonb_build_object('sid', e->'event_id', 'ln', e->'name', 'id', e->'tm_event_id',$b$);
end $do$;
create function public.my_show(p_artist text, p_date date) returns jsonb language sql stable security definer set search_path = '' set statement_timeout to '15s' as $$
  with k as (select private.tm_key(p_artist) k),
    i as (select distinct on (o.id) o.* from public.inventory_outlook o, k where o.owner_id = auth.uid() and o.event_date = p_date and length(k.k) >= 3 and (private.tm_key(o.artist) = k.k or private.tm_key(o.discord_artist) = k.k) order by o.id),
    s as (select x.* from public.sales_counted x, k where x.owner_id = auth.uid() and x.event_date = p_date and length(k.k) >= 3 and private.tm_key(x.artist) = k.k),
    b as (select sum(quantity) q, round(sum(coalesce(cost_per * quantity, total_cost)), 2) c, sum(remaining_qty) r, round(sum(coalesce(remaining_cost, 0)), 2) rc from i),
    v as (select sum(quantity) q, round(sum(total_sale), 2) sale, round(sum(total_cost), 2) c, round(sum(profit), 2) p, jsonb_agg(jsonb_build_object('at', coalesce(sold_at, sold_date::timestamptz), 'q', quantity, 'm', marketplace, 'e', round(total_sale / nullif(quantity, 0), 2), 'c', round(total_cost / nullif(quantity, 0), 2), 'p', profit) order by coalesce(sold_at, sold_date::timestamptz) desc) l from s)
  select jsonb_strip_nulls(jsonb_build_object('bq', b.q, 'bc', b.c, 'left', b.r, 'lc', b.rc, 'sq', v.q, 'sale', v.sale, 'sc', v.c, 'p', v.p, 'list', v.l)) from b, v where b.q is not null or v.q is not null $$;
revoke all on function public.my_show(text, date) from public, anon; grant execute on function public.my_show(text, date) to authenticated;
