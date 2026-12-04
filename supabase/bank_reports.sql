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
