-- Two more automatic emails: "your payment did not go through" and "you started checkout and did not finish".
-- Run after admin.sql and automail.sql (SQL Editor > New query > Run). Safe to run again.
-- It replaces auto_mail_queue() and auto_mail_take() from admin.sql; keep them the same as here.

alter table public.auto_mail drop constraint if exists auto_mail_kind_check;
alter table public.auto_mail add constraint auto_mail_kind_check check (kind in ('welcome', 'pro', 'payment_failed', 'checkout'));

-- set when a failed-payment email has gone for the current failure; cleared when the payment recovers
alter table public.paid_subscriptions add column if not exists past_due_mailed_at timestamptz;

-- The last time an account opened checkout: one row per account, no payment details, no address.
create table if not exists public.checkout_starts (
  user_id uuid primary key references auth.users (id) on delete cascade,
  product text not null check (product ~ '^[a-z]{3,10}$'),
  started_at timestamptz not null default now(),
  mailed_at timestamptz
);
alter table public.checkout_starts enable row level security;
revoke all on public.checkout_starts from anon, authenticated;

-- Called by the account page just before it opens checkout. A reminder goes at most once in 14 days.
create or replace function public.checkout_started(p_product text) returns void
language sql security definer set search_path = '' as $$
  insert into public.checkout_starts (user_id, product) select auth.uid(), p_product where auth.uid() is not null
  on conflict (user_id) do update set product = excluded.product, started_at = now(),
    mailed_at = case when public.checkout_starts.mailed_at < now() - interval '14 days' then null else public.checkout_starts.mailed_at end
$$;
revoke all on function public.checkout_started(text) from public, anon;
grant execute on function public.checkout_started(text) to authenticated;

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

  -- a renewal that failed: one email per failure
  update public.paid_subscriptions set past_due_mailed_at = null where status <> 'past_due' and past_due_mailed_at is not null;
  with failed as (
    update public.paid_subscriptions s set past_due_mailed_at = now()
     where s.status = 'past_due' and s.past_due_mailed_at is null and s.user_id is not null
       and exists (select 1 from auth.users u where u.id = s.user_id and u.email_confirmed_at is not null and coalesce(u.email, '') <> '')
    returning s.user_id, s.products)
  insert into public.auto_mail (user_id, kind, products)
  select f.user_id, 'payment_failed', f.products from failed f;

  -- checkout opened two hours ago or more (not older than two days) by an account that has no plan
  with left_open as (
    update public.checkout_starts c set mailed_at = now()
     where c.mailed_at is null and c.started_at < now() - interval '2 hours' and c.started_at > now() - interval '2 days'
       and exists (select 1 from auth.users u where u.id = c.user_id and u.email_confirmed_at is not null and coalesce(u.email, '') <> '' and coalesce(u.banned_until <= now(), true))
       and not exists (select 1 from public.plan_access(c.user_id))
    returning c.user_id, c.product)
  insert into public.auto_mail (user_id, kind, products)
  select l.user_id, 'checkout', array[l.product] from left_open l;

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
  -- the checkout reminder is dropped if the account got a plan in the meantime
  if v_mail.kind = 'checkout' and exists (select 1 from public.plan_access(v_mail.user_id)) then
    update public.auto_mail set sent = false where id = p_id;
    return null;
  end if;
  return jsonb_build_object('kind', v_mail.kind, 'email', v_user.email, 'name', v_user.raw_user_meta_data ->> 'display_name',
    'plans', coalesce(v_plans, '[]'::jsonb), 'products', to_jsonb(v_mail.products));
end $$;

revoke all on function public.auto_mail_queue() from public, anon, authenticated;
grant execute on function public.auto_mail_take(bigint, text) to anon;
notify pgrst, 'reload schema';
