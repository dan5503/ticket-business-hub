-- Every resale price is the seller's price, before buyer fees.
-- Checked Jan 1, 2027: TicketMetric's StubHub get-in is ALREADY before fees (1,610 shows line up with SeatGeek's before-fee price, and 3 live StubHub pages: $69 here = $84 and up at checkout),
-- so the old x0.78 took fees out twice. TicketMetric's SeatGeek price includes fees; DataIQ has SeatGeek's exact before-fee price, and sg_base() is the fallback.
-- Vivid (base) and Ticketmaster resale (resale_minimum_price) are before fees as they come.
create or replace function private.sg_base(p numeric) returns numeric language sql immutable set search_path = '' as $$
  -- fitted on 1,204 shows that had both numbers within 30 minutes of each other
  select case when p is null or p <= 0 then null else round(greatest(case when p < 62 then (p - 5.5) / 1.15 else (p - 2.6) / 1.166 end, 1), 2) end $$;
create or replace function private.sg_net(o uuid, p_tm text, p_fees numeric, p_at timestamptz) returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce((select nullif((i.x->>'sg_get_in')::numeric, 0) from public.market_shows i where i.owner_id = o and i.src = 'iq' and i.tm_id = p_tm and i.at > p_at - interval '24 hours' order by i.at desc limit 1), private.sg_base(p_fees)) $$;
revoke all on function private.sg_base(numeric), private.sg_net(uuid, text, numeric, timestamptz) from public, anon, authenticated;
do $do$ declare d text; f text; p text[]; begin
  foreach f in array array['private.movers(uuid)', 'private.spreads(uuid)'] loop
    d := pg_get_functiondef(f::regprocedure); p := array[$a$nullif((s.x->>'sg_listing_lowest_price_with_fees')::numeric, 0) sg$a$, $a$private.sg_net(o, s.tm_id, (s.x->>'sg_listing_lowest_price_with_fees')::numeric, s.at) sg$a$];
    if position(p[1] in d) = 0 then raise exception '% changed', f; end if; execute replace(d, p[1], p[2]);
  end loop;
  d := pg_get_functiondef('private.seat_view(uuid)'::regprocedure);
  foreach p slice 1 in array array[[$a$round(nullif((m.x->>'sh_listing_get_in_price2')::numeric, 0) * 0.78, 2) sh$a$, $a$nullif((m.x->>'sh_listing_get_in_price2')::numeric, 0) sh$a$],
    [$a$round(nullif((m.x->>'sg_listing_lowest_price_with_fees')::numeric, 0) * 0.8, 2)) sg$a$, $a$private.sg_base((m.x->>'sg_listing_lowest_price_with_fees')::numeric)) sg$a$]] loop
    if position(p[1] in d) = 0 then raise exception 'seat_view changed: %', p[1]; end if; d := replace(d, p[1], p[2]);
  end loop; execute d;
  d := pg_get_functiondef('private.seat_queue(integer)'::regprocedure); if position('s.sg * 0.8, s.sh * 0.78' in d) = 0 then raise exception 'seat_queue changed'; end if;
  execute replace(d, 's.sg * 0.8, s.sh * 0.78', 's.sg, s.sh');
  d := pg_get_functiondef('public.drop_watch()'::regprocedure);
  foreach p slice 1 in array array[[$a$nullif((s.x->>'sh_listing_get_in_price2')::numeric, 0) * 0.78$a$, $a$nullif((s.x->>'sh_listing_get_in_price2')::numeric, 0)$a$],
    [$a$nullif((s.x->>'sg_listing_lowest_price_with_fees')::numeric, 0) * 0.8$a$, $a$private.sg_base((s.x->>'sg_listing_lowest_price_with_fees')::numeric)$a$]] loop
    if position(p[1] in d) = 0 then raise exception 'drop_watch changed: %', p[1]; end if; d := replace(d, p[1], p[2]);
  end loop; execute d;
  d := pg_get_functiondef('private.market_short'::regproc);
  p := array[$a$'sgg', case when (e->>'sg_listing_lowest_price_with_fees')::numeric > 0 then e->'sg_listing_lowest_price_with_fees' end$a$, $a$'sgg', private.sg_base((e->>'sg_listing_lowest_price_with_fees')::numeric), 'sga', case when (e->>'sg_listing_lowest_price_with_fees')::numeric > 0 then e->'sg_listing_lowest_price_with_fees' end$a$];
  if position(p[1] in d) = 0 then raise exception 'market_short changed'; end if; execute replace(d, p[1], p[2]);
end $do$;
