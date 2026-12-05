-- Margin's "keep my study in sync" (opt-in, per device). One row per account holds the papers, lessons, cards and
-- progress as one JSON document. Safe to run again. Deleting the account deletes the row.
create table if not exists public.study_sync (
  user_id uuid primary key references auth.users (id) on delete cascade,
  data jsonb not null,
  version integer not null default 1,
  updated_at timestamptz not null default now()
);
alter table public.study_sync enable row level security;
revoke all on public.study_sync from anon, authenticated;

-- The account's saved document, or null when nothing was saved yet.
create or replace function public.sync_get() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.study_sync;
begin
  if auth.uid() is null then raise exception 'margin:signin'; end if;
  select * into r from public.study_sync where user_id = auth.uid();
  if not found then return null; end if;
  return jsonb_build_object('version', r.version, 'data', r.data);
end $$;

-- Saves the document if nobody saved a newer one since p_base was read. Otherwise answers with the newer one,
-- so the app can merge and try again. A document is limited to 4 MB.
create or replace function public.sync_put(p_data jsonb, p_base integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.study_sync;
begin
  if auth.uid() is null then raise exception 'margin:signin'; end if;
  if pg_column_size(p_data) > 4 * 1024 * 1024 then return jsonb_build_object('error', 'big'); end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text, 7));
  select * into r from public.study_sync where user_id = auth.uid();
  if not found then
    insert into public.study_sync (user_id, data) values (auth.uid(), p_data);
    return jsonb_build_object('version', 1);
  end if;
  if r.version <> p_base then return jsonb_build_object('error', 'newer', 'version', r.version, 'data', r.data); end if;
  update public.study_sync set data = p_data, version = r.version + 1, updated_at = now() where user_id = auth.uid();
  return jsonb_build_object('version', r.version + 1);
end $$;

revoke all on function public.sync_get(), public.sync_put(jsonb, integer) from public, anon;
grant execute on function public.sync_get(), public.sync_put(jsonb, integer) to authenticated;

-- Turning sync off removes the saved copy.
create or replace function public.sync_delete() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'margin:signin'; end if;
  delete from public.study_sync where user_id = auth.uid();
end $$;
revoke all on function public.sync_delete() from public, anon;
grant execute on function public.sync_delete() to authenticated;
