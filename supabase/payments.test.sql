-- Checks the payment rules with made-up accounts, payments and a made-up signing secret.
-- Run after admin.sql, one block at a time, each in a new SQL Editor query. Each always ends in an
-- "error": that is how it throws the test data away. Success reads: ... PASSED (nothing was kept)
-- Do not run it once the real paddle_webhook_secret is in the Vault: the made-up one cannot be added.

-- ---------- part 1 ----------
do $$
declare
  boss uuid := gen_random_uuid(); buyer uuid := gen_random_uuid(); other uuid := gen_random_uuid(); boss_s uuid := gen_random_uuid();
  key text := 'pdl_ntfset_made_up_for_this_test';
  r jsonb; got text; n bigint := extract(epoch from now())::bigint;
begin
  create function pg_temp.ev(p_id text, p_type text, p_at interval, p_data jsonb) returns text language sql as $f$
    select jsonb_build_object('event_id', p_id, 'event_type', p_type, 'occurred_at', now() + p_at, 'data', p_data)::text $f$;
  create function pg_temp.sig(p_body text, p_key text, p_ts bigint) returns text language sql as $f$
    select 'ts=' || p_ts || ';h1=' || encode(extensions.hmac(p_ts || ':' || p_body, p_key, 'sha256'), 'hex') $f$;
  create function pg_temp.go(p_body text) returns text language sql as $f$
    select public.paddle_event(pg_temp.sig(p_body, 'pdl_ntfset_made_up_for_this_test', extract(epoch from now())::bigint), p_body) $f$;
  create function pg_temp.sub(p_sub text, p_user uuid, p_price text, p_status text, p_ends interval, p_change jsonb default null) returns jsonb language sql as $f$
    select jsonb_build_object('id', p_sub, 'status', p_status, 'items', jsonb_build_array(jsonb_build_object('price', jsonb_build_object('id', p_price))),
      'custom_data', jsonb_build_object('user_id', p_user), 'scheduled_change', p_change,
      'current_billing_period', case when p_status in ('canceled', 'paused') then null else jsonb_build_object('ends_at', now() + p_ends) end) $f$;

  insert into auth.users (id, aud, role, email, email_confirmed_at, created_at)
    select x, 'authenticated', 'authenticated', x || '@test.invalid', now(), now() - interval '2 days' from unnest(array[boss, buyer, other]) x;
  insert into auth.sessions (id, user_id, created_at, updated_at) values (boss_s, boss, now(), now());
  insert into public.admins (user_id, role) values (boss, 'owner');
  delete from public.auto_mail; delete from public.admin_mail_log; delete from public.entitlements;
  insert into public.payment_prices values ('pri_m', 'margin'), ('pri_max', 'margin'), ('pri_max', 'indent'), ('pri_max', 'fluent');

  got := pg_temp.ev('evt_1', 'subscription.created', '0', pg_temp.sub('sub_1', buyer, 'pri_m', 'active', '30 days'));
  assert public.paddle_event(pg_temp.sig(got, key, n), got) = 'not_set_up', 'no secret, nothing believed';
  perform vault.create_secret(key, 'paddle_webhook_secret');
  assert public.paddle_event(pg_temp.sig(got, 'wrong', n), got) = 'bad_signature', 'wrong key';
  assert public.paddle_event(pg_temp.sig(got, key, n), got || ' ') = 'bad_signature', 'changed body';
  assert public.paddle_event(pg_temp.sig(got, key, n - 600), got) = 'bad_signature', 'old notice replayed';
  assert public.paddle_event(null, got) = 'bad_signature' and public.paddle_event('ts=1', got) = 'bad_signature', 'no signature';
  assert not exists (select 1 from public.paid_subscriptions where id = 'sub_1'), 'nothing written';
  assert public.paddle_event('ts=' || n || ';h1=' || repeat('0', 64) || ';' || split_part(pg_temp.sig(got, key, n), ';', 2), got) = 'applied', 'second h1 may be the good one';
  assert pg_temp.go(got) = 'duplicate', 'once';

  perform set_config('request.jwt.claims', json_build_object('sub', buyer, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', buyer::text, true);
  r := public.my_plans();
  assert jsonb_array_length(r) = 1 and r -> 0 ->> 'product' = 'margin' and (r -> 0 ->> 'paid')::boolean and (r -> 0 ->> 'renews')::boolean, 'buyer sees it';
  assert public.paper_is_unlimited(), 'paid lifts the paper limit';

  assert pg_temp.go(pg_temp.ev('evt_old', 'subscription.canceled', '-1 hour', pg_temp.sub('sub_1', buyer, 'pri_m', 'canceled', '0'))) = 'stale' and public.paper_is_unlimited(), 'older notice ignored';
  assert pg_temp.go(pg_temp.ev('evt_2', 'subscription.updated', '1 second', pg_temp.sub('sub_1', other, 'pri_m', 'active', '30 days'))) = 'applied', 'update';
  assert (select user_id from public.paid_subscriptions where id = 'sub_1') = buyer, 'cannot be moved to another account';
  begin delete from auth.users where id = buyer; got := 'deleted'; exception when others then got := sqlerrm; end;
  assert got = 'margin:paying', 'no deleting while it renews: ' || got;

  -- the welcome to Pro, once
  create temp table due on commit drop as select * from public.auto_mail_queue();
  assert (select count(*) from due) = 1, 'one welcome to Pro';
  r := public.auto_mail_take((select mail_id from due), (select token from due));
  assert r ->> 'email' = buyer || '@test.invalid' and (r -> 'plans' -> 0 ->> 'renews')::boolean, 'says it renews';
  assert pg_temp.go(pg_temp.ev('evt_3', 'subscription.updated', '2 seconds', pg_temp.sub('sub_1', buyer, 'pri_m', 'active', '60 days'))) = 'applied', 'renewal';
  assert (select count(*) from public.auto_mail_queue()) = 0, 'a renewal sends nothing';

  -- a plan given by an admin lives beside the paid one
  insert into public.entitlements (user_id, product, mailed_at) values (buyer, 'margin', now());
  assert (select count(*) = 1 and bool_and(not paid) from public.plan_access(buyer)), 'longest wins, one row each';
  delete from public.entitlements where user_id = buyer;
  assert (select bool_and(paid) from public.plan_access(buyer)), 'removing the gift keeps what was paid';

  assert pg_temp.go(pg_temp.ev('evt_4', 'subscription.updated', '3 seconds', pg_temp.sub('sub_1', buyer, 'pri_m', 'active', '60 days', jsonb_build_object('action', 'cancel', 'effective_at', now() + interval '10 days')))) = 'applied', 'cancel scheduled';
  assert (select not renews and paid_until = now() + interval '10 days' from public.paid_subscriptions where id = 'sub_1') and public.paper_is_unlimited(), 'kept until the end';

  -- slack for late renewal notices only
  update public.paid_subscriptions set paid_until = now() - interval '1 hour', renews = false where id = 'sub_1';
  assert not public.paper_is_unlimited(), 'cancelled: ends on time';
  update public.paid_subscriptions set paid_until = now() - interval '2 days', renews = true where id = 'sub_1';
  assert public.paper_is_unlimited(), 'late renewal notice: still on';
  update public.paid_subscriptions set paid_until = now() - interval '4 days' where id = 'sub_1';
  assert not public.paper_is_unlimited(), 'but not for ever';

  raise exception 'PAYMENT CHECKS PART 1 PASSED (nothing was kept)';
end $$;

-- ---------- part 2 ----------
do $$
declare
  boss uuid := gen_random_uuid(); buyer uuid := gen_random_uuid(); other uuid := gen_random_uuid(); boss_s uuid := gen_random_uuid();
  r jsonb; got text; n bigint := extract(epoch from now())::bigint;
begin
  create function pg_temp.ev(p_id text, p_type text, p_at interval, p_data jsonb) returns text language sql as $f$
    select jsonb_build_object('event_id', p_id, 'event_type', p_type, 'occurred_at', now() + p_at, 'data', p_data)::text $f$;
  create function pg_temp.go(p_body text) returns text language sql as $f$
    select public.paddle_event('ts=' || extract(epoch from now())::bigint || ';h1=' || encode(extensions.hmac(extract(epoch from now())::bigint || ':' || p_body, 'pdl_ntfset_made_up_for_this_test', 'sha256'), 'hex'), p_body) $f$;
  create function pg_temp.sub(p_sub text, p_user uuid, p_price text, p_status text, p_ends interval) returns jsonb language sql as $f$
    select jsonb_build_object('id', p_sub, 'status', p_status, 'items', jsonb_build_array(jsonb_build_object('price', jsonb_build_object('id', p_price))),
      'custom_data', jsonb_build_object('user_id', p_user), 'scheduled_change', null,
      'current_billing_period', case when p_status in ('canceled', 'paused') then null else jsonb_build_object('ends_at', now() + p_ends) end) $f$;
  insert into auth.users (id, aud, role, email, email_confirmed_at, created_at)
    select x, 'authenticated', 'authenticated', x || '@test.invalid', now(), now() from unnest(array[boss, buyer, other]) x;
  insert into auth.sessions (id, user_id, created_at, updated_at) values (boss_s, boss, now(), now());
  insert into public.admins (user_id, role) values (boss, 'owner');
  delete from public.entitlements;
  insert into public.payment_prices values ('pri_m', 'margin');
  perform vault.create_secret('pdl_ntfset_made_up_for_this_test', 'paddle_webhook_secret');
  perform set_config('request.jwt.claims', json_build_object('sub', buyer, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', buyer::text, true);

  got := pg_temp.go(pg_temp.ev('evt_1', 'subscription.created', '0', pg_temp.sub('sub_1', buyer, 'pri_m', 'active', '30 days')));
  assert got = 'applied', got;
  assert public.paper_is_unlimited(), 'on';
  got := pg_temp.go(pg_temp.ev('evt_old', 'subscription.canceled', '-1 hour', pg_temp.sub('sub_1', buyer, 'pri_m', 'canceled', '0')));
  assert got = 'stale', got;
  assert public.paper_is_unlimited(), 'older notice changed nothing';
  update public.paid_subscriptions set paid_until = now() - interval '4 days' where id = 'sub_1';
  assert not public.paper_is_unlimited(), 'long past';
  got := pg_temp.go(pg_temp.ev('evt_5', 'subscription.updated', '4 seconds', pg_temp.sub('sub_1', buyer, 'pri_m', 'past_due', '5 days')));
  assert got = 'applied', got;
  assert public.paper_is_unlimited(), 'failed payment keeps access to the period end';
  got := pg_temp.go(pg_temp.ev('evt_6', 'subscription.canceled', '5 seconds', pg_temp.sub('sub_1', buyer, 'pri_gone', 'canceled', '0')));
  assert got = 'applied', got;
  assert not public.paper_is_unlimited(), 'ending works even if the price is unlisted';
  assert (select status = 'canceled' and not renews and products = array['margin'] from public.paid_subscriptions where id = 'sub_1'), 'recorded as ended';

  got := pg_temp.ev('evt_7', 'subscription.created', '0', pg_temp.sub('sub_2', other, 'pri_new', 'active', '30 days'));
  assert pg_temp.go(got) = 'unmatched', 'unknown price';
  assert not exists (select 1 from public.paid_subscriptions where id = 'sub_2'), 'unknown price writes nothing';
  insert into public.payment_prices values ('pri_new', 'fluent');
  assert pg_temp.go(got) = 'applied', 'resent after the price is listed';
  assert exists (select 1 from public.paid_subscriptions where id = 'sub_2' and user_id = other and renews), 'now written';
  got := pg_temp.go(pg_temp.ev('evt_8', 'subscription.created', '0', pg_temp.sub('sub_3', gen_random_uuid(), 'pri_m', 'active', '30 days')));
  assert got = 'unmatched', 'unknown account: ' || got;
  got := pg_temp.go(pg_temp.ev('evt_9', 'subscription.created', '0', pg_temp.sub('sub_4', other, 'pri_m', 'active', '30 days') || '{"custom_data":null}'));
  assert got = 'unmatched', 'no account named: ' || got;
  got := pg_temp.go(pg_temp.ev('evt_10', 'transaction.completed', '0', '{"id":"txn_1"}'));
  assert got = 'ignored', got;
  assert (select count(*) from public.paid_subscriptions) = 2, 'only the two real ones';

  perform set_config('request.jwt.claims', json_build_object('sub', boss, 'role', 'authenticated', 'session_id', boss_s, 'aal', 'aal2',
      'amr', json_build_array(json_build_object('method', 'otp', 'timestamp', n), json_build_object('method', 'totp', 'timestamp', n)))::text, true), set_config('request.jwt.claim.sub', boss::text, true);
  r := public.admin_overview();
  assert (r ->> 'unmatchedPayments')::int = 2 and (r -> 'plans' ->> 'fluent')::int = 1 and (r -> 'plans' ->> 'margin')::int = 0, 'dashboard counts: ' || (r -> 'plans')::text || ' ' || (r ->> 'unmatchedPayments');
  r := public.admin_users('', 'plan');
  assert (r ->> 'total')::int = 1 and r -> 'users' -> 0 -> 'paid' -> 0 ->> 'id' = 'sub_2', 'dashboard lists paid';
  begin perform public.admin_delete_user(other, other || '@test.invalid'); got := 'deleted'; exception when others then got := sqlerrm; end;
  assert got = 'margin:paying', 'admin cannot delete a paying account either: ' || got;
  delete from auth.users where id = buyer;
  assert (select user_id is null from public.paid_subscriptions where id = 'sub_1'), 'after ending, deletion works and unlinks';
  assert not exists (select 1 from unnest(array['paid_subscriptions', 'payment_prices', 'payment_events']) t, unnest(array['anon', 'authenticated']) w
    where has_table_privilege(w, 'public.' || t, 'select,insert,update,delete')), 'tables closed';
  raise exception 'PAYMENT CHECKS PART 2 PASSED (nothing was kept)';
end $$;
