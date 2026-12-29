-- Every show any search returns is kept once, with its newest numbers, whichever search found it (artist, venue, city or type).
create table public.market_shows (
  owner_id uuid not null references auth.users on delete cascade, src text not null check (src in ('iq','tm')), sid text not null,
  tm_id text, d date not null, nk text not null, vk text not null default '', ck text not null default '', x jsonb not null, at timestamptz not null, primary key (owner_id, src, sid));
create index market_shows_tm on public.market_shows (owner_id, tm_id);
create index market_shows_d on public.market_shows (owner_id, d);
alter table public.market_shows enable row level security;
create policy "own rows" on public.market_shows for select to authenticated using (owner_id = (select auth.uid()));
revoke all on public.market_shows from anon; revoke insert, update, delete on public.market_shows from authenticated;

-- a tiny row the hub listens to, so open pages don't download every search result
create table public.market_pulse (owner_id uuid primary key references auth.users on delete cascade, at timestamptz not null default now());
alter table public.market_pulse enable row level security;
create policy "own rows" on public.market_pulse for select to authenticated using (owner_id = (select auth.uid()));
revoke all on public.market_pulse from anon; revoke insert, update, delete on public.market_pulse from authenticated;
alter publication supabase_realtime add table public.market_pulse;

create function private.norm(t text) returns text language sql immutable set search_path = '' as $$ select btrim(regexp_replace(replace(lower(coalesce(t, '')), '&', ' and '), '[^[:alnum:]]+', ' ', 'g')) $$;

create function private.market_shows_put(o uuid, p_iq jsonb, p_tm jsonb, p_at timestamptz) returns void language sql security definer set search_path = '' as $$
  insert into public.market_shows as m (owner_id, src, sid, tm_id, d, nk, vk, ck, x, at)
  select distinct on (src, sid) o, src, sid, tm_id, d::date, private.norm(n), private.norm(v), private.norm(c), e, p_at from (
    select 'iq' src, e->>'id' sid, e->>'tm_id' tm_id, left(e->>'date', 10) d, e->>'name' n, e->>'venue' v, e->>'city' c, e from jsonb_array_elements(case when jsonb_typeof(p_iq) = 'array' then p_iq else '[]' end) e where e ? 'date'
    union all select 'tm', e->>'event_id', e->>'tm_event_id', left(e->>'event_date', 10), e->>'name', e->>'venueName', e->>'city', e from jsonb_array_elements(case when jsonb_typeof(p_tm) = 'array' then p_tm else '[]' end) e where e ? 'event_date') z
  where sid is not null and d ~ '^\d{4}-\d\d-\d\d$'
  on conflict (owner_id, src, sid) do update set tm_id = excluded.tm_id, d = excluded.d, nk = excluded.nk, vk = excluded.vk, ck = excluded.ck, x = excluded.x, at = excluded.at where m.at <= excluded.at $$;

create function private.market_checks_after() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'done' and (tg_op = 'INSERT' or old.done_at is distinct from new.done_at) then perform private.market_shows_put(new.owner_id, new.dataiq, new.ticketmetric, new.done_at); end if;
  insert into public.market_pulse values (new.owner_id, now()) on conflict (owner_id) do update set at = now();
  return null; end $$;
create trigger market_checks_after after insert or update on public.market_checks for each row execute function private.market_checks_after();
select private.market_shows_put(owner_id, dataiq, ticketmetric, done_at) from (select * from public.market_checks where status = 'done' order by done_at) z;

-- artist checks as a light list (no results in it)
create or replace function public.market_light(p_since timestamptz default null) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('now', now(), 'rows', coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'q', x.q, 'q_norm', x.q_norm, 'status', x.status, 'created_at', x.created_at, 'done_at', x.done_at) order by x.created_at desc), '[]'))
  from (select distinct on (c.q_norm, c.status = 'done') c.* from public.market_checks c where c.owner_id = auth.uid() and c.kind = 'lookup' and c.q <> '' and c.status in ('done','queued','running','failed') and c.created_at > now() - interval '7 days'
    and (p_since is null or greatest(c.created_at, c.started_at, c.done_at) > p_since - interval '5 seconds') order by c.q_norm, c.status = 'done', c.created_at desc) x $$;

