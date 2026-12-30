-- Vivid get-ins by artist (one page covers a tour), and from any Vivid page you open yourself.
create table private.vivid_performers (id bigint primary key, n text not null);
create index vivid_performers_n on private.vivid_performers (n);
create table private.vivid_files (f text primary key, at timestamptz not null default now());
create table private.vivid_artist_tries (owner_id uuid not null references auth.users on delete cascade, pid bigint not null, at timestamptz not null default now(), primary key (owner_id, pid));
alter table private.vivid_state add column last_no timestamptz;

create function private.vv_artist(t text) returns text language sql immutable set search_path = '' as $$
  select regexp_replace(regexp_replace(private.norm(split_part(regexp_replace(coalesce(t, ''), '\s*[\(\[].*$', ''), ':', 1)), '^the ', ''), '\s+(live|tour|world tour)$', '') $$;

-- shows still missing a Vivid price, movers first; counts double when we can't match the building by name
create function private.vv_need(o uuid) returns table (a text, d date, state text, k text, w int) language sql stable security definer set search_path = '' as $$
  select private.vv_artist(m.name), m.d, m.state, m.vk, case when m.strong then 3 else 2 end from private.movers(o) m where m.vv is null
  union all select private.vv_artist(t.artists[1]), left(t.local_at, 10)::date, t.state, private.vv_key(t.venue, t.city, t.state), 1 from public.tm_deals t
    where t.owner_id = o and t.gone_at is null and t.starts_at > now() and t.major in ('Music', 'Arts & Theater') and exists (select 1 from public.market_shows s where s.owner_id = o and s.tm_id = t.id)
      and not exists (select 1 from public.vivid_shows v where v.owner_id = o and v.d = left(t.local_at, 10)::date and v.at > now() - interval '44 hours' and position(private.vv_artist(t.artists[1]) in v.nk) > 0) $$;
create function private.vv_next_artist(o uuid) returns bigint language sql stable security definer set search_path = '' as $$
  select p.id from (select a, sum(w * case when exists (select 1 from private.vivid_map m where m.owner_id = o and m.k = z.k and m.ok) then 1 else 2 end) s, count(distinct (d, k)) c from private.vv_need(o) z where length(a) >= 3 group by a) q
    join private.vivid_performers p on p.n = q.a where not exists (select 1 from private.vivid_artist_tries t where t.owner_id = o and t.pid = p.id and t.at > now() - interval '44 hours') order by q.s desc, p.id limit 1 $$;

-- rows from an artist page or from a page you opened
create function public.vv_rows_with_key(p_key text, p_rows jsonb, p_names jsonb, p_file text, p_error text, p_pause boolean) returns void language plpgsql security definer set search_path = '' as $$
declare o uuid := private.owner_for_key(p_key);
begin
  if o is null then return; end if;
  if length(coalesce(p_rows::text, '')) + length(coalesce(p_names::text, '')) > 6000000 then raise exception 'Too large'; end if;
  if p_error is not null then perform private.vv_said_no(o, p_error, p_pause); return; end if;
  if jsonb_typeof(p_names) = 'array' then
    insert into private.vivid_performers (id, n) select distinct on ((e->>0)::bigint) (e->>0)::bigint, private.vv_artist(e->>1) from jsonb_array_elements(p_names) e where e->>0 ~ '^\d{1,12}$' and length(e->>1) between 2 and 150 on conflict (id) do nothing;
    if p_file is not null then insert into private.vivid_files (f) values (left(p_file, 60)) on conflict (f) do update set at = now(); end if;
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then return; end if;
  insert into public.vivid_shows as vs (owner_id, id, vid, d, t, name, venue, city, state, nk, ck, base, aip, med, tickets, listings, path)
  select distinct on ((e->>'id')::bigint) o, (e->>'id')::bigint, (e->>'vid')::bigint, left(e->>'at', 10)::date, substr(e->>'at', 12, 5), left(e->>'name', 300), left(e->>'venue', 200), left(e->>'city', 100), left(e->>'state', 10), private.norm(e->>'name'), private.norm(e->>'city'),
    nullif((e->>'base')::numeric, 0), nullif((e->>'aip')::numeric, 0), (e->>'med')::numeric, (e->>'tickets')::int, (e->>'listings')::int, case when e->>'path' ~ '^/[a-z0-9]' then left(e->>'path', 300) end
  from jsonb_array_elements(p_rows) e where e->>'id' ~ '^\d{1,12}$' and e->>'vid' ~ '^\d{1,12}$' and e->>'at' ~ '^\d{4}-\d\d-\d\d'
  on conflict (owner_id, id) do update set vid = excluded.vid, d = excluded.d, t = excluded.t, name = excluded.name, venue = excluded.venue, city = excluded.city, state = excluded.state, nk = excluded.nk, ck = excluded.ck, base = excluded.base, aip = excluded.aip, med = excluded.med, tickets = excluded.tickets, listings = excluded.listings, path = coalesce(excluded.path, vs.path), at = now();
  -- same artist, same date, same state: that's our building under Vivid's name for it
  insert into private.vivid_map (owner_id, k, vid, ok, at) select distinct on (z.k, (e->>'vid')::bigint) o, z.k, (e->>'vid')::bigint, true, timestamptz '2020-01-01' from jsonb_array_elements(p_rows) e join private.vv_need(o) z on z.d::text = left(e->>'at', 10) and lower(z.state) = lower(e->>'state') and length(z.a) >= 4 and (' ' || private.norm(e->>'name') || ' ') like ('% ' || z.a || ' %')
    where e->>'vid' ~ '^\d{1,12}$' on conflict (owner_id, k, vid) do update set ok = true;
  insert into public.market_pulse values (o, now()) on conflict (owner_id) do update set at = now();
