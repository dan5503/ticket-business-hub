-- Phone and computer notifications (Web Push), and alerts when a deal you're Watching sells above your cost.
create table public.push_subs (endpoint text primary key check (endpoint ~ '^https://(fcm\.googleapis\.com|web\.push\.apple\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.notify\.windows\.com)/' and length(endpoint) < 1000),
  owner_id uuid not null default auth.uid() references auth.users on delete cascade, p256dh text not null check (length(p256dh) < 200), auth text not null check (length(auth) < 100), device text check (length(device) < 100), created_at timestamptz not null default now(), last_ok timestamptz, off_at timestamptz);
alter table public.push_subs enable row level security;
create policy "own rows" on public.push_subs for all to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
revoke all on public.push_subs from anon;
create table public.push_queue (id bigint generated always as identity primary key, owner_id uuid not null references auth.users on delete cascade, title text not null, body text not null default '', go text not null default 'today', tag text, created_at timestamptz not null default now(), sent_at timestamptz, result text);
create index push_queue_unsent on public.push_queue (created_at) where sent_at is null;
alter table public.push_queue enable row level security;
create policy "own rows" on public.push_queue for select to authenticated using (owner_id = (select auth.uid()));
revoke all on public.push_queue from anon; revoke insert, update, delete on public.push_queue from authenticated;
create table private.push_config (one boolean primary key default true check (one), pub text not null, priv text not null);
select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'push_cron_secret', 'lets the database call the push function');

create function private.push_ok(p text) returns boolean language sql stable security definer set search_path = '' as $$ select coalesce(p = (select decrypted_secret from vault.decrypted_secrets where name = 'push_cron_secret'), false) $$;
-- the push function only: hands over what to send, and takes the results. Keys are made by the function itself on its first run.
create function public.push_work(p_secret text, p_pub text default null, p_priv text default null) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not private.push_ok(p_secret) then raise exception 'Not allowed'; end if;
  if p_pub is not null and p_priv is not null then insert into private.push_config (pub, priv) values (p_pub, p_priv) on conflict do nothing; end if;
  return jsonb_build_object('keys', (select jsonb_build_object('pub', pub, 'priv', priv) from private.push_config),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'o', q.owner_id, 'title', q.title, 'body', q.body, 'go', q.go, 'tag', q.tag) order by q.id), '[]') from (select * from public.push_queue where sent_at is null and created_at > now() - interval '3 hours' order by id limit 20) q),
    'subs', (select coalesce(jsonb_agg(jsonb_build_object('o', owner_id, 'endpoint', endpoint, 'p256dh', p256dh, 'auth', auth)), '[]') from public.push_subs where off_at is null));
end $$;
create function public.push_done(p_secret text, p_ids bigint[], p_result text, p_ok text[], p_gone text[]) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.push_ok(p_secret) then raise exception 'Not allowed'; end if;
  update public.push_queue set sent_at = now(), result = left(p_result, 300) where id = any(p_ids);
  update public.push_subs set last_ok = now() where endpoint = any(p_ok);
  update public.push_subs set off_at = now() where endpoint = any(p_gone); -- the phone or browser turned them off
end $$;
revoke all on function public.push_work(text, text, text), public.push_done(text, bigint[], text, text[], text[]) from public, anon, authenticated;
grant execute on function public.push_work(text, text, text), public.push_done(text, bigint[], text, text[], text[]) to service_role;
create function public.push_key() returns text language sql stable security definer set search_path = '' as $$ select pub from private.push_config where auth.uid() is not null $$;
revoke all on function public.push_key() from public, anon; grant execute on function public.push_key() to authenticated;

create function private.push_send() returns void language plpgsql security definer set search_path = '' as $$
begin
  perform net.http_post(url := 'https://jhbhkjomjjbldlofuigt.supabase.co/functions/v1/push', headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'push_cron_secret')), body := '{}'::jsonb, timeout_milliseconds := 30000);
