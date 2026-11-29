-- Limits for the website's contact form. Safe to run again.
-- Stored: the time, and a scrambled form of the sender's IP address. Nothing they wrote.
-- 10 a day in all, because Resend's free allowance is shared with sign-in codes and admin emails,
-- and 3 a day for one visitor, so one person cannot use them all up.
-- Only the website's server may take a slot: it sends a secret that only it and this database know.
--
-- Setting up, in this order (the live form keeps working until step 4 is done):
--   1. Run this file.
--   2. Make a long random secret. Store its hash (run by itself, with your secret):
--        insert into public.contact_key (secret_hash) values (sha256(convert_to('YOUR-SECRET', 'UTF8')))
--        on conflict (one) do update set secret_hash = excluded.secret_hash;
--   3. Add the same secret to the Cloudflare Worker "steelfable" as CONTACT_SECRET.
--   4. Publish the website, then send a test message with the form.
--   5. Once that works, remove the old open function (run by itself):
--        drop function if exists public.contact_slot();
create table if not exists public.contact_log (
  at timestamptz not null default now()
);
alter table public.contact_log add column if not exists visitor text;
alter table public.contact_log enable row level security;
revoke all on public.contact_log from anon, authenticated;

create table if not exists public.contact_key (
  one boolean primary key default true check (one),
  secret_hash bytea not null
);
alter table public.contact_key enable row level security;
revoke all on public.contact_key from anon, authenticated;

create or replace function public.contact_slot(p_key text, p_visitor text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.contact_key where secret_hash = sha256(convert_to(coalesce(p_key, ''), 'UTF8')))
     or p_visitor is null or p_visitor !~ '^[0-9a-f]{64}$' then
    raise exception 'margin:forbidden';
  end if;
  perform pg_advisory_xact_lock(hashtext('contact_form'));
  delete from public.contact_log where at < now() - interval '24 hours';
  if (select count(*) from public.contact_log) >= 10
     or (select count(*) from public.contact_log where visitor = p_visitor) >= 3 then
    return false;
  end if;
  insert into public.contact_log (visitor) values (p_visitor);
  return true;
end $$;

-- anon may call it because the website's server is not signed in; without the secret it does nothing.
revoke all on function public.contact_slot(text, text) from public;
grant execute on function public.contact_slot(text, text) to anon, authenticated;

notify pgrst, 'reload schema';
