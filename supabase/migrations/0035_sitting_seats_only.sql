-- The seat map counts tickets per section, not seats side by side: "4 left" was four singles. So a pick now needs a real block:
-- 'all' = 8 or more at one price in one section (or a lawn, floor GA or multi-pack), 20% or more under every resale ticket for the show;
-- 'few' = fewer than that, likely singles: only when resale is at least double the cost and 30 or more sold this week. Everything else stays off the list.
do $do$ declare d text; p text[]; begin
  d := pg_get_functiondef('private.seat_view(uuid)'::regprocedure);
  foreach p slice 1 in array array[[$a$case when (l->>'a')::numeric * 1.2 <= r.low then 'all' when (l->>'a')::numeric * 1.25 <= (l->>'r')::numeric / 1.1925 then 'sec' end$a$,
     $a$case when (l->>'a')::numeric * 1.2 <= r.low and ((l->>'n')::int >= 8 or ((l->>'n')::int >= 2 and l->>'s' ~* '(^|[^a-z])(ga|lawn|general|pack)([^a-z]|$)')) then 'all' when (l->>'a')::numeric * 2 <= r.low and (r.x->>'combined_sold_7d_total_sold')::numeric >= 30 then 'few' end$a$]] loop
    if position(p[1] in d) = 0 then raise exception 'seat_view changed'; end if; d := replace(d, p[1], p[2]);
  end loop; execute d;
  d := pg_get_functiondef('private.seat_queue(integer)'::regprocedure);
  foreach p slice 1 in array array[[$a$where s.net >= s.lo * 1.2 and$a$, $a$where s.net >= s.lo * 1.2 and (s.left_n >= 60 or (s.net >= s.lo * 2 and s.s7 >= 30)) and$a$],
     [$a$where l->>'k' is not null)),$a$, $a$where l->>'k' is not null) and not exists (select 1 from public.tm_marks k where k.owner_id = me.o and k.k = 'mv|' || v.tm_id and k.mark = 'pass')),$a$]] loop
    if position(p[1] in d) = 0 then raise exception 'seat_queue changed: %', p[1]; end if; d := replace(d, p[1], p[2]);
  end loop; execute d;
  d := pg_get_functiondef('private.save_seat_check(text, timestamptz, text)'::regprocedure);
  foreach p slice 1 in array array[[$a$if f[4]::int < 2 then small := small + 1; continue; end if;$a$, $a$if f[4]::int < 1 then continue; end if; if f[4]::int < 8 then small := small + 1; end if;$a$],
     ['%s singles left out', '%s of them small leftovers']] loop
    if position(p[1] in d) = 0 then raise exception 'save_seat_check changed: %', p[1]; end if; d := replace(d, p[1], p[2]);
  end loop; execute d;
end $do$;
