-- The Pricing portal is now a real connection: with its tab open in Chrome the extension checks the sign-in every 5 minutes and refreshes the copies every 30.
do $do$ declare d text := pg_get_functiondef('public.connections()'::regprocedure); p text[]; begin
  foreach p slice 1 in array array[[$a$out := out || jsonb_build_object('g','login','k','portal','n','Pricing portal','site','pricingprimelion.com','s','manual','at',t,'does','A backup copy of company inventory and sales reports. Saves only when you open it, so there is nothing to keep connected.','fix','','href','https://pricingprimelion.com/orders');$a$,
    $a$t2 := to_timestamp((e.state->'pr'->>'okAt')::numeric / 1000); er := e.state->'pr'->>'why';
  st := case when e.state->'pr'->>'ok' = 'true' and t2 > now() - interval '25 minutes' then 'up' else 'down' end;
  out := out || jsonb_strip_nulls(jsonb_build_object('g','login','k','portal','n','Pricing portal','site','pricingprimelion.com','pc',true,'s',st,'at',greatest(t, t2),'last',t,'lab',case when st = 'down' then case er when 'closed' then 'Tab closed' when 'signin' then 'Signed out' when 'busy' then 'Resting' end end,
    'does','Backup copy of your listings, sales and purchases, for double-checking. New copies every 30 minutes.','fix',case er when 'closed' then 'Open it in Chrome, sign in if it asks, and leave the tab open.' when 'busy' then 'The portal asked for a break. It tries again within 6 hours.' else 'Sign in and leave the tab open.' end,'href','https://pricingprimelion.com/orders'));$a$]
    ] loop
    if position(p[1] in d) = 0 then raise exception 'connections changed: %', left(p[1], 80); end if; d := replace(d, p[1], p[2]);
  end loop;
  p := array['It signs itself out when nobody uses it. Open it in Chrome and sign in if it asks.', 'The hub tried to renew the sign-in and could not. Open it in Chrome and sign in.'];
  if position(p[1] in d) = 0 then raise exception 'connections changed: dataiq'; end if; d := replace(d, p[1], p[2]);
  execute d;
  d := pg_get_functiondef('public.hub_health()'::regprocedure);
  if position($a$('kworb','billboard','tokchart')$a$ in d) = 0 then raise exception 'hub_health changed'; end if;
  execute replace(d, $a$('kworb','billboard','tokchart')$a$, $a$('kworb','billboard','tokchart','portal')$a$);
end $do$;
