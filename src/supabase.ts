import {createClient} from '@supabase/supabase-js';
const url=import.meta.env.VITE_SUPABASE_URL;
const key=import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
if(!url || !key || key.startsWith('YOUR_')) throw new Error('Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY in .env.local, then restart NexChat.');
export const sb=createClient(url,key,{auth:{persistSession:true,autoRefreshToken:true,flowType:'pkce',detectSessionInUrl:false}});
export const errorText=(e:unknown)=>e instanceof Error?e.message:typeof e==='object' && e && 'message' in e?String(e.message):String(e);
