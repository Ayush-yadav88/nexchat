begin;
alter table public.nexchat_profiles add column if not exists avatar_path text;
alter table public.nexchat_profiles drop constraint if exists nexchat_avatar_owner;
alter table public.nexchat_profiles add constraint nexchat_avatar_owner check (avatar_path is null or split_part(avatar_path,'/',1)=id::text);
create table if not exists public.nexchat_privacy (
 user_id uuid primary key references public.nexchat_profiles(id) on delete cascade,
 last_seen text not null default 'contacts' check(last_seen in ('everyone','contacts','nobody')),
 status_audience text not null default 'contacts' check(status_audience in ('everyone','contacts','nobody'))
);
create table if not exists public.nexchat_presence (
 user_id uuid primary key references public.nexchat_profiles(id) on delete cascade,
 last_seen_at timestamptz not null default now()
);
create table if not exists public.nexchat_blocked_users (
 owner_id uuid references public.nexchat_profiles(id) on delete cascade,
 blocked_id uuid references public.nexchat_profiles(id) on delete cascade,
 primary key(owner_id,blocked_id), check(owner_id<>blocked_id)
);
create table if not exists public.nexchat_statuses (
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null default auth.uid() references public.nexchat_profiles(id) on delete cascade,
 body text not null default '' check(char_length(body)<=500),
 media_path text,
 media_kind text check(media_kind in ('image','video')),
 created_at timestamptz not null default now(),
 expires_at timestamptz not null default (now()+interval '24 hours'),
 check (length(trim(body))>0 or media_path is not null),
 check ((media_path is null and media_kind is null) or (media_path is not null and media_kind is not null and split_part(media_path,'/',1)=owner_id::text))
);
create table if not exists public.nexchat_status_views (
 status_id uuid references public.nexchat_statuses(id) on delete cascade,
 viewer_id uuid references public.nexchat_profiles(id) on delete cascade default auth.uid(),
 viewed_at timestamptz not null default now(),
 primary key(status_id,viewer_id)
);
create index if not exists nexchat_statuses_owner_expiry on public.nexchat_statuses(owner_id,expires_at);
alter table public.nexchat_privacy enable row level security;
alter table public.nexchat_presence enable row level security;
alter table public.nexchat_blocked_users enable row level security;
alter table public.nexchat_statuses enable row level security;
alter table public.nexchat_status_views enable row level security;
create or replace function public.nexchat_contact(p_other uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.nexchat_members a join public.nexchat_members b on a.chat_id=b.chat_id join public.nexchat_chats c on c.id=a.chat_id where a.user_id=auth.uid() and b.user_id=p_other and not c.is_group)
$$;
create or replace function public.nexchat_blocked(p_other uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.nexchat_blocked_users where (owner_id=auth.uid() and blocked_id=p_other) or (blocked_id=auth.uid() and owner_id=p_other))
$$;
create or replace function public.nexchat_can_see(p_other uuid,p_kind text)
returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and (auth.uid()=p_other or (not public.nexchat_blocked(p_other) and (
 coalesce((select case when p_kind='presence' then last_seen else status_audience end from public.nexchat_privacy where user_id=p_other),'contacts')='everyone'
 or (coalesce((select case when p_kind='presence' then last_seen else status_audience end from public.nexchat_privacy where user_id=p_other),'contacts')='contacts' and public.nexchat_contact(p_other)))))
