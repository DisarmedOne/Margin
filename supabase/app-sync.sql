-- Opt-in "keep my progress in sync" for Indent and Fluent on the web. One row per account and app holds the progress as
-- one JSON document (the same scheme as study_sync for Margin). Safe to run again. Deleting the account deletes the rows.
create table if not exists public.app_sync (
  user_id uuid not null references auth.users (id) on delete cascade,
  app text not null check (app in ('indent', 'fluent')),
  data jsonb not null,
  version integer not null default 1,
  updated_at timestamptz not null default now(),
  primary key (user_id, app)
);
alter table public.app_sync enable row level security;
revoke all on public.app_sync from anon, authenticated;

create or replace function public.app_sync_get(p_app text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.app_sync;
begin
  if auth.uid() is null then raise exception 'sync:signin'; end if;
  select * into r from public.app_sync where user_id = auth.uid() and app = p_app;
  if not found then return null; end if;
  return jsonb_build_object('version', r.version, 'data', r.data);
end $$;

create or replace function public.app_sync_put(p_app text, p_data jsonb, p_base integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.app_sync;
begin
  if auth.uid() is null then raise exception 'sync:signin'; end if;
  if p_app not in ('indent', 'fluent') then raise exception 'sync:app'; end if;
  if pg_column_size(p_data) > 4 * 1024 * 1024 then return jsonb_build_object('error', 'big'); end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_app, 8));
  select * into r from public.app_sync where user_id = auth.uid() and app = p_app;
  if not found then
    insert into public.app_sync (user_id, app, data) values (auth.uid(), p_app, p_data);
    return jsonb_build_object('version', 1);
  end if;
  if r.version <> p_base then return jsonb_build_object('error', 'newer', 'version', r.version, 'data', r.data); end if;
  update public.app_sync set data = p_data, version = r.version + 1, updated_at = now() where user_id = auth.uid() and app = p_app;
  return jsonb_build_object('version', r.version + 1);
end $$;

create or replace function public.app_sync_delete(p_app text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'sync:signin'; end if;
  delete from public.app_sync where user_id = auth.uid() and app = p_app;
end $$;

revoke all on function public.app_sync_get(text), public.app_sync_put(text, jsonb, integer), public.app_sync_delete(text) from public, anon;
grant execute on function public.app_sync_get(text), public.app_sync_put(text, jsonb, integer), public.app_sync_delete(text) to authenticated;
