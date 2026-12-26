-- Zara's Hub: database setup.
-- Run this whole file in Supabase (safe to run again after updates): Dashboard > SQL Editor > New query > paste > Run.
-- Then add your login email to app_owners (last lines of this file).

-- ---------- who may use the hub ----------
create table if not exists app_owners (email text primary key);
alter table app_owners enable row level security;   -- no policies: nobody can read it from the app

create or replace function is_owner() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from app_owners where lower(email) = lower(auth.jwt() ->> 'email'));
$$;

revoke execute on function is_owner() from public, anon;
grant execute on function is_owner() to authenticated;

-- ---------- projects ----------
create table if not exists projects (
  slug text primary key,
  name text not null,
  short text not null,
  emoji text default '📁',
  color text default '#475569',
  color_name text default 'Slate',
  status text default '',
  summary text default '',
  notes jsonb default '[]',          -- ["note", ...]
  links jsonb default '[]',          -- [{"label":"..","url":"https://.."}]
  sort int default 0,
  updated_at timestamptz default now()
);

create table if not exists deadlines (
  id bigint generated always as identity primary key,
  project text references projects(slug) on delete cascade,
  date date not null,
  label text not null
);

-- things waiting on Zara (the "need you" count)
create table if not exists items (
  id bigint generated always as identity primary key,
  project text references projects(slug) on delete cascade,
  num int not null,
  question text not null,
  asked_by text default 'Claude',
  notes text,
  answer text default '',
  approve boolean default false,
  status text default 'Open',        -- Open | Info | Done
  updated_at timestamptz default now(),
  unique (project, num)
);

-- ---------- shared AI task board ----------
-- Every agent (Claude, Claude Code, Muse, ChatGPT, Grok) reads and writes this table.
create table if not exists tasks (
  id bigint generated always as identity primary key,
  project text references projects(slug) on delete set null,
  title text not null,
  details text default '',
  assigned_to text not null default 'Claude',   -- Zara | Claude | Claude Code | Muse | ChatGPT | Grok
  created_by text not null default 'Zara',
  status text not null default 'todo' check (status in ('todo','doing','blocked','needs_approval','done')),
  result text default '',                       -- what changed, where it's saved, what's next
  due date,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- activity log: every handoff / status change leaves a line
create table if not exists task_log (
  id bigint generated always as identity primary key,
  task_id bigint references tasks(id) on delete cascade,
  actor text not null,
  note text not null,
  created_at timestamptz default now()
);

create or replace function touch() returns trigger language plpgsql set search_path = public as $$
begin new.updated_at = now(); return new; end $$;
drop trigger if exists t_items on items;   create trigger t_items before update on items for each row execute function touch();
drop trigger if exists t_tasks on tasks;   create trigger t_tasks before update on tasks for each row execute function touch();
drop trigger if exists t_proj on projects; create trigger t_proj before update on projects for each row execute function touch();

-- ---------- AI team: who is good at what (edit these on the AI Team page) ----------
create table if not exists agents (
  name text primary key,
  good_at text not null default '',
  not_for text not null default '',
  how_reached text not null default '',   -- how a task actually gets to this agent
  sort int default 0
);
insert into agents (name,good_at,not_for,how_reached,sort) values
 ('Claude','Planning, writing, editing, research summaries, reviewing drafts, spreadsheets and docs, checking claims and math','Clicking around websites for you, sending anything without your OK','Reads the task board through the Supabase connector when you ask it to check the board',0),
 ('Claude Code','Code, websites, scripts, GitHub repos, fixing bugs, this hub itself','Non-code work','Reads the board when you open a session in the repo',1),
 ('ChatGPT','Brainstorming, quick drafts, image generation, voice chat','Anything that needs your files or accounts','You copy the task to it and paste the result back',2),
 ('Grok','Live X/Twitter trends, current news, a second opinion','Long documents, anything private','You copy the task to it and paste the result back',3),
 ('Muse','Edit me: say what Muse is good at','Edit me','You copy the task to it and paste the result back',4)
on conflict (name) do nothing;

-- ---------- AI Team chat: one shared conversation for you and every AI ----------
create table if not exists chat_messages (
  id bigint generated always as identity primary key,
  author text not null,           -- You, Claude, ChatGPT, Grok, Muse, ...
  to_agent text,                  -- who it's addressed to (null = everyone)
  content text not null,
  task_id bigint references tasks(id) on delete set null,
  created_at timestamptz default now()
);

-- ---------- security: only emails in app_owners can read or write ----------
do $$ declare t text; begin
  foreach t in array array['projects','deadlines','items','tasks','task_log','agents','chat_messages'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists owner_all on %I', t);
    execute format('create policy owner_all on %I for all to authenticated using (is_owner()) with check (is_owner())', t);
  end loop;
end $$;

-- live updates in the dashboard
do $$ begin
  alter publication supabase_realtime add table items, tasks, task_log, projects;
exception when others then null; end $$;
do $$ begin
  alter publication supabase_realtime add table chat_messages;
exception when others then null; end $$;

-- only emails in app_owners can create a login (blocks everyone else from signing up)
create or replace function public.block_non_owner_signup() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.app_owners where lower(email) = lower(new.email)) then
    raise exception 'Sign-ups are closed';
  end if;
  return new;
end $$;
revoke execute on function public.block_non_owner_signup() from public, anon, authenticated;
drop trigger if exists only_owner_signup on auth.users;
create trigger only_owner_signup before insert on auth.users
  for each row execute function public.block_non_owner_signup();

-- ---------- LifeOS hub (Dec 25, 2026): additive, the old hub ignores it ----------
create table if not exists hub_profile (
  id smallint primary key default 1 check (id = 1),
  data jsonb not null default '{}'::jsonb,   -- Stat Check answers, habits, side quests, brain dump, stats, booked first moves
  updated_at timestamptz default now()
);
alter table hub_profile enable row level security;
drop policy if exists owner_all on hub_profile;
create policy owner_all on hub_profile for all to authenticated using (is_owner()) with check (is_owner());
drop trigger if exists t_profile on hub_profile;
create trigger t_profile before update on hub_profile for each row execute function touch();
insert into hub_profile (id, data) values (1, '{}'::jsonb) on conflict (id) do nothing;
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and tablename='hub_profile') then
    alter publication supabase_realtime add table hub_profile;
  end if;
