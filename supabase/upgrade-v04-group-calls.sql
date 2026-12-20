begin;
create table if not exists public.nexchat_group_rooms (
 id uuid primary key default gen_random_uuid(),
 chat_id uuid not null references public.nexchat_chats(id) on delete cascade,
 host_id uuid not null references public.nexchat_profiles(id) on delete cascade,
 kind text not null check(kind in ('voice','video')),
 created_at timestamptz not null default now(),
 expires_at timestamptz not null default now()+interval '45 seconds',
 ended_at timestamptz
);
create index if not exists nx_group_rooms_chat on public.nexchat_group_rooms(chat_id,created_at desc);
create table if not exists public.nexchat_group_participants (
 id uuid primary key default gen_random_uuid(),
 room_id uuid not null references public.nexchat_group_rooms(id) on delete cascade,
 user_id uuid not null references public.nexchat_profiles(id) on delete cascade,
 joined_at timestamptz not null default now(),
 last_seen timestamptz not null default now(),
 left_at timestamptz
);
create index if not exists nx_group_participants_room on public.nexchat_group_participants(room_id);
create index if not exists nx_group_participants_user on public.nexchat_group_participants(user_id);
create table if not exists public.nexchat_group_signals (
 room_id uuid not null references public.nexchat_group_rooms(id) on delete cascade,
 offerer uuid not null references public.nexchat_group_participants(id) on delete cascade,
 answerer uuid not null references public.nexchat_group_participants(id) on delete cascade,
 offer jsonb not null, answer jsonb,
 primary key(offerer,answerer), check(offerer<answerer)
);
alter table public.nexchat_group_rooms enable row level security;
alter table public.nexchat_group_participants enable row level security;
alter table public.nexchat_group_signals enable row level security;
revoke all on public.nexchat_group_rooms,public.nexchat_group_participants,public.nexchat_group_signals from anon,authenticated;
grant select on public.nexchat_group_rooms,public.nexchat_group_participants,public.nexchat_group_signals to authenticated;
create or replace function public.nexchat_group_room_visible(p_room uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.nexchat_group_rooms r where r.id=p_room and public.nexchat_is_member(r.chat_id))
$$;
create or replace function public.nexchat_group_has_session(p_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.nexchat_group_participants p join public.nexchat_group_rooms r on r.id=p.room_id where p.id=p_id and p.user_id=auth.uid() and p.left_at is null and p.last_seen>now()-interval '45 seconds' and r.ended_at is null and r.expires_at>now() and public.nexchat_is_member(r.chat_id))
$$;
drop policy if exists nx_group_room_read on public.nexchat_group_rooms;
create policy nx_group_room_read on public.nexchat_group_rooms for select to authenticated using(public.nexchat_is_member(chat_id));
drop policy if exists nx_group_participants_read on public.nexchat_group_participants;
create policy nx_group_participants_read on public.nexchat_group_participants for select to authenticated using(public.nexchat_group_room_visible(room_id));
drop policy if exists nx_group_signals_read on public.nexchat_group_signals;
create policy nx_group_signals_read on public.nexchat_group_signals for select to authenticated using(public.nexchat_group_has_session(offerer) or public.nexchat_group_has_session(answerer));
create or replace function public.nexchat_group_join(p_chat uuid,p_kind text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); room public.nexchat_group_rooms%rowtype; sid uuid;
begin
 if me is null or not public.nexchat_is_member(p_chat) or not exists(select 1 from public.nexchat_chats where id=p_chat and is_group) or p_kind is null or p_kind not in ('voice','video') then raise exception 'Invalid group call'; end if;
 perform pg_advisory_xact_lock(hashtextextended('nexchat-call:'||me::text,0));
 perform pg_advisory_xact_lock(hashtextextended('nexchat-group:'||p_chat::text,0));
 if exists(select 1 from public.nexchat_calls where state in ('ringing','accepted') and expires_at>now() and me in(caller_id,callee_id)) then raise exception 'End the direct call first'; end if;
 if exists(select 1 from public.nexchat_group_participants p join public.nexchat_group_rooms r on r.id=p.room_id where p.user_id=me and p.left_at is null and p.last_seen>now()-interval '45 seconds' and r.ended_at is null and r.expires_at>now()) then raise exception 'You already have an active group call'; end if;
 update public.nexchat_group_rooms set ended_at=now() where chat_id=p_chat and ended_at is null and expires_at<=now();
 select * into room from public.nexchat_group_rooms where chat_id=p_chat and ended_at is null and expires_at>now() order by created_at desc limit 1;
 if not found then insert into public.nexchat_group_rooms(chat_id,host_id,kind) values(p_chat,me,p_kind) returning * into room;
 elsif room.kind<>p_kind then raise exception 'An active % call already exists. Join using that call type.',room.kind;
 end if;
 if (select count(*) from public.nexchat_group_participants where room_id=room.id and left_at is null and last_seen>now()-interval '45 seconds')>=4 then raise exception 'This call has four participants already'; end if;
 insert into public.nexchat_group_participants(room_id,user_id) values(room.id,me) returning id into sid;
 update public.nexchat_group_rooms set expires_at=now()+interval '45 seconds' where id=room.id;
 return jsonb_build_object('room_id',room.id,'session_id',sid,'kind',room.kind);
