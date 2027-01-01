-- A show marked Watch or Play stays on the list (and keeps its market and Vivid checks) after Ticketmaster ends the deal, until the event itself.
create or replace function private.tm_kept(o uuid, a text[], nm text, ven text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.tm_marks m where m.owner_id = o and m.mark in ('watch', 'play') and m.k = lower(coalesce(a[1], nm)) || '|' || lower(coalesce(ven, ''))) $$;
revoke all on function private.tm_kept(uuid, text[], text, text) from public, anon, authenticated;

do $do$
declare f text; al text; d text; n text;
begin
  foreach f in array array['public.tm_deals_list()', 'public.tm_deals_market()', 'public.my_tickets()', 'public.vv_take_with_key(text)', 'private.next_market_search(uuid)', 'private.vv_need(uuid)'] loop
    d := pg_get_functiondef(f::regprocedure); al := case when d like '%t.gone_at is null%' then 't' else 'd' end;
    if d like '%tm_kept%' then continue; end if;
    n := replace(d, al || '.gone_at is null', format('(%1$s.gone_at is null or private.tm_kept(%1$s.owner_id, %1$s.artists, %1$s.name, %1$s.venue))', al));
    if f = 'public.tm_deals_list()' then n := replace(n, '- ''last_seen'' || jsonb_build_object(', '- ''last_seen'' || jsonb_build_object(''ended'', l.gone_at,'); end if;
    if n = d or (f = 'public.tm_deals_list()' and n not like '%''ended'', l.gone_at%') then raise exception 'not patched: %', f; end if;
    execute n;
  end loop;
end $do$;
