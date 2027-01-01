-- One place that says whether every outside connection is working. Used by Connections (gear menu) and by Today's "Hub problem" lines.
alter table public.email_scan_state add column if not exists note text;
-- scheduled checks report that they ran, even when there was nothing to save
create or replace function private.task_done(p_key text, p_note text default null) returns text language plpgsql security definer set search_path = '' as $$
begin
  if p_key not in ('seats') then raise exception 'unknown task'; end if;
  insert into public.email_scan_state as s (key, last_run, note) values (p_key, now(), left(p_note, 400)) on conflict (key) do update set last_run = now(), note = excluded.note; return 'ok';
end $$;
revoke all on function private.task_done(text, text) from public, anon, authenticated;

-- s: up, wait (fine, nothing due now), paused (starts again by itself), down
create or replace function public.connections() returns jsonb language plpgsql stable security definer set search_path = '' set statement_timeout to '10s' as $$
declare u uuid := auth.uid(); e public.ext_state; sh public.inventory_sources; ms public.market_settings; out jsonb := '[]'; t timestamptz; t2 timestamptz; er text; st text; h int := extract(hour from now() at time zone 'America/New_York'); pc boolean; v record; b bigint; k text;
begin
  if u is null then return out; end if;
  select * into e from public.ext_state where owner_id = u; select * into sh from public.inventory_sources where owner_id = u; select * into ms from public.market_settings where owner_id = u;
  pc := e.at > now() - interval '20 minutes';
  out := out || jsonb_build_object('k','chrome','n','Chrome on your computer','s', case when pc then 'up' else 'down' end,'at',e.at,'does','Runs the extension. Most of the lines below stop when it is closed or asleep.','fix','Open Chrome on your computer and keep it awake.');

  select max(created_at) into t from public.sync_runs where owner_id = u and kind = 'lionchecker';
  st := case when pc and (e.state->'lc'->>'ok') = 'false' then 'down' when t > now() - interval '75 minutes' then 'up' else 'down' end;
  out := out || jsonb_build_object('k','lion','n','Lion Checker','pc',true,'s',st,'at',t,'does','Live drops, and the first choice for resale lookups.','fix','You were probably signed out. Sign in with Google and it starts again by itself.','href','https://lionchecker.primelioninc.com/feed','btn','Sign in');

  select max(done_at) filter (where status = 'done') into t from public.market_checks where owner_id = u and reason <> 'seen' and created_at > now() - interval '14 days';
  select error into er from public.market_checks where owner_id = u and reason <> 'seen' and status = 'failed' and done_at > coalesce(t, '-infinity') order by done_at desc limit 1;
  st := case when ms.paused_until > now() then 'paused' when t > now() - interval '60 minutes' then 'up' when h < 9 then 'wait' else 'down' end;
  out := out || jsonb_build_object('k','lookups','n','Resale lookups','pc',true,'s',st,'at',t,'until',case when st = 'paused' then ms.paused_until end,'does','StubHub, SeatGeek and sales numbers on Deals, Drops and your watch list.','fix',coalesce('Last try: ' || er || '. ', '') || 'Sign in to Lion Checker or DataIQ. Either one is enough.','href','https://dataiq.primelioninc.com/','btn','Open DataIQ');

  select max(x) filter (where good), max(x) filter (where not good) into t, t2 from (
    select done_at x, status = 'done' good from public.dp_pulls where owner_id = u and done_at is not null
    union all select done_at, status = 'done' from public.market_checks where owner_id = u and reason <> 'seen' and kind <> 'lookup' and status in ('done','failed') and done_at > now() - interval '14 days') z;
  st := case when ms.dp_paused_until > now() then 'paused' when t2 > t and t > now() - interval '24 hours' then 'paused' when t2 > t then 'down' when t > now() - interval '24 hours' then 'up' when h < 9 then 'wait' else 'down' end;
  out := out || jsonb_build_object('k','dataiq','n','DataIQ and TicketMetric site','pc',true,'s',st,'at',t,'until',case when st = 'paused' then ms.dp_paused_until end,'does','Shows On Sale, Presale Sheet, Presale Calls, best sellers, and the backup for resale lookups.','fix','It signs itself out when nobody uses it. Open DataIQ in Chrome for a minute, and sign in if it asks.','href','https://dataiq.primelioninc.com/','btn','Open DataIQ');

  select s.paused_until, s.error into v from private.vivid_state s where s.owner_id = u; select max(at) into t from public.vivid_shows where owner_id = u;
  out := out || jsonb_build_object('k','vivid','n','Vivid prices','pc',true,'s',case when v.paused_until > now() then 'paused' when t > now() - interval '24 hours' then 'up' else 'down' end,'at',t,'until',case when v.paused_until > now() then v.paused_until end,'does','Vivid get-in before fees.','fix','Vivid asked for a break, so the hub waits a day and tries again. Prices still save when you open a show on Vivid yourself.','href','https://www.vividseats.com/','btn','Open Vivid');

  foreach k in array array['mine','plt'] loop
    t := to_timestamp((e.state->'ok'->>k)::numeric / 1000); select max(created_at) into t2 from public.sync_runs where owner_id = u and kind = case when k = 'mine' then 'sales' else 'plt' end;
    st := case when pc and e.state->'state'->>k = 'live' and t > now() - interval '30 minutes' then 'up' else 'down' end;
    out := out || jsonb_build_object('k',k,'n',case when k = 'mine' then 'Your Discord sales' else 'PLT sales' end,'pc',true,'s',st,'at',t,'last',t2,'does',case when k = 'mine' then 'Your sales, profit and sale alerts.' else 'Company sales, kept apart from yours.' end,
      'fix',case when k = 'mine' then 'Open your sales channel in Chrome with the extension on Auto.' else 'Open #plt-sales in Chrome with the extension on Auto.' end,'href','https://discord.com/channels/@me','btn','Open Discord');
  end loop;

  out := out || jsonb_build_object('k','sheet','n','Google orders sheet','pc',true,'s',case when sh.last_error is null and sh.last_checked_at > now() - interval '3 hours' then 'up' else 'down' end,'at',sh.last_checked_at,'last',sh.last_synced_at,'does','Your inventory and costs.','fix',coalesce(sh.last_error || ' ', '') || 'Chrome needs to be signed in to the Google account that can see the sheet.','href',sh.sheet_url,'btn','Open sheet');
  select at, error, error_at into v from public.tm_deals_state where owner_id = u;
  out := out || jsonb_build_object('k','tmdeals','n','Ticketmaster deals list','pc',true,'s',case when v.at > now() - interval '10 hours' then 'up' else 'down' end,'at',v.at,'does','Live on Ticketmaster, under Deals.','fix',coalesce('Last try: ' || v.error || '. ', '') || 'It tries again every 4 hours, or press Refresh now on Deals.','href','#deals','btn','Open Deals');

  select last_run into t from public.email_scan_state where key = 'inbox';
  out := out || jsonb_build_object('k','inbox','n','Inbox scan','s',case when t > now() - interval '17 hours' then 'up' else 'down' end,'at',t,'does','Presales, codes, email deals and the check of orders against your sheet. Runs about 9 AM and 5 PM.','fix','Tell Claude.');
  select last_run, note into v from public.email_scan_state where key = 'seats';
  out := out || jsonb_build_object('k','seats','n','Morning seat check','s',case when v.last_run > now() - interval '26 hours' then 'up' else 'down' end,'at',v.last_run,'note',v.note,'does','Verified seats, and whether email deals are still there. Runs about 7:35 AM.','fix','Tell Claude.');
  select max(day)::timestamptz into t from public.spotify_history;
  out := out || jsonb_build_object('k','spotify','n','Spotify and charts','s',case when t::date >= current_date - 1 then 'up' else 'down' end,'day',t::date,'does','Artist scores and Social & Charts.','fix','It usually fixes itself the next day.');
  b := pg_database_size(current_database());
  return out || jsonb_build_object('k','storage','n','Hub storage','s',case when b < 430 * 1048576::bigint then 'up' else 'down' end,'mb',round(b / 1048576.0),'of',500,'does','Free plan limit.','fix','Time to clean up again. Tell Claude.');
