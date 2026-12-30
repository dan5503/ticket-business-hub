-- Notes: folders, archive, autosave with a changed-elsewhere check, search inside notes, and history.
alter table public.hub_secrets add column if not exists folder text check (length(folder) <= 60), add column if not exists fmt text not null default 'text' check (fmt in ('text','md')), add column if not exists archived_at timestamptz;

create table if not exists public.hub_note_history (
  id bigint generated always as identity primary key,
  note_id uuid not null references public.hub_secrets(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  title text not null, fmt text not null, data_enc bytea not null,
  saved_at timestamptz not null default now()
);
create index if not exists hub_note_history_note_idx on public.hub_note_history(note_id, saved_at desc);
create index if not exists hub_note_history_owner_idx on public.hub_note_history(owner_id);
alter table public.hub_note_history enable row level security;
revoke all on public.hub_note_history from anon, authenticated;

create or replace function public.notes_list(p_q text default null)
returns table(id uuid, title text, folder text, preview text, archived_at timestamptz, created_at timestamptz, updated_at timestamptz)
language plpgsql security definer set search_path to '' as $f$
declare k text := private.hub_key(); q text := lower(nullif(trim(p_q), ''));
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  return query select n.id, n.title, n.folder,
      left(regexp_replace(case when q is not null and strpos(lower(n.body), q) > 0 then substr(n.body, greatest(1, strpos(lower(n.body), q) - 40), 200) else left(n.body, 400) end, '\s+', ' ', 'g'), 160),
      n.archived_at, n.created_at, n.updated_at
    from (select s.*, coalesce(extensions.pgp_sym_decrypt(s.data_enc, k)::jsonb->>'note', '') as body from public.hub_secrets s where s.owner_id = auth.uid() and s.kind = 'note') n
    where q is null or strpos(lower(n.title), q) > 0 or strpos(lower(coalesce(n.folder, '')), q) > 0 or strpos(lower(n.body), q) > 0
    order by n.updated_at desc;
end $f$;

create or replace function public.note_get(p_id uuid) returns jsonb language plpgsql security definer set search_path to '' as $f$
declare k text := private.hub_key(); r jsonb;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  select jsonb_build_object('id', s.id, 'title', s.title, 'folder', s.folder, 'fmt', s.fmt, 'archived_at', s.archived_at, 'updated_at', s.updated_at, 'body', coalesce(extensions.pgp_sym_decrypt(s.data_enc, k)::jsonb->>'note', '')) into r
    from public.hub_secrets s where s.id = p_id and s.owner_id = auth.uid() and s.kind = 'note';
  return r;
end $f$;

-- Saves a note. If it changed somewhere else since it was opened, nothing is written and conflict = true comes back.
-- The earlier wording is kept in the history, at most one copy every 10 minutes (always when p_snapshot is true).
create or replace function public.note_save(p_id uuid, p_title text, p_body text, p_folder text default null, p_seen timestamptz default null, p_snapshot boolean default false)
returns jsonb language plpgsql security definer set search_path to '' as $f$
declare k text := private.hub_key(); s public.hub_secrets; t text := left(coalesce(nullif(trim(p_title), ''), 'Untitled'), 160); f text := left(nullif(trim(p_folder), ''), 60); at timestamptz := clock_timestamp(); nid uuid;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if k is null then raise exception 'Encryption key missing'; end if;
  if length(p_body) > 900000 then raise exception 'This note is too long to save'; end if;
  if p_id is null then
    insert into public.hub_secrets(owner_id, kind, title, folder, fmt, data_enc, has_password, updated_at)
      values (auth.uid(), 'note', t, f, 'md', extensions.pgp_sym_encrypt(jsonb_build_object('note', coalesce(p_body, ''))::text, k, 'cipher-algo=aes256'), false, at) returning id into nid;
    return jsonb_build_object('id', nid, 'updated_at', at);
  end if;
  select * into s from public.hub_secrets x where x.id = p_id and x.owner_id = auth.uid() and x.kind = 'note' for update;
  if not found then raise exception 'Note not found'; end if;
  if p_seen is not null and s.updated_at <> p_seen then return jsonb_build_object('conflict', true, 'updated_at', s.updated_at); end if;
  if p_snapshot or not exists (select 1 from public.hub_note_history x where x.note_id = p_id and x.saved_at > now() - interval '10 minutes') then
    insert into public.hub_note_history(note_id, owner_id, title, fmt, data_enc, saved_at) values (s.id, s.owner_id, s.title, s.fmt, s.data_enc, at);
  end if;
  update public.hub_secrets x set title = t, folder = f, fmt = 'md', data_enc = extensions.pgp_sym_encrypt(jsonb_build_object('note', coalesce(p_body, ''))::text, k, 'cipher-algo=aes256'), updated_at = at where x.id = p_id;
  return jsonb_build_object('id', p_id, 'updated_at', at);
end $f$;

create or replace function public.note_archive(p_id uuid, p_on boolean) returns void language plpgsql security definer set search_path to '' as $f$
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  update public.hub_secrets s set archived_at = case when p_on then now() end where s.id = p_id and s.owner_id = auth.uid() and s.kind = 'note';
end $f$;

create or replace function public.note_history(p_id uuid) returns jsonb language plpgsql security definer set search_path to '' as $f$
declare k text := private.hub_key();
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  return (select coalesce(jsonb_agg(to_jsonb(z) order by z.saved_at desc), '[]') from (select v.id, v.title, v.fmt, v.saved_at, coalesce(extensions.pgp_sym_decrypt(v.data_enc, k)::jsonb->>'note', '') as body
    from public.hub_note_history v where v.note_id = p_id and v.owner_id = auth.uid() order by v.saved_at desc limit 25) z);
end $f$;

revoke execute on function public.notes_list(text), public.note_get(uuid), public.note_save(uuid, text, text, text, timestamptz, boolean), public.note_archive(uuid, boolean), public.note_history(uuid) from public, anon;
grant execute on function public.notes_list(text), public.note_get(uuid), public.note_save(uuid, text, text, text, timestamptz, boolean), public.note_archive(uuid, boolean), public.note_history(uuid) to authenticated;
