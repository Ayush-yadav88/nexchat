begin;
create table if not exists public.nexchat_calls (
 id uuid primary key default gen_random_uuid(),
 caller_id uuid not null references public.nexchat_profiles(id) on delete cascade,
 callee_id uuid not null references public.nexchat_profiles(id) on delete cascade,
 kind text not null check(kind in ('voice','video')),
 state text not null default 'ringing' check(state in ('ringing','accepted','declined','ended','missed')),
 offer jsonb, answer jsonb,
 created_at timestamptz not null default now(), accepted_at timestamptz, ended_at timestamptz,
 caller_seen timestamptz not null default now(), callee_seen timestamptz not null default now(),
 expires_at timestamptz not null default (now()+interval '60 seconds'),
 check(caller_id<>callee_id)
);
create index if not exists nexchat_calls_caller_idx on public.nexchat_calls(caller_id,created_at desc);
create index if not exists nexchat_calls_callee_idx on public.nexchat_calls(callee_id,created_at desc);
alter table public.nexchat_calls enable row level security;
revoke all on public.nexchat_calls from anon,authenticated;
grant select on public.nexchat_calls to authenticated;
drop policy if exists nx_calls_read on public.nexchat_calls;
create policy nx_calls_read on public.nexchat_calls for select to authenticated using(auth.uid() in (caller_id,callee_id));

create or replace function public.nexchat_start_call(p_callee uuid,p_kind text,p_offer jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); result uuid; first_id uuid; second_id uuid;
begin
 if me is null or p_callee is null or p_callee=me or p_kind is null or p_kind not in ('voice','video') then raise exception 'Invalid call'; end if;
 if not public.nexchat_contact(p_callee) or public.nexchat_blocked(p_callee) then raise exception 'Calls require an unblocked direct chat'; end if;
 if p_offer is null or p_offer->>'type' is distinct from 'offer' or p_offer->>'sdp' is null or length(p_offer->>'sdp') not between 1 and 100000 then raise exception 'Invalid offer'; end if;
 first_id:=least(me,p_callee); second_id:=greatest(me,p_callee);
 perform pg_advisory_xact_lock(hashtextextended('nexchat-call:'||first_id::text,0));
 perform pg_advisory_xact_lock(hashtextextended('nexchat-call:'||second_id::text,0));
 update public.nexchat_calls set state=case when state='ringing' then 'missed' else 'ended' end, ended_at=now(), offer=null,answer=null
 where state in ('ringing','accepted') and expires_at<=now() and (caller_id in (me,p_callee) or callee_id in (me,p_callee));
 if exists(select 1 from public.nexchat_calls where state in ('ringing','accepted') and expires_at>now() and (caller_id in (me,p_callee) or callee_id in (me,p_callee))) then raise exception 'One of you is already in a call'; end if;
 insert into public.nexchat_calls(caller_id,callee_id,kind,offer) values(me,p_callee,p_kind,p_offer) returning id into result;
 return result;
end $$;
create or replace function public.nexchat_answer_call(p_id uuid,p_answer jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare c public.nexchat_calls%rowtype;
begin
 select * into c from public.nexchat_calls where id=p_id and callee_id=auth.uid() for update;
 if not found or c.state<>'ringing' or c.expires_at<=now() then raise exception 'Call no longer available'; end if;
 if public.nexchat_blocked(c.caller_id) then raise exception 'Call not allowed'; end if;
 if p_answer is null or p_answer->>'type' is distinct from 'answer' or p_answer->>'sdp' is null or length(p_answer->>'sdp') not between 1 and 100000 then raise exception 'Invalid answer'; end if;
 update public.nexchat_calls set state='accepted',answer=p_answer,accepted_at=now(),caller_seen=now(),callee_seen=now(),expires_at=now()+interval '45 seconds' where id=p_id;
end $$;
create or replace function public.nexchat_finish_call(p_id uuid,p_decline boolean default false)
returns void language plpgsql security definer set search_path='' as $$
declare c public.nexchat_calls%rowtype;
begin
 select * into c from public.nexchat_calls where id=p_id and auth.uid() in (caller_id,callee_id) for update;
 if not found then raise exception 'Call not found'; end if;
 if c.state not in ('ringing','accepted') then return; end if;
 update public.nexchat_calls set state=case when c.state='ringing' and c.expires_at<=now() then 'missed' when c.state='ringing' and c.callee_id=auth.uid() and p_decline then 'declined' else 'ended' end,ended_at=now(),offer=null,answer=null where id=p_id;
end $$;
create or replace function public.nexchat_touch_call(p_id uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare c public.nexchat_calls%rowtype; a timestamptz; b timestamptz;
begin
 select * into c from public.nexchat_calls where id=p_id and auth.uid() in (caller_id,callee_id) for update;
 if not found or c.state<>'accepted' then return false; end if;
 if c.expires_at<=now() or public.nexchat_blocked(case when auth.uid()=c.caller_id then c.callee_id else c.caller_id end) then
  update public.nexchat_calls set state='ended',ended_at=now(),offer=null,answer=null where id=p_id;
  return false;
 end if;
 a:=case when auth.uid()=c.caller_id then now() else c.caller_seen end;
 b:=case when auth.uid()=c.callee_id then now() else c.callee_seen end;
 update public.nexchat_calls set caller_seen=a,callee_seen=b,expires_at=least(a,b)+interval '45 seconds' where id=p_id;
 return true;
end $$;
revoke all on function public.nexchat_start_call(uuid,text,jsonb),public.nexchat_answer_call(uuid,jsonb),public.nexchat_finish_call(uuid,boolean),public.nexchat_touch_call(uuid) from public;
grant execute on function public.nexchat_start_call(uuid,text,jsonb),public.nexchat_answer_call(uuid,jsonb),public.nexchat_finish_call(uuid,boolean),public.nexchat_touch_call(uuid) to authenticated;
do $$ begin
 if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='nexchat_calls') then
  alter publication supabase_realtime add table public.nexchat_calls;
 end if;
end $$;
commit;