end $$;
create or replace function public.nexchat_group_touch(p_session uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare p public.nexchat_group_participants%rowtype;
begin
 if not public.nexchat_group_has_session(p_session) then return false; end if;
 select * into p from public.nexchat_group_participants where id=p_session;
 update public.nexchat_group_participants set last_seen=now() where id=p_session and left_at is null;
 update public.nexchat_group_rooms set expires_at=now()+interval '45 seconds' where id=p.room_id and ended_at is null;
 return true;
end $$;
create or replace function public.nexchat_group_leave(p_session uuid)
returns void language plpgsql security definer set search_path='' as $$
declare p public.nexchat_group_participants%rowtype; chat uuid;
begin
 select * into p from public.nexchat_group_participants where id=p_session and user_id=auth.uid();
 if not found then raise exception 'Not your session'; end if;
 select chat_id into chat from public.nexchat_group_rooms where id=p.room_id;
 perform pg_advisory_xact_lock(hashtextextended('nexchat-group:'||chat::text,0));
 update public.nexchat_group_participants set left_at=now() where id=p_session and left_at is null;
 delete from public.nexchat_group_signals where offerer=p_session or answerer=p_session;
 if not exists(select 1 from public.nexchat_group_participants where room_id=p.room_id and left_at is null and last_seen>now()-interval '45 seconds') then update public.nexchat_group_rooms set ended_at=now(),expires_at=now() where id=p.room_id; end if;
end $$;
create or replace function public.nexchat_group_signal(p_session uuid,p_other uuid,p_sdp jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare room uuid; payload jsonb;
begin
 if not public.nexchat_group_has_session(p_session) or p_session=p_other or p_sdp is null or p_sdp->>'sdp' is null or length(p_sdp->>'sdp') not between 1 and 100000 then raise exception 'Invalid signaling'; end if;
 select room_id into room from public.nexchat_group_participants where id=p_session;
 if not exists(select 1 from public.nexchat_group_participants where id=p_other and room_id=room and left_at is null and last_seen>now()-interval '45 seconds') then raise exception 'Participant unavailable'; end if;
 payload:=jsonb_build_object('type',p_sdp->>'type','sdp',p_sdp->>'sdp');
 if p_session<p_other and p_sdp->>'type'='offer' then
  insert into public.nexchat_group_signals(room_id,offerer,answerer,offer) values(room,p_session,p_other,payload) on conflict(offerer,answerer) do nothing;
 elsif p_session>p_other and p_sdp->>'type'='answer' then
  update public.nexchat_group_signals set answer=payload where room_id=room and offerer=p_other and answerer=p_session and answer is null;
  if not found then raise exception 'Offer unavailable or already answered'; end if;
 else raise exception 'Invalid signaling direction'; end if;
end $$;
revoke all on function public.nexchat_group_room_visible(uuid),public.nexchat_group_has_session(uuid),public.nexchat_group_join(uuid,text),public.nexchat_group_touch(uuid),public.nexchat_group_leave(uuid),public.nexchat_group_signal(uuid,uuid,jsonb) from public;
grant execute on function public.nexchat_group_room_visible(uuid),public.nexchat_group_has_session(uuid),public.nexchat_group_join(uuid,text),public.nexchat_group_touch(uuid),public.nexchat_group_leave(uuid),public.nexchat_group_signal(uuid,uuid,jsonb) to authenticated;
-- Direct call starts already hold both per-user advisory locks in v0.3.
create or replace function public.nexchat_group_guard_direct() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from public.nexchat_group_participants p join public.nexchat_group_rooms r on r.id=p.room_id where p.user_id in(new.caller_id,new.callee_id) and p.left_at is null and p.last_seen>now()-interval '45 seconds' and r.ended_at is null and r.expires_at>now()) then raise exception 'One of you is in a group call'; end if;
 return new;
end $$;
drop trigger if exists nx_group_guard_direct on public.nexchat_calls;
create trigger nx_group_guard_direct before insert on public.nexchat_calls for each row execute function public.nexchat_group_guard_direct();
do $$ begin
 if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='nexchat_group_rooms') then alter publication supabase_realtime add table public.nexchat_group_rooms; end if;
end $$;
commit;
