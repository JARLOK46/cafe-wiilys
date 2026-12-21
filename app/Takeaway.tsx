"use client";

import {useCallback,useEffect,useRef,useState} from "react";
import type {SupabaseClient} from "@supabase/supabase-js";
import {ArrowLeft,Banknote,Check,ChevronRight,Clock3,Landmark,Minus,Plus,RefreshCw,Search,ShoppingBag} from "lucide-react";
import {strengthOptions, useCashSession,type Strength} from "./orderService";
import s from "./takeaway.module.css";

type Product={id:string;name:string;price:number|null;category:string;description:string|null;allow_strength?:boolean};
type Props={
 client:SupabaseClient; admin:boolean;menu:Product[];catalogState:"loading"|"ready"|"failed";
 onClose:()=>void;onCash:()=>void;refreshCatalog:()=>void;cashVisible:boolean;
};
type Draft={
 id:string;version:number;note:string|null;items:Record<string,number>;
 strengths:Record<string,Partial<Record<Strength,number>>>;unit_prices:Record<string,number>;
 product_names:Record<string,string>;
};
type Ticket=Draft&{
 reference:number;ordered_by:string;ordered_at:string;status:"pending"|"delivered"|"paid"|"cancelled";
 total:number;delivered_at:string|null;delivered_by:string|null;
};
type Mode="list"|"detail"|"menu"|"review"|"pay"|"cancel";
const terms=(Object.keys(strengthOptions) as Strength[]);
const money=(n:number)=>"$"+n.toLocaleString("es-CO");
const plain=(q:string)=>q.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
const units=(d:Draft)=>Object.values(d.items).reduce((a,b)=>a+b,0);
function count(d:Draft,id:string,term:Strength|null){
 const split=d.strengths[id];
 return term?split?.[term]??0:(d.items[id]??0)-terms.reduce((sum,k)=>sum+(split?.[k]??0),0);
}
function timer(row:Ticket,now:number){
 const seconds=Math.max(0,Math.floor(((row.delivered_at?Date.parse(row.delivered_at):now)-Date.parse(row.ordered_at))/1000));
 return <span className={s.status}>{row.delivered_at?<><Check/>Entregado</>:<><Clock3/>En espera</>} · {String(Math.floor(seconds/60)).padStart(2,"0")}:{String(seconds%60).padStart(2,"0")}</span>;
}

