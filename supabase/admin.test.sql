-- Checks the admin rules with made-up users, then undoes everything.
-- Run after admin.sql, in a new SQL Editor query. It always ends in an "error": that is how it
-- throws the test data away. Success reads: ALL ADMIN CHECKS PASSED (nothing was kept)
do $$
declare
  boss uuid := gen_random_uuid(); -- owner
  amy uuid := gen_random_uuid();  -- becomes an admin
  bob uuid := gen_random_uuid();  -- ordinary account
  boss_s uuid := gen_random_uuid();
  amy_s uuid := gen_random_uuid();
  bob_s uuid := gen_random_uuid();
  g uuid;
  r jsonb;
  now_s bigint := extract(epoch from now())::bigint;
  call text;
  got text;
  n integer := 0;
  d bigint;
  -- every function that must refuse anyone who is not a fully signed-in admin
  doors text[] := array[
    'select public.admin_overview()', 'select public.admin_users()', 'select public.admin_admins()',
    'select public.admin_groups()', 'select public.admin_activity()',
    format('select public.admin_plan_set(%L, array[''margin''])', bob), format('select public.admin_plan_remove(%L, ''margin'')', bob),
    format('select public.admin_papers_reset(%L)', bob), format('select public.admin_sign_out(%L)', bob),
    format('select public.admin_suspend(%L, true)', bob), format('select public.admin_delete_user(%L, ''x'')', bob),
    format('select public.admin_group_delete(%L)', bob), 'select public.admin_add(''x@test.invalid'')',
    format('select public.admin_remove(%L)', bob), format('select public.admin_mail_start(''a'', ''b'', %L)', bob),
    'select public.admin_mail_done(1, true)', 'select public.admin_draft_discard(1)'];
