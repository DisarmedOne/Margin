-- Steelfable admin dashboard. Run after groups.sql, papers.sql and contact.sql: SQL Editor > New query > Run.
-- It is safe to run again after an update.
--
-- Every rule is enforced here, not on the web page. The tables are closed to everyone; the only way
-- in is through the functions below, and each one checks the caller first. To use any of them, the
-- caller must be an admin AND
--   * be signed in with an emailed code or Google (never a password),
--   * have entered a code from their authenticator app in the last 12 hours,
--   * still have that session (signing out ends access at once, not when the token expires).
-- Dangerous actions also need a code entered in the last 10 minutes.
--
-- There are two roles. An owner can add and remove admins. Nothing on the website can make or
-- remove an owner: only the SQL Editor can. To make an account the owner, sign in to it once, then
-- run this by itself with that address:
--   insert into public.admins (user_id, role) select id, 'owner' from auth.users where email = 'you@example.com'
--   on conflict (user_id) do update set role = 'owner';
--
-- Lost your authenticator app? Remove it here, then set up a new one on the admin page:
--   delete from auth.mfa_factors where user_id = (select id from auth.users where email = 'you@example.com');

create table if not exists public.admins (
  user_id uuid primary key references auth.users (id) on delete cascade
);
alter table public.admins add column if not exists role text not null default 'admin' check (role in ('owner', 'admin'));
alter table public.admins add column if not exists added_at timestamptz not null default now();
alter table public.admins add column if not exists added_by uuid references auth.users (id) on delete set null;

-- One row per email send from the dashboard. No message text and no addresses are kept here.
create table if not exists public.admin_mail_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  admin_id uuid references auth.users (id) on delete set null,
  sender text not null,
  subject text not null,
  to_everyone boolean not null,
  recipients integer not null,
  sent boolean -- null while sending, or if the result never came back
);

-- Every change made from the dashboard. No function edits or removes an entry; entries older than a
-- year are dropped. Only the account id of whoever it was done to is kept, never the address, so
-- deleting an account leaves no address behind here.
create table if not exists public.admin_audit (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  admin_id uuid references auth.users (id) on delete set null,
  action text not null,
  target_id uuid,
  detail text not null default ''
);

-- Emails to everyone that wait for an admin. Nothing here is ever sent by itself: an admin opens one,
-- reads it and sends it like any other email to everyone.
create table if not exists public.admin_drafts (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  sender text not null check (sender like '%@steelfable.com'),
  subject text not null check (char_length(subject) between 1 and 150),
  body text not null check (char_length(body) between 1 and 10000),
  reason text not null default '' check (char_length(reason) <= 300), -- why it was written
  status text not null default 'waiting' check (status in ('waiting', 'sent', 'discarded'))
);
-- shown to admins beside a draft, never sent
alter table public.admin_drafts add column if not exists notes text not null default '' check (char_length(notes) <= 4000);
alter table public.admin_mail_log add column if not exists draft_id bigint references public.admin_drafts (id) on delete set null;

-- What watch.sql has noticed: app releases and changes to the privacy policy and terms.
-- The first sighting of each source is only the starting point (baseline), not news.
create table if not exists public.admin_events (
  id bigint generated always as identity primary key,
  seen_at timestamptz not null default now(),
  source text not null,
  mark text not null,    -- the version, or a fingerprint of the page's text
  title text not null,
  url text not null,
  content text not null default '', -- a page's text, to see later what changed
  baseline boolean not null
);
create index if not exists admin_events_source on public.admin_events (source, id desc);
create table if not exists public.admin_watch_state (
  source text primary key,
  checked_at timestamptz not null,
  ok boolean not null
);

alter table public.admin_events enable row level security;
alter table public.admin_watch_state enable row level security;
revoke all on public.admin_events, public.admin_watch_state from anon, authenticated;
-- Automatic welcome emails: one row each. No address and no message text is kept here.
create table if not exists public.auto_mail (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('welcome', 'pro')),
  products text[] not null default '{}',
  created_at timestamptz not null default now(),
  token_hash bytea,         -- of the one-time code for the current try
  tried_at timestamptz,
  tries integer not null default 0,
  taken_at timestamptz,     -- the website's server has the address
  sent boolean              -- null while waiting, or if the result never came back
);
create unique index if not exists auto_mail_one_welcome on public.auto_mail (user_id) where kind = 'welcome';
-- When automatic email was switched on. Accounts and plans from before it get nothing.
create table if not exists public.auto_mail_since (id boolean primary key default true check (id), at timestamptz not null default now());
insert into public.auto_mail_since default values on conflict do nothing;
alter table public.entitlements add column if not exists mailed_at timestamptz;
-- plans from before count as mailed, so changing one later does not welcome anyone
update public.entitlements set mailed_at = granted_at where mailed_at is null and granted_at < (select at from public.auto_mail_since);

