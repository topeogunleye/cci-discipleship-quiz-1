-- Finalized live cohort quiz room summaries flushed from crates/cohort-server.
-- Primary key (code, started_at_ms) matches PostgREST `Prefer: resolution=merge-duplicates`
-- so retries from POST /api/rooms/:code/flush are idempotent.

create table if not exists public.cohort_session_summaries (
  cohort_id text not null,
  code text not null,
  room_name text not null,
  started_at_ms bigint not null,
  ended_at_ms bigint not null,
  question_count integer not null default 0,
  players jsonb not null default '[]'::jsonb,
  questions jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  primary key (code, started_at_ms)
);

create index if not exists cohort_session_summaries_cohort_ended_idx
  on public.cohort_session_summaries (cohort_id, ended_at_ms desc);

alter table public.cohort_session_summaries enable row level security;

drop policy if exists "cohort_session_summaries_read_authenticated"
  on public.cohort_session_summaries;
create policy "cohort_session_summaries_read_authenticated"
  on public.cohort_session_summaries
  for select
  to authenticated
  using (true);

grant select on public.cohort_session_summaries to authenticated;
grant select, insert, update, delete on public.cohort_session_summaries to service_role;
