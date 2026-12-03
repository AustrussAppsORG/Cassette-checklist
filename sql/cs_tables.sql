-- Cassette Checklist tables. Same Supabase project as the Frame and
-- Structural apps; separate tables so each bay's history stays its own.
-- Columns mirror ss_session_log, because the app code that writes them is
-- shared with the Structural app.
--
-- RLS: the anon (publishable) key that's hardcoded in the app may only
-- select and insert. No update, no delete.

create table if not exists public.cs_session_log (
  id bigint generated always as identity primary key,
  work_order_id text not null,
  zone text,
  session_start timestamptz,
  saved_at timestamptz not null default now(),
  items_completed_this_session text[],
  items_completed_count integer,
  pieces_this_session integer,
  linear_metres_this_session numeric,
  kg_this_session numeric,
  total_items_done integer,
  total_items integer,
  total_pieces_done integer,
  total_pieces integer
);
create index if not exists cs_session_log_work_order_idx on public.cs_session_log (work_order_id, saved_at desc);

create table if not exists public.cs_issues (
  id bigint generated always as identity primary key,
  work_order_id text not null,
  zone text,
  file_name text,
  mark text,
  note text not null,
  created_at timestamptz not null default now()
);
create index if not exists cs_issues_work_order_idx on public.cs_issues (work_order_id, created_at desc);

alter table public.cs_session_log enable row level security;
alter table public.cs_issues enable row level security;

create policy "anon can read cs_session_log"   on public.cs_session_log for select to anon using (true);
create policy "anon can insert cs_session_log" on public.cs_session_log for insert to anon with check (true);
create policy "anon can read cs_issues"        on public.cs_issues      for select to anon using (true);
create policy "anon can insert cs_issues"      on public.cs_issues      for insert to anon with check (true);