end $$;
create function private.push_after() returns trigger language plpgsql security definer set search_path = '' as $$ begin perform private.push_send(); return null; end $$;
create trigger push_after after insert on public.push_queue for each statement execute function private.push_after();
create function private.push_retry() returns void language plpgsql security definer set search_path = '' as $$ begin if exists (select 1 from public.push_queue where sent_at is null and created_at between now() - interval '3 hours' and now() - interval '1 minute') then perform private.push_send(); end if; end $$;
select cron.schedule('push-retry', '*/5 * * * *', 'select private.push_retry()');
create function public.push_test() returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if (select count(*) from public.push_queue where owner_id = auth.uid() and tag = 'test' and created_at > now() - interval '1 hour') >= 10 then return; end if;
  insert into public.push_queue (owner_id, title, body, go, tag) values (auth.uid(), 'Alerts are on', 'You''ll get one like this when something you''re watching sells above your cost.', 'deals/watching', 'test');
end $$;
revoke all on function public.push_test() from public, anon; grant execute on function public.push_test() to authenticated;

-- ---------- what you're Watching ----------
create function private.watched(o uuid) returns table (tm_id text, artist text, venue text, city text, d date, paid numeric) language sql stable security definer set search_path = '' as $$
  select t.id, t.artists[1], t.venue, t.city, left(t.local_at, 10)::date, m.paid from public.tm_marks m join public.tm_deals t on t.owner_id = o and m.k = lower(coalesce(t.artists[1], t.name)) || '|' || lower(coalesce(t.venue, ''))
    where m.owner_id = o and m.mark = 'watch' and left(t.local_at, 10)::date >= current_date
  union select s.tm_id, split_part(s.x->>'name', ':', 1), s.x->>'venueName', s.x->>'city', s.d, m.paid from public.tm_marks m join public.market_shows s on s.owner_id = o and s.src = 'tm' and s.tm_id = substr(m.k, 4)
    where m.owner_id = o and m.mark = 'watch' and m.k like 'mv|%' and s.d >= current_date $$;
-- what you paid per ticket: your orders sheet, else the checkout price you typed, else the cheapest primary ticket with fees
create function private.watch_cost(o uuid, p_artist text, p_d date, p_paid numeric, p_id text) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce((select jsonb_build_object('c', round(sum(p.total_cost) / sum(p.quantity), 2), 'q', sum(p.quantity)) from public.purchases p where p.owner_id = o and p.event_date = p_d and length(private.norm(p_artist)) >= 3 and position(regexp_replace(private.norm(p_artist), '^the ', '') in private.norm(p.artist)) > 0 having sum(p.quantity) > 0 and sum(p.total_cost) > 0),
    case when p_paid > 0 then jsonb_build_object('c', p_paid) end,
    (select jsonb_build_object('c', (s.x->>'tm_price_min')::numeric, 'est', true) from public.market_shows s where s.owner_id = o and s.src = 'tm' and s.tm_id = p_id and (s.x->>'tm_price_min')::numeric > 0 limit 1)) $$;

create table private.watch_state (owner_id uuid not null references auth.users on delete cascade, tm_id text not null, src text not null, sold numeric not null, amt numeric not null, at timestamptz not null default now(), primary key (owner_id, tm_id, src));
-- after each look-up: did tickets sell since the last one, and for more than you paid?
create function private.watch_check(o uuid) returns void language plpgsql security definer set search_path = '' as $$
declare w record; s record; p record; c jsonb; best_q numeric; best_a numeric; v_src text;
begin
  for w in select distinct on (tm_id) * from private.watched(o) loop
    best_q := 0; best_a := null;
    for s in select src, coalesce(x->>'combined_sold_all_time_total_sold', x->>'sales_total_qty')::numeric sold, coalesce(x->>'combined_sold_all_time_total_amount', x->>'sales_total_sales')::numeric amt, at from public.market_shows where owner_id = o and tm_id = w.tm_id loop
      continue when s.sold is null or s.amt is null;
      select * into p from private.watch_state where owner_id = o and tm_id = w.tm_id and src = s.src;
      if found and s.sold > p.sold and s.amt > p.amt and s.sold - p.sold > best_q then best_q := s.sold - p.sold; best_a := (s.amt - p.amt) / (s.sold - p.sold); v_src := s.src; end if;
      insert into private.watch_state values (o, w.tm_id, s.src, s.sold, s.amt, now()) on conflict (owner_id, tm_id, src) do update set sold = excluded.sold, amt = excluded.amt, at = now();
    end loop;
    if best_q > 0 then
      c := private.watch_cost(o, w.artist, w.d, w.paid, w.tm_id);
      if c is not null and best_a > (c->>'c')::numeric then
        insert into public.push_queue (owner_id, title, body, go, tag) values (o, w.artist || ': ' || best_q || ' sold on resale', 'About $' || round(best_a) || ' each. ' || case when c ? 'est' then 'Primary is' else 'You paid' end || ' $' || round((c->>'c')::numeric) || ', so +' || round(100 * (best_a / (c->>'c')::numeric - 1)) || '%. ' || coalesce(w.venue, w.city, '') || ', ' || to_char(w.d, 'Mon FMDD'), 'deals/watching', 'w-' || w.tm_id);
      end if;
    end if;
  end loop;
