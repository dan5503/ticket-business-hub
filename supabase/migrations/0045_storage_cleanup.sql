-- No data removed: drop search indexes that were never used since the project started, then rewrite the two biggest tables to give back empty space.
drop index if exists public.spotify_artists_daily_idx, public.spotify_movers_cache_daily, public.spotify_movers_cache_name, public.spotify_movers_cache_listeners, public.lc_feed_kind, public.plt_sales_owner_id_order_number_idx, private.vivid_venues_n;
cluster public.spotify_history using spotify_history_pkey;
cluster public.plt_sales using plt_sales_pkey;
