-- Vivid Seats get-in (lowest ticket) for each show at the venues in the Ticketmaster deals list.
-- Vivid sometimes sends a base price above the all-in one; those are ignored.
-- base = price before Vivid's fees (what the "VividSeats Base Price" extension shows and what every verdict uses); aip = all-in.
create table private.vivid_venues (id bigint primary key, n text not null);
create index vivid_venues_n on private.vivid_venues (n);
create table private.vivid_map (owner_id uuid not null references auth.users on delete cascade, k text not null, vid bigint not null, ok boolean, at timestamptz not null default now(), primary key (owner_id, k, vid));
create table private.vivid_state (owner_id uuid primary key references auth.users on delete cascade, venues_at timestamptz, taken_at timestamptz, paused_until timestamptz, error text);
create table private.vivid_asks (owner_id uuid not null references auth.users on delete cascade, k text not null, at timestamptz not null default now(), primary key (owner_id, k));
create table public.vivid_shows (
  owner_id uuid not null references auth.users on delete cascade, id bigint not null, vid bigint not null, d date not null, t text, name text, venue text, city text, state text, nk text not null, ck text not null default '',
  base numeric, aip numeric, med numeric, tickets integer, listings integer, path text, at timestamptz not null default now(), primary key (owner_id, id));
create index vivid_shows_d on public.vivid_shows (owner_id, d);
alter table public.vivid_shows enable row level security;
create policy "own rows" on public.vivid_shows for select to authenticated using (owner_id = (select auth.uid()));
revoke all on public.vivid_shows from anon; revoke insert, update, delete on public.vivid_shows from authenticated;

create function private.vv_norm(t text) returns text language sql immutable set search_path = '' as $$
  select btrim(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(private.norm(regexp_replace(coalesce(t, ''), '\s*\(.*$', '')), '\mtheatre\M', 'theater', 'g'), '\mcentre\M', 'center', 'g'), '\msaint\M', 'st', 'g'), '\m(and|the)\M', ' ', 'g'), '\mbrewing co\M', 'brewing company', 'g'), '\s+', ' ', 'g')) $$;
create function private.vv_key(v text, c text, s text) returns text language sql immutable set search_path = '' as $$ select private.vv_norm(v) || '|' || private.norm(c) || '|' || lower(coalesce(s, '')) $$;

-- possible Vivid venues for one of ours, best first. The city and state are checked against Vivid's answer before any is used.
create function private.vv_candidates(o uuid, p_k text) returns table (vid bigint, tier int) language sql stable security definer set search_path = '' as $$
  with me as (select split_part(p_k, '|', 1) n, split_part(p_k, '|', 2) c, split_part(p_k, '|', 3) s),
  names as (select n from me union select m[1] from me, regexp_matches(n, '^(.+?) at (.+)$') m union select m[2] from me, regexp_matches(n, '^(.+?) at (.+)$') m
    union select distinct regexp_replace(private.vv_norm(s.vk), ' complex$', '') from public.tm_deals d join public.market_shows s on s.owner_id = o and s.tm_id = d.id where d.owner_id = o and private.vv_key(d.venue, d.city, d.state) = p_k),
  v as (select x.n, me.c, me.s, x.n = me.n own from names x, me where length(x.n) >= 4)
  select id, min(tier) from (
    select y.id, case when v.own then 1 else 2 end tier from v join private.vivid_venues y on y.n in (v.n || ' ' || v.s, v.n || v.s, v.n || ' ' || v.c, v.n || ' ' || v.c || ' ' || v.s, v.n)
    union all select y.id, 2 from v join private.vivid_venues y on length(v.n) >= 8 and y.n like '% at ' || v.n
    union all select y.id, 3 from v join private.vivid_venues y on (length(y.n) >= 9 and position(' ' in y.n) > 0 and (' ' || v.n || ' ') like '% ' || y.n || ' %') or (length(v.n) >= 7 and y.n like v.n || ' %')) z
  group by id order by min(tier), id limit 6 $$;