end $$;

create or replace function private.market_checks_after() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'done' and (tg_op = 'INSERT' or old.done_at is distinct from new.done_at) then
    perform private.market_shows_put(new.owner_id, new.dataiq, new.ticketmetric, new.done_at);
    begin perform private.watch_check(new.owner_id); exception when others then raise warning 'watch_check: %', sqlerrm; end;
  end if;
  insert into public.market_pulse values (new.owner_id, now()) on conflict (owner_id) do update set at = now();
  return null; end $$;

-- your own tickets: a profitable sale of something you're watching
create function private.sale_push() returns trigger language plpgsql security definer set search_path = '' as $$
declare w record;
begin
  if new.profit > 0 and coalesce(new.sold_at, now()) > now() - interval '12 hours' then
    begin
      select * into w from private.watched(new.owner_id) x where length(private.norm(x.artist)) >= 3 and position(regexp_replace(private.norm(x.artist), '^the ', '') in private.norm(new.artist)) > 0 and (new.event_date is null or new.event_date = x.d) limit 1;
      if found then insert into public.push_queue (owner_id, title, body, go, tag) values (new.owner_id, 'You sold ' || coalesce(new.quantity || ' ', '') || new.artist, '+$' || round(new.profit) || ' profit' || coalesce(' (' || round(new.roi) || '%)', '') || coalesce('. Sold at $' || round(new.sold_per) || ', cost $' || round(new.cost_per), ''), 'p/sales', 's-' || new.id); end if;
    exception when others then raise warning 'sale_push: %', sqlerrm; end;
  end if;
  return null; end $$;
create trigger sale_push after insert on public.sales for each row execute function private.sale_push();

-- look watched shows up about once an hour, 8 AM to midnight (a little less often when you're watching more than three)
do $do$ declare d text; a text := '  if a is not null then perform private.market_enqueue(o, a, ''auto''); end if;'; begin
  d := pg_get_functiondef((select oid from pg_proc where proname = 'market_take_with_key'));
  if position(a in d) = 0 then raise exception 'take changed'; end if;
  execute replace(d, a, a || '
  -- shows you are watching: about once an hour
  if v_h >= 8 and not exists (select 1 from public.market_checks where owner_id = o and status in (''queued'',''running'') and reason <> ''seen'')
    and (select count(*) from public.market_checks where owner_id = o and status <> ''expired'' and reason <> ''seen'' and created_at >= private.ny_day()) < s.daily_cap then
    insert into public.market_checks (owner_id, kind, q, q_norm, params, reason)
      select o, ''lookup'', z.q, lower(z.q), ''{}''::jsonb, ''auto'' from (select btrim(regexp_replace(regexp_replace(w.artist, ''\s*\(.*$'', ''''), ''^the\s+'', '''', ''i'')) q, count(*) over () n from private.watched(o) w group by 1) z
      where length(z.q) between 3 and 80 and not exists (select 1 from public.market_checks c where c.owner_id = o and c.kind = ''lookup'' and c.q_norm = lower(z.q) and c.status <> ''expired'' and c.created_at > now() - make_interval(mins => greatest(55, (z.n * 20)::int)))
      order by (select max(c.created_at) from public.market_checks c where c.owner_id = o and c.q_norm = lower(z.q)) nulls first limit 1;
  end if;');
end $do$;
select private.watch_check(owner_id) from public.market_settings;
