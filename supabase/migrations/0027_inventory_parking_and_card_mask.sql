-- parking passes bought as parking do count as sold; only a free pass sold off a seat order is ignored. A card number pasted into a name cell is never shown.
do $do$ declare d text := pg_get_viewdef('public.inventory_live'::regclass); f text; begin
  d := regexp_replace(d, 'sum\(\s*CASE\s+WHEN \(+sales\.artist ~\* .*?END\) AS sold_qty,', 'sum(COALESCE(sales.quantity, 0)) AS sold_qty, sum(CASE WHEN sales.artist ~* ''\\mparking\\M'' AND COALESCE(sales.total_cost, 0) = 0 THEN COALESCE(sales.quantity, 0) ELSE 0 END) AS pk,');
  if position(' AS pk,' in d) = 0 or position('COALESCE(s.sold_qty, (0)::bigint)' in d) = 0 then raise exception 'view changed'; end if;
  d := replace(d, 'COALESCE(s.sold_qty, (0)::bigint)', '(COALESCE(s.sold_qty, (0)::bigint) - CASE WHEN p.artist ~* ''\mparking\M'' THEN (0)::bigint ELSE COALESCE(s.pk, (0)::bigint) END)');
  if position('COALESCE(NULLIF(btrim(p.artist), ''''::text), s.art) AS artist' in d) = 0 then raise exception 'artist changed'; end if;
  d := replace(d, 'COALESCE(NULLIF(btrim(p.artist), ''''::text), s.art) AS artist', 'CASE WHEN p.artist ~ ''\d{13,}'' THEN COALESCE(s.art, ''Name hidden, check the sheet'') ELSE COALESCE(NULLIF(btrim(p.artist), ''''), s.art) END AS artist');
  execute 'create or replace view public.inventory_live with (security_invoker = true) as ' || d;
  f := pg_get_functiondef('public.inventory_issues()'::regprocedure);
  f := replace(f, 'select order_number o, max(artist) a, max(event_date) d, max(account) acct', 'select order_number o, max(artist) filter (where artist !~ ''\d{13,}'') a, bool_or(artist ~ ''\d{13,}'') card, max(event_date) d, max(account) acct');
  f := replace(f, 'when p.q = 0 then ''blank''', 'when p.card then ''card'' when p.q = 0 then ''blank''');
  f := replace(f, 'array[''more''', 'array[''card'', ''more''');
  if position('p.card then' in f) = 0 or position('filter (where artist' in f) = 0 then raise exception 'issues changed'; end if;
  execute f;
end $do$;
