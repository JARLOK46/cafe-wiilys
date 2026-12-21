"use client";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { Coffee } from "lucide-react";
import "./auth.css";
import {disablePush} from "./push";

export type Profile={id:string;full_name:string;email:string;role:"employee"|"admin";hourly_rate:number};
export type Access={client:SupabaseClient;profile:Profile;logout:()=>void;endShift:()=>void};
type Shift={ended_at:string|null;last_activity_at:string};
type AuthProps={children:(access:Access)=>ReactNode};
const hour=3600000;
const adminAlias="admin@willys.com";
const adminLogin="admin@willys.invalid";
const localNow=()=>new Date(Date.now()-5*hour).toISOString(); // Bogotá UTC−05
const url=process.env.NEXT_PUBLIC_SUPABASE_URL;
const key=process.env.NEXT_PUBLIC_SUPABASE_KEY;

function Card({children}:{children:ReactNode}){
 return <div className="auth"><section><div className="brand"><Coffee/> Willy’s</div>{children}</section></div>
}

export default function Auth({children}:AuthProps){
 const [client,setClient]=useState<SupabaseClient>();
 const [id,setId]=useState<string|null>();
 useEffect(()=>{
  if(!url||!key)return;
  const api=createClient(url,key);
  setClient(api);
  const {data}=api.auth.onAuthStateChange((_,session)=>setId(session?.user.id??null));
  return ()=>data.subscription.unsubscribe();
 },[]);
 if(!url||!key)return <Card>Falta configurar el acceso a Supabase.</Card>;
 if(!client||id===undefined)return <Card>Comprobando sesión…</Card>;
 if(!id)return <Credentials client={client}/>;
 return <Session key={id} id={id} client={client}>{children}</Session>
}

function Credentials({client}:{client:SupabaseClient}){
 const [register,toggle]=useState(false);
 const [busy,setBusy]=useState(false);
 const [notice,notify]=useState("");
 async function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();
  const fields=new FormData(e.currentTarget);
  const input=String(fields.get("email")).trim().toLowerCase();
  if(register&&[adminAlias,adminLogin].includes(input))return notify("Este correo está reservado.");
  const email=input===adminAlias?adminLogin:input;
  const password=String(fields.get("password"));
  const full_name=String(fields.get("full_name")).trim();
  if(register&&!full_name)return notify("Escribe tu nombre.");
  setBusy(true);notify("");
  try{
   const result=register
    ?await client.auth.signUp({email,password,options:{data:{full_name},emailRedirectTo:location.origin}})
    :await client.auth.signInWithPassword({email,password});
   if(result.error){
    const {code,status}=result.error;
    notify(status===429?"Espera un momento antes de intentar de nuevo.":code==="email_not_confirmed"?"Confirma tu correo antes de entrar.":register?"No fue posible crear la cuenta. Verifica el correo y usa una contraseña segura.":"No se pudo iniciar sesión. Verifica tu correo y contraseña.");
   }else if(register&&!result.data.session){
    notify("Revisa tu correo para confirmar la cuenta. Si ya estás registrado, inicia sesión.");
    toggle(false);
   }
  }catch{notify("Sin conexión. Vuelve a intentarlo.")}finally{setBusy(false)}
 }
 return <Card>
  <h1>{register?"Crear cuenta":"Iniciar sesión"}</h1>
  <form key={String(register)} onSubmit={submit}>
   {register&&<label>Nombre completo<input name="full_name" required autoComplete="name" maxLength={100}/></label>}
   <label>Correo electrónico<input name="email" type="email" required autoComplete="email"/></label>
   <label>Contraseña<input name="password" type="password" required autoComplete={register?"new-password":"current-password"} minLength={register?8:1} placeholder={register?"Mínimo 8 caracteres":undefined}/></label>
   {notice&&<p role="status">{notice}</p>}
   <button disabled={busy} className="primary">{busy?"Un momento…":register?"Registrarme":"Entrar"}</button>
  </form>
  <button disabled={busy} onClick={()=>{toggle(!register);notify("")}}>{register?"Ya tengo una cuenta":"Crear cuenta de empleado"}</button>
 </Card>
}