$$;
create or replace function public.nexchat_status_visible(p_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.nexchat_statuses s where s.id=p_id and s.expires_at>now() and public.nexchat_can_see(s.owner_id,'status'))
$$;
create or replace function public.nexchat_status_owner(p_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.nexchat_statuses where id=p_id and owner_id=auth.uid())
$$;
create or replace function public.nexchat_can_send(p_chat uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select public.nexchat_is_member(p_chat) and not exists(select 1 from public.nexchat_chats c join public.nexchat_members m on m.chat_id=c.id where c.id=p_chat and not c.is_group and m.user_id<>auth.uid() and public.nexchat_blocked(m.user_id))
$$;
-- Force authoritative timestamps for status expiry and presence.
create or replace function public.nexchat_stamp_status() returns trigger language plpgsql set search_path='' as $$
begin new.created_at=now();new.expires_at=now()+interval '24 hours'; return new; end $$;
drop trigger if exists nexchat_status_stamp on public.nexchat_statuses;
create trigger nexchat_status_stamp before insert on public.nexchat_statuses for each row execute function public.nexchat_stamp_status();
create or replace function public.nexchat_stamp_presence() returns trigger language plpgsql set search_path='' as $$
begin new.last_seen_at=now();return new;end $$;
drop trigger if exists nexchat_presence_stamp on public.nexchat_presence;
create trigger nexchat_presence_stamp before insert or update on public.nexchat_presence for each row execute function public.nexchat_stamp_presence();
revoke all on function public.nexchat_contact(uuid),public.nexchat_blocked(uuid),public.nexchat_can_see(uuid,text),public.nexchat_status_visible(uuid),public.nexchat_status_owner(uuid),public.nexchat_can_send(uuid) from public;
grant execute on function public.nexchat_contact(uuid),public.nexchat_blocked(uuid),public.nexchat_can_see(uuid,text),public.nexchat_status_visible(uuid),public.nexchat_status_owner(uuid),public.nexchat_can_send(uuid) to authenticated;
drop policy if exists nx_privacy_own on public.nexchat_privacy;
create policy nx_privacy_own on public.nexchat_privacy for all to authenticated using(user_id=auth.uid()) with check(user_id=auth.uid());
drop policy if exists nx_presence_read on public.nexchat_presence;
create policy nx_presence_read on public.nexchat_presence for select to authenticated using(public.nexchat_can_see(user_id,'presence'));
drop policy if exists nx_presence_insert on public.nexchat_presence;
create policy nx_presence_insert on public.nexchat_presence for insert to authenticated with check(user_id=auth.uid());
drop policy if exists nx_presence_update on public.nexchat_presence;
create policy nx_presence_update on public.nexchat_presence for update to authenticated using(user_id=auth.uid()) with check(user_id=auth.uid());
drop policy if exists nx_block_own on public.nexchat_blocked_users;
create policy nx_block_own on public.nexchat_blocked_users for all to authenticated using(owner_id=auth.uid()) with check(owner_id=auth.uid());
drop policy if exists nx_status_read on public.nexchat_statuses;
create policy nx_status_read on public.nexchat_statuses for select to authenticated using(expires_at>now() and public.nexchat_can_see(owner_id,'status'));
drop policy if exists nx_status_insert on public.nexchat_statuses;
create policy nx_status_insert on public.nexchat_statuses for insert to authenticated with check(owner_id=auth.uid());
drop policy if exists nx_status_delete on public.nexchat_statuses;
create policy nx_status_delete on public.nexchat_statuses for delete to authenticated using(owner_id=auth.uid());
drop policy if exists nx_view_read on public.nexchat_status_views;
create policy nx_view_read on public.nexchat_status_views for select to authenticated using(viewer_id=auth.uid() or public.nexchat_status_owner(status_id));
drop policy if exists nx_view_insert on public.nexchat_status_views;
create policy nx_view_insert on public.nexchat_status_views for insert to authenticated with check(viewer_id=auth.uid() and public.nexchat_status_visible(status_id) and not public.nexchat_status_owner(status_id));
revoke all on public.nexchat_privacy,public.nexchat_presence,public.nexchat_blocked_users,public.nexchat_statuses,public.nexchat_status_views from anon,authenticated;
grant select,insert,update on public.nexchat_privacy,public.nexchat_presence to authenticated;
grant select,insert,delete on public.nexchat_blocked_users,public.nexchat_statuses to authenticated;
grant select,insert on public.nexchat_status_views to authenticated;
drop policy if exists nexchat_message_insert on public.nexchat_messages;
create policy nexchat_message_insert on public.nexchat_messages for insert to authenticated with check(sender_id=auth.uid() and public.nexchat_can_send(chat_id) and (attachment_path is null or (split_part(attachment_path,'/',1)=chat_id::text and split_part(attachment_path,'/',2)=auth.uid()::text)));
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values
 ('nexchat-avatars','nexchat-avatars',false,5242880,array['image/jpeg','image/png','image/webp']),
 ('nexchat-status-media','nexchat-status-media',false,20971520,array['image/jpeg','image/png','image/webp','video/mp4','video/webm'])
on conflict(id) do update set public=false,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;
drop policy if exists nx_avatar_select on storage.objects;
create policy nx_avatar_select on storage.objects for select to authenticated using(bucket_id='nexchat-avatars' and (split_part(name,'/',1)=auth.uid()::text or exists(select 1 from public.nexchat_profiles p where p.avatar_path=name)));
drop policy if exists nx_status_media_select on storage.objects;
create policy nx_status_media_select on storage.objects for select to authenticated using(bucket_id='nexchat-status-media' and (split_part(name,'/',1)=auth.uid()::text or exists(select 1 from public.nexchat_statuses s where s.media_path=name and public.nexchat_status_visible(s.id))));
drop policy if exists nx_media_insert on storage.objects;
create policy nx_media_insert on storage.objects for insert to authenticated with check(bucket_id in ('nexchat-avatars','nexchat-status-media') and split_part(name,'/',1)=auth.uid()::text);
drop policy if exists nx_media_delete on storage.objects;
create policy nx_media_delete on storage.objects for delete to authenticated using(bucket_id in ('nexchat-avatars','nexchat-status-media') and split_part(name,'/',1)=auth.uid()::text);
commit;
