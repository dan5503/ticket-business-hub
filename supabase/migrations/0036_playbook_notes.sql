-- Presale Playbook: private meeting notes. The notes themselves are never kept in this repo.
create table if not exists public.playbook_notes (
  id bigint generated always as identity primary key,
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null,
  held_on date,
  source text,
  body jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists playbook_notes_owner_idx on public.playbook_notes(owner_id);
alter table public.playbook_notes enable row level security;
revoke all on public.playbook_notes from anon;
grant select, insert, update, delete on public.playbook_notes to authenticated;
drop policy if exists "own rows" on public.playbook_notes;
create policy "own rows" on public.playbook_notes for all to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
