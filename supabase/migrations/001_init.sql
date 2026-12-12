-- RepoScope schema. Run in the Supabase SQL editor (or `supabase db push`).
-- Every table has Row Level Security on: the browser only ever uses the anon key + the user's JWT.

-- ============ tables ============

-- 1. profiles: one per auth user, filled from GitHub on first sign-in
create table if not exists public.profiles (
  id uuid primary key references auth.users on delete cascade,
  display_name text check (char_length(display_name) <= 60),
  avatar_url text,
  bio text check (char_length(bio) <= 200),
  github_login text,
  role text not null default 'user' check (role in ('user', 'admin')),
  created_at timestamptz not null default now()
);

-- 2. repos: shared cache of GitHub repo metadata (one row per repo, for everyone)
create table if not exists public.repos (
  id bigserial primary key,
  owner text not null,
  name text not null,
  description text,
  default_branch text,
  stars int,
  forks int,
  language text,
  html_url text,
  is_private boolean not null default false,
  updated_at timestamptz not null default now(),
  unique (owner, name)
);

-- 3. saved_repos: a user's library
create table if not exists public.saved_repos (
  id bigserial primary key,
  user_id uuid not null references public.profiles on delete cascade default auth.uid(),
  repo_id bigint not null references public.repos on delete cascade,
  is_favorite boolean not null default false,
  last_opened_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (user_id, repo_id)
);
create index if not exists saved_repos_user_recent on public.saved_repos (user_id, last_opened_at desc);

-- 4. repo_summaries: AI summary cache, one per repo commit. Written only by the edge function.
create table if not exists public.repo_summaries (
  id bigserial primary key,
  repo_id bigint not null references public.repos on delete cascade,
  commit_sha text not null,
  summary text not null,
  model text,
  created_by uuid references public.profiles on delete set null,
  created_at timestamptz not null default now(),
  unique (repo_id, commit_sha)
);

-- 5. ai_usage: one row per AI request, for the daily limit
create table if not exists public.ai_usage (
  id bigserial primary key,
  user_id uuid not null references public.profiles on delete cascade,
  kind text not null default 'summary',
  created_at timestamptz not null default now()
);
create index if not exists ai_usage_user_day on public.ai_usage (user_id, created_at desc);

-- ============ helpers ============

-- security definer so policies can call it without recursing into profiles' own RLS
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin');
$$;

-- create the profile row when someone signs up (GitHub metadata -> profile)
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, display_name, avatar_url, github_login)
  values (
    new.id,
    left(coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'user_name', split_part(new.email, '@', 1)), 60),
    new.raw_user_meta_data ->> 'avatar_url',
    new.raw_user_meta_data ->> 'user_name'
  )
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- users may edit their name/bio but never their own role
create or replace function public.protect_role() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.role is distinct from old.role and not public.is_admin() then
    raise exception 'role can only be changed by an admin';
  end if;
  return new;
end $$;

drop trigger if exists profiles_protect_role on public.profiles;
create trigger profiles_protect_role before update on public.profiles
  for each row execute function public.protect_role();

-- ============ row level security ============

alter table public.profiles       enable row level security;
alter table public.repos          enable row level security;
alter table public.saved_repos    enable row level security;
alter table public.repo_summaries enable row level security;
alter table public.ai_usage       enable row level security;

-- profiles: read and update your own (admins can read all)
drop policy if exists "profiles read own" on public.profiles;
create policy "profiles read own" on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_admin());
drop policy if exists "profiles update own" on public.profiles;
create policy "profiles update own" on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- repos: shared metadata cache; any signed-in user can read and upsert
drop policy if exists "repos read" on public.repos;
create policy "repos read" on public.repos for select to authenticated using (true);
drop policy if exists "repos insert" on public.repos;
create policy "repos insert" on public.repos for insert to authenticated with check (true);
drop policy if exists "repos update" on public.repos;
create policy "repos update" on public.repos for update to authenticated using (true) with check (true);

-- saved_repos: owner only
drop policy if exists "saved own" on public.saved_repos;
create policy "saved own" on public.saved_repos for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- repo_summaries: anyone signed in can read the cache; only the edge function (service role) writes
drop policy if exists "summaries read" on public.repo_summaries;
create policy "summaries read" on public.repo_summaries for select to authenticated using (true);

-- ai_usage: users can see their own count; only the edge function writes
drop policy if exists "usage read own" on public.ai_usage;
create policy "usage read own" on public.ai_usage for select to authenticated using (user_id = auth.uid());

-- Make yourself admin after your first sign-in:
-- (by account id: github_login is editable by its owner, so it proves nothing)
--   update public.profiles set role = 'admin' where id = '<user id from Authentication -> Users>';
