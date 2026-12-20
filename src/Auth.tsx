import {useState} from 'react';
import type {FormEvent} from 'react';
import { Eye,EyeOff,Mail,ArrowRight,Lock } from 'lucide-react';
import {sb,errorText} from './supabase';
export const callback=(kind:'confirm'|'recovery')=>location.protocol==='http:'&&location.hostname==='127.0.0.1'&&!('__TAURI_INTERNALS__' in window)?location.origin+'/auth/'+kind:'nexchat://auth/'+kind;
export default function Auth({handleLink}:{handleLink:(link:string)=>Promise<void>}){
 const [mode,setMode]=useState<'login'|'signup'|'forgot'>('login'),[email,setEmail]=useState(''),[password,setPassword]=useState(''),[confirm,setConfirm]=useState(''),[show,setShow]=useState(false),[name,setName]=useState(''),[busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[error,setError]=useState(''),[link,setLink]=useState('');
 function change(m:typeof mode){setMode(m);setError('');setNotice('');setPassword('');setConfirm('')}
 async function submit(e:FormEvent){e.preventDefault();setBusy(true);setError('');setNotice('');try{
  if(mode==='forgot'){const {error}=await sb.auth.resetPasswordForEmail(email.trim(),{redirectTo:callback('recovery')});if(error)throw error; setNotice('If the account exists, a recovery email was sent. Open its link.');}
  else if(mode==='signup'){if(password.length<8||password!==confirm)throw Error('Use at least 8 characters and matching passwords.');if(!name.trim())throw Error('Enter your name.');
   const {data,error}=await sb.auth.signUp({email:email.trim(),password,options:{data:{display_name:name.trim()},emailRedirectTo:callback('confirm')}});if(error)throw error; if(!data.session)setNotice('Check your email and open the confirmation link, then sign in.');
  }else{const {error}=await sb.auth.signInWithPassword({email:email.trim(),password});if(error)throw error;}
 }catch(e){setError(errorText(e))}finally{setBusy(false)}}
 return <main className="auth"><section className="auth-story"><div className="logo">n.</div><h1>Stay close.<br/>From your desktop.</h1><p>A space for your people and conversations.</p><div className="illustration"><span>Hey! Ready for the demo?</span><span>Absolutely. See you there ✨</span><span>Let's make it happen.</span></div></section><section className="card"><div className="logo compact">n.</div><h1>{mode==='login'?'Welcome back':mode==='signup'?'Create your account':'Reset your password'}</h1><p className="muted">{mode==='forgot'?'We’ll send a recovery link to your email.':'Sign in to your NexChat workspace.'}</p><form onSubmit={submit}>
 {mode==='signup'&&<label>Full name<input required maxLength={60} value={name} onChange={e=>setName(e.target.value)} placeholder="Your name"/></label>}
 <label>Email address<div className="input-wrap"><Mail size={17}/><input type="email" required autoComplete="email" value={email} onChange={e=>setEmail(e.target.value)} placeholder="you@example.com"/></div></label>
 {mode!=='forgot'&&<label>Password<div className="input-wrap"><Lock size={17}/><input required type={show?'text':'password'} autoComplete={mode==='signup'?'new-password':'current-password'} value={password} onChange={e=>setPassword(e.target.value)} placeholder="Your password"/><button type="button" className="icon" aria-label="Toggle password visibility" onClick={()=>setShow(!show)}>{show?<EyeOff size={18}/>:<Eye size={18}/>}</button></div></label>}
 {mode==='signup'&&<label>Confirm password<input required type="password" autoComplete="new-password" value={confirm} onChange={e=>setConfirm(e.target.value)}/></label>}
 {mode==='login'&&<button type="button" className="link right" onClick={()=>change('forgot')}>Forgot password?</button>}
 {error&&<p role="alert" className="error">{error}</p>}{notice&&<p className="notice">{notice}</p>}
 <button className="primary" disabled={busy}>{busy?'Please wait…':mode==='login'?'Sign in':mode==='signup'?'Create account':'Send recovery link'}<ArrowRight size={17}/></button></form>
 <p className="center muted">{mode==='login'?<>New here? <button className="link" onClick={()=>change('signup')}>Create account</button></>:<button className="link" onClick={()=>change('login')}>Back to sign in</button>}</p>
 <details><summary>Having trouble opening an email link?</summary><form onSubmit={async e=>{e.preventDefault();setBusy(true);setError('');try{await handleLink(link.trim())}catch(e){setError(errorText(e))}finally{setBusy(false)}}}><label>Paste the final NexChat callback URL<input value={link} onChange={e=>setLink(e.target.value)} placeholder="nexchat://auth/…"/></label><button className="secondary" disabled={busy}>Continue</button></form></details>
 </section></main>
}