function Session({id,client,children}:AuthProps&{id:string;client:SupabaseClient}){
 const [profile,setProfile]=useState<Profile>();
 const [shift,setShift]=useState<Shift|null>(null);
 const [start,setStart]=useState(()=>localNow().slice(11,16));
 const [notice,notify]=useState("");
 const [busy,setBusy]=useState(false);
 const [attempt,retry]=useState(0);
 async function logout(){
  try { await Promise.race([disablePush(client),new Promise((_,reject)=>setTimeout(reject,4000))]); }
  catch { alert("No se pudo verificar la baja de las alertas. Si compartes este dispositivo, bloquea las notificaciones del sitio."); }
  const {error}=await client.auth.signOut({scope:"local"});
  if(error)alert("No se pudo cerrar la sesión. Revisa tu conexión.");
 }
 useEffect(()=>{
  let cancelled=false;
  async function load(){
   const p=await client.from("profiles").select("id,full_name,email,role,hourly_rate").eq("id",id).single<Profile>();
   if(!p.data||p.error)throw Error();
   const s=await client.from("shifts").select("ended_at,last_activity_at").eq("user_id",id).is("ended_at",null).maybeSingle<Shift>();
   if(s.error)throw Error();
   if(cancelled)return;
   setProfile(p.data.role==="admin"&&p.data.email===adminLogin?{...p.data,email:adminAlias}:p.data);
   if(s.data&&Date.parse(s.data.last_activity_at)+hour>Date.now())setShift(s.data);
  }
  load().catch(()=>{if(!cancelled)notify("No se pudo consultar tu perfil o turno.")});
  return ()=>{cancelled=true};
 },[id,client,attempt]);

 function endShift(){setShift(null);setStart(localNow().slice(11,16))}
 useEffect(()=>{
  if(!shift)return;
  let last=Date.parse(shift.last_activity_at);
  let pending=false,disposed=false;
  function expire(){
   if(disposed)return;
   endShift();notify("Tu turno terminó. Marca una nueva entrada para continuar.");
  }
  async function activity(event:Event){
   if(!event.isTrusted||document.hidden||pending||disposed)return;
   if(Date.now()-last>=hour){expire();return}
   if(Date.now()-last<30000)return;
   pending=true;
   try{
    const {data,error}=await client.rpc("touch_shift");
    if(disposed||error)return;
    const current=Array.isArray(data)?data[0]:data;
    if(!current||current.ended_at)expire();
    else last=Date.parse(current.last_activity_at);
   }finally{pending=false}
  }
  const timer=setInterval(()=>{if(Date.now()-last>=hour)expire()},5000);
  const events=["pointerdown","keydown","wheel","touchmove"];
  events.forEach(type=>window.addEventListener(type,activity,{passive:true}));
  return ()=>{disposed=true;clearInterval(timer);events.forEach(type=>window.removeEventListener(type,activity))};
 },[shift,client]);

 async function enter(e:FormEvent){
  e.preventDefault();
  const date=localNow().slice(0,10)+"T"+start+":00-05:00";
  if(Date.parse(date)>Date.now())return notify("La entrada no puede estar en el futuro.");
  setBusy(true);notify("");
  try{
   const {data,error}=await client.rpc("start_shift",{p_started_at:date});
   const row=Array.isArray(data)?data[0]:data;
   if(error||!row||row.ended_at)throw Error();
   setShift(row);
  }catch{notify("No se pudo iniciar el turno. Revisa la hora, los turnos anteriores y tu conexión.")}
  finally{setBusy(false)}
 }
 if(!profile)return <Card>{notice?<><p role="alert">{notice}</p><button onClick={()=>{notify("");retry(attempt+1)}}>Reintentar</button><button onClick={logout}>Cerrar sesión</button></>:"Consultando perfil…"}</Card>;
 if(!shift&&profile.role!=="admin")return <Card>
  <h1>Hola, {profile.full_name}</h1>
  <form onSubmit={enter}>
   <label>Entrada de hoy · Bogotá<input type="time" required value={start} onChange={e=>setStart(e.target.value)}/></label>
   <p>El turno se cierra tras 60 minutos sin actividad.</p>
   {notice&&<p role="alert">{notice}</p>}
   <button disabled={busy} className="primary">Iniciar turno</button>
  </form>
  <button onClick={logout}>Cerrar sesión</button>
 </Card>
 return children({client,profile,logout,endShift});
}