alter table public.auto_mail enable row level security;
alter table public.auto_mail_since enable row level security;
revoke all on public.auto_mail, public.auto_mail_since from anon, authenticated;
-- ---------- paid plans ----------
-- Kept apart from entitlements (plans an admin gives), so giving or removing one never touches what
-- someone paid for. Only paddle_event() writes here.
create table if not exists public.paid_subscriptions (
  id text primary key,                      -- Paddle's subscription id
  user_id uuid references auth.users (id) on delete set null,
  products text[] not null,
  status text not null,
  paid_until timestamptz,
  renews boolean not null,
  occurred_at timestamptz not null,         -- of the newest notice applied; older ones are ignored
  mailed_at timestamptz
);
create index if not exists paid_subscriptions_user on public.paid_subscriptions (user_id);
-- Which Paddle price unlocks what. Filled in once the prices exist, one row for each product a price
-- includes (Max has three):  insert into public.payment_prices values ('pri_...', 'margin');
create table if not exists public.payment_prices (
  price_id text not null,
  product text not null check (product in ('margin', 'indent', 'fluent')),
  primary key (price_id, product)
);
-- Every notice that got through the signature check. No names, addresses or card details.
create table if not exists public.payment_events (
  event_id text primary key,
  event_type text not null,
  subscription_id text,
  occurred_at timestamptz not null,
  received_at timestamptz not null default now(),
  outcome text not null                     -- applied, stale, ignored or unmatched
);
alter table public.paid_subscriptions enable row level security;
alter table public.payment_prices enable row level security;
alter table public.payment_events enable row level security;
revoke all on public.paid_subscriptions, public.payment_prices, public.payment_events from anon, authenticated;

-- What an account has, given or paid. One row for each product: the one that lasts longest.
create or replace function public.plan_access(p_user uuid) returns table (product text, expires_at timestamptz, paid boolean, renews boolean)
language sql stable security definer set search_path = '' as $$
  select distinct on (x.product) x.product, x.expires_at, x.paid, x.renews from (
    select e.product, e.expires_at, false as paid, false as renews from public.entitlements e
     where e.user_id = p_user and (e.expires_at is null or e.expires_at > now())
    union all
    -- 3 days of slack for a renewal notice that arrives late
    select p, s.paid_until, true, s.renews from public.paid_subscriptions s, unnest(s.products) p
     where s.user_id = p_user and s.status in ('active', 'trialing', 'past_due')
       and s.paid_until + case when s.renews then interval '3 days' else interval '0' end > now()
  ) x
  order by x.product, (x.expires_at is null) desc, x.expires_at desc, x.paid desc
$$;

-- Nobody is left paying for an account that no longer exists, however the deletion is asked for.
create or replace function public.paid_block_delete() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.paid_subscriptions s where s.user_id = old.id and s.renews and s.status in ('active', 'trialing', 'past_due')) then
    raise exception 'margin:paying';
  end if;
  return old;
end $$;
drop trigger if exists paid_block_delete on auth.users;
create trigger paid_block_delete before delete on auth.users for each row execute function public.paid_block_delete();

alter table public.admin_drafts enable row level security;
revoke all on public.admin_drafts from anon, authenticated;
alter table public.admins enable row level security;
alter table public.admin_mail_log enable row level security;
alter table public.admin_audit enable row level security;
revoke all on public.admins, public.admin_mail_log, public.admin_audit from anon, authenticated;

drop function if exists public.admin_require();

-- ---------- helpers (not callable from outside) ----------
create or replace function public.admin_require(p_owner boolean default false, p_fresh boolean default false) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_claims jsonb := coalesce(auth.jwt(), '{}'::jsonb);
  v_amr jsonb := case when jsonb_typeof(v_claims -> 'amr') = 'array' then v_claims -> 'amr' else '[]'::jsonb end;
  v_role text;
  v_code_at numeric;
begin
  select role into v_role from public.admins where user_id = v_me;
  if v_role is null then raise exception 'margin:forbidden'; end if;
  -- Apps and website never sign in with a password, so such a session did not come from them.
  if exists (select 1 from jsonb_array_elements(v_amr) m where m ->> 'method' = 'password') then
    raise exception 'margin:forbidden';
  end if;
  if not exists (select 1 from auth.sessions s where s.id::text = v_claims ->> 'session_id' and s.user_id = v_me)
     or exists (select 1 from auth.users u where u.id = v_me and u.banned_until > now()) then
    raise exception 'margin:signin';
  end if;
  select max((m ->> 'timestamp')::numeric) into v_code_at from jsonb_array_elements(v_amr) m where m ->> 'method' = 'totp';
  if coalesce(v_claims ->> 'aal', '') <> 'aal2' or v_code_at is null or v_code_at < extract(epoch from now()) - 12 * 3600 then
    raise exception 'margin:mfa';
  end if;
  if p_owner and v_role <> 'owner' then raise exception 'margin:owner_only'; end if;
  if p_fresh and v_code_at < extract(epoch from now()) - 600 then raise exception 'margin:fresh'; end if;
  return v_me;
end $$;

create or replace function public.admin_note(p_admin uuid, p_action text, p_target uuid default null, p_detail text default '') returns void
language sql security definer set search_path = '' as $$
  delete from public.admin_audit where at < now() - interval '1 year';
  insert into public.admin_audit (admin_id, action, target_id, detail) values (p_admin, p_action, p_target, left(p_detail, 300));
$$;

-- An account an action may be done to. Admins are protected: remove the role first, which only an owner can.
create or replace function public.admin_target(p_user uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare v_email text;
begin
  select coalesce(email, '') into v_email from auth.users where id = p_user;
  if v_email is null then raise exception 'margin:nobody'; end if;
  if exists (select 1 from public.admins where user_id = p_user) then raise exception 'margin:target_admin'; end if;
  return v_email;
end $$;

-- ---------- for any signed-in person, about themselves only ----------
-- Lets the page decide what to show. It says nothing about anyone else and unlocks nothing.
create or replace function public.admin_status() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('role', (select role from public.admins where user_id = auth.uid()))
$$;

create or replace function public.my_plans() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('product', a.product, 'expiresAt', a.expires_at, 'paid', a.paid, 'renews', a.renews) order by a.product), '[]'::jsonb)
  from public.plan_access(auth.uid()) a
$$;

