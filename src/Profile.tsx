import {useState} from 'react';
import type {FormEvent} from 'react';
import type {User} from '@supabase/supabase-js';
import type {Profile as ProfileData} from './types';
import {sb,errorText} from './supabase';
import Avatar from './Avatar';
export default function Profile({user,profile,onSave,onCancel}:{user:User;profile?:ProfileData;onSave:(p:ProfileData)=>void;onCancel?:()=>void}){
 const [name,setName]=useState(profile?.display_name||String(user.user_metadata.display_name||'')),[username,setUsername]=useState(profile?.username||''),[bio,setBio]=useState(profile?.bio||''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[photo,setPhoto]=useState<File|null>(null),[remove,setRemove]=useState(false);
 async function save(e:FormEvent){e.preventDefault();setError('');setBusy(true);let fresh:string|null=null;let uploaded=false;try{
 if(!/^[a-z0-9_]{3,24}$/.test(username)||!name.trim())throw Error('Enter a name and a 3–24 character lowercase username.');
 if(photo){if(photo.size>5*1024*1024||!['image/jpeg','image/png','image/webp'].includes(photo.type))throw Error('Choose a JPEG, PNG or WebP image under 5 MB.');fresh=user.id+'/'+crypto.randomUUID();const {error}=await sb.storage.from('nexchat-avatars').upload(fresh,photo,{contentType:photo.type});if(error)throw error;uploaded=true;}
 const avatar_path=fresh||(remove?null:profile?.avatar_path||null);
 const {data,error}=await sb.from('nexchat_profiles').upsert({id:user.id,display_name:name.trim(),username,bio:bio.trim(),avatar_path}).select().single();if(error)throw error;
 if(profile?.avatar_path&&profile.avatar_path!==avatar_path){await sb.storage.from('nexchat-avatars').remove([profile.avatar_path]);}
 onSave(data as ProfileData);
 }catch(e){if(uploaded&&fresh)await sb.storage.from('nexchat-avatars').remove([fresh]);setError(errorText(e))}finally{setBusy(false)}}
 return <section className="card"><div className="profile-photo"><Avatar name={name||'n'} path={remove?null:profile?.avatar_path} large/><div><label className="file-label">Choose photo<input type="file" accept="image/jpeg,image/png,image/webp" onChange={e=>{setPhoto(e.target.files?.[0]||null);setRemove(false)}}/></label>{photo&&<small>{photo.name}</small>}{(photo||profile?.avatar_path)&&<button className="link" onClick={()=>{setPhoto(null);setRemove(true)}}>Remove photo</button>}</div></div><h1>{profile?'Edit profile':'Set up your profile'}</h1><p className="muted">{user.email}</p><form onSubmit={save}><label>Display name<input required maxLength={60} value={name} onChange={e=>setName(e.target.value)}/></label><label>Username<input required value={username} maxLength={24} onChange={e=>setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g,''))} placeholder="ayush_yadav"/></label><small>Other NexChat users can find you by username.</small><label>About<textarea maxLength={200} value={bio} onChange={e=>setBio(e.target.value)}/></label>{error&&<p className="error">{error}</p>}<button className="primary" disabled={busy}>{busy?'Saving…':'Save profile'}</button></form>{onCancel?<button className="link" onClick={onCancel}>Cancel</button>:<button className="link" onClick={()=>void sb.auth.signOut()}>Sign out</button>}</section>
}
