import {useEffect,useState} from 'react';
import {sb} from './supabase';
export function useSigned(bucket:string,path?:string|null,seconds=300){
 const [url,setUrl]=useState('');
 useEffect(()=>{let live=true;setUrl('');if(!path)return;const refresh=()=>{void sb.storage.from(bucket).createSignedUrl(path,seconds).then(({data})=>{if(live)setUrl(data?.signedUrl||'')})};refresh();const t=setInterval(refresh,Math.max(10,seconds-20)*1000);return()=>{live=false;clearInterval(t)}},[bucket,path,seconds]);return url
}
export default function Avatar({name,path,large=false}:{name:string;path?:string|null;large?:boolean}){
 const url=useSigned('nexchat-avatars',path);
 return <span className={'avatar '+(large?'avatar-large':'')}>{name.trim().split(/\s+/).map(x=>x[0]).slice(0,2).join('').toUpperCase()}{url&&<img key={url} src={url} alt="" onError={e=>{e.currentTarget.style.display='none'}}/>}</span>
}