-- The caller's own paid subscriptions, for the account page and for the website's check before it asks
-- Paddle for a manage or cancel link.
create or replace function public.my_subscriptions() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'products', s.products, 'status', s.status, 'paidUntil', s.paid_until, 'renews', s.renews) order by s.occurred_at desc, s.id), '[]'::jsonb)
  from public.paid_subscriptions s where s.user_id = auth.uid()
$$;

-- replaces the one in papers.sql, so a paid Margin plan lifts the limit too (run this file after that one)
create or replace function public.paper_is_unlimited() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.paper_unlimited where user_id = auth.uid())
      or exists (select 1 from public.plan_access(auth.uid()) a where a.product = 'margin')
$$;

-- ---------- reading ----------
create or replace function public.admin_overview() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_me uuid := public.admin_require();
begin
  return jsonb_build_object(
    'me', v_me,
    'role', (select role from public.admins where user_id = v_me),
    'totals', (select jsonb_build_object(
        'accounts', count(*),
        'confirmed', count(*) filter (where email_confirmed_at is not null and coalesce(email, '') <> ''),
        'new7', count(*) filter (where created_at > now() - interval '7 days'),
        'new30', count(*) filter (where created_at > now() - interval '30 days'),
        'signedIn7', count(*) filter (where last_sign_in_at > now() - interval '7 days'),
        'suspended', count(*) filter (where banned_until > now()))
      from auth.users),
    'groups', (select count(*) from public.groups),
    'admins', (select count(*) from public.admins),
    'papers', (select count(*) from public.paper_usage),
    'plans', (select jsonb_object_agg(p.product, (select count(*) from auth.users u
          where exists (select 1 from public.plan_access(u.id) a where a.product = p.product)))
        from unnest(array['margin', 'indent', 'fluent']) p(product)),
    -- payment notices from the last 30 days that no account or price matched
    'unmatchedPayments', (select count(*) from public.payment_events where outcome = 'unmatched' and received_at > now() - interval '30 days'),
    -- the same limits as admin_mail_start and contact_slot
    'mailToday', (select coalesce(sum(recipients), 0) from public.admin_mail_log
        where at > now() - interval '24 hours' and sent is distinct from false)
        + (select count(*) from public.auto_mail where taken_at > now() - interval '24 hours' and sent is distinct from false),
    'contactToday', (select count(*) from public.contact_log where at > now() - interval '24 hours'),
    'signups', (select jsonb_agg(jsonb_build_object('day', d::date,
          'n', (select count(*) from auth.users where (created_at at time zone 'utc')::date = d::date)) order by d)
        from generate_series((now() at time zone 'utc')::date - 13, (now() at time zone 'utc')::date, interval '1 day') d),
    'mail', coalesce((select jsonb_agg(to_jsonb(l) order by l.at desc) from (
        select at, sender, subject, to_everyone as "toEveryone", recipients, sent
        from public.admin_mail_log order by at desc limit 20) l), '[]'::jsonb),
    'drafts', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'createdAt', d.created_at, 'sender', d.sender,
          'subject', d.subject, 'text', d.body, 'reason', d.reason, 'notes', d.notes) order by d.id)
        from public.admin_drafts d where d.status = 'waiting'), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(to_jsonb(x) order by x.id desc) from (
        select id, title, url, seen_at as "seenAt" from public.admin_events where not baseline order by id desc limit 10) x), '[]'::jsonb),
    'watch', (select jsonb_build_object('checkedAt', max(checked_at),
          'failing', coalesce(jsonb_agg(source order by source) filter (where not ok), '[]'::jsonb))
        from public.admin_watch_state)
  );
end $$;

-- 25 accounts at a time, searched and filtered here so it works with any number of accounts.
-- p_filter: all, plan, admins or suspended. p_id looks up one account.
create or replace function public.admin_users(p_search text default '', p_filter text default 'all', p_offset integer default 0, p_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_find text := lower(btrim(coalesce(p_search, '')));
  v_result jsonb;
begin
  perform public.admin_require();
  with found as (
    select a.* from auth.users a
     where (p_id is null or a.id = p_id)
       and (v_find = '' or position(v_find in lower(coalesce(a.email, ''))) > 0)
       and case coalesce(p_filter, 'all')
             when 'plan' then exists (select 1 from public.plan_access(a.id))
                              or exists (select 1 from public.paper_unlimited p where p.user_id = a.id)
             when 'admins' then exists (select 1 from public.admins m where m.user_id = a.id)
             when 'suspended' then coalesce(a.banned_until > now(), false)
             else true
           end
  ),
  page as (
    -- addresses that start with what was typed come first
    select * from found
     order by (v_find <> '' and left(lower(coalesce(email, '')), length(v_find)) = v_find) desc, created_at desc, id
     limit 25 offset greatest(coalesce(p_offset, 0), 0)
  )
  select jsonb_build_object(
    'total', (select count(*) from found),
    'users', coalesce((select jsonb_agg(jsonb_build_object(
        'id', a.id,
        'email', a.email,
        'createdAt', a.created_at,
        'lastSignIn', a.last_sign_in_at,
        'confirmed', a.email_confirmed_at is not null,
        'provider', coalesce(a.raw_app_meta_data ->> 'provider', 'email'),
        'suspended', coalesce(a.banned_until > now(), false),
        'role', (select role from public.admins m where m.user_id = a.id),
        'sessions', (select count(*) from auth.sessions s where s.user_id = a.id),
        'papers', case when coalesce(a.email, '') = '' then 0 else public.paper_count(public.paper_email_key(a.email)) end,
        'paperMax', case when coalesce(a.email, '') = '' then public.paper_max() else public.paper_limit(public.paper_email_key(a.email)) end,
        -- XP from Margin's synced progress; null for accounts that never synced
        'xp', (select case when jsonb_typeof(y.data -> 'profile' -> 'xp') = 'number' then (y.data -> 'profile' ->> 'xp')::numeric end
                 from public.study_sync y where y.user_id = a.id),
        'unlimited', exists (select 1 from public.paper_unlimited p where p.user_id = a.id),
        'paid', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'products', s.products, 'status', s.status, 'paidUntil', s.paid_until, 'renews', s.renews,
              'active', exists (select 1 from public.plan_access(a.id) x where x.paid)) order by s.id)
            from public.paid_subscriptions s where s.user_id = a.id), '[]'::jsonb),
        'groups', (select count(*) from public.group_members g where g.user_id = a.id),
        'lastStudied', (select max(g.active_on) from public.group_members g where g.user_id = a.id),
        'plans', coalesce((select jsonb_agg(jsonb_build_object('product', e.product, 'expiresAt', e.expires_at, 'note', e.note,
              'grantedAt', e.granted_at, 'active', e.expires_at is null or e.expires_at > now()) order by e.product)
            from public.entitlements e where e.user_id = a.id), '[]'::jsonb)
      ) order by (v_find <> '' and left(lower(coalesce(a.email, '')), length(v_find)) = v_find) desc, a.created_at desc, a.id)
      from page a), '[]'::jsonb)
  ) into v_result;
  return v_result;