begin
  insert into auth.users (id, aud, role, email, email_confirmed_at, created_at)
    select x, 'authenticated', 'authenticated', x || '@test.invalid', now(), now() from unnest(array[boss, amy, bob]) x;
  insert into auth.sessions (id, user_id, created_at, updated_at) values (boss_s, boss, now(), now()), (amy_s, amy, now(), now()), (bob_s, bob, now(), now());
  insert into public.admins (user_id, role) values (boss, 'owner');
  delete from public.admin_mail_log; -- undone with everything else

  -- who, session, assurance, sign-in method, age of the authenticator code in seconds
  create function pg_temp.act(p_user uuid, p_session uuid, p_aal text default 'aal2', p_method text default 'otp', p_age bigint default 0) returns void
  language sql as $f$
    select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated', 'session_id', p_session, 'aal', p_aal,
      'amr', json_build_array(json_build_object('method', p_method, 'timestamp', extract(epoch from now())::bigint),
                              json_build_object('method', 'totp', 'timestamp', extract(epoch from now())::bigint - p_age)))::text, true),
      set_config('request.jwt.claim.sub', p_user::text, true);
  $f$;
  create function pg_temp.error_of(p_sql text) returns text language plpgsql as $f$
  begin execute p_sql; return 'allowed'; exception when others then return sqlerrm; end $f$;

  -- Bob is not an admin, even with an authenticator code
  perform pg_temp.act(bob, bob_s);
  foreach call in array doors loop
    got := pg_temp.error_of(call); assert got = 'margin:forbidden', 'stranger: ' || call || ' -> ' || got; n := n + 1;
  end loop;
  assert public.admin_status() ->> 'role' is null, 'status of a stranger';

  -- The owner without a code, with an old code, with a password session, or signed out: all shut
  perform pg_temp.act(boss, boss_s, 'aal1');
  foreach call in array doors loop
    got := pg_temp.error_of(call); assert got = 'margin:mfa', 'no code: ' || call || ' -> ' || got;
  end loop;
  perform pg_temp.act(boss, boss_s, 'aal2', 'otp', 13 * 3600);
  assert pg_temp.error_of('select public.admin_overview()') = 'margin:mfa', 'code older than 12 hours';
  perform pg_temp.act(boss, boss_s, 'aal2', 'password');
  assert pg_temp.error_of('select public.admin_overview()') = 'margin:forbidden', 'password session';
  perform pg_temp.act(boss, gen_random_uuid());
  assert pg_temp.error_of('select public.admin_overview()') = 'margin:signin', 'ended session';
  perform pg_temp.act(boss, bob_s);
  assert pg_temp.error_of('select public.admin_overview()') = 'margin:signin', 'someone else''s session';

  -- Dangerous actions need a code from the last 10 minutes
  perform pg_temp.act(boss, boss_s, 'aal2', 'otp', 700);
  assert pg_temp.error_of('select public.admin_overview()') = 'allowed', 'reading is fine';
  foreach call in array array[format('select public.admin_add(%L)', amy || '@test.invalid'), format('select public.admin_remove(%L)', amy),
      format('select public.admin_suspend(%L, true)', bob), format('select public.admin_delete_user(%L, %L)', bob, bob || '@test.invalid'),
      format('select public.admin_group_delete(%L)', bob), 'select public.admin_mail_start(''a'', ''b'')'] loop
    got := pg_temp.error_of(call); assert got = 'margin:fresh', 'needs fresh: ' || call || ' -> ' || got;
  end loop;

  -- The owner adds an admin
  perform pg_temp.act(boss, boss_s);
  assert pg_temp.error_of('select public.admin_add(''nobody@test.invalid'')') = 'margin:nobody', 'unknown address';
  perform public.admin_add(upper(amy || '@test.invalid'));
  assert pg_temp.error_of(format('select public.admin_add(%L)', amy || '@test.invalid')) = 'margin:already', 'twice';
  assert jsonb_array_length(public.admin_admins()) >= 2, 'lists admins';

  -- An admin cannot manage admins, or touch an admin's account
  perform pg_temp.act(amy, amy_s);
  assert pg_temp.error_of(format('select public.admin_add(%L)', bob || '@test.invalid')) = 'margin:owner_only', 'add is owner only';
  assert pg_temp.error_of(format('select public.admin_remove(%L)', amy)) = 'margin:owner_only', 'remove is owner only';
  foreach call in array array[format('select public.admin_suspend(%L, true)', boss), format('select public.admin_sign_out(%L)', boss),
      format('select public.admin_delete_user(%L, %L)', boss, boss || '@test.invalid'), format('select public.admin_suspend(%L, true)', amy)] loop
    got := pg_temp.error_of(call); assert got = 'margin:target_admin', 'admins are protected: ' || call || ' -> ' || got;
  end loop;

  -- Plans: a Margin plan lifts the paper limit, until it ends or is removed
  assert pg_temp.error_of(format('select public.admin_plan_set(%L, array[''everything''])', bob)) = 'margin:plan', 'unknown plan';
  assert pg_temp.error_of(format('select public.admin_plan_set(%L, array[''margin''], now() - interval ''1 day'')', bob)) = 'margin:date', 'past date';
  perform public.admin_plan_set(bob, array['margin', 'fluent'], now() + interval '30 days', 'friend');
  perform pg_temp.act(bob, bob_s);
  assert public.paper_is_unlimited(), 'plan lifts the limit';
  assert jsonb_array_length(public.my_plans()) = 2, 'sees own plans';
  update public.entitlements set expires_at = now() - interval '1 second' where user_id = bob and product = 'margin';
  assert not public.paper_is_unlimited(), 'ended plan does nothing';
  perform pg_temp.act(amy, amy_s);
  perform public.admin_plan_set(bob, array['margin']);
  r := public.admin_users(bob::text, 'plan');
  assert (r ->> 'total')::int = 1 and jsonb_array_length(r -> 'users' -> 0 -> 'plans') = 2, 'search and filter';
  perform public.admin_plan_remove(bob, 'margin');
  perform pg_temp.act(bob, bob_s);
  assert not public.paper_is_unlimited(), 'removed plan';

  -- Papers, groups
  perform pg_temp.act(amy, amy_s);
  insert into public.paper_usage (email_key, paper_key) values (public.paper_email_key(bob || '@test.invalid'), '\x01');
  assert public.admin_papers_reset(bob) = 1, 'resets the count';
  insert into public.groups (name, code) values ('Test group', 'TESTTEST') returning id into g;
  insert into public.group_members (group_id, user_id, display_name, is_owner) values (g, bob, 'Bobby', true);
  r := public.admin_groups('test group');
  assert r -> 'groups' -> 0 -> 'members' -> 0 ->> 'name' = 'Bobby' and not r::text like '%@%', 'groups show no addresses';
  perform public.admin_group_delete(g);
  assert not exists (select 1 from public.groups where id = g), 'group gone';

  -- Suspend ends sessions; restore; delete needs the address typed
  perform public.admin_suspend(bob, true, 'spam');
  assert (select banned_until > now() from auth.users where id = bob), 'suspended';
  assert not exists (select 1 from auth.sessions where user_id = bob), 'sessions ended';
  assert (public.admin_users('', 'suspended') ->> 'total')::int >= 1, 'suspended filter';
  perform public.admin_suspend(bob, false);
  assert (select banned_until is null from auth.users where id = bob), 'restored';
  perform public.admin_sign_out(bob);
  assert pg_temp.error_of(format('select public.admin_delete_user(%L, ''wrong@test.invalid'')', bob)) = 'margin:confirm', 'wrong address';
  perform public.admin_delete_user(bob, bob || '@test.invalid');
  assert not exists (select 1 from auth.users where id = bob), 'deleted';

  -- Email
  update auth.users set raw_user_meta_data = '{"display_name": "Amy"}' where id = amy;
  r := public.admin_mail_start('support@steelfable.com', 'Hello', amy);
  assert r -> 'emails' = jsonb_build_array(amy || '@test.invalid'), 'one account, its own address';
  assert r -> 'names' = jsonb_build_object(amy || '@test.invalid', 'Amy'), 'their first name';
  perform public.admin_mail_done((r ->> 'id')::bigint, true);
  assert public.admin_overview() -> 'mail' -> 0 ->> 'sent' = 'true', 'logged';
  assert public.admin_mail_start('a', 'b', gen_random_uuid()) ->> 'error' = 'nobody', 'unknown account';

  -- Drafts: sent once at most, back in the list only after a clear "not sent"
  insert into public.admin_drafts (sender, subject, body) values ('updates@steelfable.com', 'Draft', 'Hi {name}') returning id into d;
  assert exists (select 1 from jsonb_array_elements(public.admin_overview() -> 'drafts') x where (x ->> 'id')::bigint = d), 'draft waits';
  assert pg_temp.error_of(format('select public.admin_mail_start(''a'', ''b'', %L, %s)', amy, d)) = 'margin:draft', 'one account cannot use up a draft';
  r := public.admin_mail_start('a', 'b', null, d);
  assert r ? 'id', 'draft taken';
  assert public.admin_mail_start('a', 'b', null, d) ->> 'error' = 'draft', 'not twice';
  perform public.admin_mail_done((r ->> 'id')::bigint, false);
  assert (select status from public.admin_drafts where id = d) = 'waiting', 'not sent, so waiting again';
  perform public.admin_draft_discard(d);
  assert pg_temp.error_of(format('select public.admin_draft_discard(%s)', d)) = 'margin:draft', 'discard once';
  assert public.admin_mail_start('a', 'b', null, d) ->> 'error' = 'draft', 'discarded cannot be sent';
  insert into public.admin_mail_log (sender, subject, to_everyone, recipients, sent) values ('a', 'b', true, 89, true);
  assert public.admin_mail_start('a', 'b', amy) ->> 'error' = 'limit', 'daily limit';

  -- Noticing changes: the first sighting is the starting point, and each change is recorded once
  delete from public.admin_drafts;
  delete from public.admin_events; -- undone with everything else
  delete from public.admin_watch_state;
  assert not public.admin_watch_record('release:margin', E'version: 1.0.0\nfiles:\n'), 'first sighting is not news';
  assert not public.admin_watch_record('release:margin', E'version: 1.0.0\n'), 'same version';
  assert public.admin_watch_record('release:margin', E'version: 1.1.0\r\nfiles:\r\n'), 'new version';
  assert not public.admin_watch_record('release:margin', E'version: 1.0.0\n'), 'going back is not news';
  assert not public.admin_watch_record('release:margin', 'Not Found'), 'not a version file';
  assert (select not ok from public.admin_watch_state where source = 'release:margin'), 'failed check noted';
  assert not public.admin_watch_record('page:terms', '<main><p>' || repeat('old words ', 30) || '</p></main>'), 'first page';
  assert not public.admin_watch_record('page:terms', '<nav>new menu</nav><main class="x">\n <p class="y">' || repeat('old words ', 30) || '</p></main>'), 'only markup changed';
  assert public.admin_watch_record('page:terms', '<main><p>' || repeat('new words ', 30) || '</p></main>'), 'words changed';
  assert public.admin_watch_record('page:terms', '<main><p>' || repeat('old words ', 30) || '</p></main>'), 'changed back is a change';
  assert not public.admin_watch_record('page:terms', '<main>Error</main>') and not public.admin_watch_record('page:terms', null), 'error page or no answer';
  assert pg_temp.error_of('select public.admin_watch_record(''page:evil'', ''x'')') = 'margin:source', 'unknown source';
  perform pg_temp.act(amy, amy_s);
  r := public.admin_overview();
  assert jsonb_array_length(r -> 'events') = 3 and r -> 'events' -> 2 ->> 'title' = 'Margin 1.1.0 released', 'news only';
  assert r -> 'watch' -> 'failing' = '["page:terms", "release:margin"]'::jsonb, 'failing sources listed';

  -- Each piece of news left one draft with blanks to fill in; starting points left none
  assert jsonb_array_length(r -> 'drafts') = 3, 'one draft per news';
  assert r -> 'drafts' -> 0 ->> 'subject' = 'Margin 1.1.0 is out' and r -> 'drafts' -> 0 ->> 'text' like '%[One or two lines%', 'release draft';
  assert r -> 'drafts' -> 1 ->> 'sender' = 'hello@steelfable.com' and r -> 'drafts' -> 1 ->> 'text' like '%apply from [date]%', 'terms draft';
  delete from public.admin_drafts;
  perform public.admin_watch_record('page:privacy', '<main>' || repeat('We keep your address. ', 12) || '</main>');
  perform public.admin_watch_record('page:privacy', '<main>' || repeat('We keep your address. ', 12) || 'We now ask your first name.</main>');
  assert (select notes like E'%not listed):\n- We now ask your first name.' from public.admin_drafts), 'notes list only what is new';

  -- Automatic welcome emails
  perform public.admin_plan_remove(amy, 'margin');
  delete from public.auto_mail; -- undone with everything else
  delete from public.admin_mail_log;
  delete from public.entitlements;
  update public.auto_mail_since set at = now() - interval '1 hour';
  update auth.users set created_at = now() - interval '2 days';
  update auth.users set created_at = now(), raw_user_meta_data = '{"display_name": "Amy"}' where id = amy;
  assert (select count(*) from public.auto_mail_queue()) = 0, 'not before the name question; old accounts never';
  update auth.users set raw_user_meta_data = '{"display_name": "Amy", "name_asked": true}' where id in (amy, boss);
  create temp table due on commit drop as select * from public.auto_mail_queue();
  assert (select count(*) from due) = 1 and (select count(*) from public.auto_mail where user_id = amy and kind = 'welcome') = 1, 'one welcome, new account only';
  assert (select count(*) from public.auto_mail_queue()) = 0, 'not handed out again straight away';
  assert public.auto_mail_take((select mail_id from due), repeat('0', 64)) is null, 'wrong code';
  r := public.auto_mail_take((select mail_id from due), (select token from due));
  assert r ->> 'email' = amy || '@test.invalid' and r ->> 'kind' = 'welcome' and r ->> 'name' = 'Amy', 'right code';
  assert public.auto_mail_take((select mail_id from due), (select token from due)) is null, 'code works once';
  perform public.auto_mail_done((select mail_id from due), repeat('0', 64), true);
  assert (select sent is null from public.auto_mail), 'wrong code marks nothing';
  perform public.auto_mail_done((select mail_id from due), (select token from due), false);
  assert (select sent is null and taken_at is null from public.auto_mail), 'refused: waits to be tried again';
  update public.auto_mail set sent = true, taken_at = now();
  perform public.admin_plan_set(boss, array['margin', 'fluent']);
  drop table due;
  create temp table due on commit drop as select * from public.auto_mail_queue();
  assert (select count(*) from due) = 1, 'two plans at once, one email';
  r := public.auto_mail_take((select mail_id from due), (select token from due));
  assert r ->> 'kind' = 'pro' and jsonb_array_length(r -> 'plans') = 2, 'both plans';
  perform public.auto_mail_done((select mail_id from due), (select token from due), true);
  perform public.admin_plan_set(boss, array['margin'], now() + interval '9 days');
  assert (select count(*) from public.auto_mail_queue()) = 0, 'a new end date sends nothing';
  perform public.admin_plan_set(boss, array['indent']);
  perform public.admin_plan_remove(boss, 'indent');
  assert (select count(*) from public.auto_mail_queue()) = 0, 'removed before sending';
  insert into public.admin_mail_log (sender, subject, to_everyone, recipients, sent) values ('a', 'b', true, 68, true);
  perform public.admin_plan_set(boss, array['indent']);
  assert (select count(*) from public.auto_mail_queue()) = 0, 'gives way when the day is nearly full';
  assert (public.admin_overview() ->> 'mailToday')::int = 70, 'counted with the rest';
  assert has_function_privilege('anon', 'public.auto_mail_take(bigint, text)', 'execute') and not has_function_privilege('anon', 'public.auto_mail_queue()', 'execute')
    and not has_function_privilege('authenticated', 'public.auto_mail_queue()', 'execute'), 'only the code-protected two are open';

  -- The record: what happened is there, with no address stored in it
  r := public.admin_activity();
  assert (r ->> 'total')::int >= 10, 'actions recorded';
  assert not exists (select 1 from public.admin_audit where detail like '%@test.invalid%'), 'no addresses stored';

  -- The owner cannot be removed from the website; an admin can, and loses access at once
  perform pg_temp.act(boss, boss_s);
  assert pg_temp.error_of(format('select public.admin_remove(%L)', boss)) = 'margin:target_admin', 'owner stays';
  perform public.admin_remove(amy);
  perform pg_temp.act(amy, amy_s);
  assert pg_temp.error_of('select public.admin_overview()') = 'margin:forbidden', 'removed admin is out';

  -- Nothing is reachable around the functions
  assert not exists (select 1 from unnest(array['admins', 'admin_mail_log', 'admin_audit', 'admin_drafts', 'admin_events', 'admin_watch_state', 'auto_mail', 'auto_mail_since', 'entitlements']) t,
    unnest(array['anon', 'authenticated']) who where has_table_privilege(who, 'public.' || t, 'select,insert,update,delete')), 'tables closed';
  assert not exists (select 1 from pg_proc p join pg_namespace s on s.oid = p.pronamespace
    where s.nspname = 'public' and (p.proname like 'admin\_%' or p.proname = 'my_plans') and has_function_privilege('anon', p.oid, 'execute')), 'nothing for signed-out users';
  assert not exists (select 1 from unnest(array['public.admin_require(boolean, boolean)', 'public.admin_note(uuid, text, uuid, text)', 'public.admin_target(uuid)', 'public.admin_watch_record(text, text)']) f
    where has_function_privilege('authenticated', f, 'execute')), 'helpers closed';

  raise exception 'ALL ADMIN CHECKS PASSED (nothing was kept)';
end $$;
