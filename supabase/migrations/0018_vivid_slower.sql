-- Vivid answered 429 (too many requests) at one venue every 2 minutes: now one every 5 minutes, and each venue about every other day.
do $do$ declare d text; begin
  d := pg_get_functiondef((select oid from pg_proc where proname = 'vv_take_with_key'));
  if position('110 seconds' in d) = 0 or position('22 hours' in d) = 0 then raise exception 'take changed'; end if;
  execute replace(replace(replace(d, '110 seconds', '290 seconds'), '15 seconds', '55 seconds'), '22 hours', '44 hours');
end $do$;
-- false while Vivid is paused, so the hub can say so
create function public.vivid_paused() returns timestamptz language sql stable security definer set search_path = '' as $$ select paused_until from private.vivid_state where owner_id = auth.uid() and paused_until > now() $$;
revoke all on function public.vivid_paused() from public, anon; grant execute on function public.vivid_paused() to authenticated;
