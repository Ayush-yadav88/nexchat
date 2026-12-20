import {useCallback,useEffect,useRef,useState} from 'react';
import type {Session} from '@supabase/supabase-js';
import {getCurrent,onOpenUrl} from '@tauri-apps/plugin-deep-link';
import {Moon,Sun} from 'lucide-react';
import {sb,errorText} from './supabase';
import Auth from './Auth';
import Profile from './Profile';
import Desktop from './Desktop';
import type {Profile as ProfileData} from './types';

export default function App(){
 const [session,setSession]=useState<Session|null>(null),[loading,setLoading]=useState(true),[profile,setProfile]=useState<ProfileData|null>(null),[profileLoading,setProfileLoading]=useState(false),[problem,setProblem]=useState(''),[recovery,setRecovery]=useState(localStorage.getItem('nexchat-recovery')==='1'),[theme,setTheme]=useState(localStorage.getItem('nexchat-theme')||'dark'),[pass,setPass]=useState(''),[confirm,setConfirm]=useState(''),[busy,setBusy]=useState(false);
 const seen=useRef(new Set<string>());
 const toggle=()=>setTheme(t=>t==='dark'?'light':'dark');
 useEffect(()=>{document.documentElement.dataset.theme=theme;localStorage.setItem('nexchat-theme',theme)},[theme]);
 const markRecovery=(yes:boolean)=>{setRecovery(yes);if(yes)localStorage.setItem('nexchat-recovery','1');else localStorage.removeItem('nexchat-recovery')};
 useEffect(()=>{const {data:{subscription}}=sb.auth.onAuthStateChange((event,s)=>{setSession(s);setLoading(false);if(event==='PASSWORD_RECOVERY')markRecovery(true);if(event==='SIGNED_OUT'){markRecovery(false);setProfile(null)}});return()=>subscription.unsubscribe()},[]);
 const handleLink=useCallback(async(raw:string)=>{
  const u=new URL(raw);
  const isNative=u.protocol==='nexchat:'&&u.hostname==='auth'&&['/confirm','/recovery'].includes(u.pathname);
  const isBrowser=u.origin===location.origin&&['/auth/confirm','/auth/recovery'].includes(u.pathname)&&['http:','https:'].includes(u.protocol);
  if(!isNative&&!isBrowser)throw Error('This is not a valid NexChat authentication callback.');
  const code=u.searchParams.get('code'); if(!code)throw Error(u.searchParams.get('error_description')||'The email link is missing a code. Request a new link.');
  if(seen.current.has(code))return;seen.current.add(code);
  const resetting=u.pathname.endsWith('/recovery');
  if(resetting)markRecovery(true);
  try{const {error}=await sb.auth.exchangeCodeForSession(code);if(error)throw error;if(isBrowser)history.replaceState({},'', '/');}
  catch(e){seen.current.delete(code);if(resetting)markRecovery(false);throw e;}
 },[]);
 useEffect(()=>{let disposed=false;let unlisten:(()=>void)|undefined;
  const run=(urls:string[])=>{for(const u of urls)void handleLink(u).catch(e=>setProblem(errorText(e)))};
  if('__TAURI_INTERNALS__' in window){void (async()=>{try{const off=await onOpenUrl(run);if(disposed){off();return}unlisten=off;const urls=await getCurrent();if(urls&&!disposed)run(urls)}catch(e){if(!disposed)console.warn('Deep-link listener unavailable:',errorText(e))}})()}
  else if(location.pathname.startsWith('/auth/'))run([location.href]);
  return()=>{disposed=true;unlisten?.()};
 },[handleLink]);
 const uid=session?.user.id;
 useEffect(()=>{let live=true;if(!uid){setProfile(null);setProfileLoading(false);return}setProfile(null);setProfileLoading(true);setProblem('');void sb.from('nexchat_profiles').select('*').eq('id',uid).maybeSingle().then(({data,error})=>{if(!live)return;if(error)setProblem(error.message);else setProfile(data as ProfileData|null);setProfileLoading(false)});return()=>{live=false}},[uid]);
 async function reset(e:React.FormEvent){e.preventDefault();setProblem('');if(pass.length<8||pass!==confirm){setProblem('Passwords must match and have at least 8 characters.');return}setBusy(true);try{const {error}=await sb.auth.updateUser({password:pass});if(error)throw error;markRecovery(false);setPass('');setConfirm('');const {error:out}=await sb.auth.signOut();if(out)throw out;}catch(e){setProblem(errorText(e))}finally{setBusy(false)}}
 const themeButton=<button className="theme-float icon" aria-label="Change theme" onClick={toggle}>{theme==='dark'?<Sun size={20}/>:<Moon size={20}/>}</button>;
 if(loading||profileLoading)return <div className="auth"><section className="card"><div className="logo compact">n.</div><h1>Loading NexChat…</h1></section></div>;
 if(session&&recovery)return <main className="auth">{themeButton}<section className="card"><h1>Choose a new password</h1><form onSubmit={reset}><label>New password<input type="password" required value={pass} onChange={e=>setPass(e.target.value)}/></label><label>Confirm password<input type="password" required value={confirm} onChange={e=>setConfirm(e.target.value)}/></label>{problem&&<p className="error">{problem}</p>}<button className="primary" disabled={busy}>Update password</button></form><button className="link" onClick={()=>void sb.auth.signOut()}>Cancel and sign out</button></section></main>;
 if(!session)return <>{themeButton}{problem&&<div className="global-error" role="alert">{problem}<button className="link" onClick={()=>setProblem('')}>Dismiss</button></div>}<Auth handleLink={handleLink}/></>;
 if(!profile)return <main className="auth">{themeButton}{problem?<section className="card"><h1>Database setup required</h1><p className="error">{problem}</p><p>Run supabase/setup.sql in your Supabase SQL Editor.</p><button className="primary" onClick={()=>location.reload()}>Retry</button><button className="link" onClick={()=>void sb.auth.signOut()}>Sign out</button></section>:<Profile user={session.user} onSave={setProfile}/>}</main>;
 return <Desktop session={session} profile={profile} onProfile={setProfile} theme={theme} toggle={toggle}/>;
}