end $$;

create or replace function public.admin_admins() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.admin_require();
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', m.user_id, 'email', u.email, 'role', m.role, 'addedAt', m.added_at,
      'addedBy', (select email from auth.users b where b.id = m.added_by),
      'lastSignIn', u.last_sign_in_at,
      'authenticator', exists (select 1 from auth.mfa_factors f where f.user_id = m.user_id and f.status = 'verified')
    ) order by (m.role = 'owner') desc, m.added_at)
    from public.admins m join auth.users u on u.id = m.user_id), '[]'::jsonb);
end $$;

-- Group names and the names people chose for themselves. No addresses: a group never has them.
create or replace function public.admin_groups(p_search text default '', p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_find text := lower(btrim(coalesce(p_search, '')));
  v_result jsonb;
begin
  perform public.admin_require();
  with found as (select * from public.groups g where v_find = '' or position(v_find in lower(g.name)) > 0),
  page as (select * from found order by created_at desc, id limit 25 offset greatest(coalesce(p_offset, 0), 0))
  select jsonb_build_object(
    'total', (select count(*) from found),
    'groups', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'createdAt', g.created_at,
        'members', coalesce((select jsonb_agg(jsonb_build_object('name', m.display_name, 'owner', m.is_owner) order by m.is_owner desc, m.joined_at)
            from public.group_members m where m.group_id = g.id), '[]'::jsonb)
      ) order by g.created_at desc, g.id) from page g), '[]'::jsonb)
  ) into v_result;
  return v_result;
end $$;

