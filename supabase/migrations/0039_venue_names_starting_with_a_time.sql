-- "9:30 Club" looked like a clock time, so its line was skipped as the date line. Only skip real times: "9:30 PM", or a time with nothing else after it.
do $do$ declare d text := pg_get_functiondef('private.venue_from_lines(jsonb)'::regprocedure); a text := $a$l !~* '^\s*\d{1,2}:\d{2}'$a$; begin
  if position(a in d) = 0 then raise exception 'venue_from_lines changed'; end if;
  execute replace(d, a, $a$l !~* '^\s*\d{1,2}:\d{2}\s*([ap]\.?m\M|•|$)'$a$);
end $do$;
update public.sales s set venue = v.a[1], city = coalesce(s.city, v.a[2]) from (select id, private.venue_from_lines(raw->'desc_lines') a from public.sales where coalesce(trim(venue), '') = '') v where s.id = v.id and coalesce(v.a[1], '') <> '';
