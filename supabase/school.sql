-- School page: classes, grades and what's due. Run after content.sql (it uses the same vault helpers). Safe to run twice.
-- Turn the regular update off: select cron.unschedule('school-work');

create table if not exists school_settings (          -- always one row. The Schoology link itself is in the vault, never here.
  id int primary key default 1 check (id = 1),
  synced_at timestamptz,                               -- last time Schoology really answered
  problem text not null default '',                    -- why the last try failed, in plain words
  powerschool_url text not null default '' check (powerschool_url = '' or powerschool_url ~ '^https://')
);
insert into school_settings (id) values (1) on conflict do nothing;
create table if not exists school_classes (            -- Zara fills these in, or Claude does when asked
  id bigint generated always as identity primary key,
  name text not null check (name <> ''),
  period text not null default '',
  teacher text not null default '',
  room text not null default '',
  grade text not null default '',                      -- as PowerSchool shows it, like "A-" or "91%". Empty means unknown.
  grade_on date                                        -- the day the grade was copied
);
create table if not exists school_work (               -- a copy of Schoology's calendar
  id text primary key,
  title text not null default '',
  due date not null,
  due_time time,                                       -- Eastern. Empty means all day.
  url text not null default '',
  done boolean not null default false                  -- Zara's own tick. Schoology's calendar doesn't say what was handed in.
);

do $$ declare t text; begin
  foreach t in array array['school_settings','school_classes','school_work'] loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on %I from anon, authenticated', t);
    execute format('grant select on %I to authenticated', t);
    execute format('grant select, insert, update, delete on %I to service_role', t);
    execute format('drop policy if exists owner_all on %I', t);
    execute format('create policy owner_all on %I for all to authenticated using (is_owner()) with check (is_owner())', t);
  end loop;
end $$;
grant insert, update, delete on school_classes to authenticated;
grant update (powerschool_url) on school_settings to authenticated;
grant update (done) on school_work to authenticated;

do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'school_settings') then
    alter publication supabase_realtime add table school_settings;      -- changes last in every update, so one refresh per update
  end if;
end $$;

-- Swaps in the newest calendar in one go and keeps Zara's ticks
create or replace function school_save(work jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.school_work w where not exists (select 1 from jsonb_array_elements(work) x where x->>'id' = w.id);
  insert into public.school_work (id, title, due, due_time, url)
    select x->>'id', x->>'title', (x->>'due')::date, (x->>'due_time')::time, x->>'url' from jsonb_array_elements(work) x
    on conflict (id) do update set title = excluded.title, due = excluded.due, due_time = excluded.due_time, url = excluded.url;
  update public.school_settings set synced_at = now(), problem = '' where id = 1;
end $$;
revoke execute on function school_save(jsonb) from public, anon, authenticated;
grant execute on function school_save(jsonb) to service_role;

-- Every three hours
select cron.schedule('school-work', '20 */3 * * *', $$
  select net.http_post(
    url := 'https://lzqwpqivyihldrikccyq.supabase.co/functions/v1/school/daily',
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'jarvis_notify_key')),
    timeout_milliseconds := 60000)
$$);
