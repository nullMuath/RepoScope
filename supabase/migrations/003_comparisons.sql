-- Saved head-to-head comparisons. Run after 002_profile_and_account.sql.
-- One row per user per ordered pair; re-running a comparison updates the same row.

create table if not exists public.comparisons (
  id bigserial primary key,
  user_id uuid not null references public.profiles on delete cascade default auth.uid(),
  repo_a text not null check (char_length(repo_a) <= 141),   -- "owner/name", lowercased
  repo_b text not null check (char_length(repo_b) <= 141),
  sha_a text,
  sha_b text,
  -- metrics + display data for both sides, so it opens without rescanning
  snapshot jsonb not null check (char_length(snapshot::text) <= 200000),
  verdict jsonb check (char_length(verdict::text) <= 20000), -- AI verdict, filled in once it arrives
  is_favorite boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, repo_a, repo_b)
);
create index if not exists comparisons_user_recent on public.comparisons (user_id, updated_at desc);

alter table public.comparisons enable row level security;

drop policy if exists "comparisons own" on public.comparisons;
create policy "comparisons own" on public.comparisons for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

revoke all on public.comparisons from anon;
revoke truncate, references, trigger on public.comparisons from authenticated;
