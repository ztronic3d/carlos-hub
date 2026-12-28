-- Content page: TikTok and Instagram numbers. Run after jarvis-texts.sql and jarvis-checkin.sql. Safe to run twice.
-- Turn the daily update off: select cron.unschedule('content-stats');

create table if not exists content_accounts (          -- one row per connected account, no keys in here
  platform text primary key check (platform in ('tiktok','instagram')),
  username text not null default '',
  synced_at timestamptz,                               -- last time the numbers really came in
  problem text not null default ''                     -- why the last try failed, in plain words
);
create table if not exists content_stats (             -- one row per account per day. Empty means unknown, never zero.
  platform text not null check (platform in ('tiktok','instagram')),
  day date not null default (now() at time zone 'America/New_York')::date,
  followers bigint check (followers >= 0),
  likes bigint check (likes >= 0),                     -- on all posts together
  views bigint check (views >= 0),                     -- on all posts together
  posts bigint check (posts >= 0),
  primary key (platform, day)
);
create table if not exists content_posts (
  platform text not null check (platform in ('tiktok','instagram')),
  id text not null,
  title text not null default '',
  url text not null default '',
  posted_at timestamptz,
  views bigint, likes bigint, comments bigint, shares bigint, saves bigint,
  primary key (platform, id)
);

do $$ declare t text; begin
  foreach t in array array['content_accounts','content_stats','content_posts'] loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on %I from anon, authenticated', t);
    execute format('grant select on %I to authenticated', t);
    execute format('grant select, insert, update, delete on %I to service_role', t);
    execute format('drop policy if exists owner_read on %I', t);
    execute format('create policy owner_read on %I for select to authenticated using (is_owner())', t);
  end loop;
end $$;
-- Zara can type numbers in by hand until an account is connected
grant insert, update on content_stats to authenticated;
drop policy if exists owner_add on content_stats;
create policy owner_add on content_stats for insert to authenticated with check (is_owner());
drop policy if exists owner_change on content_stats;
create policy owner_change on content_stats for update to authenticated using (is_owner()) with check (is_owner());

do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'content_accounts') then
    alter publication supabase_realtime add table content_accounts;     -- changes last in every update, so one refresh per update
  end if;
end $$;

-- The account keys live in the database's vault, so the daily backup never holds a readable copy. Only the content function can use these.
create or replace function content_key(key_name text) returns text
language sql stable security definer set search_path = '' as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'content_' || key_name;
$$;
create or replace function content_key_save(key_name text, key_value text) returns void
language plpgsql security definer set search_path = '' as $$
declare k uuid;
begin
  select id into k from vault.secrets where name = 'content_' || key_name;
  if k is null then perform vault.create_secret(key_value, 'content_' || key_name, 'Content page');
  else perform vault.update_secret(k, key_value); end if;
end $$;
revoke execute on function content_key(text), content_key_save(text, text) from public, anon, authenticated;
grant execute on function content_key(text), content_key_save(text, text) to service_role;

-- Every morning, before Zara is up
select cron.schedule('content-stats', '40 10 * * *', $$
  select net.http_post(
    url := 'https://lzqwpqivyihldrikccyq.supabase.co/functions/v1/content/daily',
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'jarvis_notify_key')),
    timeout_milliseconds := 60000)
$$);
