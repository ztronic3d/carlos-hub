-- The count of Jarvis's AI calls, for the meter on the hub. Run after jarvis.sql, and after a backup. Safe to run twice.
-- Numbers and fixed labels only: the checks below leave no room for anything that was said.
-- Undo: drop table jarvis_usage;
create table if not exists jarvis_usage (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  job text not null check (job in ('chat','hear','speak','photo','pdf')),
  brain text not null check (brain in ('groq','cloudflare')),
  ok boolean not null,
  ms int not null
);
create index if not exists jarvis_usage_at on jarvis_usage (at);
alter table jarvis_usage enable row level security;
drop policy if exists owner_read on jarvis_usage;
create policy owner_read on jarvis_usage for select to authenticated using (is_owner());
revoke all on jarvis_usage from anon, authenticated;
grant select on jarvis_usage to authenticated;
grant select, insert on jarvis_usage to service_role;
