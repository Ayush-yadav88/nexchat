import {useCallback,useEffect,useRef,useState} from 'react';
import type {Session} from '@supabase/supabase-js';
import {MessageCircle,Users,Settings,Search,Plus,Paperclip,Send,Sun,Moon,LogOut,X,FileText,UserRound,ChevronRight,CircleDot} from 'lucide-react';
import {sb,errorText} from './supabase';
import type {Profile as Person,Chat,Message} from './types';
import Profile from './Profile';
import Avatar from './Avatar';
import {useCalls,CallOverlay,CallHistory} from './Calls';
import {useGroupCalls,GroupCallUI} from './GroupCalls';
import {Phone,Video} from 'lucide-react';
import {ContactProfile,Presence,PrivacyPanel,StatusPage} from './Social';

const time=(v:string)=>new Date(v).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'});
function FileAttachment({path,name}:{path:string;name:string}){
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 async function download(){setBusy(true);setError('');try{const {data,error}=await sb.storage.from('nexchat-files').download(path);if(error)throw error;const url=URL.createObjectURL(data);const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000)}catch(e){setError(errorText(e))}finally{setBusy(false)}}
 return <><button className="attachment" onClick={download} disabled={busy}><FileText size={18}/>{busy?'Downloading…':name}</button>{error&&<small className="error">{error}</small>}</>
}
export default function Desktop({session,profile,onProfile,theme,toggle}:{session:Session;profile:Person;onProfile:(p:Person)=>void;theme:string;toggle:()=>void}){
 const [page,setPage]=useState<'chats'|'people'|'settings'|'status'|'calls'>('chats'),[chats,setChats]=useState<Chat[]>([]),[selected,setSelected]=useState<string|null>(null),[messages,setMessages]=useState<Message[]>([]),[query,setQuery]=useState(''),[people,setPeople]=useState<Person[]>([]),[chosen,setChosen]=useState<Person[]>([]),[group,setGroup]=useState(''),[groupMode,setGroupMode]=useState(false),[draft,setDraft]=useState(''),[file,setFile]=useState<File|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[edit,setEdit]=useState(false),[chatLoading,setChatLoading]=useState(false);
 const [contact,setContact]=useState<Person|null>(null);
 const end=useRef<HTMLDivElement>(null),input=useRef<HTMLInputElement>(null);
 const me=session.user.id;
 const calls=useCalls(me);
 const groupCalls=useGroupCalls(me,!!calls.active);
 useEffect(()=>{const ping=()=>{void sb.from('nexchat_presence').upsert({user_id:me}).then(({error})=>{if(error)console.warn(error.message)})};ping();const t=setInterval(ping,30000);return()=>clearInterval(t)},[me]);
 const title=(c:Chat)=>c.title||c.members.filter(p=>p.id!==me).map(p=>p.display_name).join(', ')||'Conversation';
 const refresh=useCallback(async()=>{try{
  const {data,error}=await sb.from('nexchat_chats').select('id,title,is_group,created_at,nexchat_members(nexchat_profiles(id,username,display_name,bio,avatar_path))').order('created_at',{ascending:false});if(error)throw error;
  type Raw={id:string;title:string|null;is_group:boolean;created_at:string;nexchat_members:{nexchat_profiles:Person|null}[]};
  setChats((data as unknown as Raw[]).map(c=>({...c,members:c.nexchat_members.flatMap(m=>m.nexchat_profiles?[m.nexchat_profiles]:[])})));
 }catch(e){setError(errorText(e))}},[]);
 useEffect(()=>{void refresh();const timer=setInterval(()=>void refresh(),10000);return()=>clearInterval(timer)},[refresh]);
 useEffect(()=>{setQuery('');setError('');setChosen([]);setGroupMode(false)},[page]);
 useEffect(()=>{if(page!=='people')return;let live=true;const timer=setTimeout(async()=>{const term=query.trim().replace(/[^a-zA-Z0-9_ ]/g,'');let q=sb.from('nexchat_profiles').select('*').neq('id',me).order('username').limit(40);if(term)q=q.ilike('username','%'+term+'%');const {data,error}=await q;if(live){if(error)setError(error.message);else setPeople(data as Person[]) }},180);return()=>{live=false;clearTimeout(timer)}},[page,query,me]);
 useEffect(()=>{let live=true;setMessages([]);setDraft('');setFile(null);if(!selected)return;setChatLoading(true);
  const load=async()=>{const {data,error}=await sb.from('nexchat_messages').select('*').eq('chat_id',selected).order('created_at',{ascending:false}).limit(200);if(!live)return;if(error)setError(error.message);else setMessages(old=>{const map=new Map<string,Message>();for(const m of [...(data as Message[]),...old])map.set(m.id,m);return [...map.values()].sort((a,b)=>a.created_at.localeCompare(b.created_at))});setChatLoading(false)};
  const channel=sb.channel('chat-'+selected).on('postgres_changes',{event:'INSERT',schema:'public',table:'nexchat_messages',filter:'chat_id=eq.'+selected},payload=>{if(live)setMessages(old=>old.some(m=>m.id===payload.new.id)?old:[...old,payload.new as Message])}).subscribe(status=>{if(status==='SUBSCRIBED')void load()});void load();const timer=setInterval(()=>void load(),10000);return()=>{live=false;clearInterval(timer);void sb.removeChannel(channel)};
 },[selected]);
 useEffect(()=>{end.current?.scrollIntoView({block:'end'})},[messages.length,selected]);
 async function create(users:Person[],name:string|null){setBusy(true);setError('');try{if(!name&&users.length===1){const b=await sb.rpc('nexchat_blocked',{p_other:users[0].id});if(b.error)throw b.error;if(b.data)throw Error('Direct messaging is unavailable for this user.')}const {data,error}=await sb.rpc('nexchat_create_chat',{p_users:users.map(p=>p.id),p_title:name});if(error)throw error;await refresh();setSelected(data as string);setPage('chats')}catch(e){setError(errorText(e))}finally{setBusy(false)}}
 async function send(e:React.FormEvent){e.preventDefault();if(!selected||(!draft.trim()&&!file)||busy)return;const chatId=selected;setBusy(true);setError('');let path:string|null=null;let uploaded=false;try{if(file){if(file.size>10*1024*1024)throw Error('Files must be 10 MB or smaller.');path=chatId+'/'+me+'/'+crypto.randomUUID();const {error}=await sb.storage.from('nexchat-files').upload(path,file,{contentType:file.type||'application/octet-stream'});if(error)throw error;uploaded=true}const {data,error}=await sb.from('nexchat_messages').insert({chat_id:chatId,body:draft.trim(),attachment_path:path,attachment_name:file?.name||null}).select().single();if(error)throw error;if(selected===chatId)setMessages(old=>old.some(m=>m.id===data.id)?old:[...old,data as Message]);setDraft('');setFile(null)}catch(e){if(uploaded&&path)await sb.storage.from('nexchat-files').remove([path]);setError(errorText(e))}finally{setBusy(false)}}
 const active=chats.find(c=>c.id===selected);
 const peer=active&&!active.is_group?active.members.find(p=>p.id!==me):undefined;
 return <div className="desktop"><nav className="rail"><div className="logo">n.</div><div className="nav-stack">{([{key:'chats',icon:MessageCircle,label:'Chats'},{key:'people',icon:Users,label:'People'},{key:'status',icon:CircleDot,label:'Status'},{key:'calls',icon:Phone,label:'Calls'},{key:'settings',icon:Settings,label:'Settings'}] as const).map(n=><button key={n.key} className={'nav '+(page===n.key?'active':'')} onClick={()=>setPage(n.key)}><n.icon size={21}/><span>{n.label}</span></button>)}</div><div className="rail-bottom"><button className="nav" onClick={toggle} title="Toggle theme">{theme==='dark'?<Sun/>:<Moon/>}</button><button className="nav" title="Edit profile" onClick={()=>setEdit(true)}><Avatar name={profile.display_name} path={profile.avatar_path}/></button></div></nav>
 <aside className="sidebar"><div className="side-head"><h1>{page==='chats'?'Messages':page==='people'?'People':page==='status'?'Status':page==='calls'?'Calls':'Settings'}</h1>{page==='chats'&&<button className="icon" title="New chat" onClick={()=>setPage('people')}><Plus/></button>}</div>
 {(page==='chats'||page==='people')&&<div className="input-wrap search"><Search size={18}/><input placeholder={page==='chats'?'Search conversations':'Search usernames'} value={query} onChange={e=>setQuery(e.target.value)}/></div>}
 {page==='chats'?<div className="thread-list">{chats.filter(c=>title(c).toLowerCase().includes(query.toLowerCase())).map(c=><button disabled={busy} key={c.id} className={'thread '+(selected===c.id?'selected':'')} onClick={()=>setSelected(c.id)}><Avatar name={title(c)} path={!c.is_group?c.members.find(p=>p.id!==me)?.avatar_path:null}/><span><b>{title(c)}</b><small>{c.is_group?c.members.length+' members':'Direct message'}</small></span><ChevronRight size={16}/></button>)}{!chats.length&&<p className="muted pad">No chats yet. Find a user to start a conversation.</p>}</div>:page==='people'?<><div className="group-toggle"><button className="secondary" onClick={()=>{setGroupMode(!groupMode);setChosen([])}}>{groupMode?'Cancel group':'New group'}</button></div>{groupMode&&<div className="pad"><input placeholder="Group name" value={group} onChange={e=>setGroup(e.target.value)} maxLength={80}/><button disabled={!group.trim()||!chosen.length||busy} className="primary" onClick={()=>void create(chosen,group.trim())}>Create group ({chosen.length})</button></div>}<div className="thread-list">{people.map(p=><button className={'thread '+(chosen.some(c=>c.id===p.id)?'selected':'')} disabled={busy} key={p.id} onClick={()=>groupMode?setChosen(c=>c.some(x=>x.id===p.id)?c.filter(x=>x.id!==p.id):[...c,p]):setContact(p)}><Avatar name={p.display_name} path={p.avatar_path}/><span><b>{p.display_name}</b><small>@{p.username}</small></span>{groupMode&&<span>{chosen.some(c=>c.id===p.id)?'✓':'+'}</span>}</button>)}</div></>:page==='calls'?<div className="pad muted">Open a direct chat to start a voice or video call.</div>:page==='status'?<div className="pad muted">Share updates with your direct chat contacts or change your audience in Settings.</div>:<div className="pad"><button className="thread" onClick={()=>setEdit(true)}><UserRound/> Edit profile</button><button className="thread" onClick={toggle}>{theme==='dark'?<Sun/>:<Moon/>} Change theme</button>
 
 
 
 <button
  className="thread"
  onClick={async () => {
    try {
      const { error } = await sb.auth.signOut({
        scope: "local",
      });

      if (error) throw error;

      window.location.reload();
    } catch (err) {
      setError(errorText(err));
    }
  }}
>
  <LogOut size={20} />
  Sign out
</button></div>}</aside>
 <main className="conversation">{error&&<div className="error-bar" role="alert">{error}<button className="icon" title="Dismiss" onClick={()=>setError('')}><X size={17}/></button></div>}
 {page==='calls'?<CallHistory me={me} onCall={(p,k)=>{if(!groupCalls.joined&&!groupCalls.preparing)void calls.start(p,k)}}/>:page==='status'?<StatusPage me={me} profile={profile}/>:page==='settings'?<div className="social-page"><section className="social-card"><Avatar name={profile.display_name} path={profile.avatar_path} large/><h1>{profile.display_name}</h1><p className="muted">@{profile.username} · {session.user.email}</p><p>{profile.bio}</p><button className="secondary" onClick={()=>setEdit(true)}>Edit profile</button></section><PrivacyPanel me={me}/></div>:page==='people'?<div className="empty"><Users size={48}/><h1>Find your people</h1><p>Search by username to connect. Choose New group to add multiple people.</p></div>:active?<><header className="chat-head"><button className="contact-head" disabled={!peer} onClick={()=>peer&&setContact(peer)}><Avatar name={title(active)} path={peer?.avatar_path}/><span><b>{title(active)}</b>{peer?<Presence userId={peer.id}/>:<small>{active.members.length} members</small>}</span></button>{(peer||active.is_group)&&<div className="call-header-actions"><button className="icon" title={active.is_group?"Group voice call":"Voice call"} disabled={!!calls.active||!!groupCalls.joined||groupCalls.preparing} onClick={()=>active.is_group?void groupCalls.join(active.id,title(active),'voice'):peer&&void calls.start(peer,'voice')}><Phone size={20}/></button><button className="icon" title={active.is_group?"Group video call":"Video call"} disabled={!!calls.active||!!groupCalls.joined||groupCalls.preparing} onClick={()=>active.is_group?void groupCalls.join(active.id,title(active),'video'):peer&&void calls.start(peer,'video')}><Video size={21}/></button></div>}</header><div className="messages">{chatLoading&&<p className="muted center">Loading messages…</p>}{!chatLoading&&!messages.length&&<p className="muted center">Start your conversation.</p>}{messages.map(m=><div className={'message '+(m.sender_id===me?'mine':'')} key={m.id}><div className="bubble">{active.is_group&&m.sender_id!==me&&<b className="sender">{active.members.find(p=>p.id===m.sender_id)?.display_name||'Member'}</b>}{m.body&&<div>{m.body}</div>}{m.attachment_path&&<FileAttachment path={m.attachment_path} name={m.attachment_name||'Attachment'}/>}<small>{time(m.created_at)}</small></div></div>)}<div ref={end}/></div><form className="compose" onSubmit={send}>{file&&<div className="file-chip"><FileText size={16}/>{file.name}<button type="button" className="icon" onClick={()=>setFile(null)}><X size={16}/></button></div>}<div className="compose-row"><input type="file" hidden ref={input} onChange={e=>{setFile(e.target.files?.[0]||null);e.target.value=''}}/><button type="button" className="icon" title="Attach file" onClick={()=>input.current?.click()}><Paperclip/></button><textarea value={draft} maxLength={5000} onChange={e=>setDraft(e.target.value)} placeholder="Write a message…" rows={1} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();e.currentTarget.form?.requestSubmit()}}}/><button className="send" title="Send" disabled={busy||(!draft.trim()&&!file)}><Send size={19}/></button></div></form></>:<div className="empty"><div className="logo">n.</div><h1>Your conversations start here.</h1><p>Open a conversation or connect with a new person.</p><button className="primary narrow" onClick={()=>setPage('people')}>Find people</button></div>}</main>
 <CallOverlay calls={calls}/>
 <GroupCallUI group={groupCalls} profile={profile} directBusy={!!calls.active} titleFor={id=>chats.find(x=>x.id===id)?.title||"Group chat"}/>
 {contact&&<ContactProfile key={contact.id} person={contact} me={me} close={()=>setContact(null)} onChat={()=>{setContact(null);void create([contact],null)}} shared={peer?.id===contact.id?messages.filter(m=>m.attachment_path).length?messages.filter(m=>m.attachment_path).map(m=><FileAttachment key={m.id} path={m.attachment_path!} name={m.attachment_name||'Attachment'}/>):<small className="muted">No files in the loaded messages.</small>:undefined}/>}
 {edit&&<div className="overlay"><Profile user={session.user} profile={profile} onSave={p=>{onProfile(p);setEdit(false)}} onCancel={()=>setEdit(false)}/></div>}</div>
}
