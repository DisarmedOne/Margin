-- "Report a mistake" in Margin's Search. Safe to run again.
-- A signed-in learner can report a question once, and at most 20 a day. Read the reports with the SQL editor.
create table if not exists public.bank_reports (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid(),
  set_id text not null,
  question_id text not null,
  note text not null default '',
  created_at timestamptz not null default now(),
  unique (user_id, question_id)
);
alter table public.bank_reports enable row level security;
revoke all on public.bank_reports from anon, authenticated;

create or replace function public.bank_report(p_set text, p_question text, p_note text default '') returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'margin:signin'; end if;
  if p_set !~ '^[a-z0-9-]{1,60}$' or p_question !~ '^[a-z0-9-]{3,60}$' then return false; end if;
  if (select count(*) from public.bank_reports where user_id = auth.uid() and created_at > now() - interval '1 day') >= 20 then return false; end if;
  insert into public.bank_reports (user_id, set_id, question_id, note)
  values (auth.uid(), p_set, p_question, left(coalesce(p_note, ''), 300))
  on conflict (user_id, question_id) do nothing;
  return true;
end $$;
revoke all on function public.bank_report(text, text, text) from public, anon;
grant execute on function public.bank_report(text, text, text) to authenticated;

-- The admin dashboard reads the reports and ticks them off.
alter table public.bank_reports add column if not exists resolved_at timestamptz;

-- The public exam pages on steelfable.com have no sign-in, so anyone may report a page. The reports share one
-- empty user id: one report per page until it is ticked off, and at most 100 of them a day in all.
create or replace function public.page_report(p_page text, p_note text default '') returns boolean
language plpgsql security definer set search_path = '' as $$
declare v_nobody constant uuid := '00000000-0000-0000-0000-000000000000';
begin
  if p_page !~ '^[a-z0-9-]{3,60}$' then return false; end if;
  if (select count(*) from public.bank_reports where user_id = v_nobody and created_at > now() - interval '1 day') >= 100 then return false; end if;
  insert into public.bank_reports (user_id, set_id, question_id, note)
  values (v_nobody, 'page', p_page, left(coalesce(p_note, ''), 300))
  on conflict (user_id, question_id) do update set note = excluded.note, created_at = now(), resolved_at = null
    where public.bank_reports.resolved_at is not null;
  return true;
end $$;
revoke all on function public.page_report(text, text) from public;
grant execute on function public.page_report(text, text) to anon, authenticated;

create or replace function public.admin_reports(p_offset int default 0) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform public.admin_require();
  return jsonb_build_object(
    'total', (select count(*) from public.bank_reports where resolved_at is null),
    'rows', (select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) from (
      select b.id, b.set_id, b.question_id, b.note, b.created_at, u.email
        from public.bank_reports b left join auth.users u on u.id = b.user_id
       where b.resolved_at is null
       order by b.created_at desc
       limit 50 offset greatest(coalesce(p_offset, 0), 0)) r));
end $$;
revoke all on function public.admin_reports(int) from public, anon;
grant execute on function public.admin_reports(int) to authenticated;

create or replace function public.admin_report_done(p_id bigint) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  perform public.admin_require();
  update public.bank_reports set resolved_at = now() where id = p_id;
  return found;
end $$;
revoke all on function public.admin_report_done(bigint) from public, anon;
grant execute on function public.admin_report_done(bigint) to authenticated;