end $$;
-- Vivid said no: wait 3 hours; if it says no again within a day, wait 24
create function private.vv_said_no(o uuid, p_error text, p_pause boolean) returns void language sql security definer set search_path = '' as $$
  update private.vivid_state set error = left(p_error, 200), last_no = case when p_pause then now() else last_no end, paused_until = case when p_pause then now() + case when last_no > now() - interval '24 hours' then interval '24 hours' else interval '3 hours' end else paused_until end where owner_id = o $$;
revoke all on function public.vv_rows_with_key(text, jsonb, jsonb, text, text, boolean) from public;
grant execute on function public.vv_rows_with_key(text, jsonb, jsonb, text, text, boolean) to anon, authenticated;

do $do$ declare d text; a text; begin
  d := pg_get_functiondef((select oid from pg_proc where proname = 'vv_take_with_key'));
  a := '  for r in with live as (';
  if position(a in d) = 0 or position('select exists (select 1 from private.vivid_asks' in d) = 0 then raise exception 'take changed'; end if;
  d := replace(d, a, '  -- an artist page fills in a whole tour, so those go first
  if not ask then v := private.vv_next_artist(o);
    if v is not null then
      insert into private.vivid_artist_tries (owner_id, pid) values (o, v) on conflict (owner_id, pid) do update set at = now();
      update private.vivid_state set taken_at = now() where owner_id = o; return jsonb_build_object(''kind'', ''artist'', ''vid'', v);
    end if;
  end if;
' || a);
  -- artist names come from Vivid''s public site map, one file a minute, once every 60 days
  d := replace(d, '  select exists (select 1 from private.vivid_asks', '  if s.taken_at < now() - interval ''55 seconds'' then
    select x.f into d_f from unnest(array[''concerts'',''concerts1'',''concerts2'',''concerts3'',''concerts4'',''theater'']) with ordinality x(f, i) where not exists (select 1 from private.vivid_files q where q.f = x.f and q.at > now() - interval ''60 days'') order by i limit 1;
    if d_f is not null then update private.vivid_state set taken_at = now() where owner_id = o; return jsonb_build_object(''kind'', ''names'', ''f'', d_f); end if;
  end if;
  select exists (select 1 from private.vivid_asks');
  d := replace(d, 'v bigint; ask boolean;', 'v bigint; d_f text; ask boolean;');
  execute d;
  d := pg_get_functiondef((select oid from pg_proc where proname = 'vv_save_with_key'));
  a := 'update private.vivid_state set error = left(p_error, 200), paused_until = case when p_pause then now() + interval ''24 hours'' else paused_until end where owner_id = o;';
  if position(a in d) = 0 then raise exception 'save changed'; end if;
  execute replace(d, a, 'if p_error is not null then perform private.vv_said_no(o, p_error, p_pause); end if;');
end $do$;
-- five hours have passed since the one "slow down", and it now asks far less often
update private.vivid_state set last_no = paused_until - interval '24 hours', paused_until = null, error = null;
-- an artist that got a "no" goes back to the front of the line
create or replace function private.vv_said_no(o uuid, p_error text, p_pause boolean) returns void language sql security definer set search_path = '' as $$
  update private.vivid_artist_tries set at = timestamptz '2020-01-01' where owner_id = o and at > now() - interval '3 minutes';
  update private.vivid_state set error = left(p_error, 200), last_no = case when p_pause then now() else last_no end, paused_until = case when p_pause then now() + case when last_no > now() - interval '24 hours' then interval '24 hours' else interval '3 hours' end else paused_until end where owner_id = o $$;
-- vivid_files_never_block (2026-12-29): vv_rows_with_key gets a 60s limit, and a name file that fails is retried 6 hours later instead of holding up prices.
alter function public.vv_rows_with_key(text, jsonb, jsonb, text, text, boolean) set statement_timeout to '60s';
