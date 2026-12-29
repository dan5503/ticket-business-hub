-- Goals, tracked from the sales feed and the orders sheet.
create table public.goals (id bigint generated always as identity primary key, owner_id uuid not null default auth.uid() references auth.users on delete cascade, kind text not null default 'check' check (kind in ('month_profit','streak','presales','drops','check')),
  title text not null check (length(title) between 1 and 200), target numeric, need int, starts date, due date, note text check (length(note) <= 2000), sort int not null default 100, done_at timestamptz, created_at timestamptz not null default now());
alter table public.goals enable row level security;
create policy "own rows" on public.goals for all to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
revoke all on public.goals from anon; revoke delete on public.goals from authenticated;
-- what kind of play a buy was: k = event|event date|month bought
create table public.buy_tags (owner_id uuid not null default auth.uid() references auth.users on delete cascade, k text not null check (length(k) <= 400), kind text not null check (kind in ('presale','drop','other')), at timestamptz not null default now(), primary key (owner_id, k));
alter table public.buy_tags enable row level security;
create policy "own rows" on public.buy_tags for all to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
revoke all on public.buy_tags from anon;

create function public.goals_data() returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'goals', (select coalesce(jsonb_agg(to_jsonb(g) - 'owner_id' order by g.sort, g.id), '[]') from public.goals g where g.owner_id = auth.uid()),
    'profit', (select coalesce(jsonb_object_agg(m, p), '{}') from (select to_char(coalesce((s.sold_at at time zone 'America/New_York')::date, s.sold_date, s.created_at::date), 'YYYY-MM') m, round(sum(s.profit)) p from public.sales_counted s where s.owner_id = auth.uid() group by 1) z where m >= '2026-01'),
    'buys', (select coalesce(jsonb_agg(jsonb_build_object('k', b.k, 'm', b.m, 'a', b.a, 'd', b.ed, 'q', b.q, 'c', b.c, 'last', b.last, 'site', b.site, 'tag', t.kind) order by b.q desc), '[]') from (
        select lower(coalesce(p.artist, '?')) || '|' || coalesce(p.event_date::text, '') || '|' || to_char(p.purchase_date, 'YYYY-MM') k, to_char(p.purchase_date, 'YYYY-MM') m, max(p.artist) a, p.event_date ed, sum(p.quantity) q, round(sum(p.total_cost)) c, max(p.purchase_date) last, max(p.raw->>'Site') site
        from public.purchases p where p.owner_id = auth.uid() and p.purchase_date >= '2026-12-01' group by 1, 2, p.event_date) b left join public.buy_tags t on t.owner_id = auth.uid() and t.k = left(b.k, 400))) $$;
revoke all on function public.goals_data() from public, anon; grant execute on function public.goals_data() to authenticated;

insert into public.goals (owner_id, kind, title, target, need, starts, due, sort)
select o.owner_id, v.* from (select owner_id from public.inventory_sources limit 1) o, (values
  ('month_profit', 'Hit $40k by end of March', 40000::numeric, 1, '2027-01-01'::date, '2027-03-31'::date, 1),
  ('presales', 'Minimum 4 presale plays a month', 4, null, '2027-01-01', '2027-12-31', 2),
  ('drops', 'Minimum 4 drops a month with 30+ seats taken', 4, 30, '2027-01-01', '2027-12-31', 3),
  ('check', 'Learn how to play presales', null, null, '2027-01-01', null, 4),
  ('streak', 'By summer be at 25% commission ($40k 3 months in a row)', 40000, 3, '2027-01-01', '2027-06-20', 5)) v(kind, title, target, need, starts, due, sort);
