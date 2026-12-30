-- the first thing you read is whether the sale made or lost money, then how that show is doing overall
create or replace function private.sale_push_text(n public.sales) returns jsonb language sql stable security definer set search_path = '' as $f$
  with t as (select sum(s.profit) p, sum(s.quantity) q from public.sales_counted s where s.owner_id = n.owner_id and s.event_date = n.event_date and private.norm(s.artist) = private.norm(n.artist)),
    k as (select case when n.profit is null then 'none' when round(n.profit) > 0 then 'win' when round(n.profit) < 0 then 'loss' else 'even' end r, coalesce(n.quantity || ' ', '') || coalesce(n.artist, 'tickets') what)
  select jsonb_build_object('t', case r when 'win' then '✅ PROFIT +$' || round(n.profit) || ': you sold ' when 'loss' then '🔴 LOSS -$' || abs(round(n.profit)) || ': you sold ' when 'even' then '⚪ BROKE EVEN: you sold ' else 'You sold ' end || what,
    'b', concat_ws('. ', case when r = 'loss' then 'Lost money, check before buying more' end,
      'Sold at $' || round(n.sold_per, 2) || coalesce(', cost $' || round(n.cost_per, 2), '') || ' each' || coalesce(' (' || case when n.roi > 0 then '+' else '' end || round(n.roi) || '%)', ''),
      case when t.q > coalesce(n.quantity, 0) and t.p is not null then 'This show so far: ' || case when round(t.p) < 0 then 'DOWN $' else 'up $' end || abs(round(t.p)) || ' on ' || t.q || ' sold' end,
      n.venue || coalesce(', ' || to_char(n.event_date, 'Mon FMDD'), ''))) from k, t $f$;
revoke all on function private.sale_push_text(public.sales) from public, anon, authenticated;
create or replace function private.sale_push() returns trigger language plpgsql security definer set search_path = '' as $f$
declare m jsonb;
begin
  if new.canceled_at is null and coalesce(new.sold_at, now()) > now() - interval '12 hours' then
    begin
      if exists (select 1 from private.watched(new.owner_id) x where length(private.norm(x.artist)) >= 3 and position(regexp_replace(private.norm(x.artist), '^the ', '') in private.norm(new.artist)) > 0 and (new.event_date is null or new.event_date = x.d)) then
        m := private.sale_push_text(new);
        insert into public.push_queue (owner_id, title, body, go, tag) values (new.owner_id, m->>'t', m->>'b', 'p/sales', 's-' || new.id);
      end if;
    exception when others then raise warning 'sale_push: %', sqlerrm; end;
  end if;
  return null; end $f$;
