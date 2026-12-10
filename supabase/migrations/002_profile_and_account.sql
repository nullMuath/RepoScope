-- Profile extensions, avatar storage, and self-service account deletion.
-- Run in the Supabase SQL editor (or `supabase db push`) after 001_init.sql.

-- ============ extended profile fields ============
alter table public.profiles
  add column if not exists location text check (char_length(location) <= 80),
  add column if not exists company text check (char_length(company) <= 80),
  add column if not exists website text check (char_length(website) <= 200),
  add column if not exists updated_at timestamptz not null default now();

-- Keep updated_at fresh on every profile update
create or replace function public.touch_profile_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

drop trigger if exists profiles_touch_updated_at on public.profiles;
create trigger profiles_touch_updated_at before update on public.profiles
  for each row execute function public.touch_profile_updated_at();

-- ============ self-service account deletion ============
-- Deletes the calling user from auth.users; ON DELETE CASCADE removes
-- profiles, saved_repos, and ai_usage, and sets repo_summaries.created_by to null.
create or replace function public.delete_own_account() returns void
language plpgsql security definer set search_path = public, auth as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Not authenticated';
  end if;
  delete from auth.users where id = uid;
end $$;

revoke all on function public.delete_own_account() from public, anon;
grant execute on function public.delete_own_account() to authenticated;

-- ============ optional avatar storage bucket ============
insert into storage.buckets (id, name, public)
values ('avatars', 'avatars', true)
on conflict (id) do nothing;

drop policy if exists "avatars public read" on storage.objects;
create policy "avatars public read" on storage.objects
  for select using (bucket_id = 'avatars');

drop policy if exists "avatars user insert" on storage.objects;
create policy "avatars user insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "avatars user update" on storage.objects;
create policy "avatars user update" on storage.objects
  for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "avatars user delete" on storage.objects;
create policy "avatars user delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
