"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Armchair, ChartNoAxesColumn, ChevronRight, CircleCheck, Coffee, Grid2X2, MapPin, Minus, Plus, ReceiptText, Search, Users, X, Menu, ShoppingBag, RefreshCw } from "lucide-react";
import FloorPlan, { tables as layout } from "./FloorPlan";
import Auth, {type Access} from "./Auth";
import Staff from "./Staff";
import Products from "./Products";
import CashRegister from "./CashRegister";
import Takeaway from "./Takeaway";
import Alerts from "./Alerts";
import {Banknote, Landmark, Wallet, CircleX} from "lucide-react";
import {UserRound, Settings, LogOut, Package, Check, Clock3, Boxes} from "lucide-react";

import {type Move,type Order,type Strength,strengthOptions,hasItems,useOrders,useCashSession,serviceFor,duration,occupiedTime} from "./orderService";

function ServiceStatus({order}:{order:Order}){
 const [now,setNow]=useState(Date.now);
 const {name,waitingSince,deliveredAt,openedAt}=serviceFor(order);
 useEffect(()=>{
  const timer=setInterval(()=>setNow(Date.now()),1000);
  return ()=>clearInterval(timer);
 },[]);
 const elapsed=waitingSince===null?null:Math.max(0,Math.floor((now-waitingSince)/1000));
 return <div className="service-info">
  {name&&<span>{name}</span>}
  {deliveredAt&&<span>Entregado</span>}
  <strong>{elapsed===null?"En mesa: "+duration(now-openedAt):
   "Espera: "+String(Math.floor(elapsed/60)).padStart(2,"0")+":"+String(elapsed%60).padStart(2,"0")}</strong>
 </div>
}
const key = "willys-local-v1";
const stools=[12,13,14];
type Product = {id:string;name:string;category:string;description:string|null;price:number|null;allow_strength?:boolean};
const terms=Object.keys(strengthOptions) as Strength[];
function termQuantity(order:Order|undefined,id:string,term:Strength|null,delivered=false){
 const split=(delivered?order?.deliveredStrengths:order?.strengths)?.[id];
 if(term)return split?.[term]??0;
 const count=(delivered?order?.deliveredItems:order?.items)?.[id]??0;
 return count-terms.reduce((sum,key)=>sum+(split?.[key]??0),0);
}
const money = (value:number) => "$" + value.toLocaleString("es-CO");

const clean = (s:string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"");

