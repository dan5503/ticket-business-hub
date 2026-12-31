-- Orders paid for with a free gift card. Artist, show and deal history use the regular ticket price for cost, profit and ROI.
-- The real numbers are never changed: public.sales keeps what was paid, and TAG, commission and goals still use it.
create table public.gift_orders (
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  order_norm text not null check (order_norm = public.norm_order(order_norm)), regular_cost numeric not null check (regular_cost > 0), created_at timestamptz not null default now(),
  primary key (owner_id, order_norm));
alter table public.gift_orders enable row level security;
create policy gift_orders_own on public.gift_orders for all to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
revoke all on public.gift_orders from anon, authenticated; grant select, insert, update, delete on public.gift_orders to authenticated;

-- same rows as sales_counted, with gift card orders at their regular price
create view public.sales_hist with (security_invoker = true) as
  select s.id, s.owner_id, s.artist, s.venue, s.city, s.event_date, s.section, s.row_name, s.quantity, s.total_sale, s.sold_per, s.purchase_date, s.sold_date, s.sold_at,
    coalesce(g.regular_cost * s.quantity, s.total_cost) total_cost, coalesce(g.regular_cost, s.cost_per) cost_per, case when g.order_norm is null then s.profit else s.total_sale - g.regular_cost * s.quantity end profit, g.order_norm is not null gift
  from public.sales_counted s left join public.gift_orders g on g.owner_id = s.owner_id and g.order_norm = public.norm_order(s.order_number);
revoke all on public.sales_hist from anon; grant select on public.sales_hist to authenticated;

