-- Texts timed reminders: every minute, only while something is on the list. Run after jarvis-texts.sql. Safe to run twice.
-- Turn it off: select cron.unschedule('jarvis-reminders');
create extension if not exists pg_cron;

select cron.schedule('jarvis-reminders', '* * * * *', $$
  select net.http_post(
    url := 'https://lzqwpqivyihldrikccyq.supabase.co/functions/v1/jarvis/tick',
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'jarvis_notify_key')),
    timeout_milliseconds := 30000)
  where exists (select 1 from public.jarvis_settings where name = 'timers' and value <> '[]')
$$);
