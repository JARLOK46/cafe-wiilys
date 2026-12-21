"use client";
import {useState,useEffect,useCallback,useRef} from "react";
import type {SupabaseClient} from "@supabase/supabase-js";
import {ArrowLeft,Bell,Check,ChevronRight,RefreshCw,Settings2,Smartphone,WifiOff,X} from "lucide-react";
import {pushStatus,enablePush,disablePush} from "./push";
import s from "./alerts.module.css";

const destinations={table:"Ver mesa",inventory:"Inventario",products:"Productos",cash:"Caja",staff:"Equipo",profile:"Mi perfil"};
type Target=keyof typeof destinations;
type Item={id:string;title:string;message:string;severity:"warning"|"critical";target:Target;table_id:number|null;created_at:string;incident:boolean};
type Props={client:SupabaseClient;admin:boolean;connected:boolean;navigate:(target:Target,id:number|null)=>void};
const date=new Intl.DateTimeFormat("es-CO",{day:"numeric",month:"short",hour:"numeric",minute:"2-digit",timeZone:"America/Bogota"});

export default function Alerts({client,admin,connected,navigate}:Props){
 const dialog=useRef<HTMLDialogElement>(null);
 const [focus,highlight]=useState("");
 const [config,configure]=useState(false);
 const [items,list]=useState<Item[]|null>(null);
 const [failed,fail]=useState(false);
 const [offline,disconnect]=useState(false);
 const [busy,wait]=useState("");
 const [error,report]=useState("");
 const generation=useRef(0);
 const refresh=useCallback(async()=>{
  const request=++generation.current;
  const {data,error}=await client.rpc("get_alerts");
  if(request!==generation.current)return;
  fail(!!error);
  if(!error)list(Array.from(new Map((data as Item[]||[]).map(x=>[x.id,x])).values()));
 },[client]);
 const show=useCallback((id="")=>{
  const panel=dialog.current;
  if(!panel)return;
  highlight(id);configure(false);report("");
  if(!panel.open)panel.showModal();
  panel.scrollTop=0;
  void refresh();
 },[refresh]);
 useEffect(()=>{
  const reload=()=>{if(!document.hidden)void refresh()};
  const onPush=(event:MessageEvent)=>{
   if(event.data?.type==="OPEN_ALERT"&&typeof event.data.id==="string"){
    show(event.data.id);
    event.ports[0]?.postMessage("ok");
   }
  };
  const url=new URL(location.href);
  const id=url.searchParams.get("alert");
  if(id){url.searchParams.delete("alert");history.replaceState(history.state,"",url);show(id)}
  else reload();
  navigator.serviceWorker?.addEventListener("message",onPush);
  document.addEventListener("visibilitychange",reload);
  window.addEventListener("online",reload);
  const timer=setInterval(reload,30000);
  return ()=>{
   generation.current++; clearInterval(timer);
   navigator.serviceWorker?.removeEventListener("message",onPush);
   document.removeEventListener("visibilitychange",reload);
   window.removeEventListener("online",reload);
  };
 },[refresh,show]);
 useEffect(()=>{
  const check=()=>disconnect(!navigator.onLine||!connected);
  const timer=setTimeout(check,5000);
  if(connected&&navigator.onLine)disconnect(false);
  window.addEventListener("offline",check);
  window.addEventListener("online",check);
  return ()=>{clearTimeout(timer);window.removeEventListener("offline",check);window.removeEventListener("online",check)};
 },[connected]);
 async function acknowledge(id:string){
  wait(id);report("");
  const {error}=await client.rpc("acknowledge_alert",{p_id:id});
  if(error)report("No se pudo marcar como atendida. Inténtalo de nuevo.");
  else {highlight("");await refresh()}
  wait("");
 }
 const sorted=[...(items??[])].sort((a,b)=>Number(b.id===focus)-Number(a.id===focus)||
  Number(b.severity==="critical")-Number(a.severity==="critical")||Date.parse(b.created_at)-Date.parse(a.created_at));
 const count=sorted.length+Number(offline||failed);
 return <>
  <button className={"float "+s.bell} aria-label={"Alertas: "+count} aria-haspopup="dialog" onClick={()=>show()}>
   <Bell/>{count>0&&<b>{count>99?"99+":count}</b>}
  </button>
  <dialog className={s.panel} aria-labelledby="alerts-title" ref={dialog} onClick={e=>{
   if(e.target===e.currentTarget&&e.clientX<e.currentTarget.getBoundingClientRect().left)e.currentTarget.close()
  }}>
   <div className={s.bar}>
    {config&&<button aria-label="Volver a alertas" onClick={()=>configure(false)}><ArrowLeft/></button>}
    <h2 id="alerts-title">{config?"Preferencias":"Alertas"}</h2>
    {!config&&<button aria-label="Preferencias de alertas" onClick={()=>configure(true)}><Settings2/></button>}
    <button aria-label="Cerrar alertas" onClick={()=>dialog.current?.close()}><X/></button>
   </div>
   {config?<Settings client={client} admin={admin}/>:<>
    <Device client={client} compact/>
    {error&&<p role="alert">{error}</p>}
    {(offline||failed)&&<article className={s.card}>
     <strong><WifiOff/> {offline?"Sin conexión en vivo":"No se pudieron actualizar las alertas"}</strong>
     <p>Los datos podrían no estar al día. Revisa tu conexión.</p>
     <button onClick={()=>void refresh()}><RefreshCw/>Reintentar</button>
    </article>}
    {items&&!failed&&focus&&!items.some(x=>x.id===focus)&&<p>Esta alerta ya no está activa.</p>}
    {!count&&<div className={s.empty}><Bell/><strong>{items?"Sin alertas pendientes":"Consultando alertas…"}</strong></div>}
    {sorted.map(item=><article key={item.id} className={s.card} data-focus={item.id===focus}>
     <div className={s.meta}><b data-level={item.severity}>{item.severity==="critical"?"Crítica":"Atención"}</b>
      <time dateTime={item.created_at}>{date.format(new Date(item.created_at))}</time></div>
     <strong>{item.title}</strong><p>{item.message}</p>
     <div className={s.actions}>
      {(admin||["profile","table","cash"].includes(item.target))&&destinations[item.target]&&
       <button onClick={()=>{dialog.current?.close();navigate(item.target,item.table_id)}}>{destinations[item.target]}<ChevronRight/></button>}
      {item.incident&&<button disabled={!!busy} onClick={()=>void acknowledge(item.id)}><Check/>{busy===item.id?"Guardando…":"Atendida"}</button>}
     </div>
    </article>)}
   </>}
  </dialog>
 </>;
}

