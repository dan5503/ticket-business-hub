-- wider net than "moving with seats sitting": any saved show whose resale sits above Ticketmaster's lowest listed price, plus searches that look for more.
-- The listed price is not proof that seats are left at that price: only a seat map can show that.
do $do$ declare d text; p text[]; begin
  d := pg_get_functiondef('private.movers(uuid)'::regprocedure);
  foreach p slice 1 in array array[['FUNCTION private.movers(', 'FUNCTION private.spreads('], [$a$'primaryTicketsCount')::numeric >= 40$a$, $a$'primaryTicketsCount')::numeric >= 10$a$], [$a$'combined_sold_7d_total_sold')::numeric >= 15$a$, $a$'combined_sold_7d_total_sold')::numeric >= 3$a$], [$a$interval '5 days'$a$, $a$interval '4 days'$a$]] loop
    if position(p[1] in d) = 0 then raise exception 'movers changed: %', p[1]; end if; d := replace(d, p[1], p[2]);
  end loop; execute d;
  d := pg_get_functiondef('private.next_market_search(uuid)'::regprocedure);
  foreach p slice 1 in array array[[$a$from private.movers(o) m where m.at < now() - interval '25 hours' and (select count(*) % 6 = 2 from tried$a$,
      $a$from private.spreads(o) m where m.s7 >= 10 and m.at < now() - interval '20 hours' and not exists (select 1 from tried t where t.created_at > now() - interval '20 hours' and t.q = lower(left(btrim(regexp_replace(regexp_replace(split_part(m.name, ':', 1), '\s*\(.*$', ''), '^the\s+', '', 'i')), 100))) and (select count(*) % 6 in (1, 3) from tried$a$],
      ['order by m.strong desc, m.s7 desc limit 1', 'order by m.strong desc, least(m.room, 1) * ln(1 + m.s7) desc limit 1']] loop
    if position(p[1] in d) = 0 then raise exception 'next_market_search changed: %', p[1]; end if; d := replace(d, p[1], p[2]);
  end loop; execute d;
  d := pg_get_functiondef('private.next_type_search(uuid)'::regprocedure);
  if position(') t(n, kind, q, p)' in d) = 0 then raise exception 'next_type_search changed'; end if;
  execute replace(d, ') t(n, kind, q, p)', $b$ , (10, 'ticketmetric', 'Selling: next 2 weeks', jsonb_build_object('from', (current_date + 2)::text, 'to', (current_date + 14)::text, 'sort', 'combined_sold_7d_total_sold')),
    (11, 'ticketmetric', 'Selling: 2 to 4 weeks', jsonb_build_object('from', (current_date + 15)::text, 'to', (current_date + 28)::text, 'sort', 'combined_sold_7d_total_sold')), (12, 'ticketmetric', 'Selling: 1 to 2 months', jsonb_build_object('from', (current_date + 29)::text, 'to', (current_date + 60)::text, 'sort', 'combined_sold_7d_total_sold')),
    (13, 'ticketmetric', 'Selling: 2 to 3 months', jsonb_build_object('from', (current_date + 61)::text, 'to', (current_date + 90)::text, 'sort', 'combined_sold_7d_total_sold')), (14, 'ticketmetric', 'Selling: 3 to 5 months', jsonb_build_object('from', (current_date + 91)::text, 'to', (current_date + 150)::text, 'sort', 'combined_sold_7d_total_sold')),
    (15, 'ticketmetric', 'Selling: 5 to 9 months', jsonb_build_object('from', (current_date + 151)::text, 'to', (current_date + 270)::text, 'sort', 'combined_sold_7d_total_sold'))) t(n, kind, q, p)$b$);
end $do$;
revoke all on function private.spreads(uuid) from public, anon, authenticated;
create function public.spreads_list() returns jsonb language sql stable security definer set search_path = '' set statement_timeout to '20s' as $$
  select coalesce(jsonb_agg(to_jsonb(m) - 'vk' || jsonb_build_object('first', a.first_at, 'deal', exists (select 1 from public.tm_deals q where q.owner_id = auth.uid() and q.id = m.tm_id and q.gone_at is null),
      'iqs', (select s.sid from public.market_shows s where s.owner_id = auth.uid() and s.src = 'iq' and s.tm_id = m.tm_id limit 1), 'tms', (select s.sid from public.market_shows s where s.owner_id = auth.uid() and s.src = 'tm' and s.tm_id = m.tm_id limit 1))
    order by least(m.room, 1) * ln(1 + m.s7) * case when m.vel >= 0.03 then 1.5 when m.vel < 0.007 then 0.5 else 1 end * case when m.left_n < 40 then 0.4 else 1 end * case when m.at < now() - interval '2 days' then 0.7 else 1 end desc), '[]')
  from private.spreads(auth.uid()) m left join public.mover_alerts a on a.owner_id = auth.uid() and a.tm_id = m.tm_id $$;
revoke all on function public.spreads_list() from public, anon; grant execute on function public.spreads_list() to authenticated;