create or replace function public.admin_activity(p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.admin_require();
  return jsonb_build_object(
    'total', (select count(*) from public.admin_audit),
    'entries', coalesce((select jsonb_agg(to_jsonb(x) order by x.id desc) from (
        select l.id, l.at, l.action, l.detail, l.target_id as "targetId",
               (select email from auth.users u where u.id = l.admin_id) as "admin",
               (select email from auth.users u where u.id = l.target_id) as "target"
        from public.admin_audit l order by l.id desc limit 50 offset greatest(coalesce(p_offset, 0), 0)) x), '[]'::jsonb));
end $$;

-- ---------- changing accounts ----------
-- Gives or updates plans. p_expires null means until removed. Admins may hold plans too.
create or replace function public.admin_plan_set(p_user uuid, p_products text[], p_expires timestamptz default null, p_note text default '') returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := public.admin_require();
  v_product text;
  v_note text := left(btrim(coalesce(p_note, '')), 200);
begin
  if not exists (select 1 from auth.users where id = p_user) then raise exception 'margin:nobody'; end if;
  if coalesce(cardinality(p_products), 0) = 0 or not p_products <@ array['margin', 'indent', 'fluent'] then raise exception 'margin:plan'; end if;
  if p_expires is not null and p_expires <= now() then raise exception 'margin:date'; end if;
  foreach v_product in array p_products loop
    insert into public.entitlements (user_id, product, expires_at, note, granted_by, granted_at)
    values (p_user, v_product, p_expires, v_note, v_me, now())
    on conflict (user_id, product) do update
      set expires_at = excluded.expires_at, note = excluded.note, granted_by = excluded.granted_by, granted_at = excluded.granted_at;
    perform public.admin_note(v_me, 'plan.give', p_user, v_product || ' Pro, ' || coalesce('until ' || to_char(p_expires at time zone 'utc', 'YYYY-MM-DD'), 'no end date'));
  end loop;
end $$;

create or replace function public.admin_plan_remove(p_user uuid, p_product text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_me uuid := public.admin_require();
begin
  delete from public.entitlements where user_id = p_user and product = p_product;
  if found then perform public.admin_note(v_me, 'plan.remove', p_user, p_product || ' Pro'); end if;
  -- the older way of lifting Margin's paper limit goes too, or removing the plan would change nothing
  if p_product = 'margin' then
    delete from public.paper_unlimited where user_id = p_user;
    if found then perform public.admin_note(v_me, 'plan.remove', p_user, 'unlimited papers'); end if;
  end if;
end $$;

create or replace function public.admin_papers_reset(p_user uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := public.admin_require();
  v_email text;
  v_removed integer;
begin
  select email into v_email from auth.users where id = p_user;
  if coalesce(v_email, '') = '' then raise exception 'margin:nobody'; end if;
  delete from public.paper_usage where email_key = public.paper_email_key(v_email);
  get diagnostics v_removed = row_count;
  perform public.admin_note(v_me, 'papers.reset', p_user, v_removed || ' cleared');
  return v_removed;
end $$;

-- Ends every session. An access token already handed out still works in the apps for up to an hour.
create or replace function public.admin_sign_out(p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_me uuid := public.admin_require();
begin
  perform public.admin_target(p_user);
  delete from auth.sessions where user_id = p_user;
  perform public.admin_note(v_me, 'account.signout', p_user);
end $$;

create or replace function public.admin_suspend(p_user uuid, p_on boolean, p_reason text default '') returns void
language plpgsql security definer set search_path = '' as $$
declare v_me uuid := public.admin_require(false, true);
begin
  if p_on is null then raise exception 'margin:plan'; end if;
  perform public.admin_target(p_user);
  update auth.users set banned_until = case when p_on then now() + interval '100 years' end where id = p_user;
  if p_on then delete from auth.sessions where user_id = p_user; end if;
  perform public.admin_note(v_me, case when p_on then 'account.suspend' else 'account.restore' end, p_user, btrim(coalesce(p_reason, '')));
end $$;

-- The address has to be typed again, so a slip cannot delete the wrong account.
create or replace function public.admin_delete_user(p_user uuid, p_confirm text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := public.admin_require(false, true);
  v_email text := public.admin_target(p_user);
begin
  if v_email = '' or lower(btrim(coalesce(p_confirm, ''))) <> lower(v_email) then raise exception 'margin:confirm'; end if;
  delete from auth.users where id = p_user;
  perform public.admin_note(v_me, 'account.delete', p_user);
end $$;

create or replace function public.admin_group_delete(p_group uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := public.admin_require(false, true);
  v_name text;
begin
  delete from public.groups where id = p_group returning name into v_name;
  if v_name is null then raise exception 'margin:nobody'; end if;
  perform public.admin_note(v_me, 'group.delete', null, v_name);
end $$;

-- ---------- admins (owners only) ----------
create or replace function public.admin_add(p_email text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := public.admin_require(true, true);
  v_user uuid;
begin
  -- Only an account that has proved it owns the address.
  select id into v_user from auth.users
   where lower(email) = lower(btrim(coalesce(p_email, ''))) and email_confirmed_at is not null and coalesce(banned_until <= now(), true);
  if v_user is null then raise exception 'margin:nobody'; end if;
  insert into public.admins (user_id, role, added_by) values (v_user, 'admin', v_me) on conflict (user_id) do nothing;
  if not found then raise exception 'margin:already'; end if;
  perform public.admin_note(v_me, 'admin.add', v_user);
end $$;

create or replace function public.admin_remove(p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_me uuid := public.admin_require(true, true);
begin
  delete from public.admins where user_id = p_user and role <> 'owner';
  if not found then raise exception 'margin:target_admin'; end if;
  perform public.admin_note(v_me, 'admin.remove', p_user);
end $$;

-- ---------- noticing changes ----------
-- p_body is what was fetched, or null if that did not work. Returns true when something new was recorded.
-- Called only by admin_watch() in watch.sql.
create or replace function public.admin_watch_record(p_source text, p_body text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_kind text := split_part(p_source, ':', 1);
  v_name text := split_part(p_source, ':', 2);
  v_mark text;
  v_text text := '';
  v_title text;
  v_url text;
  v_last text;
  v_old text;
  v_notes text := '';
begin
  if v_kind = 'release' and v_name in ('margin', 'indent', 'fluent') then
    v_mark := substring(p_body from '^version: ([0-9]+[.][0-9]+[.][0-9]+)[[:space:]]');
    v_title := initcap(v_name) || ' ' || v_mark || ' released';
    v_url := 'https://github.com/DisarmedOne/' || initcap(v_name) || '/releases/tag/v' || v_mark;
  elsif v_kind = 'page' and v_name in ('privacy', 'terms') then
    -- only the words inside <main>, so a new menu or style is not a change
    v_text := btrim(regexp_replace(regexp_replace(coalesce(substring(p_body from '<main[^>]*>(.*)</main>'), ''), '<[^>]*>', ' ', 'g'), '[[:space:]]+', ' ', 'g'));
    if char_length(v_text) >= 200 then v_mark := md5(v_text); end if; -- shorter is an error page
    v_title := case v_name when 'privacy' then 'Privacy policy changed' else 'Terms changed' end;
    v_url := 'https://steelfable.com/' || v_name || '/';
  else
    raise exception 'margin:source';
  end if;

  perform pg_advisory_xact_lock(hashtext('admin_watch'));
  insert into public.admin_watch_state (source, checked_at, ok) values (p_source, now(), v_mark is not null)
    on conflict (source) do update set checked_at = excluded.checked_at, ok = excluded.ok;
  if v_mark is null then return false; end if;

  select mark, content into v_last, v_old from public.admin_events where source = p_source order by id desc limit 1;
  if v_mark = v_last then return false; end if;
  -- a version seen before is not news again; a page changed back to older words is
  if v_kind = 'release' and exists (select 1 from public.admin_events where source = p_source and mark = v_mark) then return false; end if;
  insert into public.admin_events (source, mark, title, url, content, baseline)
  values (p_source, v_mark, v_title, v_url, v_text, v_last is null);
  if v_last is null then return false; end if;

  -- A newer change replaces the drafts still waiting for the same thing, so only the latest one is left to send.
  update public.admin_drafts set status = 'discarded'
   where status = 'waiting' and (
     (v_kind = 'release' and sender = 'updates@steelfable.com' and reason like initcap(v_name) || ' %')
     or (v_kind = 'page' and reason = v_title));

  -- A ready-made draft. Its [square brackets] have to be filled in or deleted before it can be sent.
  if v_kind = 'release' then
    insert into public.admin_drafts (sender, subject, body, reason) values ('updates@steelfable.com',
      initcap(v_name) || ' ' || v_mark || ' is out',
      E'Hi {name},\n\n' || initcap(v_name) || ' ' || v_mark || E' is ready.\n\nWhat changed:\n[One or two lines, or delete this part]\n\n'
        || E'To update, restart the app, or use Check for updates in its settings.\n\nQuestions? Just reply to this email.',
      v_title);
  else
    -- sentences that are in the new text but not in the old one, to help write the summary
    select coalesce(left(string_agg('- ' || s, E'\n' order by n), 3900), '') into v_notes
      from unnest(string_to_array(regexp_replace(v_text, '([.!?]) ', E'\\1\n', 'g'), E'\n')) with ordinality as x(s, n)
     where strpos(v_old, s) = 0;
    insert into public.admin_drafts (sender, subject, body, reason, notes) values (
      case v_name when 'privacy' then 'privacy@steelfable.com' else 'hello@steelfable.com' end,
      case v_name when 'privacy' then 'We updated our privacy policy' else 'We updated our terms' end,
      E'Hi {name},\n\nWe updated the Steelfable ' || case v_name when 'privacy' then 'privacy policy' else 'terms' end
        || case v_name when 'terms' then '. The new terms apply from [date]' else '' end
        || E'. Here is what changed:\n\n[Each change in one or two plain lines]\n\nRead it in full: ' || v_url || E'\n\nQuestions? Just reply to this email.',
      v_title,
      case when v_notes = '' then 'No new sentences, so text was probably only removed. Check the page.'
           else E'New or reworded since the last check (removed text is not listed):\n' || v_notes end);
  end if;
  return true;
end $$;

-- ---------- automatic welcome emails ----------
-- Notes who is due one, then hands out a one-time code for up to 5 of them. Called by auto_mail_run() in automail.sql.
create or replace function public.auto_mail_queue() returns table (mail_id bigint, token text)
language plpgsql security definer set search_path = '' as $$
declare
  v_since timestamptz := (select at from public.auto_mail_since);
  v_left bigint;
  v_id bigint;
  v_token text;
begin
  perform pg_advisory_xact_lock(hashtext('admin_mail'));

  -- a new account, once its address is proven and the first-name question is answered or skipped
  insert into public.auto_mail (user_id, kind)
  select u.id, 'welcome' from auth.users u
   where u.created_at >= v_since and u.email_confirmed_at is not null and coalesce(u.email, '') <> ''
     and coalesce(u.banned_until <= now(), true) and u.raw_user_meta_data ->> 'name_asked' = 'true'
  on conflict do nothing;

  -- plans given since then, one email for all that are new at once. A changed end date keeps mailed_at.
  with fresh as (
    update public.entitlements e set mailed_at = now()
     where e.mailed_at is null and e.granted_at >= v_since and (e.expires_at is null or e.expires_at > now())
       and exists (select 1 from auth.users u where u.id = e.user_id and u.email_confirmed_at is not null and coalesce(u.email, '') <> '')
    returning e.user_id, e.product)
  insert into public.auto_mail (user_id, kind, products)
  select f.user_id, 'pro', array_agg(f.product order by f.product) from fresh f group by f.user_id;

  with bought as (
    update public.paid_subscriptions s set mailed_at = now()
     where s.mailed_at is null and s.status in ('active', 'trialing') and s.paid_until > now()
       and exists (select 1 from auth.users u where u.id = s.user_id and u.email_confirmed_at is not null and coalesce(u.email, '') <> '')
    returning s.user_id, s.products)
  insert into public.auto_mail (user_id, kind, products)
  select b.user_id, 'pro', b.products from bought b;

  -- 70, not Resend's 100: the rest stays free for sign-in codes and the contact form
  v_left := 70 - (select coalesce(sum(l.recipients), 0) from public.admin_mail_log l where l.at > now() - interval '24 hours' and l.sent is distinct from false)
    - (select count(*) from public.auto_mail where taken_at > now() - interval '24 hours' and sent is distinct from false);

  for v_id in
    select a.id from public.auto_mail a
     where a.sent is null and a.taken_at is null and a.tries < 3 and a.created_at > now() - interval '3 days'
       and (a.tried_at is null or a.tried_at < now() - interval '10 minutes')
     order by a.id limit greatest(least(v_left, 5), 0)
  loop
    v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
    update public.auto_mail a set token_hash = sha256(convert_to(v_token, 'UTF8')), tried_at = now(), tries = a.tries + 1 where a.id = v_id;
    mail_id := v_id;
    token := v_token;
    return next;
  end loop;
end $$;

-- For the website's server. Open to anyone, but useless without the one-time code, which works once
-- and for 10 minutes.
create or replace function public.auto_mail_take(p_id bigint, p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_mail public.auto_mail;
  v_user auth.users;
  v_plans jsonb;
begin
  update public.auto_mail set taken_at = now()
   where id = p_id and token_hash = sha256(convert_to(coalesce(p_token, ''), 'UTF8')) and taken_at is null and sent is null
     and tried_at > now() - interval '10 minutes'
  returning * into v_mail;
  if v_mail.id is null then return null; end if;

  select * into v_user from auth.users u
   where u.id = v_mail.user_id and u.email_confirmed_at is not null and coalesce(u.email, '') <> '' and coalesce(u.banned_until <= now(), true);
  -- only plans still held
  select jsonb_agg(jsonb_build_object('product', a.product, 'expiresAt', a.expires_at, 'renews', a.renews) order by a.product) into v_plans
    from public.plan_access(v_mail.user_id) a
   where a.product = any (v_mail.products);
  if v_user.id is null or (v_mail.kind = 'pro' and v_plans is null) then
    update public.auto_mail set sent = false where id = p_id;
    return null;
  end if;
  return jsonb_build_object('kind', v_mail.kind, 'email', v_user.email, 'name', v_user.raw_user_meta_data ->> 'display_name',
    'plans', coalesce(v_plans, '[]'::jsonb));
end $$;

create or replace function public.auto_mail_done(p_id bigint, p_token text, p_sent boolean) returns void
language sql security definer set search_path = '' as $$
  -- a clear "not sent" is tried again, up to 3 times
  update public.auto_mail
     set sent = case when p_sent then true when tries >= 3 then false end,
         taken_at = case when p_sent or tries >= 3 then taken_at end
   where id = p_id and token_hash = sha256(convert_to(coalesce(p_token, ''), 'UTF8')) and taken_at is not null and sent is null and p_sent is not null
$$;

-- ---------- payment notices ----------
-- The website's server passes on what Paddle sent, byte for byte. Anyone can call this, so nothing is
-- believed until the signature matches the secret kept in Supabase Vault under the name
-- paddle_webhook_secret. Returns: applied, stale, ignored, duplicate, unmatched, bad_signature or not_set_up.
create or replace function public.paddle_event(p_signature text, p_body text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_secret text;
  v_ts text := substring(coalesce(p_signature, '') from '(?:^|;)ts=([0-9]{1,12})(?:;|$)');
  v_expected bytea;
  v_event jsonb;
  v_data jsonb;
  v_id text;
  v_type text;
  v_at timestamptz;
  v_sub text;
  v_status text;
  v_products text[];
  v_user uuid;
  v_change text;
  v_old public.paid_subscriptions;
  v_outcome text;
begin
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'paddle_webhook_secret';
  if coalesce(v_secret, '') = '' then return 'not_set_up'; end if;
  if v_ts is null or p_body is null or length(p_body) > 100000 or length(p_signature) > 1000
     or abs(extract(epoch from now()) - v_ts::bigint) > 300 then return 'bad_signature'; end if;
  v_expected := sha256(convert_to(encode(extensions.hmac(v_ts || ':' || p_body, v_secret, 'sha256'), 'hex'), 'UTF8'));
  -- more than one h1 is sent while a secret is being replaced
  if not exists (select 1 from regexp_matches(p_signature, '(?:^|;)h1=([0-9a-f]{64})', 'g') m where sha256(convert_to(m[1], 'UTF8')) = v_expected) then
    return 'bad_signature';
  end if;

  v_event := p_body::jsonb;
  v_data := v_event -> 'data';
  v_id := v_event ->> 'event_id';
  v_type := v_event ->> 'event_type';
  v_at := (v_event ->> 'occurred_at')::timestamptz;
  -- one notice at a time, so two for the same subscription cannot cross
  perform pg_advisory_xact_lock(hashtext('paddle_event'));
  -- an unmatched notice is looked at again each time it is resent
  if exists (select 1 from public.payment_events where event_id = v_id and outcome <> 'unmatched') then return 'duplicate'; end if;

  if v_type not like 'subscription.%' then
    v_outcome := 'ignored';
  else
    v_sub := v_data ->> 'id';
    v_status := v_data ->> 'status';
    select * into v_old from public.paid_subscriptions where id = v_sub;
    select array_agg(distinct pp.product order by pp.product) into v_products
      from jsonb_array_elements(case when jsonb_typeof(v_data -> 'items') = 'array' then v_data -> 'items' else '[]'::jsonb end) i
      join public.payment_prices pp on pp.price_id = i -> 'price' ->> 'id';
    -- who it is for is fixed by the first notice. Later ones cannot move it to another account.
    if v_old.id is null then
      select u.id into v_user from auth.users u where u.id::text = lower(v_data -> 'custom_data' ->> 'user_id');
    else
      v_user := v_old.user_id;
    end if;
    -- an ended subscription is applied even if its price is no longer listed
    if v_status in ('canceled', 'paused') then v_products := coalesce(v_products, v_old.products); end if;

    if v_old.id is not null and v_old.occurred_at >= v_at then
      v_outcome := 'stale';
    elsif v_sub is null or v_status is null or v_products is null or (v_old.id is null and v_user is null) then
      v_outcome := 'unmatched';
    else
      v_change := v_data -> 'scheduled_change' ->> 'action';
      insert into public.paid_subscriptions as s (id, user_id, products, status, paid_until, renews, occurred_at)
      values (v_sub, v_user, v_products, v_status,
        coalesce(case when v_change in ('cancel', 'pause') then (v_data -> 'scheduled_change' ->> 'effective_at')::timestamptz end,
                 (v_data -> 'current_billing_period' ->> 'ends_at')::timestamptz),
        v_status in ('active', 'trialing', 'past_due') and coalesce(v_change, '') not in ('cancel', 'pause'), v_at)
      on conflict (id) do update set products = excluded.products, status = excluded.status, paid_until = excluded.paid_until,
        renews = excluded.renews, occurred_at = excluded.occurred_at;
      v_outcome := 'applied';
    end if;
  end if;

  insert into public.payment_events (event_id, event_type, subscription_id, occurred_at, outcome)
  values (v_id, v_type, v_sub, v_at, v_outcome)
  on conflict (event_id) do update set outcome = excluded.outcome, received_at = now();
  return v_outcome;
end $$;

-- ---------- email ----------
-- Picks the recipients here, from real accounts, so the website can never send to an arbitrary address.
-- p_user is one account; leave it out to write to every account (needs a fresh code).
-- p_draft says which waiting draft this is. It is taken here, in the same step, so it cannot go out twice.
drop function if exists public.admin_mail_start(text, text, uuid);
create or replace function public.admin_mail_start(p_sender text, p_subject text, p_user uuid default null, p_draft bigint default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := public.admin_require(false, p_user is null);
  v_emails text[];
  v_today integer;
  v_id bigint;
begin
  select array_agg(email order by created_at) into v_emails from auth.users
   where coalesce(email, '') <> '' and email_confirmed_at is not null
     and (p_user is null and coalesce(banned_until <= now(), true) or id = p_user);
  if v_emails is null then return jsonb_build_object('error', 'nobody'); end if;
  -- One send at a time, so two together cannot both pass the daily limit.
  perform pg_advisory_xact_lock(hashtext('admin_mail'));
  -- 90 of Resend's 100 free emails a day: the rest stays free for sign-in codes.
  select coalesce(sum(recipients), 0) + (select count(*) from public.auto_mail where taken_at > now() - interval '24 hours' and sent is distinct from false)
    into v_today from public.admin_mail_log where at > now() - interval '24 hours' and sent is distinct from false;
  if v_today + cardinality(v_emails) > 90 then
    return jsonb_build_object('error', 'limit', 'left', greatest(90 - v_today, 0), 'needed', cardinality(v_emails));
  end if;
  if p_draft is not null then
    -- a draft is for everyone, so a test to one account never uses it up
    if p_user is not null then raise exception 'margin:draft'; end if;
    update public.admin_drafts set status = 'sent' where id = p_draft and status = 'waiting';
    if not found then return jsonb_build_object('error', 'draft'); end if;
  end if;
  insert into public.admin_mail_log (admin_id, sender, subject, to_everyone, recipients, draft_id)
  values (v_me, left(p_sender, 100), left(p_subject, 200), p_user is null, cardinality(v_emails), p_draft)
  returning id into v_id;
  perform public.admin_note(v_me, 'mail.send', p_user, case when p_user is null then 'everyone: ' else '' end || p_subject);
  -- names: address to first name, for {name} in the message. Only those who gave one are listed.
  return jsonb_build_object('id', v_id, 'emails', to_jsonb(v_emails), 'names', coalesce(
    (select jsonb_object_agg(email, raw_user_meta_data ->> 'display_name') from auth.users
      where email = any (v_emails) and coalesce(raw_user_meta_data ->> 'display_name', '') <> ''), '{}'::jsonb));
end $$;

create or replace function public.admin_mail_done(p_id bigint, p_sent boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := public.admin_require();
  v_draft bigint;
begin
  update public.admin_mail_log set sent = p_sent where id = p_id and admin_id = v_me and sent is null returning draft_id into v_draft;
  -- Only a clear "not sent" puts a draft back. An unknown result leaves it used, so it is not sent twice.
  if p_sent is false then update public.admin_drafts set status = 'waiting' where id = v_draft and status = 'sent'; end if;
end $$;

create or replace function public.admin_draft_discard(p_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := public.admin_require();
  v_subject text;
begin
  update public.admin_drafts set status = 'discarded' where id = p_id and status = 'waiting' returning subject into v_subject;
  if v_subject is null then raise exception 'margin:draft'; end if;
  perform public.admin_note(v_me, 'draft.discard', null, v_subject);
end $$;

-- Everything starts closed, then only what a signed-in person may call is opened.
revoke all on function
  public.admin_require(boolean, boolean), public.admin_note(uuid, text, uuid, text), public.admin_target(uuid),
  public.admin_watch_record(text, text), public.plan_access(uuid), public.paid_block_delete(), public.paddle_event(text, text), public.auto_mail_queue(), public.auto_mail_take(bigint, text), public.auto_mail_done(bigint, text, boolean),
  public.admin_status(), public.my_plans(), public.my_subscriptions(), public.admin_overview(), public.admin_users(text, text, integer, uuid),
  public.admin_admins(), public.admin_groups(text, integer), public.admin_activity(integer),
  public.admin_plan_set(uuid, text[], timestamptz, text), public.admin_plan_remove(uuid, text), public.admin_papers_reset(uuid),
  public.admin_sign_out(uuid), public.admin_suspend(uuid, boolean, text), public.admin_delete_user(uuid, text),
  public.admin_group_delete(uuid), public.admin_add(text), public.admin_remove(uuid),
  public.admin_mail_start(text, text, uuid, bigint), public.admin_mail_done(bigint, boolean), public.admin_draft_discard(bigint)
from public, anon, authenticated;
grant execute on function
  public.admin_status(), public.my_plans(), public.my_subscriptions(), public.admin_overview(), public.admin_users(text, text, integer, uuid),
  public.admin_admins(), public.admin_groups(text, integer), public.admin_activity(integer),
  public.admin_plan_set(uuid, text[], timestamptz, text), public.admin_plan_remove(uuid, text), public.admin_papers_reset(uuid),
  public.admin_sign_out(uuid), public.admin_suspend(uuid, boolean, text), public.admin_delete_user(uuid, text),
  public.admin_group_delete(uuid), public.admin_add(text), public.admin_remove(uuid),
  public.admin_mail_start(text, text, uuid, bigint), public.admin_mail_done(bigint, boolean), public.admin_draft_discard(bigint)
to authenticated;

-- the website's server has no sign-in; the one-time code is what protects these two
grant execute on function public.auto_mail_take(bigint, text), public.auto_mail_done(bigint, text, boolean) to anon;
-- Paddle has no sign-in either; its signature is what protects this one
grant execute on function public.paddle_event(text, text) to anon;

notify pgrst, 'reload schema';