-- the saved numbers for particular shows: [{k, id, d, n, c, v}] -> {k: {iq, tm, at}}
create function private.market_one(o uuid, p_id text, p_d date, p_n text, p_c text, p_v text) returns jsonb language sql stable security definer set search_path = '' as $$
  with hit as (select distinct on (s.src) s.src, s.x, s.at from public.market_shows s
    where s.owner_id = o and s.at > now() - interval '14 days' and s.nk not like 'parking%' and (s.tm_id = p_id or (s.d = p_d and length(private.norm(p_n)) >= 3 and (' ' || s.nk || ' ') like ('% ' || private.norm(p_n) || ' %')
      and (coalesce(p_c, '') = '' or s.ck = private.norm(p_c) or (length(private.norm(p_v)) > 5 and s.vk <> '' and (s.vk like '%' || private.norm(p_v) || '%' or private.norm(p_v) like '%' || s.vk || '%')))))
    order by s.src, (s.tm_id is not distinct from p_id) desc, s.at desc)
  select jsonb_strip_nulls(jsonb_build_object('at', max(at), 'iq', (select private.market_short(jsonb_build_array(x), 'iq', null)->0 from hit where src = 'iq'), 'tm', (select private.market_short(jsonb_build_array(x), 'tm', null)->0 from hit where src = 'tm'))) from hit having count(*) > 0 $$;
create function public.market_match(p_items jsonb) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(i->>'k', m) filter (where m is not null), '{}') from (select i, private.market_one(auth.uid(), i->>'id', case when i->>'d' ~ '^\d{4}-\d\d-\d\d' then left(i->>'d', 10)::date end, i->>'n', i->>'c', i->>'v') m
    from jsonb_array_elements(case when jsonb_typeof(p_items) = 'array' then p_items else '[]' end) with ordinality t(i, ord) where ord <= 300) z $$;
create function public.tm_deals_market() returns jsonb language sql stable security definer set search_path = '' set statement_timeout to '20s' as $$
  select coalesce(jsonb_object_agg(id, jsonb_strip_nulls(jsonb_build_object('at', m->'at', 'iq', (m->'iq') - '{n,v,c,st,id,s30,sold}'::text[], 'tm', (m->'tm') - '{n,v,c,st,id,s30,sold}'::text[]))) filter (where m is not null), '{}')
  from (select d.id, private.market_one(d.owner_id, d.id, left(d.local_at, 10)::date, d.artists[1], d.city, d.venue) m from public.tm_deals d where d.owner_id = auth.uid() and d.gone_at is null and d.starts_at > now() offset 0) z $$;
-- search what's already saved: costs nothing
create function public.market_saved(p_q text, p_venue text) returns jsonb language sql stable security definer set search_path = '' as $$
  with h as (select * from public.market_shows s where s.owner_id = auth.uid() and s.d >= current_date and length(private.norm(p_q) || private.norm(p_venue)) >= 3
    and s.nk like '%' || private.norm(p_q) || '%' and (private.norm(p_venue) = '' or s.vk like '%' || private.norm(p_venue) || '%' or s.ck like '%' || private.norm(p_venue) || '%') order by s.d limit 600)
  select jsonb_build_object('n', count(*), 'at', max(at), 'oldest', min(at), 'dataiq', coalesce(jsonb_agg(x) filter (where src = 'iq'), '[]'), 'ticketmetric', coalesce(jsonb_agg(x) filter (where src = 'tm'), '[]')) from h $$;
revoke all on function public.market_match(jsonb), public.tm_deals_market(), public.market_saved(text, text) from public, anon;
grant execute on function public.market_match(jsonb), public.tm_deals_market(), public.market_saved(text, text) to authenticated;