end $$;
-- private bucket for side quest files: only the hub owner can read or write
insert into storage.buckets (id, name, public, file_size_limit) values ('side-quests','side-quests', false, 52428800)
  on conflict (id) do nothing;
drop policy if exists side_quests_owner on storage.objects;
create policy side_quests_owner on storage.objects for all to authenticated
  using (bucket_id = 'side-quests' and public.is_owner())
  with check (bucket_id = 'side-quests' and public.is_owner());

-- ---------- lab status: the HP laptop sends its own status here, so nothing on it is opened to the internet ----------
create table if not exists lab_status (
  id smallint primary key default 1 check (id = 1),
  key_hash text,                             -- sha256 of a key that exists only on the HP
  report jsonb not null default '{}'::jsonb,
  reported_at timestamptz
);
alter table lab_status enable row level security;
revoke all on lab_status from anon, authenticated;
grant select (id, report, reported_at) on lab_status to authenticated;
drop policy if exists owner_read on lab_status;
create policy owner_read on lab_status for select to authenticated using (is_owner());
insert into lab_status (id) values (1) on conflict (id) do nothing;

-- The only way in: replaces the one status row, and only with the HP's key. It can't read or change anything else.
create or replace function report_lab(lab_key text, lab_report jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if jsonb_typeof(lab_report) is distinct from 'object' or octet_length(lab_report::text) > 4000 then
    raise exception 'Bad report';
  end if;
  update public.lab_status set report = lab_report, reported_at = now()
    where id = 1 and key_hash = encode(sha256(convert_to(lab_key, 'UTF8')), 'hex');
  if not found then raise exception 'Wrong key'; end if;
end $$;
revoke execute on function report_lab(text, jsonb) from public, authenticated;
grant execute on function report_lab(text, jsonb) to anon;
