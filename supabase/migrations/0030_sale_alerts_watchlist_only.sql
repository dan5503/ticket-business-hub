-- alerts are for your own sales of shows on your watchlist, profit or loss
create or replace function private.sale_push() returns trigger language plpgsql security definer set search_path = '' as $f$
begin
  if new.canceled_at is null and coalesce(new.sold_at, now()) > now() - interval '12 hours' then
    begin
      if exists (select 1 from private.watched(new.owner_id) x where length(private.norm(x.artist)) >= 3 and position(regexp_replace(private.norm(x.artist), '^the ', '') in private.norm(new.artist)) > 0 and (new.event_date is null or new.event_date = x.d)) then
        insert into public.push_queue (owner_id, title, body, go, tag) values (new.owner_id, 'You sold ' || coalesce(new.quantity || ' ', '') || coalesce(new.artist, 'tickets'),
          concat_ws('. ', case when new.profit is not null then case when new.profit < 0 then '-$' else '+$' end || abs(round(new.profit)) || case when new.profit < 0 then ' loss' else ' profit' end || coalesce(' (' || round(new.roi) || '%)', '') end,
            'Sold at $' || round(new.sold_per) || coalesce(' each, cost $' || round(new.cost_per), ' each'), new.venue || coalesce(', ' || to_char(new.event_date, 'Mon FMDD'), '')), 'p/sales', 's-' || new.id);
      end if;
    exception when others then raise warning 'sale_push: %', sqlerrm; end;
  end if;
  return null; end $f$;
do $do$ declare d text := pg_get_functiondef('public.push_test'::regproc); begin
  execute replace(d, 'each time your own tickets sell.', 'each time your own tickets sell for a show you''''re watching.');
end $do$;
