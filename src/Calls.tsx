import './calls.css';
import {useCallback,useEffect,useRef,useState} from 'react';
import {Phone,PhoneOff,Video,VideoOff,Mic,MicOff,X,RefreshCw} from 'lucide-react';
import {sb,errorText} from './supabase';
import Avatar from './Avatar';
import type {Profile} from './types';

type Kind='voice'|'video';
type Call={id:string;caller_id:string;callee_id:string;kind:Kind;state:'ringing'|'accepted'|'declined'|'ended'|'missed';offer:RTCSessionDescriptionInit|null;answer:RTCSessionDescriptionInit|null;created_at:string;accepted_at:string|null;expires_at:string};
type Phase='preparing'|'outgoing'|'incoming'|'connecting'|'connected';
type Active={id?:string;kind:Kind;direction:'in'|'out';peer:Profile;phase:Phase};
export function iceServers():RTCIceServer[]{
 const list:RTCIceServer[]=[{urls:'stun:stun.l.google.com:19302'}];
 const url=import.meta.env.VITE_NEXCHAT_TURN_URL;
 if(url)list.push({urls:url,username:import.meta.env.VITE_NEXCHAT_TURN_USERNAME,credential:import.meta.env.VITE_NEXCHAT_TURN_CREDENTIAL});
 return list;
}
export async function gather(pc:RTCPeerConnection){
 if(pc.iceGatheringState==='complete')return;
 await new Promise<void>(resolve=>{const done=()=>{clearTimeout(timer);pc.removeEventListener('icegatheringstatechange',changed);resolve()};const changed=()=>{if(pc.iceGatheringState==='complete')done()};const timer=setTimeout(done,12000);pc.addEventListener('icegatheringstatechange',changed);changed()});
}
const activeStates=['ringing','accepted'];
export function useCalls(me:string){
 const [active,setActive]=useState<Active|null>(null),[error,setError]=useState(''),[local,setLocal]=useState<MediaStream|null>(null),[remote,setRemote]=useState<MediaStream|null>(null),[muted,setMuted]=useState(false),[cameraOff,setCameraOff]=useState(false);
 const current=useRef<Active|null>(null),pcRef=useRef<RTCPeerConnection|null>(null),streamRef=useRef<MediaStream|null>(null),generation=useRef(0),applying=useRef(false),polling=useRef(false),mounted=useRef(true),lastTouch=useRef(0),disconnectedAt=useRef(0),ignored=useRef(new Set<string>());
 const update=useCallback((a:Active|null)=>{current.current=a;if(mounted.current)setActive(a)},[]);
 const release=useCallback(()=>{generation.current++;const pc=pcRef.current;pcRef.current=null;if(pc){pc.ontrack=null;pc.onconnectionstatechange=null;pc.close()}streamRef.current?.getTracks().forEach(t=>t.stop());streamRef.current=null;applying.current=false;lastTouch.current=0;disconnectedAt.current=0;if(mounted.current){setLocal(null);setRemote(null);setMuted(false);setCameraOff(false)}},[]);
 const finish=useCallback(async(decline=false,notice='')=>{const a=current.current;if(a?.id)ignored.current.add(a.id);release();update(null);if(mounted.current&&notice)setError(notice);if(a?.id){try{const {error}=await sb.rpc('nexchat_finish_call',{p_id:a.id,p_decline:decline});if(error&&mounted.current)setError('Call closed locally. '+error.message)}catch(e){if(mounted.current)setError(errorText(e))}}},[release,update]);
 async function getPeer(id:string):Promise<Profile>{const {data,error}=await sb.from('nexchat_profiles').select('id,username,display_name,bio,avatar_path').eq('id',id).single();if(error)throw error;return data as Profile}
 async function prepare(kind:Kind,token:number){
  if(!navigator.mediaDevices?.getUserMedia||typeof RTCPeerConnection==='undefined')throw Error('Camera/microphone or WebRTC is unavailable in this WebKit runtime. Check permissions and Linux multimedia packages.');
  const stream=await navigator.mediaDevices.getUserMedia({audio:true,video:kind==='video'?{width:{ideal:640},height:{ideal:480}}:false});
  if(token!==generation.current||!mounted.current){stream.getTracks().forEach(t=>t.stop());throw Error('Call cancelled')}
  streamRef.current=stream;setLocal(stream);
  const pc=new RTCPeerConnection({iceServers:iceServers()});pcRef.current=pc;
  for(const track of stream.getTracks())pc.addTrack(track,stream);
  const inbound=new MediaStream();
  pc.ontrack=e=>{if(pcRef.current!==pc)return;if(!inbound.getTracks().some(t=>t.id===e.track.id))inbound.addTrack(e.track);setRemote(new MediaStream(inbound.getTracks()))};
  pc.onconnectionstatechange=()=>{if(pcRef.current!==pc)return;const a=current.current;if(!a)return;
   if(pc.connectionState==='connected'){disconnectedAt.current=0;update({...a,phase:'connected'})}
   else if(pc.connectionState==='disconnected'){if(!disconnectedAt.current)disconnectedAt.current=Date.now();update({...a,phase:'connecting'})}
   else if(pc.connectionState==='failed')void finish(false,'Connection failed. A TURN relay may be needed on these networks.');
  };
  return pc;
 }
 async function start(peer:Profile,kind:Kind){
  if(current.current)return;setError('');const token=++generation.current;update({peer,kind,direction:'out',phase:'preparing'});
  try{
   const pc=await prepare(kind,token);await pc.setLocalDescription(await pc.createOffer());await gather(pc);
   if(token!==generation.current)return;
   const offer=pc.localDescription?.toJSON();if(!offer)throw Error('Unable to prepare call.');
   const {data,error}=await sb.rpc('nexchat_start_call',{p_callee:peer.id,p_kind:kind,p_offer:offer});if(error)throw error;
   if(token!==generation.current||!mounted.current){void sb.rpc('nexchat_finish_call',{p_id:data,p_decline:false});return}
   update({id:data as string,peer,kind,direction:'out',phase:'outgoing'});
  }catch(e){if(token===generation.current)await finish(false,errorText(e))}
 }
 async function accept(){
  const a=current.current;if(!a?.id||a.phase!=='incoming')return;setError('');const token=++generation.current;update({...a,phase:'preparing'});
  try{
   const {data,error}=await sb.from('nexchat_calls').select('*').eq('id',a.id).single();if(error)throw error;const c=data as Call;
   if(c.state!=='ringing'||!c.offer||Date.parse(c.expires_at)<=Date.now())throw Error('Call has expired.');
   const pc=await prepare(a.kind,token);await pc.setRemoteDescription(c.offer);await pc.setLocalDescription(await pc.createAnswer());await gather(pc);if(token!==generation.current)return;
   const answer=pc.localDescription?.toJSON();if(!answer)throw Error('Unable to prepare answer.');
   const r=await sb.rpc('nexchat_answer_call',{p_id:a.id,p_answer:answer});if(r.error)throw r.error;
   if(token===generation.current)update({...a,phase:pc.connectionState==='connected'?'connected':'connecting'});
  }catch(e){if(token===generation.current)await finish(true,errorText(e))}
 }
 const sync=useCallback(async()=>{
  if(polling.current||!mounted.current)return;polling.current=true;
  try{
   const a=current.current;
   if(!a){
    const {data,error}=await sb.from('nexchat_calls').select('*').eq('callee_id',me).eq('state','ringing').gt('expires_at',new Date().toISOString()).order('created_at',{ascending:false}).limit(1);
    if(error)throw error;const r=data[0] as Call|undefined;
    if(r&&!ignored.current.has(r.id)){const peer=await getPeer(r.caller_id);if(!current.current&&mounted.current){setError('');update({id:r.id,kind:r.kind,direction:'in',peer,phase:'incoming'})}}return;
   }
   if(!a.id)return;
   const {data,error}=await sb.from('nexchat_calls').select('*').eq('id',a.id).maybeSingle();if(error)throw error;
   if(current.current?.id!==a.id)return;const r=data as Call|null;
   if(!r||!activeStates.includes(r.state)||Date.parse(r.expires_at)<=Date.now()){await finish(false,r?.state==='declined'?'Call declined.':r?.state==='ringing'?'No answer.':'Call ended.');return}
   if(r.state==='accepted'){
    if(a.phase==='incoming'){release();update(null);return}
    const pc=pcRef.current;
    if(pc&&a.direction==='out'&&r.answer&&!pc.remoteDescription&&!applying.current){applying.current=true;try{await pc.setRemoteDescription(r.answer);if(current.current?.id===a.id&&pc.connectionState!=='connected')update({...current.current,phase:'connecting'})}catch(e){await finish(false,errorText(e));return}finally{applying.current=false}}
    if(Date.now()-lastTouch.current>10000){lastTouch.current=Date.now();const {data,error}=await sb.rpc('nexchat_touch_call',{p_id:a.id});if(error)throw error;if(!data){await finish(false,'Call ended.');return}}
    if(disconnectedAt.current&&Date.now()-disconnectedAt.current>18000)await finish(false,'Connection lost.');
    else if(pc&&pc.connectionState!=='connected'&&r.accepted_at&&Date.now()-Date.parse(r.accepted_at)>35000)await finish(false,'Could not establish a media connection. Try a TURN relay.');
   }
  }catch(e){if(mounted.current)setError('Call signaling: '+errorText(e))}finally{polling.current=false}
 },[me,finish,release,update]);
 useEffect(()=>{mounted.current=true;void sync();const t=setInterval(()=>void sync(),2000);const channel=sb.channel('nx-calls-'+me).on('postgres_changes',{event:'*',schema:'public',table:'nexchat_calls',filter:'caller_id=eq.'+me},()=>void sync()).on('postgres_changes',{event:'*',schema:'public',table:'nexchat_calls',filter:'callee_id=eq.'+me},()=>void sync()).subscribe();
 return()=>{mounted.current=false;clearInterval(t);const a=current.current;if(a?.id)void sb.rpc('nexchat_finish_call',{p_id:a.id,p_decline:false});release();current.current=null;void sb.removeChannel(channel)}
 },[me,sync,release]);
 function toggleMute(){const tracks=streamRef.current?.getAudioTracks();if(!tracks?.length)return;const next=!muted;tracks.forEach(t=>t.enabled=!next);setMuted(next)}
 function toggleCamera(){const tracks=streamRef.current?.getVideoTracks();if(!tracks?.length)return;const next=!cameraOff;tracks.forEach(t=>t.enabled=!next);setCameraOff(next)}
 return {active,error,clearError:()=>setError(''),local,remote,muted,cameraOff,start,accept,finish,toggleMute,toggleCamera};
}
type Controller=ReturnType<typeof useCalls>;
export function Media({stream,muted=false,visible=true}:{stream:MediaStream|null;muted?:boolean;visible?:boolean}){
 const ref=useRef<HTMLVideoElement>(null);const [playBlocked,setPlayBlocked]=useState(false);
 useEffect(()=>{const el=ref.current;if(!el)return;el.srcObject=stream;if(stream)void el.play().then(()=>setPlayBlocked(false)).catch(()=>setPlayBlocked(true));return()=>{el.srcObject=null}},[stream]);
 return <div className={visible?'call-media':'call-audio'}><video ref={ref} autoPlay playsInline muted={muted}/>{playBlocked&&!muted&&<button className="secondary" onClick={()=>void ref.current?.play().then(()=>setPlayBlocked(false)).catch(()=>setPlayBlocked(true))}>Enable playback</button>}</div>
}
export function CallOverlay({calls}:{calls:Controller}){
 const a=calls.active;if(!a)return calls.error?<div className="call-notice" role="alert">{calls.error}<button className="icon" onClick={calls.clearError} title="Dismiss"><X size={17}/></button></div>:null;
 const incoming=a.phase==='incoming';
 return <div className="overlay call-overlay"><section className="call-card"><header className="call-title"><div><b>{a.kind==='video'?'Video call':'Voice call'}</b><small>{a.phase==='incoming'?'Incoming call':a.phase==='outgoing'?'Ringing…':a.phase==='preparing'?'Preparing media…':a.phase==='connecting'?'Connecting…':'Connected'}</small></div></header><div className="call-stage">{a.kind==='video'&&calls.remote?<Media stream={calls.remote}/>:<><Avatar name={a.peer.display_name} path={a.peer.avatar_path} large/><h1>{a.peer.display_name}</h1><Media stream={calls.remote} visible={false}/></>}{a.kind==='video'&&calls.local&&!calls.cameraOff&&<div className="call-self"><Media stream={calls.local} muted/></div>}</div>{calls.error&&<p className="error">{calls.error}</p>}<div className="call-actions">{incoming?<><button className="call-control accept" title="Accept call" onClick={()=>void calls.accept()}>{a.kind==='video'?<Video/>:<Phone/>} Accept</button><button className="call-control end" onClick={()=>void calls.finish(true)}><PhoneOff/> Decline</button></>:<>{calls.local&&<button className="call-control" title="Toggle microphone" onClick={calls.toggleMute}>{calls.muted?<MicOff/>:<Mic/>}{calls.muted?'Unmute':'Mute'}</button>}{calls.local&&a.kind==='video'&&<button className="call-control" onClick={calls.toggleCamera}>{calls.cameraOff?<VideoOff/>:<Video/>}{calls.cameraOff?'Camera on':'Camera off'}</button>}<button className="call-control end" onClick={()=>void calls.finish(false)}><PhoneOff/>{a.phase==='outgoing'||a.phase==='preparing'?'Cancel':'End call'}</button></>}</div></section></div>
}
export function CallHistory({me,onCall}:{me:string;onCall:(p:Profile,k:Kind)=>void}){
 const [rows,setRows]=useState<Call[]>([]),[profiles,setProfiles]=useState<Profile[]>([]),[error,setError]=useState('');
 const load=useCallback(async()=>{const {data,error}=await sb.from('nexchat_calls').select('id,caller_id,callee_id,kind,state,created_at,expires_at').order('created_at',{ascending:false}).limit(40);if(error){setError(error.message);return}const records=data as Call[];setRows(records);const ids=[...new Set(records.map(r=>r.caller_id===me?r.callee_id:r.caller_id))];if(ids.length){const p=await sb.from('nexchat_profiles').select('*').in('id',ids);if(p.error)setError(p.error.message);else setProfiles(p.data as Profile[])}else setProfiles([])},[me]);
 useEffect(()=>{void load();const t=setInterval(()=>void load(),10000);return()=>clearInterval(t)},[load]);
 return <div className="social-page"><div className="call-history-head"><h1>Call history</h1><button className="icon" title="Refresh" onClick={()=>void load()}><RefreshCw/></button></div>{error&&<p className="error">{error}</p>}<section className="social-card">{!rows.length&&<p className="muted">No calls yet. Open a direct chat to call a contact.</p>}{rows.map(r=>{const p=profiles.find(p=>p.id===(r.caller_id===me?r.callee_id:r.caller_id));const status=Date.parse(r.expires_at)<=Date.now()&&r.state==='ringing'?'missed':Date.parse(r.expires_at)<=Date.now()&&r.state==='accepted'?'ended':r.state;return <div className="call-history-row" key={r.id}><Avatar name={p?.display_name||'User'} path={p?.avatar_path}/><span><b>{p?.display_name||'User'}</b><small>{r.caller_id===me?'Outgoing':'Incoming'} · {r.kind} · {status} · {new Date(r.created_at).toLocaleString()}</small></span><button className="icon" disabled={!p} onClick={()=>p&&onCall(p,r.kind)} title="Call again">{r.kind==='video'?<Video/>:<Phone/>}</button></div>})}</section></div>
}
