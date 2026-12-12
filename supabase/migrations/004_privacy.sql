-- Privacy hardening. Run in the Supabase SQL editor after the earlier migrations. Safe to run twice.
--   * each account only sees repo records and AI summaries it created itself (they used to be shared)
--   * private repositories can never be stored, whatever the client sends
--   * the daily AI limit is counted atomically, so parallel requests can't slip past it
--   * profile links, avatars and account uploads are restricted to safe values

-- ============ repos: one row per account instead of one shared row ============
alter table public.repos add column if not exists added_by uuid references public.profiles on delete cascade;
alter table public.repos alter column added_by set default auth.uid(); -- set separately, so old rows stay unowned until they are split up below
alter table public.repos drop constraint if exists repos_owner_name_key;
create unique index if not exists repos_added_by_owner_name on public.repos (added_by, owner, name);

-- private repos are never stored
delete from public.repos where is_private;
alter table public.repos drop constraint if exists repos_public_only;
alter table public.repos add constraint repos_public_only check (not is_private);

-- give every account its own copy of the shared rows in its library, then drop the shared ones
insert into public.repos (owner, name, description, default_branch, stars, forks, language, html_url, added_by)
select r.owner, r.name, r.description, r.default_branch, r.stars, r.forks, r.language,
       'https://github.com/' || r.owner || '/' || r.name, s.user_id
from public.saved_repos s join public.repos r on r.id = s.repo_id
where r.added_by is null
on conflict (added_by, owner, name) do nothing;

update public.saved_repos s set repo_id = mine.id
from public.repos shared, public.repos mine
where shared.id = s.repo_id and shared.added_by is null
  and mine.added_by = s.user_id and mine.owner = shared.owner and mine.name = shared.name;

delete from public.repos where added_by is null; -- cascades to the shared AI summaries; they are rebuilt on demand
alter table public.repos alter column added_by set not null;

alter table public.repos drop constraint if exists repos_safe_values;
alter table public.repos add constraint repos_safe_values check (
  owner ~ '^[A-Za-z0-9-]{1,39}$' and name ~ '^[A-Za-z0-9._-]{1,100}$'
  and (html_url is null or html_url like 'https://github.com/%')
  and char_length(coalesce(description, '')) <= 1000
  and char_length(coalesce(default_branch, '')) <= 255
  and char_length(coalesce(language, '')) <= 60
) not valid;

drop policy if exists "repos read" on public.repos;
drop policy if exists "repos insert" on public.repos;
drop policy if exists "repos update" on public.repos;
drop policy if exists "repos own" on public.repos;
create policy "repos own" on public.repos for all to authenticated
  using (added_by = auth.uid()) with check (added_by = auth.uid());

-- a library entry may only point at your own repo record
drop policy if exists "saved own" on public.saved_repos;
create policy "saved own" on public.saved_repos for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid() and exists (select 1 from public.repos r where r.id = repo_id and r.added_by = auth.uid()));

-- summaries follow their repo record
drop policy if exists "summaries read" on public.repo_summaries;
create policy "summaries read" on public.repo_summaries for select to authenticated
  using (exists (select 1 from public.repos r where r.id = repo_id and r.added_by = auth.uid()));

-- ============ profiles: no script links, no oversized values ============
alter table public.profiles drop constraint if exists profiles_safe_links;
alter table public.profiles add constraint profiles_safe_links check (
  (website is null or website ~* '^https?://')
  and (avatar_url is null or avatar_url ~* '^(https://|data:image/(png|jpeg|webp);base64,)')
  and char_length(coalesce(avatar_url, '')) <= 200000
  and (github_login is null or github_login ~ '^[A-Za-z0-9-]{1,39}$')
) not valid;

-- sign-up metadata is typed by the user, so clean it before it reaches the profile
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  login text := meta ->> 'user_name';
  avatar text := meta ->> 'avatar_url';
begin
  insert into public.profiles (id, display_name, avatar_url, github_login)
  values (
    new.id,
    left(coalesce(meta ->> 'full_name', login, split_part(new.email, '@', 1)), 60),
    case when avatar ~* '^https://' and char_length(avatar) <= 500 then avatar end,
    case when login ~ '^[A-Za-z0-9-]{1,39}$' then login end
  )
  on conflict (id) do nothing;
  return new;
end $$;

-- github_login is editable, so never use it to grant admin. Use the account id:
--   update public.profiles set role = 'admin' where id = '<user id from Authentication -> Users>';

-- ============ AI requests: count and record in one step ============
create or replace function public.claim_ai_request(p_user uuid, p_kind text, p_daily int, p_per_minute int) returns text
language plpgsql security definer set search_path = public as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('ai:' || p_user::text, 0)); -- one at a time per user
  if (select count(*) from public.ai_usage where user_id = p_user and created_at > now() - interval '1 day') >= p_daily then
    return 'daily';
  end if;
  if (select count(*) from public.ai_usage where user_id = p_user and created_at > now() - interval '1 minute') >= p_per_minute then
    return 'minute';
  end if;
  insert into public.ai_usage (user_id, kind) values (p_user, left(p_kind, 40));
  return 'ok';
end $$;
revoke all on function public.claim_ai_request(uuid, text, int, int) from public, anon, authenticated;
grant execute on function public.claim_ai_request(uuid, text, int, int) to service_role;

-- ============ signed-out visitors have no business in these tables ============
revoke all on public.profiles, public.repos, public.saved_repos, public.repo_summaries, public.ai_usage from anon;
revoke truncate, references, trigger on public.profiles, public.repos, public.saved_repos, public.repo_summaries, public.ai_usage from authenticated;

-- ============ avatars: small images only, and no listing of other people's files ============
update storage.buckets set file_size_limit = 1048576, allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'] where id = 'avatars';
drop policy if exists "avatars public read" on storage.objects; -- public files still load by their link without it
drop policy if exists "avatars user read" on storage.objects;
create policy "avatars user read" on storage.objects for select to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
