-- The morning check-in: every 15 minutes the database asks Jarvis if it is time. Run after jarvis-texts.sql. Safe to run twice.
-- Turn it off for good: select cron.unschedule('jarvis-checkin');   (or just text Jarvis "stop my check-ins")
create extension if not exists pg_cron;

select cron.schedule('jarvis-checkin', '*/15 * * * *', $$
  select net.http_post(
    url := 'https://lzqwpqivyihldrikccyq.supabase.co/functions/v1/jarvis/checkin',
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'jarvis_notify_key')),
    timeout_milliseconds := 30000)
$$);