export default function Takeaway({client,menu,admin,catalogState,refreshCatalog,onClose,onCash,cashVisible}:Props){
 const [tickets,setTickets]=useState<Ticket[]>([]);
 const [loaded,setLoaded]=useState(false);
 const [failed,setFailed]=useState(false);
 const [mode,setMode]=useState<Mode>("list");
 const [active,select]=useState<Ticket|null>(null);
 const [draft,edit]=useState<Draft|null>(null);
 const [search,find]=useState("");
 const [category,filter]=useState("");
 const [reason,setReason]=useState("");
 const [message,notify]=useState("");
 const [error,fail]=useState("");
 const [busy,setBusy]=useState(false);
 const [now,setNow]=useState(Date.now);
 const [payment,setPayment]=useState<{session:string;method:"cash"|"transfer"}|null>(null);
 const cash=useCashSession(client,mode==="pay"&&!cashVisible);
 const generation=useRef(0),lock=useRef(false);
 const scroll=useRef<HTMLDivElement>(null);
 const load=useCallback(async()=>{
  const token=++generation.current;
  const rows:Ticket[]=[];
  for(;;){
   const {data,error}=await client.from("takeaway_orders").select("*").in("status",["pending","delivered"])
    .order("reference").range(rows.length,rows.length+499).returns<Ticket[]>();
   if(token!==generation.current)return;
   if(error||!data){setFailed(true);return}
   rows.push(...data);
   if(data.length<500)break;
  }
  setTickets(rows);setLoaded(true);setFailed(false);
 },[client]);
 useEffect(()=>{
  const refresh=()=>{if(!document.hidden)void load()};
  const channel=client.channel("takeaway-orders").on("postgres_changes",
   {event:"*",schema:"public",table:"takeaway_orders"},refresh).subscribe(state=>{if(state==="SUBSCRIBED")refresh()});
  refresh();
  const poll=setInterval(refresh,12000);
  const clock=setInterval(()=>setNow(Date.now()),1000);
  document.addEventListener("visibilitychange",refresh);
  window.addEventListener("online",refresh);
  return ()=>{
   ++generation.current;clearInterval(clock);clearInterval(poll);void client.removeChannel(channel);
   document.removeEventListener("visibilitychange",refresh);window.removeEventListener("online",refresh);
  };
 },[client,load]);
 useEffect(()=>{setPayment(null)},[cash.session]);
 useEffect(()=>{scroll.current?.scrollTo(0,0)},[mode]);
 const editing=mode==="menu"||mode==="review";
 const current=tickets.find(t=>t.id===(active?.id??draft?.id));
 const conflict=!!active&&active.version!==current?.version;
 const rows=draft?Object.keys(draft.items):[];
 const quantity=draft?units(draft):0;
 const catalog=menu.map(p=>({...p,price:active?.items[p.id]?active.unit_prices[p.id]:p.price}));
 const price=(id:string)=>catalog.find(p=>p.id===id)?.price??null;
 const total=editing&&draft?rows.reduce((sum,id)=>sum+(price(id)??0)*draft.items[id],0):active?.total??0;
 const valid=quantity>0&&catalogState==="ready"&&rows.every(id=>price(id)!=null);
 const visible=catalog.filter(p=>(!category||p.category===category)&&plain(p.name+" "+p.description).includes(plain(search.trim())));
 function go(next:Mode){
  fail("");notify("");setPayment(null);setReason("");setMode(next);
 }
 function show(row?:Ticket){
  select(row??null);edit(null);go(row?"detail":"list");
 }
 function start(row?:Ticket){
  select(row??null);find("");filter("");
  edit(row??{id:crypto.randomUUID(),version:0,items:{},strengths:{},note:"",unit_prices:{},product_names:{}});
  go("menu");
 }
 function back(){
  if(busy)return;
  if(mode==="list"){onClose();return}
  if(mode==="detail"){show();return}
  if(mode==="review"){go("menu");return}
  if(editing&&(quantity||draft?.note||active)&&!confirm("¿Descartar el borrador de este pedido?"))return;
  show(current);
 }
 function change(id:string,delta:1|-1,term:Strength|null){
  if(!draft||busy||conflict)return;
  if(delta>0&&((draft.items[id]??0)>=99||price(id)==null||catalogState!=="ready"))return;
  if(delta<0&&!count(draft,id,term))return;
  const items={...draft.items,[id]:(draft.items[id]??0)+delta};
  if(!items[id])delete items[id];
  const strengths={...draft.strengths};
  if(term){
   const part={...strengths[id],[term]:(strengths[id]?.[term]??0)+delta};
   if(!part[term])delete part[term];
   if(Object.keys(part).length)strengths[id]=part;else delete strengths[id];
  }
  edit({...draft,items,strengths});fail("");
 }
 async function send(action:"save"|"deliver"|"pay"|"cancel"){
  const row=action==="save"?draft:active;
  if(!row||lock.current||conflict||failed)return;
  const args:Record<string,unknown>={p_id:row.id,p_version:row.version};
  if(action==="save"){
   if(!valid)return;
   Object.assign(args,{p_items:row.items,p_strengths:row.strengths,p_note:row.note?.trim()||null,p_expected_total:total});
  }
  if(action==="cancel"){
   if(!reason.trim())return;
   args.p_reason=reason.trim();
  }
  if(action==="pay"){
   if(!payment||payment.session!==cash.session)return;
   Object.assign(args,{p_session_id:cash.session,p_method:payment.method,p_expected_total:total});
  }
  lock.current=true;setBusy(true);fail("");
  try{
   const {data,error}=await client.rpc(action+"_takeaway",args);
   const result:Ticket=Array.isArray(data)?data[0]:data;
   if(error||!result||result.id!==row.id){
    void load();if(action==="pay"){void cash.refresh();setPayment(null)}
    if(action==="save")refreshCatalog();
    fail(error?.code==="P0001"?error.message:error?.code==="40001"?"El pedido cambió. Revisa los datos.":error?.code==="42501"?"Verifica tus permisos y tu turno.":"No se pudo confirmar la operación. Actualiza y revisa el pedido.");
    return;
   }
   ++generation.current;
   const closed=result.status==="paid"||result.status==="cancelled";
   setTickets(prev=>[...prev.filter(x=>x.id!==row.id),...closed?[]:[result]].sort((a,b)=>a.reference-b.reference));
   show(closed?undefined:result);
   notify("Pedido #"+result.reference+" "+({save:"guardado",deliver:"entregado",cancel:"cancelado",pay:"cobrado"})[action]+".");
   void load();
  }catch{fail("Verifica tu conexión antes de reintentar.");void load()}
  finally{lock.current=false;setBusy(false)}
 }
 const detail=editing?draft:active;
 return <div className={s.screen} role="region" aria-label="Para llevar">
  <div className={s.body}>
   <div className={s.heading}>
    <button aria-label="Volver" disabled={busy} onClick={back}><ArrowLeft/></button>
    <h1>{({list:"Para llevar",menu:active?"Editar pedido":"Nuevo pedido",review:"Revisar pedido",detail:"Pedido #"+active?.reference,cancel:"Cancelar pedido",pay:"Cobrar pedido"})[mode]}</h1>
    {mode==="list"?<button aria-label="Actualizar pedidos" onClick={()=>void load()}><RefreshCw/></button>:<ShoppingBag/>}
   </div>
   {message&&<p role="status">{message}</p>}
   {failed&&<button className={s.warn} onClick={()=>void load()}>No se pudieron actualizar los pedidos. Reintentar</button>}
   {conflict&&!busy&&<button className={s.warn} onClick={()=>{if(!editing||confirm("¿Descartar el borrador y actualizar?"))show(current)}}>El pedido cambió en otro dispositivo. Actualizar</button>}
   <div className={s.scroll} ref={scroll}>
    {mode==="list"&&<>
     <div className={s.line}><strong>Por completar · {tickets.length}</strong><button className={s.dark} disabled={failed||!loaded} onClick={()=>start()}><Plus/>Nuevo pedido</button></div>
     {!loaded&&!failed&&<p>Cargando pedidos…</p>}
     {loaded&&!tickets.length&&<div className={s.empty}><ShoppingBag/><strong>Sin pedidos activos</strong><p>Crea un pedido sin ocupar una mesa.</p></div>}
     {tickets.map(row=><button key={row.id} className={s.ticket} onClick={()=>show(row)}>
      <span><b>#{row.reference}</b>{timer(row,now)}<small>{row.ordered_by} · {units(row)} uds.</small>{row.note&&<small>{row.note}</small>}</span>
      <strong>{money(row.total)}</strong><ChevronRight/>
     </button>)}
    </>}
    {editing&&catalogState==="failed"&&<button className={s.warn} onClick={refreshCatalog}>No se pudo cargar la carta. Reintentar</button>}
    {mode==="menu"&&draft&&<>
     <div className={s.search}>
      <label><Search/><input type="search" aria-label="Buscar producto" placeholder="Buscar producto" value={search} onChange={e=>find(e.target.value)}/></label>
      <select aria-label="Categoría" value={category} onChange={e=>filter(e.target.value)}><option value="">Toda la carta</option>
       {[...new Set(menu.map(p=>p.category))].map(c=><option key={c}>{c}</option>)}
      </select>
     </div>
     {catalogState==="loading"?<p>Cargando carta…</p>:!visible.length&&<p>Sin coincidencias</p>}
     {visible.map(p=>{
      const disabled=busy||conflict||p.price==null||draft.items[p.id]>=99||catalogState!=="ready";
      return <div key={p.id} className={s.product}>
       <button aria-label={"Agregar "+p.name} disabled={disabled} onClick={()=>change(p.id,1,null)}>
        <span>{p.name}<small>{p.price==null?"Por confirmar":money(p.price)}{p.description?" · "+p.description:""}</small></span>
        {draft.items[p.id]>0&&<b>×{draft.items[p.id]}</b>}<Plus/>
       </button>
       {p.allow_strength&&<div className={s.terms}>{terms.map(k=><button key={k} disabled={disabled} aria-label={"Agregar "+p.name+" "+strengthOptions[k]} onClick={()=>change(p.id,1,k)}>+ {strengthOptions[k]}{draft.strengths[p.id]?.[k]?" ×"+draft.strengths[p.id][k]:""}</button>)}</div>}
      </div>
     })}
    </>}
    {active&&!editing&&<div className={s.card}>
     <div className={s.line}><strong>#{active.reference} · {active.ordered_by}</strong>{timer(active,now)}</div>
     {active.note&&<p>{active.note}</p>}
     {active.delivered_by&&<p>Entregó: {active.delivered_by}</p>}
    </div>}
    {mode==="review"&&draft&&<label className={s.note}>Nota opcional
     <textarea maxLength={300} value={draft.note??""} disabled={busy} placeholder="Nombre o indicación para la entrega" onChange={e=>edit({...draft,note:e.target.value})}/>
    </label>}
    {detail&&mode!=="menu"&&Object.keys(detail.items).flatMap(id=>[null,...terms].map(term=>{
     const amount=count(detail,id,term);
     if(!amount)return null;
     const product=catalog.find(p=>p.id===id);
     const label=(detail.product_names[id]??product?.name??"Producto")+(term?" · "+strengthOptions[term]:detail.strengths[id]||product?.allow_strength?" · Sin especificar":"");
     const unit=editing?price(id):detail.unit_prices[id];
     return <div key={id+":"+term} className={s.item}>
      <span>{editing?"":amount+" × "}{label}<small>{unit==null?"Sin precio":money(unit*amount)}</small></span>
      {editing&&<div className="step">
       <button aria-label={"Quitar "+label} disabled={busy||conflict} onClick={()=>change(id,-1,term)}><Minus/></button>{amount}
       <button aria-label={"Más "+label} disabled={busy||conflict||unit==null||detail.items[id]>=99||!!term&&!product?.allow_strength} onClick={()=>change(id,1,term)}><Plus/></button>
      </div>}
     </div>
    }))}
    {mode==="cancel"&&<label className={s.note}>Motivo de cancelación
     <textarea maxLength={500} value={reason} onChange={e=>setReason(e.target.value)} disabled={busy}/>
     <small>{active?.delivered_at?"No se repondrán los ingredientes del pedido entregado.":"Se devolverán los ingredientes al inventario."}</small>
    </label>}
    {mode==="pay"&&<div className="checkout">
     {cash.failed?<button onClick={()=>void cash.refresh()}>Reintentar consulta de caja</button>:cash.session===undefined?<p>Consultando caja…</p>:!cash.session?
      <><p>Abre la caja para registrar este cobro.</p><button className={s.outline} onClick={onCash}>Ir a Caja</button></>:
      <>
       <strong>Método de pago</strong>
       <div className="methods">{(["cash","transfer"] as const).map(m=>
        <button key={m} aria-pressed={payment?.method===m&&payment.session===cash.session} disabled={busy} onClick={()=>setPayment({method:m,session:cash.session!})}>
         {m==="cash"?<><Banknote/>Efectivo</>:<><Landmark/>Transferencia</>}
        </button>)}</div>
       <p>Confirma solo al recibir el dinero.{!active?.delivered_at&&" También se marcará como entregado."}</p>
      </>}
    </div>}
   </div>
   {error&&<p role="alert">{error}</p>}
   {mode!=="list"&&<div className={s.bottom}>
    <div className={s.line}><span>{editing?"Subtotal · "+quantity+" uds.":"Total"}</span><strong>{money(total)}</strong></div>
    {mode==="menu"&&<button className={s.dark} disabled={!quantity} onClick={()=>go("review")}>Revisar pedido<ChevronRight/></button>}
    {mode==="review"&&<button className={s.dark} disabled={busy||conflict||failed||!valid} onClick={()=>void send("save")}>Guardar pedido</button>}
    {mode==="detail"&&active&&<>
     <div className={s.options}>
      {!active.delivered_at&&<button disabled={busy||failed||conflict} onClick={()=>start(active)}>Editar</button>}
      {!active.delivered_at&&<button disabled={busy||failed||conflict} onClick={()=>void send("deliver")}><Check/>Entregar</button>}
      {(admin||!active.delivered_at)&&<button disabled={busy||failed||conflict} onClick={()=>go("cancel")}>Cancelar pedido</button>}
     </div>
     <button className={s.dark} disabled={busy||conflict||failed} onClick={()=>go("pay")}>Cobrar</button>
    </>}
    {mode==="pay"&&<button className={s.dark} disabled={busy||conflict||failed||!payment||payment.session!==cash.session} onClick={()=>void send("pay")}>Confirmar cobro</button>}
    {mode==="cancel"&&<button className={s.dark} disabled={busy||conflict||failed||!reason.trim()} onClick={()=>void send("cancel")}>Confirmar cancelación</button>}
   </div>}
  </div>
 </div>;
}
