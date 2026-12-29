-- Applied 2026-12-29 as market_pace_and_light_results: 200 searches a day, up to 120 of them automatic, at least 2 minutes apart.
-- private.market_short() (short form of a result row) was added there too. See 0014 for how searches are chosen and stored.
update public.market_settings set daily_cap = 200, auto_cap = 120, gap_seconds = 120;