do $do$ declare d text; f text; p text[]; begin
  foreach f in array array['private.refresh_artist_hist()', 'private.drop_watch_artists(integer)', 'private.add_drop_picks(jsonb)', 'public.tm_deals_list()'] loop
    d := pg_get_functiondef(f::regprocedure);
    if position('public.sales_counted' in d) = 0 then raise exception '% changed', f; end if;
    execute replace(d, 'public.sales_counted', 'public.sales_hist');
  end loop;
  select pg_get_functiondef(o.oid) into d from pg_proc o where o.proname = 'learning_center';
  if position('from public.sales_counted where p_book' in d) = 0 then raise exception 'learning_center changed'; end if;
  execute replace(d, 'from public.sales_counted where p_book', 'from public.sales_hist where p_book');
  d := pg_get_viewdef('public.deal_priority_live'::regclass, true);
  if position('FROM sales_counted sales' in d) = 0 then raise exception 'deal_priority_live changed'; end if;
  execute 'create or replace view public.deal_priority_live with (security_invoker = true) as ' || replace(d, 'FROM sales_counted sales', 'FROM public.sales_hist sales');
  d := pg_get_viewdef('public.inventory_outlook'::regclass, true);
  if position('COALESCE(inventory_live.sold_profit, 0::numeric) AS prof' in d) = 0 then raise exception 'inventory_outlook changed'; end if;
  execute 'create or replace view public.inventory_outlook with (security_invoker = true) as ' || replace(d, 'COALESCE(inventory_live.sold_profit, 0::numeric) AS prof',
    'COALESCE((SELECT inventory_live.sold_revenue - g.regular_cost * inventory_live.sold_qty FROM public.gift_orders g WHERE g.owner_id = inventory_live.owner_id AND g.order_norm = public.norm_order(inventory_live.order_number)), inventory_live.sold_profit, 0::numeric) AS prof');
  -- your tickets for one show, at the regular price. gq = gift card tickets sold, gx = the extra profit they really made, g = what was really paid
  d := pg_get_functiondef('public.my_show(text,date)'::regprocedure);
  foreach p slice 1 in array array[
     ['select distinct on (o.id) o.* from', 'select distinct on (o.id) o.*, (select g.regular_cost from public.gift_orders g where g.owner_id = o.owner_id and g.order_norm = public.norm_order(o.order_number)) gc from'],
     ['s as (select x.* from', 's as (select x.*, (select h.total_cost from public.sales_hist h where h.id = x.id and h.gift) hc from'],
     ['sum(coalesce(cost_per * quantity, total_cost)), 2) c', 'sum(coalesce(gc * quantity, cost_per * quantity, total_cost)), 2) c'], ['sum(coalesce(remaining_cost, 0)), 2) rc', 'sum(coalesce(gc * remaining_qty, remaining_cost, 0)), 2) rc'],
     ['round(sum(total_cost), 2) c, round(sum(profit), 2) p, jsonb_agg', 'round(sum(coalesce(hc, total_cost)), 2) c, round(sum(case when hc is null then profit else total_sale - hc end), 2) p, sum(quantity) filter (where hc is not null) gq, round(sum(hc - total_cost), 2) gx, jsonb_agg'],
     [$a$'c', round(total_cost / nullif(quantity, 0), 2), 'p', profit)$a$, $a$'c', round(coalesce(hc, total_cost) / nullif(quantity, 0), 2), 'p', case when hc is null then profit else total_sale - hc end, 'g', case when hc is not null then round(total_cost / nullif(quantity, 0), 2) end)$a$],
     [$a$'p', v.p, 'list'$a$, $a$'p', v.p, 'gq', v.gq, 'gx', v.gx, 'list'$a$]] loop
    if position(p[1] in d) = 0 then raise exception 'my_show changed: %', p[1]; end if; d := replace(d, p[1], p[2]);
  end loop; execute d;
  d := pg_get_functiondef('public.my_tickets()'::regprocedure);
  foreach p slice 1 in array array[
     ['coalesce(i.cost_per * i.quantity, i.total_cost) c, i.remaining_qty r, coalesce(i.remaining_cost, 0) rc from public.inventory_outlook i,', 'coalesce(g.regular_cost * i.quantity, i.cost_per * i.quantity, i.total_cost) c, i.remaining_qty r, coalesce(g.regular_cost * i.remaining_qty, i.remaining_cost, 0) rc from public.inventory_outlook i left join public.gift_orders g on g.owner_id = i.owner_id and g.order_norm = public.norm_order(i.order_number),'],
     ['s.total_cost c, s.profit p, coalesce(s.sold_at', 's.total_cost c, s.profit p, (select h.total_cost from public.sales_hist h where h.id = s.id and h.gift) hc, coalesce(s.sold_at'],
     ['round(sum(c), 2) c, round(sum(p), 2) p, jsonb_agg', 'round(sum(coalesce(hc, c)), 2) c, round(sum(case when hc is null then p else sale - hc end), 2) p, sum(q) filter (where hc is not null) gq, round(sum(hc - c), 2) gx, jsonb_agg'],
     ['sal.c, sal.p, sal.at', 'sal.c, sal.p, sal.hc, sal.at'],
     [$a$'c', round(c / nullif(q, 0), 2), 'p', p)$a$, $a$'c', round(coalesce(hc, c) / nullif(q, 0), 2), 'p', case when hc is null then p else sale - hc end, 'g', case when hc is not null then round(c / nullif(q, 0), 2) end)$a$],
     [$a$'p', v.p, 'list'$a$, $a$'p', v.p, 'gq', v.gq, 'gx', v.gx, 'list'$a$]] loop
    if position(p[1] in d) = 0 then raise exception 'my_tickets changed: %', p[1]; end if; d := replace(d, p[1], p[2]);
  end loop; execute d;
end $do$;

-- marking an order updates the saved artist history right away
create function private.gift_changed() returns trigger language plpgsql security definer set search_path = '' as $$ begin perform private.refresh_artist_hist(); return null; end $$;
revoke all on function private.gift_changed() from public, anon, authenticated;
create trigger gift_orders_changed after insert or update or delete on public.gift_orders for each statement execute function private.gift_changed();
