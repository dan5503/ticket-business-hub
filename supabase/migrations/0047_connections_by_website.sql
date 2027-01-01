-- Connections, one line per website the hub takes data from. g: login (you sign in), open (no sign-in), hub (behind the scenes).
create or replace function public.connections() returns jsonb language plpgsql stable security definer set search_path = '' set statement_timeout to '10s' as $$
declare u uuid := auth.uid(); e public.ext_state; sh public.inventory_sources; ms public.market_settings; out jsonb := '[]'; t timestamptz; t2 timestamptz; er text; st text; h int := extract(hour from now() at time zone 'America/New_York'); pc boolean; v record; b bigint; k text; d date;
  claude constant text := 'https://claude.ai/customize/connectors';
begin
  if u is null then return out; end if;
  select * into e from public.ext_state where owner_id = u; select * into sh from public.inventory_sources where owner_id = u; select * into ms from public.market_settings where owner_id = u;
  pc := coalesce(e.at > now() - interval '20 minutes', false);

  select max(created_at) into t from public.sync_runs where owner_id = u and kind = 'lionchecker';
  st := case when pc and e.state->'lc'->>'ok' = 'false' then 'down' when t > now() - interval '75 minutes' then 'up' else 'down' end;
  out := out || jsonb_build_object('g','login','k','lion','n','Lion Checker','site','lionchecker.primelioninc.com','pc',true,'s',st,'at',t,'does','Live drops, and StubHub, SeatGeek and sales numbers for an artist.','fix','Sign in with Google. Drops start again by themselves.','href','https://lionchecker.primelioninc.com/feed');

  select max(x) filter (where good), max(x) filter (where not good) into t, t2 from (
    select done_at x, status = 'done' good from public.dp_pulls where owner_id = u and done_at is not null
    union all select done_at, status = 'done' from public.market_checks where owner_id = u and reason <> 'seen' and kind <> 'lookup' and status in ('done','failed') and done_at > now() - interval '14 days'
    union all select to_timestamp((e.state->'dp'->>'at')::numeric / 1000), (e.state->'dp'->>'ok')::boolean where e.state->'dp'->>'at' is not null) z;
  st := case when ms.dp_paused_until > now() then 'paused' when t2 > t and t > now() - interval '24 hours' then 'paused' when t2 > t or t is null then 'down' when t > now() - interval '24 hours' then 'up' else 'down' end;
  out := out || jsonb_strip_nulls(jsonb_build_object('g','login','k','dataiq','n','DataIQ and TicketMetric','site','dataiq.primelioninc.com','pc',true,'s',st,'at',t,'until',case when ms.dp_paused_until > now() then ms.dp_paused_until end,'lab',case when st = 'paused' and ms.dp_paused_until is null or ms.dp_paused_until <= now() and st = 'paused' then 'Signed out' end,
    'does','Market sales, Shows On Sale, Presale Sheet and Presale Calls.','fix',case when ms.dp_paused_until > now() then 'The site asked for a break, so the hub is leaving it alone.' else 'It signs itself out when nobody uses it. Open it in Chrome and sign in if it asks.' end,'href','https://dataiq.primelioninc.com/'));

  foreach k in array array['mine','plt'] loop
    t := to_timestamp((e.state->'ok'->>k)::numeric / 1000); select max(created_at) into t2 from public.sync_runs where owner_id = u and kind = case when k = 'mine' then 'sales' else 'plt' end;
    st := case when pc and e.state->'state'->>k = 'live' and t > now() - interval '30 minutes' then 'up' else 'down' end;
    out := out || jsonb_build_object('g','login','k',k,'n',case when k = 'mine' then 'Discord: your sales' else 'Discord: PLT sales' end,'site','discord.com','pc',true,'s',st,'at',t,'last',t2,'does',case when k = 'mine' then 'Your sales, profit and sale alerts.' else 'Company sales, kept apart from yours.' end,
      'fix',case when k = 'mine' then 'Open #danielbehnam-sales in Chrome and switch Live on in the ALLPWST panel.' else 'Open #plt-sales in Chrome and switch Live on in the ALLPWST panel.' end,'href',case when e.state->'url'->>k ~ '^https://discord\.com/channels/[0-9]+/[0-9]+$' then e.state->'url'->>k else 'https://discord.com/channels/@me' end);
  end loop;

  out := out || jsonb_build_object('g','login','k','sheet','n','Google orders sheet','site','docs.google.com','pc',true,'s',case when sh.last_error is null and sh.last_checked_at > now() - interval '3 hours' then 'up' else 'down' end,'at',sh.last_checked_at,'last',sh.last_synced_at,'does','Your inventory and costs.','fix',coalesce(sh.last_error || ' ', '') || 'Open the sheet in Chrome, signed in to the Google account that can see it.','href',sh.sheet_url);

  select last_run into t from public.email_scan_state where key = 'inbox';
  out := out || jsonb_build_object('g','login','k','inbox','n','Gmail, your work inbox','site','read by Claude','s',case when t > now() - interval '17 hours' then 'up' else 'down' end,'at',t,'does','Presales, codes, email deals and the check of orders against your sheet. About 9 AM and 5 PM.','fix','Reconnect Gmail in Claude, or tell Claude it stopped.','href',claude);
  select greatest((select max(seats_at) from public.seat_checks where owner_id = u), (select max(checked_at) from public.deal_checks where owner_id = u and not by_user)) into t; select last_run, note into v from public.email_scan_state where key = 'seats';
  out := out || jsonb_build_object('g','login','k','phantom','n','Phantom','site','read by Claude','s',case when v.last_run > now() - interval '26 hours' and coalesce(v.note, '') !~* 'phantom.{0,40}(error|fail|unauthor|not connected|sign)' then 'up' else 'down' end,'at',greatest(t, case when v.note is null then null else v.last_run end),'does','Seat counts for Verified seats and email deals. About 7:35 AM.','fix','Reconnect Phantom in Claude, or tell Claude it stopped.','href',claude);
  select max(updated_at) into t from public.portal_docs where owner_id = u;
  out := out || jsonb_build_object('g','login','k','portal','n','Pricing portal','site','pricingprimelion.com','s','manual','at',t,'does','A backup copy of company inventory and sales reports. Saves only when you open it, so there is nothing to keep connected.','fix','','href','https://pricingprimelion.com/orders');

  select at, error, error_at into v from public.tm_deals_state where owner_id = u;
  out := out || jsonb_build_object('g','open','k','tmdeals','n','Ticketmaster deals page','site','ticketmaster.com','pc',true,'s',case when v.at > now() - interval '10 hours' then 'up' else 'down' end,'at',v.at,'does','Live on Ticketmaster, under Deals. Read every 4 hours.','fix',coalesce('Last try: ' || v.error || '. ', '') || 'It tries again by itself. Opening the page in Chrome can help.','href','https://www.ticketmaster.com/ticketdeals');
  select s.paused_until, s.error into v from private.vivid_state s where s.owner_id = u; select max(at) into t from public.vivid_shows where owner_id = u;
  out := out || jsonb_strip_nulls(jsonb_build_object('g','open','k','vivid','n','Vivid Seats','site','vividseats.com','pc',true,'s',case when v.paused_until > now() then 'paused' when t > now() - interval '24 hours' then 'up' else 'down' end,'at',t,'until',case when v.paused_until > now() then v.paused_until end,'does','Vivid get-in before fees.','fix','Vivid asked for a break, so the hub waits a day. Nothing to reconnect. Prices still save when you open a show there yourself.','href','https://www.vividseats.com/'));
  for k, d in select x.k, x.d from (values ('kworb', least((select max(day) from public.spotify_history), (select min(m) from (select max(day) m from public.chart_entries where chart in ('apple_us','itunes_us','shazam_us','spotify_us','youtube_us') group by chart) q))),
      ('billboard', (select min(m) from (select max(day) m from public.chart_entries where chart like 'billboard%' group by chart) q)), ('tokchart', (select max(day) from public.chart_entries where chart = 'tiktok_us'))) x(k, d) loop
    out := out || jsonb_build_object('g','open','k',k,'n',case k when 'kworb' then 'Kworb' when 'billboard' then 'Billboard' else 'TokChart' end,'site',case k when 'kworb' then 'kworb.net' when 'billboard' then 'billboard.com' else 'tokchart.com' end,'s',case when d >= current_date - 1 then 'up' else 'down' end,'day',d,
      'does',case k when 'kworb' then 'Spotify listeners, and the Spotify, Apple Music, YouTube, Shazam and iTunes charts.' when 'billboard' then 'Hot 100 and Artist 100.' else 'TikTok trending songs.' end || ' Once a day.','fix','No sign-in needed. It usually fixes itself the next day.','href',case k when 'kworb' then 'https://kworb.net/spotify/listeners.html' when 'billboard' then 'https://www.billboard.com/charts/hot-100/' else 'https://tokchart.com/tiktok-trending-songs/united-states' end);
  end loop;

  out := out || jsonb_build_object('g','hub','k','chrome','n','Chrome on your computer','s', case when pc then 'up' else 'down' end,'at',e.at,'does','Runs the extension that reads Lion Checker, DataIQ, Discord, your sheet, Ticketmaster and Vivid.','fix','Open Chrome on your computer and keep it awake.');
  select max(done_at) filter (where status = 'done') into t from public.market_checks where owner_id = u and reason <> 'seen' and created_at > now() - interval '14 days';
  select error into er from public.market_checks where owner_id = u and reason <> 'seen' and status = 'failed' and done_at > coalesce(t, '-infinity') order by done_at desc limit 1;
  st := case when ms.paused_until > now() then 'paused' when t > now() - interval '60 minutes' then 'up' when h < 9 then 'wait' else 'down' end;
  out := out || jsonb_strip_nulls(jsonb_build_object('g','hub','k','lookups','n','Resale lookups','pc',true,'s',st,'at',t,'until',case when st = 'paused' then ms.paused_until end,'does','One artist or venue about every 4 minutes, through Lion Checker or DataIQ.','fix',coalesce('Last try: ' || er || '. ', '') || 'Reconnect Lion Checker or DataIQ above. Either one is enough.'));
  select last_run, note into v from public.email_scan_state where key = 'seats';
  out := out || jsonb_build_object('g','hub','k','seats','n','Morning seat check','s',case when v.last_run > now() - interval '26 hours' then 'up' else 'down' end,'at',v.last_run,'note',v.note,'does','Checks seat counts about 7:35 AM.','fix','Tell Claude.');
  b := pg_database_size(current_database());
  return out || jsonb_build_object('g','hub','k','storage','n','Hub storage','s',case when b < 430 * 1048576::bigint then 'up' else 'down' end,'mb',round(b / 1048576.0),'of',500,'does','Free plan limit.','fix','Time to clean up again. Tell Claude.');
end $$;
revoke all on function public.connections() from public, anon; grant execute on function public.connections() to authenticated;
do $do$ declare d text := pg_get_functiondef('public.hub_health()'::regprocedure); p text[]; begin
  foreach p slice 1 in array array[[$a$c->>'k' in ('spotify')$a$, $a$c->>'k' in ('kworb','billboard','tokchart')$a$], [$a$else (c->>'n') || ' stopped working' end$a$, $a$when c->>'g' = 'hub' then (c->>'n') || ' stopped working' else (c->>'n') || ' is not connected' end$a$]] loop
    if position(p[1] in d) = 0 then raise exception 'hub_health changed: %', p[1]; end if; d := replace(d, p[1], p[2]);
  end loop;
  -- Phantom and the seat check fail together, so Today names it once
  execute replace(d, $a$continue when c->>'s' <> 'down'$a$, $a$continue when c->>'s' <> 'down' or c->>'k' = 'seats'$a$);
end $do$;