-- "Egyptian Room at Old National Centre" -> "Old National Centre"; "Fillmore Auditorium (Denver)" -> "Fillmore Auditorium"
create function private.venue_term(v text) returns text language sql immutable set search_path = '' as $$
  select btrim(regexp_replace(regexp_replace(regexp_replace(coalesce(v, ''), '\s*\(.*$', ''), '^.*\s+(at|@)\s+', '', 'i'), '^the\s+', '', 'i')) $$;

-- The next automatic search: whichever venue or artist fills in the most Ticketmaster deals we have no numbers for.
-- Shows you or PLT have sold count most. Every sixth one is a city, for what's selling best there.
create function private.next_market_search(o uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  with tried as materialized (select lower(q) q, lower(coalesce(params->>'venue', '')) v, reason, created_at from public.market_checks where owner_id = o and kind = 'lookup' and status <> 'expired' and created_at > now() - interval '3 days'),
  city as (select c from unnest(array['New York','Los Angeles','Chicago','Las Vegas','Nashville','Boston','Philadelphia','Atlanta','Dallas','Houston','Denver','Seattle','San Francisco','Toronto','Washington','Miami','Phoenix','San Diego','Minneapolis','Detroit','Austin','Brooklyn','Tampa','Orlando','Charlotte','Portland','St. Louis','Cleveland','Kansas City','Indianapolis','Columbus','Pittsburgh','Milwaukee','New Orleans','Salt Lake City','Raleigh','San Antonio','Sacramento','Cincinnati','Vancouver','Montreal','Baltimore']) with ordinality u(c, n)
    where not exists (select 1 from tried where v = lower(c)) order by n limit 1),
  due as (select count(*) % 6 = 5 y from tried where reason = 'auto' and created_at >= private.ny_day()),
  need as materialized (select d.id, private.venue_term(d.venue) v, btrim(regexp_replace(regexp_replace(d.artists[1], '\s*\(.*$', ''), '^the\s+', '', 'i')) a,
      case when h.my_n > 0 then 6 when h.plt_n > 0 then 4 when sp.listeners >= 750000 then 3 when '2for1' = any(d.offers) and d.hi >= 60 then 2 else 1 end w
    from public.tm_deals d left join public.artist_hist_cache h on h.k = public.artist_norm(d.artists[1]) left join public.spotify_artists sp on lower(sp.name) = lower(d.artists[1]) and d.major = 'Music'
    where d.owner_id = o and d.gone_at is null and d.starts_at > now() + interval '1 day' and d.artists[1] is not null
      and not exists (select 1 from public.market_shows s where s.owner_id = o and s.tm_id = d.id and s.at > now() - interval '3 days')
      and not exists (select 1 from public.tm_marks m where m.owner_id = o and m.mark = 'pass' and m.k = lower(d.artists[1]) || '|' || lower(coalesce(d.venue, '')))),
  per as (select v, a, max(w) w from need group by 1, 2), -- a long run at one venue counts once
  cand as (select '' q, v, sum(w) s from per where length(v) between 5 and 80 and not exists (select 1 from tried t where t.v = lower(per.v)) group by v
    union all select a, '', sum(w) * 0.9 from per where w >= 3 and length(a) between 3 and 80 and not exists (select 1 from tried t where t.q = lower(per.a) and t.v = '') group by a)
  select coalesce((select jsonb_build_object('q', '', 'venue', c) from city, due where due.y), (select jsonb_build_object('q', q, 'venue', nullif(v, '')) from cand order by s desc, q, v limit 1), (select jsonb_build_object('q', '', 'venue', c) from city)) $$;

-- By type of ticket: these run inside your signed-in DataPLT tab, so only while you've been using it in the last half hour. Once a day each.
create function private.next_type_search(o uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('kind', kind, 'q', q, 'params', p) from (values
    (1, 'dataiq', 'Comedy', '{"categories":["Theater__Comedy"],"sort":"sales_qty_3_day"}'::jsonb), (2, 'dataiq', 'Country', '{"categories":["Concert__Country And Folk"],"sort":"sales_qty_3_day"}'),
    (3, 'dataiq', 'Rap and R&B', '{"categories":["Concert__Rap/Hip Hop","Concert__R&B"],"sort":"sales_qty_3_day"}'), (4, 'dataiq', 'Rock and Alternative', '{"categories":["Concert__Rock","Concert__Alternative","Concert__Hard Rock"],"sort":"sales_qty_3_day"}'),
    (5, 'dataiq', 'Pop and K-Pop', '{"categories":["Concert__Pop","Concert__K-Pop"],"sort":"sales_qty_3_day"}'), (6, 'dataiq', 'Latin', '{"categories":["Concert__Latin Music"],"sort":"sales_qty_3_day"}'),
    (7, 'ticketmetric', 'Festivals', '{"categories":["Festival"],"sort":"combined_sold_24h_total_sold"}'), (8, 'ticketmetric', 'Sports', '{"categories":["Sports"],"sort":"combined_sold_24h_total_sold"}'), (9, 'ticketmetric', 'Theater', '{"categories":["Theater"],"sort":"combined_sold_24h_total_sold"}')) t(n, kind, q, p)
  where exists (select 1 from public.market_checks c where c.owner_id = o and c.kind <> 'lookup' and c.status = 'done' and c.done_at > now() - interval '30 minutes')
    and not exists (select 1 from public.market_checks c where c.owner_id = o and c.kind = t.kind and c.q = t.q and c.created_at >= private.ny_day()) order by n limit 1 $$;

do $do$ declare d text; a text; b text; i int; j int; begin
  d := pg_get_functiondef((select oid from pg_proc where proname = 'market_take_with_key'));
  a := '  -- otherwise, when nothing is waiting: the next Ticketmaster deal (8 AM to midnight)'; b := '  -- once a day: the market';
  i := position(a in d); j := position(b in d); if i = 0 or j < i then raise exception 'take changed'; end if;
  d := left(d, i - 1) || '  -- otherwise, when nothing is waiting: the search that fills in the most (8 AM to midnight, one every 4 minutes so yours never wait long)
  if a is null and v_h >= 8 and not exists (select 1 from public.market_checks where owner_id = o and reason <> ''seen'' and (status in (''queued'',''running'') or started_at > now() - make_interval(secs => s.gap_seconds) or (reason = ''auto'' and started_at > now() - interval ''225 seconds''))) then
    nx := private.next_type_search(o);
    if nx is not null and coalesce(s.dp_paused_until, ''-infinity'') < now() then perform private.market_enqueue2(o, nx->>''kind'', nx->>''q'', nx->''params'', ''auto'');
    else nx := private.next_market_search(o);
      if nx is not null then perform private.market_enqueue2(o, ''lookup'', nx->>''q'', jsonb_build_object(''venue'', nx->''venue''), ''auto''); end if;
    end if;
  end if;
' || substr(d, j);
  d := replace(d, 'a text; r public.market_checks', 'a text; nx jsonb; r public.market_checks'); execute d;
  d := pg_get_functiondef((select oid from pg_proc where proname = 'market_enqueue2'));
  if position('else 1 end) then return' in d) = 0 then raise exception 'enqueue changed'; end if;
  execute replace(d, 'else 1 end) then return', 'else 10 end) then return');
end $do$;

-- automatic answers a week old: the shows and their numbers already live in market_shows
create or replace function private.market_compact() returns integer language plpgsql security definer set search_path = '' as $$
declare n int; begin
  update public.market_checks set dataiq = '[]', ticketmetric = '[]', extra = null where reason = 'auto' and kind = 'lookup' and status = 'done' and done_at < now() - interval '7 days' and (dataiq <> '[]' or ticketmetric <> '[]');
  get diagnostics n = row_count; return n; end $$;