function Device({client,compact=false}:Pick<Props,"client">&{compact?:boolean}){
 const [state,set]=useState<Awaited<ReturnType<typeof pushStatus>>|null>(null);
 const [busy,wait]=useState(false);
 const [error,report]=useState("");
 useEffect(()=>{
  let active=true;
  pushStatus(client).then(value=>{if(active)set(value)}).catch(()=>{if(active)report("No se pudo consultar el permiso.")});
  return ()=>{active=false};
 },[client]);
 async function toggle(){
  wait(true);report("");
  try{
   if(state==="enabled")await disablePush(client);
   else await enablePush(client);
   set(await pushStatus(client));
  }catch(e){report(e instanceof Error?e.message:"No se pudo cambiar el permiso.")}
  finally{wait(false)}
 }
 if(compact&&(state==="enabled"||state==="unconfigured"||state==="unsupported"))return null;
 return <section className={s.device}>
  <strong><Smartphone/>Alertas en este dispositivo</strong>
  {state&&<p>{{
   install:"En iPhone o iPad, abre esta página en Safari, toca Compartir → Añadir a pantalla de inicio y entra desde el icono.",
   unsupported:"Tu navegador no admite notificaciones. Prueba Chrome en Android o la app instalada desde Safari en iPhone.",
   denied:"Permiso bloqueado. Habilita las notificaciones en los ajustes del dispositivo o del sitio y vuelve a abrir el panel.",
   enabled:"Activadas. Recibirás alertas incluso con la aplicación cerrada.",
   disabled:"Recibe alertas incluso con la aplicación cerrada. En Android, acepta el permiso de notificaciones al activar.",
   unconfigured:"Las notificaciones del dispositivo aún no están disponibles."
  }[state]}</p>}
  {(state==="enabled"||state==="disabled")&&<button className={state==="enabled"?s.light:s.dark} disabled={busy} onClick={toggle}>
   {busy?"Actualizando…":state==="enabled"?"Desactivar":"Activar notificaciones"}
  </button>}
  {error&&<p role="alert">{error}</p>}
 </section>
}

const fields={delay_minutes:"Pedido demorado",critical_minutes:"Pedido crítico",stay_minutes:"Permanencia prolongada",shift_minutes:"Jornada prolongada"};
type Values=Record<keyof typeof fields,number>;
function Settings({client,admin}:Pick<Props,"client"|"admin">){
 const [values,set]=useState<Values|null>(null);
 const [message,notice]=useState("");
 const [busy,wait]=useState(false);
 useEffect(()=>{
  if(!admin)return;
  let active=true;
  void client.rpc("get_alert_settings").then(({data,error})=>{
   if(!active)return;
   if(error)notice("No se pudieron cargar los tiempos.");
   else set(data);
  });
  return ()=>{active=false};
 },[admin,client]);
 return <>
  <Device client={client}/>
  {admin&&<form className={s.form} onSubmit={async event=>{
   event.preventDefault();
   const input=new FormData(event.currentTarget);
   if(Number(input.get("p_critical_minutes"))<=Number(input.get("p_delay_minutes"))){
    notice("El tiempo crítico debe superar al de demora.");return;
   }
   wait(true);
   const {error}=await client.rpc("set_alert_settings",Object.fromEntries(Array.from(input,([name,val])=>[name,Number(val)])));
   notice(error?"No se pudieron guardar los tiempos.":"Tiempos guardados.");wait(false);
  }}>
   <strong>Tiempos del local</strong>
   <p>En minutos. Se aplican a todo el equipo.</p>
   {values&&<>
    {(Object.keys(fields) as (keyof Values)[]).map(key=><label key={key}>{fields[key]}
     <input type="number" inputMode="numeric" min="1" max="1440" required name={"p_"+key} defaultValue={values[key]} onChange={()=>notice("")}/>
    </label>)}
    <button className={s.dark} disabled={busy}>{busy?"Guardando…":"Guardar tiempos"}</button>
   </>}
   <p role="status">{message}</p>
  </form>}
 </>;
}
