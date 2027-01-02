-- Jarvis: run after schema.sql, and after a backup. Safe to run twice.
-- Only the jarvis function (secret key) writes here. Zara can read and delete from the hub login.

create table if not exists jarvis_memory (
  id bigint generated always as identity primary key,
  fact text not null check (length(fact) between 1 and 4000),
  created_at timestamptz default now()
);
create table if not exists jarvis_turns (              -- what was said and answered, so follow-up questions work
  id bigint generated always as identity primary key,
  device text not null,
  said text not null,
  answered text not null,
  used text not null check (used in ('none','free')),  -- 'none' = no AI, 'free' = the free AI
  created_at timestamptz default now()
);
create index if not exists jarvis_turns_recent on jarvis_turns (created_at);

do $$ declare t text; begin
  foreach t in array array['jarvis_memory','jarvis_turns'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists owner_all on %I', t);
    execute format('create policy owner_all on %I for all to authenticated using (is_owner()) with check (is_owner())', t);
    execute format('revoke all on %I from anon', t);
    execute format('grant select, insert, update, delete on %I to authenticated, service_role', t);
  end loop;
end $$;

-- Zara's own Telegram chat, saved when they tap the pairing link, and what each device was just talking about. Only the jarvis function can see it.
create table if not exists jarvis_settings (name text primary key, value text not null);
alter table jarvis_settings enable row level security;   -- no policies on purpose
revoke all on jarvis_settings from anon, authenticated;
grant select, insert, update on jarvis_settings to service_role;

-- one key per device, so one can be switched off alone
alter table device_keys drop constraint if exists device_keys_name_check;
alter table device_keys add constraint device_keys_name_check
  check (name in ('lab','tv','laptop','hp','muse','notify','echo','chatgpt'));
grant select on device_keys to service_role;