export default function Page(){
 return <Auth>{access=><Workspace key={access.profile.id} {...access}/>}</Auth>
}
function Workspace({client,profile,logout,endShift}:Access){
 const [staff,setStaff]=useState<"admin"|"profile"|"products"|"inventory"|"cash"|"takeaway"|"takeaway-cash"|null>(null);
 const [menu,setMenu]=useState<Product[]>([]);
 const [catalogState,setCatalogState]=useState<"loading"|"ready"|"failed">("loading");
 const request=useRef<AbortController|null>(null);
 const [tables,setTables]=useState(layout);
 const categories = Array.from(new Set(menu.map(p=>p.category)));
 const refreshCatalog=useCallback(()=>{
  request.current?.abort();
  const controller=new AbortController();
  request.current=controller;
  fetch("/api/catalog",{signal:controller.signal,cache:"no-store"}).then(async response=>{
   if(!response.ok)throw Error();
   const data:{menu:Product[],tables:typeof layout}=await response.json();
   if(controller.signal.aborted)return;
   if(data.menu?.length && data.tables?.length===layout.length && layout.every(t=>data.tables.some(x=>x.id===t.id))){
    setMenu(data.menu);
    setTables(data.tables);
    setCatalogState("ready");
   }else throw Error();
  }).catch(()=>{if(!controller.signal.aborted)setCatalogState("failed")});
 },[]);
 useEffect(()=>()=>request.current?.abort(),[]);
 function openTakeaway(){
  open(null);
  setCatalogState("loading");
  refreshCatalog();
  setStaff("takeaway");
 }
 const {book,visits,ready,online,heatError,load,commit,pay,cancel,move}=useOrders(client,refreshCatalog);
 const [cancelVersion,setCancelVersion]=useState<number|null>(null);
 const [reason,setReason]=useState("");
 const cancelling=useRef(false);
 const [checkout,setCheckout]=useState<{version:number;total:number}|null>(null);
 const [payment,setPayment]=useState<{session:string;method:"cash"|"transfer"}|null>(null);
 const paying=useRef(false);
 const [legacy,setLegacy]=useState<Record<number,Order>>({});
 const [saving,setSaving]=useState(false);
 const [error,fail] = useState("");
 const [active,select] = useState(1);
 const [point,pointAt]=useState(1);
 const [drawer,open]=useState<"nav"|"order"|null>(null);
 const cash=useCashSession(client,!!checkout&&drawer==="order"&&!staff);
 useEffect(()=>{setPayment(null)},[cash.session]);
 const [width,resize]=useState(0);
 const [review,showReview]=useState(false);
 const [drafts,setDrafts]=useState<Record<number,Order>>({});
 const panel=useRef<HTMLElement>(null);
 const nav=useRef<HTMLElement>(null);
 const trigger=useRef<Element|null>(null);
 useEffect(()=>{
  const element=panel.current!;
  const measure=()=>resize(element.getBoundingClientRect().width);
  const observer=new ResizeObserver(measure);
  observer.observe(element);measure();
  return ()=>observer.disconnect();
 },[]);
 useEffect(()=>{
  if(staff)return;
  if(!drawer){
   if(trigger.current instanceof HTMLElement||trigger.current instanceof SVGElement)trigger.current.focus({preventScroll:true});
   return;
  }
  const element=drawer==="nav"?nav.current:panel.current;
  element?.querySelector("button")?.focus({preventScroll:true});
  function keydown(event:KeyboardEvent){
   if(event.key==="Escape"&&!saving)open(null);
   if(event.key==="Tab"&&element){
    const controls=element.querySelectorAll<HTMLElement>("button:not(:disabled),input,select,textarea:not(:disabled)");
    const first=controls[0],last=controls[controls.length-1];
    if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus()}
    else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus()}
   }
  }
  document.addEventListener("keydown",keydown);
  return ()=>document.removeEventListener("keydown",keydown);
 },[drawer,saving,staff]);
 const [metric,setMetric] = useState<"visits"|"people"|"time"|null>(null);
 const [now,tick]=useState(Date.now);
 useEffect(()=>{
  if(metric!=="time")return;
  tick(Date.now());
  const timer=setInterval(()=>tick(Date.now()),1000);
  return ()=>clearInterval(timer);
 },[metric]);
 const [search,find] = useState("");
 const [category,filter] = useState("");
 const bar=stools.includes(active);
 const barGroups=stools.flatMap(id=>book.orders[id]?.barSeats?.length?[book.orders[id].barSeats!]:[]);
 const ownerOf=(id:number)=>stools.find(n=>book.orders[n]?.barSeats?.includes(id));
 const draftOwner=(id:number)=>stools.find(n=>drafts[n]?.barSeats?.includes(id));
 const draft:Order=drafts[active]??book.orders[active]??{people:1,items:{},version:book.versions[active],
   ...(bar?{barSeats:[active],seatVersions:{[active]:book.versions[active]}}:{})};
 const seats=draft.barSeats??[];
 const owner=bar?ownerOf(point):undefined;
 const conflict=!!drafts[active]&&draft.version!==book.versions[active] ||
   !!owner&&owner!==active || !!draft.seatVersions&&seats.some(id=>draft.seatVersions![id]!==book.versions[id]||!!ownerOf(id));
 useEffect(()=>{
   if(!bar||drawer!=="order"||saving||drafts[active]||checkout||cancelVersion!==null)return;
   if(point!==active&&!book.orders[active]?.barSeats?.includes(point))select(ownerOf(point)??point);
   else if(owner&&owner!==active)select(owner);
 },[bar,drawer,saving,drafts,active,checkout,cancelVersion,point,book,owner]);
 function edit(next:Order){if(saving||!ready||conflict)return;fail("");setDrafts(prev=>({...prev,[active]:next}))}
 function toggleSeat(id:number){
   if(!bar||order||id===active||ownerOf(id)||draftOwner(id)&&draftOwner(id)!==active)return;
   const ids=seats.includes(id)?seats.filter(n=>n!==id):[...seats,id];
   if(id===point&&!ids.includes(id))pointAt(active);
   if(ids.length===1&&!hasItems(draft)){clearDraft();return}
   edit({...draft,barSeats:ids,people:ids.length,seatVersions:Object.fromEntries(ids.map(n=>[n,book.versions[n]]))});
 }
 useEffect(()=>{
  try {
   const saved=localStorage.getItem(key);
   if(saved)setLegacy(JSON.parse(saved).orders??{});
  } catch {fail("No se pudieron leer los pedidos de este navegador.")}
 },[]);
 const table = tables.find(t=>t.id===active)!;
 const order = book.orders[active];
 const legacyCount=Object.keys(legacy).length;
 const registered=Object.fromEntries(Object.entries(book.orders).filter(([,o])=>hasItems(o)));
 const service=Object.fromEntries(Object.entries(registered).flatMap(([id,o])=>
   (o.barSeats?.length?o.barSeats:[Number(id)]).map(n=>[n,serviceFor(o)])));
 const occupied = Object.keys(service).map(Number);
 const freeStools=stools.filter(id=>!occupied.includes(id)).length;
 const freeTables=tables.filter(t=>!stools.includes(t.id)&&!occupied.includes(t.id)).length;
 const seated = Object.values(registered).reduce((count,o)=>count+o.people,0);
 const times=metric==="time"?occupiedTime(visits,registered,now):{};
 const counts = tables.map(t=>({...t,value:metric==="time"?(times[t.id]??0):visits.reduce((n,v)=>
   n+(v.bar_seats?.length?Number(v.bar_seats.includes(t.id)):v.table_id===t.id?(metric==="people"?v.guests:1):0),0)})).sort((a,b)=>b.value-a.value);
 const heatLabels=Object.fromEntries(counts.map(t=>[t.id,metric==="time"?duration(t.value):String(t.value)]));
 const leaders=counts.filter(t=>t.value>0&&t.value===counts[0].value);
 const heat = metric ? Object.fromEntries(counts.map(t=>[t.id,t.value/Math.max(counts[0].value,1)])) : null;
 const catalog=menu.map(p=>({...p,price:order?.items[p.id]?order.unitPrices?.[p.id]??null:p.price}));
 const rows:Product[]=Object.keys(draft.items).map(id=>catalog.find(p=>p.id===id)??{
  id,name:"Producto fuera de carta",price:order?.unitPrices?.[id]??null,category:"",description:null
 });
 const unavailable=rows.some(p=>p.price==null);
 const estimate=rows.reduce((sum,p)=>sum+draft.items[p.id]*(p.price??0),0);
 const dirty=!!drafts[active]&&(!order||draft.people!==order.people||
   Object.keys(order.items).length!==rows.length||rows.some(p=>order.items[p.id]!==draft.items[p.id]||
    terms.some(term=>termQuantity(order,p.id,term)!==termQuantity(draft,p.id,term))));
 const total=!dirty&&order?.total!=null?order.total:estimate;
 const canSave=catalogState==="ready"&&!unavailable&&hasItems(draft)&&
   (!bar||seats.every(id=>book.versions[id]!=null));
 const drag=useRef<{source:number;snapshot:typeof book}|null>(null);
 const moving=useRef(false);
 const [notice,notify]=useState<{text:string;undo?:Move}|null>(null);
 useEffect(()=>{
  if(!notice||saving)return;
  const timer=setTimeout(()=>notify(null),8000);
  return ()=>clearTimeout(timer);
 },[notice,saving]);
 const moveDisabled=!ready||saving||!!metric||!!drawer||!!staff;
 function startMove(source:number){
  notify(null);
  drag.current={source,snapshot:book};
 }
 function drop(from:number,to:number){
  const start=drag.current;
  drag.current=null;
  if(!start||start.source!==from||start.snapshot.orders[to]||!start.snapshot.orders[from])return;
  const {versions}=start.snapshot;
  void transfer({from,to,fromVersion:versions[from],toVersion:versions[to]});
 }
 async function transfer(action:Move,undo=false){
  const {from,to,fromVersion,toVersion}=action;
  if(moveDisabled||moving.current||from===to||![from,to].every(id=>id>=1&&id<=11))return;
  if(drafts[from]||drafts[to]){
   notify({text:"Guarda o descarta los borradores de ambas mesas."});return;
  }
  if(!hasItems(book.orders[from])||book.orders[to]||fromVersion==null||toVersion==null||
    fromVersion!==book.versions[from]||toVersion!==book.versions[to]){
   notify({text:"Una mesa cambió. No se movió el pedido."});void load();return;
  }
  moving.current=true;setSaving(true);notify({text:"Moviendo pedido…"});
  try{
   const reverse=await move(action);
   notify(undo?{text:"Traslado deshecho."}:{text:"Pedido trasladado.",undo:reverse});
  }catch(e){
   notify({text:e instanceof Error?e.message:"Verifica el traslado en el plano."});
  }finally{moving.current=false;setSaving(false)}
 }
 function choose(id:number){
  trigger.current=document.activeElement;
  if(saving)return;
  setCheckout(null);setPayment(null);setCancelVersion(null);setReason("");
  fail("");pointAt(id);select(ownerOf(id)??draftOwner(id)??id);find("");filter("");showReview(false);open("order");
 }
 function change(id:string,by:1|-1,term:Strength|null=null){
  if(by<0&&termQuantity(draft,id,term)<=termQuantity(order,id,term,true))return;
  if(by>0&&(draft.items[id]??0)>=99)return;
  const items={...draft.items};
  items[id]=(items[id]||0)+by;
  if(!items[id])delete items[id];
  const strengths={...draft.strengths};
  if(term){
   const parts={...strengths[id]};
   parts[term]=(parts[term]??0)+by;
   if(!parts[term])delete parts[term];
   if(Object.keys(parts).length)strengths[id]=parts;
   else delete strengths[id];
  }
  edit({...draft,items,strengths});
 }
 function clearDraft(){
  setDrafts(prev=>{const next={...prev};delete next[active];return next});
  fail("");
 }
 const hasDelivery=!!order?.deliveredAt||Object.values(order?.deliveredItems??{}).some(n=>n>0);
 const canCancel=!!order&&(profile.role==="admin"||!hasDelivery);
 const changedBeforeCancel=cancelVersion!==book.versions[active]||conflict||!order;
 async function confirmCancellation(){
  if(!ready||saving||cancelling.current||!canCancel||changedBeforeCancel||cancelVersion===null||!reason.trim())return;
  cancelling.current=true;setSaving(true);fail("");
  try{
   await cancel(active,cancelVersion,reason);
   clearDraft();setCancelVersion(null);setReason("");open(null);
  }catch(e){fail(e instanceof Error?e.message:"No se pudo confirmar la cancelación.")}
  finally{cancelling.current=false;setSaving(false)}
 }
 async function save(action:"save"|"deliver"){
  if(!ready||saving||conflict)return;
  if(action==="save"&&!canSave)return;
  if(action==="deliver"&&(dirty||!hasItems(order)||order?.deliveredAt))return;
  setSaving(true);fail("");
  try{
   await commit(active,book.versions[active],action,draft,total);
   clearDraft();open(null);
  }catch(e){fail(e instanceof Error?e.message:"No se pudo guardar.")}
  finally{setSaving(false)}
 }
 const stale=!!checkout&&(checkout.version!==book.versions[active]||checkout.total!==order?.total||!order?.deliveredAt);
 async function confirmPayment(){
  if(!checkout||!payment||payment.session!==cash.session||saving||paying.current||!ready||dirty||conflict||stale)return;
  paying.current=true;setSaving(true);fail("");
  try{
   await pay(active,checkout.version,payment.session,payment.method,checkout.total);
   clearDraft();setCheckout(null);open(null);
  }catch(e){
   fail(e instanceof Error?e.message:"No se pudo confirmar el pago. Verifica la caja.");
   setPayment(null);void cash.refresh();
  }finally{paying.current=false;setSaving(false)}
 }
 const quantity=rows.reduce((sum,p)=>sum+draft.items[p.id],0);
 return <>
 <main inert={!!drawer||!!staff}>
  <FloorPlan service={service} heatLabels={heatLabels} selected={drawer==="order"?point:null} occupied={occupied} heat={heat} onSelect={choose} focus={drawer==="order"} drawerWidth={width}
   onMoveStart={startMove} onMove={drop} moveDisabled={moveDisabled} moveBlocked={Object.keys(drafts).map(Number)}
   barGroups={barGroups} barSelection={drawer==="order"&&bar&&!conflict?seats:[]}/>
  <header>
   <div className="float">
    <button aria-label="Abrir menú" aria-expanded={drawer==="nav"} onClick={e=>{trigger.current=e.currentTarget;open("nav")}}><Menu/></button>
    <h1>Willy’s</h1>
   </div>
   <div className="map-tools">
   {metric?<select className="float" aria-label="Mapa de calor" value={metric} onChange={e=>setMetric(e.target.value as typeof metric)}><option value="visits">Visitas</option><option value="people">Comensales</option><option value="time">Tiempo ocupado</option></select>:
   <div className="float stats">
    <span title="Mesas libres">{ready?freeTables:"–"} libres</span>
    <span title="Puestos libres en barra">Barra {ready?freeStools:"–"}/3</span>
    <span title="Personas"><Users/>{ready?seated:"–"}</span></div>}
   <Alerts client={client} admin={profile.role==="admin"} connected={ready&&online}
    navigate={(target,id)=>{
     if(saving)return;
     setStaff(null);open(null);
     if(target==="table"&&id&&tables.some(t=>t.id===id)){setMetric(null);choose(id)}
     else if(target==="profile"||target==="cash")setStaff(target)
     else if(profile.role==="admin"&&target!=="table")setStaff(target==="staff"?"admin":target)
    }}/>
   </div>
  </header>
  <div className={metric?"float legend":"float legend table-key"}>
   {metric?<><span>Menor</span><div className="gradient"/><span>{leaders.length?(leaders.length>1?"Empate · ":"Máx. ")+heatLabels[leaders[0].id]:"Sin datos"}</span></>:<>
    <span><i/>Libre</span>
    <span title="Pedido pendiente"><i className="waiting"><Clock3/></i>En espera</span>
    <span title="Pedido entregado"><i className="served"><Check/></i>Entregada</span></>}
   {!ready?<button onClick={()=>load()} aria-label="Sin sincronizar. Reintentar" title="Sin sincronizar. Reintentar"><RefreshCw/><span>Sin sincronizar</span></button>:!online?<span className="periodic" title="Actualización periódica">{!metric&&<RefreshCw aria-label="Actualización periódica"/>}<span>Periódico</span></span>:null}
  </div>
  <div className="notices">
   {notice&&<div className="move-notice" role="status">{notice.text}
    {notice.undo&&<button disabled={moveDisabled} onClick={()=>void transfer(notice.undo!,true)}>Deshacer</button>}
   </div>}
   {metric&&heatError&&<p>No se pudo actualizar el historial.</p>}
   {!!legacyCount&&<button className="float" onClick={()=>open("nav")}>Pedidos anteriores en menú ({legacyCount})</button>}
  </div>
 </main>
 <div className={"shade"+(drawer?" visible":"")} aria-hidden="true" onClick={()=>!saving&&open(null)}/>
 <aside ref={nav} inert={drawer!=="nav"} role="dialog" aria-modal="true" aria-label="Navegación" className={"navigation"+(drawer==="nav"?" visible":"")}>
  <div className="row"><h2>Willy’s</h2><button aria-label="Cerrar menú" onClick={()=>open(null)}><X/></button></div>
  <nav>
   <button aria-pressed={!metric} onClick={()=>{setMetric(null);open(null)}}><Grid2X2/>Mesas</button>
   <button onClick={openTakeaway}><ShoppingBag/>Para llevar</button>
   <button aria-pressed={!!metric} onClick={()=>{setMetric("visits");open(null)}}><ChartNoAxesColumn/>Mapa de calor</button>
   <button onClick={()=>{open(null);setStaff("cash")}}><Wallet/>Caja</button>
   <button onClick={()=>{open(null);setStaff("profile")}}><UserRound/>Mi perfil</button>
   {profile.role==="admin"&&<button onClick={()=>{open(null);setStaff("admin")}}><Settings/>Administración</button>}
   {profile.role==="admin"&&<button onClick={()=>{open(null);setStaff("products")}}><Package/>Productos</button>}
   {profile.role==="admin"&&<button onClick={()=>{open(null);setStaff("inventory")}}><Boxes/>Inventario</button>}
   <button onClick={()=>{if(confirm("¿Cerrar sesión? Esto no termina tu turno. Para marcar la salida, ve a Mi perfil."))logout()}}><LogOut/>Cerrar sesión</button>
  </nav>
  {!!legacyCount&&<section className="legacy">
   <h3>Pedidos anteriores</h3>
   <p>Solo lectura en este navegador. No se han subido. Antes de transcribir, verifica que no estén duplicados.</p>
   {Object.entries(legacy).map(([id,old])=><details key={id}>
    <summary>{tables.find(t=>t.id===+id)?.zone??"Mesa"} · {old.people} personas</summary>
    <button onClick={()=>choose(+id)}>Ubicar en el plano</button>
    {Object.entries(old.items).map(([sku,q])=><p key={sku}>{q} × {menu.find(p=>p.id===sku)?.name??sku}</p>)}
    {!hasItems(old)&&<p>Sin productos</p>}
   </details>)}
  </section>}
 </aside>
 <aside ref={panel} inert={drawer!=="order"||!!staff} role="dialog" aria-modal="true" aria-label={bar?"Barra":"Mesa seleccionada"} aria-busy={saving} className={"order"+(drawer==="order"?" visible":"")}>
  <div className="row"><h2>{bar?"Barra":"Mesa"}</h2><span className="pill">{conflict?"Cambió":!hasItems(order)?"Libre":order?.deliveredAt?"Entregada":"En espera"}</span><button disabled={saving} aria-label="Cerrar panel" onClick={()=>open(null)}><X/></button></div>
  {bar?<p><Armchair/>{seats.length===1?"1 puesto · Cuenta individual":seats.length+" puestos · Cuenta compartida"}</p>:<p><MapPin/>{table.zone}<Armchair/>{table.seats} puestos</p>}
  {cancelVersion!==null?<section className="checkout cancellation">
   <h3>Cancelar pedido</h3>
   {changedBeforeCancel?<p role="alert">La mesa cambió. Vuelve a revisar el pedido antes de cancelar.</p>:<>
    <div className="charge"><span>Total del pedido guardado</span><b>{money(order.total??0)}</b></div>
    <p>Se cancelará todo el pedido y se liberará {bar?"la barra seleccionada":"la mesa"} sin registrar una venta ni una visita.</p>
    <p>{order.deliveredAt?"No se repondrá el inventario de los productos entregados.":"Solo se repondrá el inventario de los productos pendientes de entrega."}</p>
    {dirty&&<p>También se descartarán tus cambios sin guardar.</p>}
    <label>Motivo de cancelación<textarea required rows={3} maxLength={500} value={reason} disabled={saving} onChange={e=>setReason(e.target.value)}/></label>
    <button className="primary" disabled={!reason.trim()||!canCancel||saving||!ready} onClick={confirmCancellation}>{saving?"Cancelando…":"Confirmar cancelación"}</button>
    {error&&<p role="alert">{error}</p>}
   </>}
   <button className="close" disabled={saving} onClick={()=>{setCancelVersion(null);setReason("");fail("");showReview(true)}}>Volver al pedido</button>
  </section>:checkout?<section className="checkout">
   <h3>Cobrar cuenta</h3>
   {stale?<p role="alert">La mesa cambió. Vuelve a revisar el pedido antes de cobrar.</p>:<>
    <div className="charge"><span>Total a cobrar</span><b>{money(checkout.total)}</b></div>
    {cash.failed?<button onClick={()=>cash.refresh()}><RefreshCw/>Reintentar conexión a caja</button>:
     cash.session===undefined?<p role="status">Consultando caja…</p>:
     cash.session===null?<><p>La caja está cerrada. Ábrela para registrar el pago.</p>
      <button className="primary" onClick={()=>setStaff("cash")}><Wallet/>Abrir caja</button></>:
     <>
      <strong>Método de pago</strong>
      <div className="methods" role="group" aria-label="Método de pago">
       <button disabled={saving} aria-pressed={payment?.method==="cash"} onClick={()=>setPayment({method:"cash",session:cash.session!})}><Banknote/>Efectivo</button>
       <button disabled={saving} aria-pressed={payment?.method==="transfer"} onClick={()=>setPayment({method:"transfer",session:cash.session!})}><Landmark/>Transferencia</button>
      </div>
      <p>Confirma solo después de recibir el dinero. Se registrará el pago y se liberará {bar?"la barra seleccionada":"la mesa"}.</p>
      <button className="primary" disabled={saving||!ready||!payment||payment.session!==cash.session} onClick={confirmPayment}>{saving?"Registrando…":"Confirmar cobro"}</button>
     </>}
   </>}
   {error&&<p role="alert">{error}</p>}
   <button className="close" disabled={saving} onClick={()=>{setCheckout(null);setPayment(null);fail("");showReview(true)}}>Volver al pedido</button>
  </section>:<>
  {drawer==="order"&&order&&(hasItems(order)?<ServiceStatus order={order}/>:<p>Registro anterior sin productos · {order.people} personas. Agrega productos o libera la mesa.</p>)}
  {metric&&<strong>{metric==="time"?"Tiempo acumulado":metric==="people"?"Comensales":"Visitas"}: {heatLabels[point]}</strong>}
  {bar?<div className="bar-choice" role="group" aria-label="Puestos de barra">
   <small>{order?"Puestos de esta cuenta":"Toca otros puestos libres para unirlos"}</small>
   <div>{[14,13,12].map((id,i)=>{
    const chosen=seats.includes(id);
    const blocked=!chosen&&(!!ownerOf(id)||!!draftOwner(id));
    const state=chosen?"Incluido":blocked?ownerOf(id)?"Ocupado":"Borrador":"Libre";
    return <button key={id} aria-pressed={chosen} aria-label={["Parque","Centro","Calle"][i]+" · "+state}
      disabled={saving||!ready||conflict||!!order||id===active||blocked}
      onClick={()=>toggleSeat(id)}>
       {chosen?<Check/>:blocked?<UserRound/>:<Armchair/>}
       {["Parque","Centro","Calle"][i]}
    </button>
   })}</div>
  </div>:<div className="row guests"><strong>Comensales</strong><div className="step">
   <button aria-label="Menos personas" disabled={saving||draft.people<=1} onClick={()=>edit({...draft,people:draft.people-1})}><Minus/></button>{draft.people}
   <button disabled={saving||draft.people>=99} aria-label="Más personas" onClick={()=>edit({...draft,people:draft.people+1})}><Plus/></button></div></div>}
  <div className="tabs">
   <button aria-pressed={!review} onClick={()=>showReview(false)}><Coffee/>Carta</button>
   <button aria-pressed={review} onClick={()=>showReview(true)}><ShoppingBag/>Pedido ({quantity})</button>
  </div>
  {!review?<><div className="filters"><label><Search/><input placeholder="Buscar producto" aria-label="Buscar producto" type="search" value={search} onChange={e=>find(e.target.value)}/></label>
   <select aria-label="Categoría" value={category} onChange={e=>filter(e.target.value)}><option value="">Toda la carta</option>{categories.map(c=><option key={c}>{c}</option>)}</select></div>
  <div className="catalog" key={active+category+search}>
   {catalogState==="loading"&&<p>Cargando carta…</p>}
   {catalog.filter(p=>(!category||p.category===category)&&clean(p.name+" "+(p.description??"")).includes(clean(search))).map(p=>{
    const disabled=saving||conflict||!ready||catalogState!=="ready"||p.price==null||draft.items[p.id]>=99;
    const info=<><span>{p.name}<small>{p.price==null?"Por confirmar":money(p.price)}{p.description?" · "+p.description:""}</small></span>{!!draft.items[p.id]&&<b>×{draft.items[p.id]}</b>}</>;
    return p.allow_strength?<section key={p.id} className="choose-term" aria-label={p.name}>
     <div className="row">{info}</div>
     <small>Cada toque agrega una unidad</small>
     <div className="term-buttons">{[null,...terms].map(term=>{
       const label=term?strengthOptions[term]:"Sin especificar";
       const count=termQuantity(draft,p.id,term);
       return <button key={label} aria-label={"Agregar "+p.name+" · "+label} disabled={disabled} onClick={()=>change(p.id,1,term)}>
         <Plus/>{label}{count>0&&<b>×{count}</b>}</button>
     })}</div>
    </section>:<button key={p.id} disabled={disabled} onClick={()=>change(p.id,1)}>{info}<Plus/></button>
   })}
  </div></>:<div className="items">
   {!rows.length&&<p>Sin productos</p>}
   {rows.flatMap(p=>[null,...terms].map(term=>{
    const count=termQuantity(draft,p.id,term);
    if(!count)return null;
    const label=term?strengthOptions[term]:p.allow_strength||draft.strengths?.[p.id]?"Sin especificar":"";
    const name=p.name+(label?" · "+label:"");
    const fixed=termQuantity(order,p.id,term,true);
    return <div className="row product" key={p.id+":"+term}><div>{name}
      <small>{p.price==null?"Sin precio":money(p.price*count)}{fixed>0?" · Entregados: "+fixed:""}</small></div>
     <div className="step"><button disabled={saving||conflict||count<=fixed} aria-label={"Quitar "+name} onClick={()=>change(p.id,-1,term)}><Minus/></button>{count}
     <button disabled={saving||conflict||p.price==null||catalogState!=="ready"||draft.items[p.id]>=99||!!term&&!p.allow_strength} aria-label={"Más "+name} onClick={()=>change(p.id,1,term)}><Plus/></button></div>
    </div>
   }))}
  </div>}
  <footer>
   {catalogState==="failed"&&<button onClick={refreshCatalog}><RefreshCw/>Reintentar cargar carta</button>}
   {unavailable&&dirty&&<p role="alert">Retira del pedido los productos sin precio.</p>}
   <div className="row total" aria-live="polite">Subtotal<b>{dirty&&unavailable?"—":money(total)}</b></div>
   {conflict?<><p role="alert">La mesa cambió en otro dispositivo. Tu borrador no se guardó.</p>
   <button className="primary" onClick={()=>{if(confirm("¿Descartar este borrador y recargar?")){clearDraft();select(ownerOf(point)??point);void load()}}}>Recargar {bar?"barra":"mesa"}</button></>:order&&!hasItems(draft)?
    null:order&&!dirty&&hasItems(order)&&!order.deliveredAt?
    <button className="primary" disabled={!ready||saving} onClick={()=>save("deliver")}><CircleCheck/>Marcar como entregado</button>:
    (!order||dirty)&&<button className="primary" disabled={!ready||saving||!canSave} onClick={()=>save("save")}>{hasItems(order)?"Guardar cambios":"Guardar pedido"}{order?<CircleCheck/>:<ChevronRight/>}</button>}
   {!conflict&&drafts[active]&&<button className="close" disabled={saving} onClick={clearDraft}>Descartar borrador</button>}
   {!dirty&&!conflict&&order?.deliveredAt&&<button disabled={!ready||saving||order.total==null} className="primary" onClick={()=>{fail("");setPayment(null);setCheckout({version:book.versions[active],total:order.total!})}}><ReceiptText/>Cobrar cuenta</button>}
   {canCancel&&!conflict&&<button className="close" disabled={!ready||saving} onClick={()=>{fail("");setReason("");setCancelVersion(book.versions[active]);panel.current?.scrollTo(0,0)}}><CircleX/>Cancelar pedido</button>}
   {!ready&&<button onClick={()=>load()}>Reintentar conexión</button>}
   {error&&!conflict&&<p role="alert">{error}</p>}
  </footer>
  </>}
 </aside>
 {(staff==="takeaway"||staff==="takeaway-cash")&&<div hidden={staff==="takeaway-cash"} inert={staff==="takeaway-cash"}>
  <Takeaway client={client} admin={profile.role==="admin"} menu={menu} catalogState={catalogState} refreshCatalog={refreshCatalog}
   cashVisible={staff==="takeaway-cash"} onClose={()=>setStaff(null)} onCash={()=>setStaff("takeaway-cash")}/>
 </div>}
 {(staff==="cash"||staff==="takeaway-cash")&&<CashRegister client={client} admin={profile.role==="admin"} onChange={cash.refresh}
  onClose={staff==="takeaway-cash"?openTakeaway:()=>setStaff(null)}/>}
 {(staff==="products"||staff==="inventory")&&profile.role==="admin"&&<Products client={client} initialTab={staff} onCatalogChange={refreshCatalog} onClose={()=>setStaff(null)}/>}
 {(staff==="profile"||staff==="admin")&&<Staff client={client} profile={profile} admin={staff==="admin"&&profile.role==="admin"} onClose={()=>setStaff(null)} onShiftEnded={()=>{setStaff(null);endShift()}}/>}
 </>;
}
