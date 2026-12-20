-- Carlos Hub: database setup.
-- Run this whole file once in Supabase: Dashboard > SQL Editor > New query > paste > Run.
-- Then add your login email to app_owners (last lines of this file).

-- ---------- who may use the hub ----------
create table if not exists app_owners (email text primary key);
alter table app_owners enable row level security;   -- no policies: nobody can read it from the app

create or replace function is_owner() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from app_owners where lower(email) = lower(auth.jwt() ->> 'email'));
$$;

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

-- things waiting on Carlos (the "need you" count)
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
  assigned_to text not null default 'Claude',   -- Carlos | Zara | Claude | Claude Code | Muse | ChatGPT | Grok
  created_by text not null default 'Carlos',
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

create or replace function touch() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;
drop trigger if exists t_items on items;   create trigger t_items before update on items for each row execute function touch();
drop trigger if exists t_tasks on tasks;   create trigger t_tasks before update on tasks for each row execute function touch();
drop trigger if exists t_proj on projects; create trigger t_proj before update on projects for each row execute function touch();

-- ---------- security: only emails in app_owners can read or write ----------
do $$ declare t text; begin
  foreach t in array array['projects','deadlines','items','tasks','task_log'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists owner_all on %I', t);
    execute format('create policy owner_all on %I for all to authenticated using (is_owner()) with check (is_owner())', t);
  end loop;
end $$;

-- live updates in the dashboard
do $$ begin
  alter publication supabase_realtime add table items, tasks, task_log, projects;
exception when others then null; end $$;
