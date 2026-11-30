-- Sends the automatic welcome emails. Run after admin.sql: SQL Editor > New query > Run.
-- It is safe to run again. To stop all automatic email: select cron.unschedule('steelfable-mail');
--
-- No key or password is stored here. For each email the database makes a one-time code and hands it
-- to https://steelfable.com/api/auto-mail. Only with that code does auto_mail_take give the website's
-- server the address and what to write.

create extension if not exists pg_net;
create extension if not exists pg_cron;

create or replace function public.auto_mail_run() returns void
language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  for r in select * from public.auto_mail_queue() loop
    -- leaves after this transaction is saved, so the server finds the code when it asks
    perform net.http_post(url := 'https://steelfable.com/api/auto-mail',
      body := jsonb_build_object('id', r.mail_id, 'token', r.token), timeout_milliseconds := 15000);
  end loop;
  -- a job that runs every minute would otherwise fill the free database with its own history
  delete from cron.job_run_details where end_time < now() - interval '7 days';
end $$;

revoke all on function public.auto_mail_run() from public, anon, authenticated;

select cron.schedule('steelfable-mail', '* * * * *', 'select public.auto_mail_run()');