create function public.vv_take_with_key(p_key text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare o uuid := private.owner_for_key(p_key); s private.vivid_state; r record; v bigint; ask boolean; n int := 0; v_h int := extract(hour from now() at time zone 'America/New_York');
begin
  if o is null then return null; end if;
  perform pg_advisory_xact_lock(778122);
  insert into private.vivid_state (owner_id) values (o) on conflict do nothing;
  select * into s from private.vivid_state where owner_id = o;
  if s.paused_until > now() then return null; end if;
  if s.venues_at is null or s.venues_at < now() - interval '30 days' then
    if s.taken_at > now() - interval '30 minutes' then return null; end if;
    update private.vivid_state set taken_at = now() where owner_id = o; return jsonb_build_object('kind', 'venues'); end if;
  select exists (select 1 from private.vivid_asks where owner_id = o) into ask;
  if s.taken_at > (now() - case when ask then interval '15 seconds' else interval '110 seconds' end) or (not ask and v_h < 8) then return null; end if;
  -- the venues in the deals list: ones you asked for, then plays and watches, then shows you or PLT have sold, then the rest. Each about once a day.
  for r in with live as (select private.vv_key(d.venue, d.city, d.state) k, max(case when m.mark in ('play','watch') then 9 when h.my_n > 0 then 6 when h.plt_n > 0 then 4 else 1 end) w, count(distinct d.artists[1]) c
        from public.tm_deals d left join public.artist_hist_cache h on h.k = public.artist_norm(d.artists[1]) left join public.tm_marks m on m.owner_id = o and m.k = lower(coalesce(d.artists[1], d.name)) || '|' || lower(coalesce(d.venue, ''))
        where d.owner_id = o and d.gone_at is null and d.starts_at > now() and d.venue is not null and m.mark is distinct from 'pass' group by 1)
    select l.k, a.at asked, max(vm.at) last, bool_or(vm.ok) ok from live l left join private.vivid_asks a on a.owner_id = o and a.k = l.k left join private.vivid_map vm on vm.owner_id = o and vm.k = l.k
      group by l.k, l.w, l.c, a.at having a.at is not null or max(vm.at) is null or bool_or(vm.ok) is not true or min(vm.at) filter (where vm.ok) < now() - interval '22 hours' order by a.at nulls last, (max(vm.at) is null) desc, l.w desc, l.c desc, l.k
  loop
    v := null; n := n + 1; exit when n > 60;
    select vm.vid into v from private.vivid_map vm where vm.owner_id = o and vm.k = r.k and vm.ok and vm.at < case when r.asked is not null then r.asked else now() - interval '22 hours' end order by vm.at limit 1;
    if v is null then select c.vid into v from private.vv_candidates(o, r.k) c where not exists (select 1 from private.vivid_map vm where vm.owner_id = o and vm.k = r.k and vm.vid = c.vid) and (c.tier < 3 or r.ok is not true) order by c.tier, c.vid limit 1; end if;
    if v is not null then update private.vivid_state set taken_at = now() where owner_id = o; return jsonb_build_object('kind', 'venue', 'k', r.k, 'vid', v); end if;
    delete from private.vivid_asks where owner_id = o and k = r.k;
  end loop;
  return null;
end $$;

create function public.vv_save_with_key(p_key text, p_k text, p_vid bigint, p_rows jsonb, p_venues jsonb, p_error text, p_pause boolean) returns void language plpgsql security definer set search_path = '' as $$
declare o uuid := private.owner_for_key(p_key); good boolean;
begin
  if o is null then return; end if;
  if length(coalesce(p_rows::text, '')) + length(coalesce(p_venues::text, '')) > 4000000 then raise exception 'Too large'; end if;
  update private.vivid_state set error = left(p_error, 200), paused_until = case when p_pause then now() + interval '24 hours' else paused_until end where owner_id = o;
  if jsonb_typeof(p_venues) = 'array' and jsonb_array_length(p_venues) > 5000 then
    insert into private.vivid_venues (id, n) select distinct on ((e->>0)::bigint) (e->>0)::bigint, private.vv_norm(e->>1) from jsonb_array_elements(p_venues) e where e->>0 ~ '^\d{1,12}$' and length(e->>1) between 2 and 150 on conflict (id) do update set n = excluded.n;
    update private.vivid_state set venues_at = now(), taken_at = now() - interval '2 minutes' where owner_id = o;
  end if;
  if p_error is not null or p_k is null or p_vid is null or jsonb_typeof(p_rows) is distinct from 'array' then return; end if;
  -- right building? same state, and same city or the same name
  select bool_or(lower(e->>'state') = split_part(p_k, '|', 3) and (private.norm(e->>'city') = split_part(p_k, '|', 2) or private.vv_norm(e->>'venue') like '%' || split_part(p_k, '|', 1) || '%' or split_part(p_k, '|', 1) like '%' || private.vv_norm(e->>'venue') || '%'
    or exists (select 1 from public.tm_deals d where d.owner_id = o and private.vv_key(d.venue, d.city, d.state) = p_k and left(d.local_at, 10) = left(e->>'at', 10) and length(private.norm(d.artists[1])) >= 4 and private.norm(e->>'name') like '%' || private.norm(d.artists[1]) || '%'))) into good from jsonb_array_elements(p_rows) e;
  insert into private.vivid_map as m (owner_id, k, vid, ok) values (o, p_k, p_vid, coalesce(good, false)) on conflict (owner_id, k, vid) do update set ok = case when jsonb_array_length(p_rows) = 0 then m.ok else excluded.ok end, at = now();
  if good then
    insert into public.vivid_shows (owner_id, id, vid, d, t, name, venue, city, state, nk, ck, base, aip, med, tickets, listings, path)
    select distinct on ((e->>'id')::bigint) o, (e->>'id')::bigint, p_vid, left(e->>'at', 10)::date, substr(e->>'at', 12, 5), left(e->>'name', 300), e->>'venue', e->>'city', e->>'state', private.norm(e->>'name'), private.norm(e->>'city'),
      nullif((e->>'base')::numeric, 0), nullif((e->>'aip')::numeric, 0), (e->>'med')::numeric, (e->>'tickets')::int, (e->>'listings')::int, e->>'path' from jsonb_array_elements(p_rows) e where e->>'id' ~ '^\d{1,12}$' and e->>'at' ~ '^\d{4}-\d\d-\d\d'
    on conflict (owner_id, id) do update set vid = excluded.vid, d = excluded.d, t = excluded.t, name = excluded.name, venue = excluded.venue, city = excluded.city, state = excluded.state, nk = excluded.nk, ck = excluded.ck, base = excluded.base, aip = excluded.aip, med = excluded.med, tickets = excluded.tickets, listings = excluded.listings, path = excluded.path, at = now();
    delete from private.vivid_asks a where a.owner_id = o and a.k = p_k and not exists (select 1 from private.vivid_map m where m.owner_id = o and m.k = p_k and m.ok and m.at < a.at);
    insert into public.market_pulse values (o, now()) on conflict (owner_id) do update set at = now();
  end if;
end $$;

create function private.vivid_one(o uuid, p_d date, p_t text, p_n text, p_c text, p_k text) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_strip_nulls(jsonb_build_object('b', case when s.aip is null or s.base <= s.aip then s.base end, 'a', s.aip, 'm', s.med, 'q', s.tickets, 'p', s.path, 'at', s.at))
  from public.vivid_shows s where s.owner_id = o and s.d = p_d and s.at > now() - interval '7 days'
    and case when length(private.norm(p_n)) >= 3 and (' ' || s.nk || ' ') like ('% ' || regexp_replace(private.norm(p_n), '^the ', '') || ' %') then s.ck = private.norm(p_c) or p_c is null or exists (select 1 from private.vivid_map m where m.owner_id = o and m.k = p_k and m.vid = s.vid and m.ok)
      else s.t = p_t and (select count(*) = 1 and bool_and(m.vid = s.vid) from private.vivid_map m where m.owner_id = o and m.k = p_k and m.ok) end
  order by (s.t is not distinct from p_t) desc, s.base nulls last limit 1 $$;

create or replace function public.tm_deals_market() returns jsonb language sql stable security definer set search_path = '' set statement_timeout to '20s' as $$
  select coalesce(jsonb_object_agg(id, jsonb_strip_nulls(jsonb_build_object('at', m->'at', 'iq', (m->'iq') - '{n,v,c,st,id,s30,sold}'::text[], 'tm', (m->'tm') - '{n,v,c,st,id,s30,sold}'::text[], 'vv', vv))) filter (where m is not null or vv is not null), '{}')
  from (select d.id, private.market_one(d.owner_id, d.id, left(d.local_at, 10)::date, d.artists[1], d.city, d.venue) m,
      private.vivid_one(d.owner_id, left(d.local_at, 10)::date, substr(d.local_at, 12, 5), coalesce(d.artists[1], d.name), d.city, private.vv_key(d.venue, d.city, d.state)) vv
    from public.tm_deals d where d.owner_id = auth.uid() and d.gone_at is null and d.starts_at > now() offset 0) z $$;
create or replace function public.market_match(p_items jsonb) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(i->>'k', jsonb_strip_nulls(m || jsonb_build_object('vv', private.vivid_one(auth.uid(), day, null, i->>'n', nullif(i->>'c', ''), '')))) filter (where m is not null), '{}') from (select i, day, private.market_one(auth.uid(), i->>'id', day, i->>'n', i->>'c', i->>'v') m
    from jsonb_array_elements(case when jsonb_typeof(p_items) = 'array' then p_items else '[]' end) with ordinality t(i, ord), lateral (select case when i->>'d' ~ '^\d{4}-\d\d-\d\d' then left(i->>'d', 10)::date end as day) y where ord <= 300) z $$;
-- "Check Vivid now" for one deal
create function public.vivid_ask(p_id text) returns boolean language sql security definer set search_path = '' as $$
  insert into private.vivid_asks (owner_id, k) select owner_id, private.vv_key(venue, city, state) from public.tm_deals where owner_id = auth.uid() and id = p_id on conflict (owner_id, k) do update set at = now() returning true $$;
revoke all on function public.vv_take_with_key(text), public.vv_save_with_key(text, text, bigint, jsonb, jsonb, text, boolean), public.vivid_ask(text) from public, anon, authenticated;
grant execute on function public.vv_take_with_key(text), public.vv_save_with_key(text, text, bigint, jsonb, jsonb, text, boolean) to anon, authenticated;
grant execute on function public.vivid_ask(text) to authenticated;
