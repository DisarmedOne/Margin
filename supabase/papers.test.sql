-- Checks the paper limit with made-up users, then undoes everything.
-- Run after papers.sql, in a new SQL Editor query. It always ends in an "error": that is how it
-- throws the test data away. Success reads: ALL PAPER CHECKS PASSED (nothing was kept)
do $$
declare
  ann uuid := gen_random_uuid();
  again uuid := gen_random_uuid();
  bob uuid := gen_random_uuid();
  tag text := replace(gen_random_uuid()::text, '-', '');
  r jsonb;
  i integer;
  stopped boolean;
  rita uuid; nina uuid; omar uuid; piet uuid; extra uuid;
  ref_code text;
begin
  insert into auth.users (id, aud, role, email) values
    (ann, 'authenticated', 'authenticated', 'ann.' || tag || '@gmail.com'),
    (bob, 'authenticated', 'authenticated', 'bob' || tag || '@test.invalid');

  perform set_config('request.jwt.claims', json_build_object('sub', ann, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', ann::text, true);
  assert public.paper_status() ->> 'used' = '0', 'starts empty';
  for i in 1..3 loop
    r := public.paper_claim(repeat(i::text, 64));
    assert (r ->> 'used')::int = i and not r ? 'error', 'claim counts';
  end loop;
  assert public.paper_claim(repeat('6', 64)) ->> 'error' = 'full', 'fourth is refused';
  r := public.paper_claim(repeat('1', 64));
  assert not r ? 'error' and r ->> 'used' = '3', 'the same file takes no second place';
  assert (public.paper_status(repeat('1', 64)) ->> 'known')::boolean, 'known file';
  assert not (public.paper_status(repeat('7', 64)) ->> 'known')::boolean, 'unknown file';
  stopped := false;
  begin perform public.paper_claim('not a fingerprint'); exception when others then stopped := sqlerrm = 'margin:paper'; end;
  assert stopped, 'bad fingerprint';

  -- Ann deletes the account and signs up again with another spelling of the same inbox: still full
  delete from auth.users where id = ann;
  insert into auth.users (id, aud, role, email) values (again, 'authenticated', 'authenticated', 'A.N.N' || tag || '+new@googlemail.com');
  perform set_config('request.jwt.claims', json_build_object('sub', again, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', again::text, true);
  assert public.paper_status() ->> 'used' = '3', 'count survives deletion and respelling';

  -- Bob has his own three
  perform set_config('request.jwt.claims', json_build_object('sub', bob, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', bob::text, true);
  assert public.paper_status() ->> 'used' = '0', 'separate people, separate counts';

  -- An account marked unlimited goes past three; nobody can mark themselves
  insert into public.paper_unlimited (user_id) values (bob);
  for i in 1..5 loop
    assert not public.paper_claim(repeat(i::text, 64)) ? 'error', 'unlimited account is never full';
  end loop;
  assert (public.paper_status() ->> 'unlimited')::boolean, 'says so';
  assert not has_table_privilege('authenticated', 'public.paper_unlimited', 'insert'), 'nobody can lift their own limit';
  assert not has_function_privilege('authenticated', 'public.paper_is_unlimited()', 'execute'), 'unlimited helper closed';

  assert not has_table_privilege('authenticated', 'public.paper_usage', 'select'), 'counts closed';
  assert not has_table_privilege('authenticated', 'public.paper_secret', 'select'), 'secret closed';
  assert not has_function_privilege('anon', 'public.paper_claim(text)', 'execute'), 'signed-out users cannot call';
  assert not has_function_privilege('authenticated', 'public.paper_email_key(text)', 'execute'), 'helpers closed';

  -- Invites. Each person below is a made-up user; the two set_config lines switch who is signed in.
  rita := gen_random_uuid(); nina := gen_random_uuid(); omar := gen_random_uuid(); piet := gen_random_uuid();
  insert into auth.users (id, aud, role, email) values
    (rita, 'authenticated', 'authenticated', 'rita' || tag || '@test.invalid'),
    (nina, 'authenticated', 'authenticated', 'nina' || tag || '@test.invalid'),
    (omar, 'authenticated', 'authenticated', 'omar' || tag || '@test.invalid');
  insert into auth.users (id, aud, role, email, created_at) values
    (piet, 'authenticated', 'authenticated', 'piet' || tag || '@test.invalid', now() - interval '10 days');

  perform set_config('request.jwt.claims', json_build_object('sub', rita, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', rita::text, true);
  r := public.referral_code(repeat('a', 64));
  ref_code := r ->> 'code';
  assert ref_code ~ '^[A-HJ-NP-Z2-9]{8}$' and r ->> 'earned' = '0', 'code made';
  assert public.referral_code() ->> 'code' = ref_code, 'the same code every time';
  assert public.referral_redeem(ref_code, repeat('a', 64)) ->> 'error' = 'self', 'no inviting yourself';

  perform set_config('request.jwt.claims', json_build_object('sub', nina, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', nina::text, true);
  assert public.referral_redeem('NOPE2345', repeat('b', 64)) ->> 'error' = 'code', 'unknown code';
  r := public.referral_redeem(lower(ref_code), repeat('b', 64));
  assert (r ->> 'ok')::boolean and (r ->> 'credited')::boolean, 'a new person on a new device counts';
  assert public.referral_redeem(ref_code, repeat('b', 64)) ->> 'error' = 'used', 'only once';

  perform set_config('request.jwt.claims', json_build_object('sub', omar, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', omar::text, true);
  assert public.referral_redeem(ref_code, repeat('a', 64)) ->> 'error' = 'device', 'not on the inviter''s device';

  perform set_config('request.jwt.claims', json_build_object('sub', piet, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', piet::text, true);
  assert public.referral_redeem(ref_code, repeat('c', 64)) ->> 'error' = 'old', 'only new accounts';

  -- Rita now has one extra paper; at most five, however many come
  perform set_config('request.jwt.claims', json_build_object('sub', rita, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', rita::text, true);
  assert public.paper_status() ->> 'max' = '4', 'one invite, one more paper';
  for i in 1..6 loop
    insert into auth.users (id, aud, role, email) values (gen_random_uuid(), 'authenticated', 'authenticated', 'x' || i || tag || '@test.invalid') returning id into extra;
    perform set_config('request.jwt.claims', json_build_object('sub', extra, 'role', 'authenticated')::text, true);
    perform set_config('request.jwt.claim.sub', extra::text, true);
    assert (public.referral_redeem(ref_code, encode(sha256(convert_to('cap' || i || tag, 'UTF8')), 'hex')) ->> 'ok')::boolean, 'more invites';
  end loop;
  perform set_config('request.jwt.claims', json_build_object('sub', rita, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', rita::text, true);
  assert public.referral_code() ->> 'earned' = '5' and public.paper_status() ->> 'max' = '8', 'capped at five';
  for i in 1..9 loop perform public.paper_claim(repeat(to_hex(i), 64)); end loop;
  assert public.paper_claim(repeat('e', 64)) ->> 'error' = 'full', 'full at eight';

  -- Many invites for one person from one network within an hour: the fourth is held
  delete from public.referrals where referrer_key = (select c.email_key from public.referral_codes c where c.code = ref_code);
  perform set_config('request.headers', '{"x-forwarded-for": "203.0.113.9"}', true);
  for i in 1..4 loop
    insert into auth.users (id, aud, role, email) values (gen_random_uuid(), 'authenticated', 'authenticated', 'y' || i || tag || '@test.invalid') returning id into extra;
    perform set_config('request.jwt.claims', json_build_object('sub', extra, 'role', 'authenticated')::text, true);
    perform set_config('request.jwt.claim.sub', extra::text, true);
    r := public.referral_redeem(ref_code, encode(sha256(convert_to('ip' || i || tag, 'UTF8')), 'hex'));
    assert (r ->> 'credited')::boolean = (i < 4), 'held from the fourth on one network';
  end loop;
  perform set_config('request.headers', '', true);

  stopped := false;
  begin perform public.referral_seen('not a device'); exception when others then stopped := sqlerrm = 'margin:device'; end;
  assert stopped, 'bad device';
  assert not has_table_privilege('authenticated', 'public.referrals', 'select'), 'invites closed';
  assert not has_table_privilege('authenticated', 'public.referral_codes', 'select'), 'codes closed';
  assert not has_function_privilege('authenticated', 'public.paper_limit(bytea)', 'execute'), 'limit helper closed';
  assert not has_function_privilege('anon', 'public.referral_redeem(text, text)', 'execute'), 'signed-out users cannot invite';

  raise exception 'ALL PAPER CHECKS PASSED (nothing was kept)';
end $$;