end $$;
revoke all on function public.connections() from public, anon; grant execute on function public.connections() to authenticated;

-- Today: the same answers, daytime only, and just "Chrome" when Chrome is the reason for the rest
create or replace function public.hub_health() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u uuid := auth.uid(); out jsonb := '[]'::jsonb; n int; c jsonb; cs jsonb; pc boolean; h int := extract(hour from now() at time zone 'America/New_York');
begin
  if u is null then return out; end if;
  cs := public.connections(); pc := exists (select 1 from jsonb_array_elements(cs) x where x->>'k' = 'chrome' and x->>'s' = 'up');
  for c in select x from jsonb_array_elements(cs) x loop
    continue when c->>'s' <> 'down' or (not pc and coalesce((c->>'pc')::boolean, false)) or (h < 9 and (c->>'k' = 'chrome' or c ? 'pc')) or (c->>'k' = 'chrome' and (c->>'at')::timestamptz > now() - interval '1 hour');
    out := out || jsonb_build_object('level', case when c->>'k' in ('spotify') then 'info' else 'warn' end, 'title', case when c->>'k' = 'storage' then 'Hub storage is almost full' when c->>'k' = 'chrome' then 'Chrome on your computer is not answering' else (c->>'n') || ' stopped working' end, 'detail', c->>'fix', 'link', '#connections');
  end loop;
  select (select count(*) from public.sales where owner_id = u and created_at > now() - interval '3 days' and coalesce(trim(venue),'') = '')
       + (select count(*) from public.plt_sales where owner_id = u and created_at > now() - interval '3 days' and coalesce(trim(venue),'') = '') into n;
  if n > 0 then out := out || jsonb_build_object('level','warn','title', format('%s new sale%s came in without a venue', n, case when n = 1 then '' else 's' end), 'detail','Discord may have changed its layout. Tell Claude so it can be fixed.','link','#p/sales'); end if;
  select (select count(*) from public.sales where owner_id = u and created_at > now() - interval '1 day' and source = 'extension' and not (raw ? 'desc_lines'))
       + (select count(*) from public.plt_sales where owner_id = u and created_at > now() - interval '1 day' and not (coalesce(raw,'{}') ? 'desc_lines')) into n;
  if n > 0 then out := out || jsonb_build_object('level','warn','title','An older copy of the extension is still sending sales', 'detail', format('%s sale%s in the last day came from an old version. Update the extension on that computer to 1.4 or newer.', n, case when n = 1 then '' else 's' end),'link',null); end if;
  select count(*) into n from public.deal_sources where owner_id = u and status in ('todo','needs_you','failed');
  if n > 0 then out := out || jsonb_build_object('level','info','title', format('%s newsletter & presale sign-up%s to do', n, case when n = 1 then '' else 's' end), 'detail','More sign-ups = more deals and codes in your inbox. Tap to work through the list.','link','#signups'); end if;
  return out;
end $$;
