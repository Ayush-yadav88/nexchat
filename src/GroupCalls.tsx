import './group-calls.css';
import {useCallback,useEffect,useRef,useState} from 'react';
import {Phone,PhoneOff,Video,VideoOff,Mic,MicOff,X,Users} from 'lucide-react';
import {sb,errorText} from './supabase';
import Avatar from './Avatar';
import {iceServers,gather,Media} from './Calls';
import type {Profile} from './types';
export type GroupKind='voice'|'video';
type Room={id:string;chat_id:string;host_id:string;kind:GroupKind;expires_at:string;ended_at:string|null};
type Member={id:string;user_id:string;nexchat_profiles:Profile|null};
type Signal={offerer:string;answerer:string;offer:RTCSessionDescriptionInit;answer:RTCSessionDescriptionInit|null};
type Joined={room_id:string;session_id:string;chat_id:string;kind:GroupKind;title:string};
type Peer={pc:RTCPeerConnection;stream:MediaStream|null;state:RTCPeerConnectionState;member:Member;answerApplied:boolean};
export function useGroupCalls(me:string,directBusy:boolean){
 const [rooms,setRooms]=useState<Room[]>([]),[joined,setJoined]=useState<Joined|null>(null),[preparing,setPreparing]=useState(false),[local,setLocal]=useState<MediaStream|null>(null),[peers,setPeers]=useState<Peer[]>([]),[error,setError]=useState(''),[muted,setMuted]=useState(false),[cameraOff,setCameraOff]=useState(false),[dismissed,setDismissed]=useState<string[]>([]);
 const current=useRef<Joined|null>(null),stream=useRef<MediaStream|null>(null),connections=useRef(new Map<string,Peer>()),generation=useRef(0),working=useRef(false),live=useRef(true),busy=useRef(false),lastTouch=useRef(0),direct=useRef(directBusy);
 direct.current=directBusy;
 const renderPeers=useCallback(()=>{if(live.current)setPeers([...connections.current.values()])},[]);
 const release=useCallback(()=>{generation.current++;working.current=false;busy.current=false;for(const p of connections.current.values()){p.pc.ontrack=null;p.pc.onconnectionstatechange=null;p.pc.close()}connections.current.clear();stream.current?.getTracks().forEach(t=>t.stop());stream.current=null;current.current=null;if(live.current){setJoined(null);setPreparing(false);setLocal(null);setPeers([]);setMuted(false);setCameraOff(false)}},[]);
 const leave=useCallback(async()=>{const s=current.current;release();if(s){const {error}=await sb.rpc('nexchat_group_leave',{p_session:s.session_id});if(error&&live.current)setError(error.message)}},[release]);
 const refreshRooms=useCallback(async()=>{const {data,error}=await sb.from('nexchat_group_rooms').select('*').is('ended_at',null).gt('expires_at',new Date().toISOString());if(!error&&live.current)setRooms(data as Room[])},[]);
 async function join(chat_id:string,title:string,kind:GroupKind){
  if(current.current||busy.current||direct.current)return;busy.current=true;setPreparing(true);setError('');const token=++generation.current;
  try{
   if(!navigator.mediaDevices?.getUserMedia||typeof RTCPeerConnection==='undefined')throw Error('WebRTC or media devices unavailable in this runtime.');
   const media=await navigator.mediaDevices.getUserMedia({audio:true,video:kind==='video'?{width:{ideal:640},height:{ideal:480}}:false});
   if(token!==generation.current||!live.current){media.getTracks().forEach(t=>t.stop());return}
   stream.current=media;setLocal(media);
   const {data,error}=await sb.rpc('nexchat_group_join',{p_chat:chat_id,p_kind:kind});if(error)throw error;
   const session={...(data as {room_id:string;session_id:string;kind:GroupKind}),chat_id,title};
   if(token!==generation.current||!live.current){void sb.rpc('nexchat_group_leave',{p_session:session.session_id});return}
   current.current=session;lastTouch.current=0;setJoined(session);setPreparing(false);void refreshRooms();
  }catch(e){if(token===generation.current){release();setError(errorText(e))}}
  finally{if(token===generation.current)busy.current=false}
 }
 const sync=useCallback(async()=>{
  const s=current.current;if(!s||working.current)return;working.current=true;const token=generation.current;
  const valid=()=>live.current&&token===generation.current&&current.current?.session_id===s.session_id;
  function newPeer(member:Member){
   const pc=new RTCPeerConnection({iceServers:iceServers()});
   for(const track of stream.current?.getTracks()||[])pc.addTrack(track,stream.current!);
   const p:Peer={pc,member,stream:null,state:pc.connectionState,answerApplied:false};connections.current.set(member.id,p);
   const inbound=new MediaStream();
   pc.ontrack=e=>{if(!valid()||connections.current.get(member.id)!==p)return;if(!inbound.getTracks().some(t=>t.id===e.track.id))inbound.addTrack(e.track);p.stream=new MediaStream(inbound.getTracks());renderPeers()};
   pc.onconnectionstatechange=()=>{p.state=pc.connectionState;if(valid())renderPeers()};renderPeers();return p;
  }
  try{
   if(Date.now()-lastTouch.current>10000){lastTouch.current=Date.now();const {data,error}=await sb.rpc('nexchat_group_touch',{p_session:s.session_id});if(error)throw error;if(!valid())return;if(!data){release();setError('Group call expired. Rejoin to continue.');return}}
   const [people,signals]=await Promise.all([sb.from('nexchat_group_participants').select('id,user_id,nexchat_profiles(id,username,display_name,bio,avatar_path)').eq('room_id',s.room_id).is('left_at',null).gt('last_seen',new Date(Date.now()-45000).toISOString()).neq('id',s.session_id),sb.from('nexchat_group_signals').select('offerer,answerer,offer,answer').eq('room_id',s.room_id).or('offerer.eq.'+s.session_id+',answerer.eq.'+s.session_id)]);
   if(!valid())return;if(people.error||signals.error)throw people.error||signals.error;
   const members=people.data as unknown as Member[],rows=signals.data as Signal[];
   for(const [id,p] of connections.current){if(!members.some(m=>m.id===id)){p.pc.close();connections.current.delete(id)}}
   // Peer negotiation runs independently so a slow connection never blocks heartbeats.
   for(const member of members){const initiator=s.session_id<member.id;const row=rows.find(r=>r.offerer===member.id||r.answerer===member.id);let p=connections.current.get(member.id);
    if(!p){if(!initiator&&!row?.offer)continue;p=newPeer(member);const peer=p;
      void (async()=>{try{if(initiator){await peer.pc.setLocalDescription(await peer.pc.createOffer());await gather(peer.pc)}else{await peer.pc.setRemoteDescription(row!.offer);await peer.pc.setLocalDescription(await peer.pc.createAnswer());await gather(peer.pc)}if(!valid()||connections.current.get(member.id)!==peer)return;const desc=peer.pc.localDescription?.toJSON();if(!desc)throw Error('Missing connection description');const {error}=await sb.rpc('nexchat_group_signal',{p_session:s.session_id,p_other:member.id,p_sdp:desc});if(error)throw error}catch(e){if(valid()){peer.state='failed';renderPeers();setError('Peer connection: '+errorText(e))}}})();
    }else if(initiator&&row?.answer&&!p.answerApplied){p.answerApplied=true;const peer=p;void peer.pc.setRemoteDescription(row.answer).catch(e=>{if(valid()){peer.state='failed';renderPeers();setError(errorText(e))}})}
   }renderPeers();
  }catch(e){if(valid())setError(errorText(e))}finally{if(valid())working.current=false}
 },[release,renderPeers]);
 useEffect(()=>{live.current=true;void refreshRooms();const r=setInterval(()=>void refreshRooms(),4000);const t=setInterval(()=>void sync(),1800);const ch=sb.channel('nx-group-rooms-'+me).on('postgres_changes',{event:'*',schema:'public',table:'nexchat_group_rooms'},()=>void refreshRooms()).subscribe();return()=>{live.current=false;clearInterval(r);clearInterval(t);const s=current.current;if(s)void sb.rpc('nexchat_group_leave',{p_session:s.session_id});release();void sb.removeChannel(ch)}},[me,refreshRooms,sync,release]);
 function toggleMute(){const value=!muted;stream.current?.getAudioTracks().forEach(t=>t.enabled=!value);setMuted(value)}
 function toggleCamera(){const value=!cameraOff;stream.current?.getVideoTracks().forEach(t=>t.enabled=!value);setCameraOff(value)}
 return {rooms,joined,preparing,local,peers,error,muted,cameraOff,join,leave,toggleMute,toggleCamera,dismiss:(id:string)=>setDismissed(x=>[...x,id]),dismissed,clearError:()=>setError('')};
}
type GroupController=ReturnType<typeof useGroupCalls>;
export function GroupCallUI({group,profile,titleFor,directBusy}:{group:GroupController;profile:Profile;titleFor:(id:string)=>string;directBusy:boolean}){
 const invite=group.rooms.find(r=>r.host_id!==profile.id&&!group.dismissed.includes(r.id));
 if(!group.joined&&!group.preparing)return <>{group.error&&<div className="call-notice" role="alert">{group.error}<button className="icon" onClick={group.clearError}><X size={17}/></button></div>}{invite&&!directBusy&&<div className="group-invite"><Users size={22}/><div><b>{titleFor(invite.chat_id)}</b><small>Active group {invite.kind} call</small></div><button className="primary narrow" onClick={()=>void group.join(invite.chat_id,titleFor(invite.chat_id),invite.kind)}>Join</button><button className="icon" title="Dismiss" onClick={()=>group.dismiss(invite.id)}><X/></button></div>}</>;
 const kind=group.joined?.kind;
 return <div className="overlay call-overlay"><section className="call-card group-card"><header className="call-title"><div><b>{group.joined?.title||'Joining group call…'}</b><small>{group.joined?1+group.peers.length+' participants (up to 4)':'Preparing camera and microphone…'}</small></div></header><div className="group-grid"><div className="group-tile">{kind==='video'&&group.local&&!group.cameraOff?<Media stream={group.local} muted/>:<Avatar name={profile.display_name} path={profile.avatar_path} large/>}<div className="group-label">You {group.muted?'· Muted':''}</div></div>{group.peers.map(p=><div className="group-tile" key={p.member.id}>{kind==='video'&&p.stream?<Media stream={p.stream}/>:<><Avatar name={p.member.nexchat_profiles?.display_name||'Member'} path={p.member.nexchat_profiles?.avatar_path} large/><Media stream={p.stream} visible={false}/></>}<div className="group-label">{p.member.nexchat_profiles?.display_name||'Member'} · {p.state}</div></div>)}</div>{group.error&&<p className="error">{group.error}</p>}<div className="call-actions">{group.local&&<button className="call-control" onClick={group.toggleMute}>{group.muted?<MicOff/>:<Mic/>}{group.muted?'Unmute':'Mute'}</button>}{kind==='video'&&<button className="call-control" onClick={group.toggleCamera}>{group.cameraOff?<VideoOff/>:<Video/>}{group.cameraOff?'Camera on':'Camera off'}</button>}<button className="call-control end" onClick={()=>void group.leave()}><PhoneOff/> {group.preparing?'Cancel':'Leave call'}</button></div><small className="muted">{kind==='voice'?<Phone size={13}/>:<Video size={13}/>} Call continues for other participants when you leave.</small></section></div>
}
