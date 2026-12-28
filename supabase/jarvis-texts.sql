-- Tells Jarvis when a job changes, so it can text Zara. Run after jarvis.sql, once the texts are set up. Safe to run twice.
-- Turn it off: drop trigger jarvis_notify on tasks;

create extension if not exists pg_net;

-- The key is made here and stays in the database's vault. device_keys gets only its hash.
do $$ declare k text; begin
  select decrypted_secret into k from vault.decrypted_secrets where name = 'jarvis_notify_key';
  if k is null then
    k := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
    perform vault.create_secret(k, 'jarvis_notify_key', 'Lets the database tell Jarvis about jobs');
  end if;
  insert into public.device_keys (name, key_hash) values ('notify', encode(sha256(convert_to(k, 'UTF8')), 'hex'))
    on conflict (name) do update set key_hash = excluded.key_hash;
end $$;

create or replace function jarvis_notify() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform net.http_post(
    url := 'https://lzqwpqivyihldrikccyq.supabase.co/functions/v1/jarvis/notify',
    body := jsonb_build_object('record', to_jsonb(new), 'old_record', case when tg_op = 'UPDATE' then to_jsonb(old) end),
    headers := jsonb_build_object('Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'jarvis_notify_key')),
    timeout_milliseconds := 15000);
  return null;
exception when others then          -- a missed text must never stop a job from being saved
  raise warning 'jarvis_notify: %', sqlerrm;
  return null;
end $$;
revoke execute on function jarvis_notify() from public, anon, authenticated;

drop trigger if exists jarvis_notify on tasks;
create trigger jarvis_notify after insert or update of status on tasks
  for each row execute function jarvis_notify();
