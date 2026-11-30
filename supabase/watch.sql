-- Looks every hour for a new app release or a changed privacy policy or terms page, and records it
-- for the admin dashboard. It sends nothing. Run after admin.sql: SQL Editor > New query > Run.
-- It is safe to run again. It only reads public pages, so it needs no key or password.
-- To stop it: select cron.unschedule('steelfable-watch');

create extension if not exists http with schema extensions;
create extension if not exists pg_cron;

create or replace function public.admin_watch() returns void
language plpgsql security definer set search_path = '' as $$
declare
  v record;
  v_body text;
begin
  perform extensions.http_set_curlopt('CURLOPT_TIMEOUT', '10');
  for v in select * from (values
      ('release:margin', 'https://github.com/DisarmedOne/Margin/releases/latest/download/latest.yml'),
      ('release:indent', 'https://github.com/DisarmedOne/Indent/releases/latest/download/latest.yml'),
      ('release:fluent', 'https://github.com/DisarmedOne/Fluent/releases/latest/download/latest.yml'),
      ('page:privacy', 'https://steelfable.com/privacy/'),
      ('page:terms', 'https://steelfable.com/terms/')) as s(source, address)
  loop
    v_body := null;
    begin
      select r.content into v_body from extensions.http_get(v.address) r where r.status = 200;
    exception when others then
      null; -- recorded below as a check that did not work
    end;
    perform public.admin_watch_record(v.source, v_body);
  end loop;
end $$;

revoke all on function public.admin_watch() from public, anon, authenticated;

select cron.schedule('steelfable-watch', '17 * * * *', 'select public.admin_watch()');
