begin;
-- Isolated NexChat tables: existing Supabase tables/auth users are untouched.
create table if not exists public.nexchat_profiles (
 id uuid primary key references auth.users(id) on delete cascade,
 username text not null unique check (username ~ '^[a-z0-9_]{3,24}$'),
 display_name text not null check (char_length(display_name) between 1 and 60),
 bio text not null default '' check (char_length(bio)<=200),
 created_at timestamptz not null default now()
);
create table if not exists public.nexchat_chats (
 id uuid primary key default gen_random_uuid(),
 title text check (char_length(title) between 1 and 80),
 is_group boolean not null default false,
 created_at timestamptz not null default now()
);
create table if not exists public.nexchat_members (
 chat_id uuid references public.nexchat_chats(id) on delete cascade,
 user_id uuid references public.nexchat_profiles(id) on delete cascade,
 primary key(chat_id,user_id)
);
create table if not exists public.nexchat_messages (
 id uuid primary key default gen_random_uuid(),
 chat_id uuid not null references public.nexchat_chats(id) on delete cascade,
 sender_id uuid not null references public.nexchat_profiles(id) on delete cascade default auth.uid(),
 body text not null default '' check (char_length(body)<=5000),
 attachment_path text,
 attachment_name text,
 created_at timestamptz not null default now(),
 check (length(trim(body))>0 or attachment_path is not null)
);
create index if not exists nexchat_messages_chat_time on public.nexchat_messages(chat_id,created_at);
create index if not exists nexchat_members_user on public.nexchat_members(user_id);
alter table public.nexchat_profiles enable row level security;
alter table public.nexchat_chats enable row level security;
alter table public.nexchat_members enable row level security;
alter table public.nexchat_messages enable row level security;
create or replace function public.nexchat_is_member(p_chat uuid)
returns boolean language sql stable security definer set search_path = '' as $$
 select exists(select 1 from public.nexchat_members where chat_id=p_chat and user_id=auth.uid())
$$;
revoke all on function public.nexchat_is_member(uuid) from public;
grant execute on function public.nexchat_is_member(uuid) to authenticated;
drop policy if exists nexchat_profile_read on public.nexchat_profiles;
create policy nexchat_profile_read on public.nexchat_profiles for select to authenticated using (true);
drop policy if exists nexchat_profile_insert on public.nexchat_profiles;
create policy nexchat_profile_insert on public.nexchat_profiles for insert to authenticated with check (id=auth.uid());
drop policy if exists nexchat_profile_update on public.nexchat_profiles;
create policy nexchat_profile_update on public.nexchat_profiles for update to authenticated using (id=auth.uid()) with check(id=auth.uid());
drop policy if exists nexchat_chat_read on public.nexchat_chats;
create policy nexchat_chat_read on public.nexchat_chats for select to authenticated using(public.nexchat_is_member(id));
drop policy if exists nexchat_member_read on public.nexchat_members;
create policy nexchat_member_read on public.nexchat_members for select to authenticated using(public.nexchat_is_member(chat_id));
drop policy if exists nexchat_message_read on public.nexchat_messages;
create policy nexchat_message_read on public.nexchat_messages for select to authenticated using(public.nexchat_is_member(chat_id));
drop policy if exists nexchat_message_insert on public.nexchat_messages;
create policy nexchat_message_insert on public.nexchat_messages for insert to authenticated with check(
 sender_id=auth.uid() and public.nexchat_is_member(chat_id) and
 (attachment_path is null or (split_part(attachment_path,'/',1)=chat_id::text and split_part(attachment_path,'/',2)=auth.uid()::text))
);
-- Message editing/deletion and member administration are deliberately not exposed.
revoke all on public.nexchat_profiles,public.nexchat_chats,public.nexchat_members,public.nexchat_messages from anon, authenticated;
grant select, insert, update on public.nexchat_profiles to authenticated;
grant select on public.nexchat_chats,public.nexchat_members to authenticated;
grant select,insert on public.nexchat_messages to authenticated;
create or replace function public.nexchat_create_chat(p_users uuid[],p_title text default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); ids uuid[]; result uuid; group_chat boolean;
begin
 if me is null or not exists(select 1 from public.nexchat_profiles where id=me) then raise exception 'Create your profile first'; end if;
 select array_agg(distinct v order by v) into ids from unnest(coalesce(p_users,array[]::uuid[]) || array[me]) v where v is not null;
 if cardinality(ids)<2 or cardinality(ids)>30 then raise exception 'Choose 1 to 29 other members'; end if;
 if (select count(*) from public.nexchat_profiles where id=any(ids))<>cardinality(ids) then raise exception 'Unknown member'; end if;
 group_chat := p_title is not null or cardinality(ids)>2;
 if group_chat and (p_title is null or length(trim(p_title)) not between 1 and 80) then raise exception 'Group name required'; end if;
 if not group_chat then
   perform pg_advisory_xact_lock(hashtextextended(array_to_string(ids,','),0));
   select c.id into result from public.nexchat_chats c where not c.is_group and
    (select array_agg(m.user_id order by m.user_id) from public.nexchat_members m where m.chat_id=c.id)=ids limit 1;
   if result is not null then return result; end if;
 end if;
 insert into public.nexchat_chats(title,is_group) values(case when group_chat then trim(p_title) else null end,group_chat) returning id into result;
 insert into public.nexchat_members(chat_id,user_id) select result,v from unnest(ids) v;
 return result;
end $$;
revoke all on function public.nexchat_create_chat(uuid[],text) from public;
grant execute on function public.nexchat_create_chat(uuid[],text) to authenticated;
-- Private storage. Only chat members can access files; only uploader may insert.
insert into storage.buckets(id,name,public,file_size_limit) values('nexchat-files','nexchat-files',false,10485760)
on conflict(id) do update set public=false,file_size_limit=10485760;
drop policy if exists nexchat_files_read on storage.objects;
create policy nexchat_files_read on storage.objects for select to authenticated using(
 bucket_id='nexchat-files' and exists(select 1 from public.nexchat_members m where m.chat_id::text=split_part(name,'/',1) and m.user_id=auth.uid())
);
drop policy if exists nexchat_files_insert on storage.objects;
create policy nexchat_files_insert on storage.objects for insert to authenticated with check(
 bucket_id='nexchat-files' and split_part(name,'/',2)=auth.uid()::text and exists(select 1 from public.nexchat_members m where m.chat_id::text=split_part(name,'/',1) and m.user_id=auth.uid())
);
drop policy if exists nexchat_files_delete on storage.objects;
create policy nexchat_files_delete on storage.objects for delete to authenticated using(
 bucket_id='nexchat-files' and split_part(name,'/',2)=auth.uid()::text and exists(select 1 from public.nexchat_members m where m.chat_id::text=split_part(name,'/',1) and m.user_id=auth.uid())
);
do $$ begin
 if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='nexchat_messages') then
  alter publication supabase_realtime add table public.nexchat_messages;
 end if;
end $$;
commit;
