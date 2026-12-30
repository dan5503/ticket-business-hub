-- phone and computer alerts are only for your own sales: every one of them. Market movement is a number on the page instead.
create or replace function private.sale_push() returns trigger language plpgsql security definer set search_path = '' as $f$
begin
  if new.canceled_at is null and coalesce(new.sold_at, now()) > now() - interval '12 hours' then
    begin
      insert into public.push_queue (owner_id, title, body, go, tag) values (new.owner_id, 'You sold ' || coalesce(new.quantity || ' ', '') || coalesce(new.artist, 'tickets'),
        concat_ws('. ', case when new.profit is not null then case when new.profit < 0 then '-$' else '+$' end || abs(round(new.profit)) || case when new.profit < 0 then ' loss' else ' profit' end || coalesce(' (' || round(new.roi) || '%)', '') end,
          'Sold at $' || round(new.sold_per) || coalesce(' each, cost $' || round(new.cost_per), ' each'), new.venue || coalesce(', ' || to_char(new.event_date, 'Mon FMDD'), '')), 'p/sales', 's-' || new.id);
    exception when others then raise warning 'sale_push: %', sqlerrm; end;
  end if;
  return null; end $f$;
do $do$ declare d text := pg_get_functiondef('private.watch_check'::regproc); i int; j int; begin
  i := position('    if best_q > 0 then' in d); j := position('  end loop;' || chr(10) || 'end ' in d);
  if i = 0 or j < i then raise exception 'watch_check changed'; end if;
  execute left(d, i - 1) || substr(d, j);
  d := pg_get_functiondef('private.market_short'::regproc);
  if position($a$'s30', e->'sales_qty_30_day',$a$ in d) = 0 then raise exception 'market_short changed'; end if;
  execute replace(d, $a$'s30', e->'sales_qty_30_day',$a$, $b$'s30', e->'sales_qty_30_day', 'day', e->'sales_qty_CD', 'chg', e->'sales_atp_change_1_day',$b$);
  d := pg_get_functiondef('public.push_test'::regproc);
  execute replace(d, 'You''''ll get one like this when something you''''re watching sells above your cost.', 'You''''ll get one like this each time your own tickets sell.');
end $do$;
