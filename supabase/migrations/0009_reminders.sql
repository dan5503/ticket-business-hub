-- To-do reminders shown on the Today page. Tick one off and it disappears (done_at is set).
create table if not exists public.reminders (
  id bigint generated always as identity primary key,
  owner_id uuid not null default auth.uid() references auth.users on delete cascade,
  text text not null check (length(trim(text)) > 0),
  created_at timestamptz not null default now(),
  done_at timestamptz
);
create index if not exists reminders_open_idx on public.reminders (owner_id, created_at) where done_at is null;

alter table public.reminders enable row level security;
drop policy if exists "own reminders" on public.reminders;
create policy "own reminders" on public.reminders for all to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
