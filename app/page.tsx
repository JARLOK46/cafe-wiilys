"use client";
import { useEffect, useRef, useState } from "react";
import { Armchair, ChartNoAxesColumn, ChevronRight, CircleCheck, Coffee, Grid2X2, MapPin, Minus, Plus, ReceiptText, Search, Users, X, Menu, ShoppingBag, HardDrive } from "lucide-react";
import FloorPlan, { tables as layout } from "./FloorPlan";
import cached from "../menu.json";
import Auth, {type Access} from "./Auth";
import Staff from "./Staff";
import {UserRound, Settings, LogOut} from "lucide-react";

type Order = {people:number, items:Record<string,number>};
type Visit = Order & {table:number, ended:number,total:number};
type Book = {orders:Record<number,Order>, visits:Visit[]};
const key = "willys-local-v1";
type Product = Omit<typeof cached[number], 'price'> & {price:number|null};
const money = (value:number) => "$" + value.toLocaleString("es-CO");

const clean = (s:string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"");
const pending = (p:Product) => p.price == null || ["cervezas-club-colombia-dorada","cervezas-aguila-light","cervezas-poker"].includes(p.id);

export default function Page(){
 return <Auth>{access=><Workspace key={access.profile.id} {...access}/>}</Auth>
}
function Workspace({client,profile,logout,endShift}:Access){
 const [staff,setStaff]=useState<"admin"|"profile"|null>(null);
 const [menu,setMenu]=useState<Product[]>(cached);
 const [tables,setTables]=useState(layout);
 const categories = Array.from(new Set(menu.map(p=>p.category)));
 useEffect(()=>{
  const controller=new AbortController();
  fetch("/api/catalog",{signal:controller.signal}).then(async response=>{
   if(!response.ok)return;
   const data:{menu:Product[],tables:typeof layout}=await response.json();
   if(data.menu?.length && data.tables?.length===layout.length && layout.every(t=>data.tables.some(x=>x.id===t.id))){
    setMenu(data.menu);
    setTables(data.tables);
   }
  }).catch(()=>{ /* Continuar con la copia local sin conexión. */ });
  return ()=>controller.abort();
 },[]);
 const [book,update] = useState<Book>({orders:{},visits:[]});
 const [ready,enable] = useState(false);
 const [error,fail] = useState("");
 const [active,select] = useState(1);
 const [drawer,open]=useState<"nav"|"order"|null>(null);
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
  if(!drawer){
   if(trigger.current instanceof HTMLElement||trigger.current instanceof SVGElement)trigger.current.focus({preventScroll:true});
   return;
  }
  const element=drawer==="nav"?nav.current:panel.current;
  element?.querySelector("button")?.focus({preventScroll:true});
  function keydown(event:KeyboardEvent){
   if(event.key==="Escape")open(null);
   if(event.key==="Tab"&&element){
    const controls=element.querySelectorAll<HTMLElement>("button:not(:disabled),input,select");
    const first=controls[0],last=controls[controls.length-1];
    if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus()}
    else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus()}
   }
  }
  document.addEventListener("keydown",keydown);
  return ()=>document.removeEventListener("keydown",keydown);
 },[drawer]);
 const [metric,setMetric] = useState<"visits"|"people"|null>(null);
 const [search,find] = useState("");
 const [category,filter] = useState("");
 const draft=drafts[active]??book.orders[active]??{people:1,items:{}};
 function edit(next:Order){setDrafts(prev=>({...prev,[active]:next}))}
 useEffect(()=>{
  try {
   const saved=localStorage.getItem(key);
   if(saved) update(JSON.parse(saved));
   enable(true);
  } catch {fail("No se pudieron leer los pedidos de este navegador.")}
 },[]);
 const table = tables.find(t=>t.id===active)!;
 const order = book.orders[active];
 const occupied = Object.keys(book.orders).map(Number);
 const seated = Object.values(book.orders).reduce((count,o)=>count+o.people,0);
 const counts = tables.map(t=>({...t,value: book.visits.reduce((n,v)=>n+(v.table===t.id?(metric==="people"?v.people:1):0),0)})).sort((a,b)=>b.value-a.value);
 const heat = metric ? Object.fromEntries(counts.map(t=>[t.id,t.value/Math.max(counts[0].value,1)])) : null;
 const rows = menu.filter(p=>draft.items[p.id]>0 && !pending(p));
 const total = rows.reduce((sum,p)=>sum+draft.items[p.id]*p.price!,0);
 const dirty = JSON.stringify(order??{people:1,items:{}})!==JSON.stringify(draft);
 function choose(id:number){
  trigger.current=document.activeElement;
  select(id);find("");filter("");showReview(false);open("order");
 }
 function change(id:string,by:number){
  const items={...draft.items};
  items[id]=(items[id]||0)+by;
  if(!items[id])delete items[id];
  edit({...draft,items});
 }
 function save(close=false){
  if(close && !confirm("¿Cerrar la cuenta de esta mesa por "+money(total)+" y liberar la mesa?"))return;
  const orders={...book.orders,[active]:draft};
  let visits=book.visits;
  if(close){
   delete orders[active];
   visits=[...visits,{...draft,table:active,total,ended:Date.now()}];
  }
  try{
   const next={orders,visits};
   localStorage.setItem(key,JSON.stringify(next));
   update(next);
   setDrafts(prev=>{const next={...prev};delete next[active];return next});
   fail("");open(null);
  }catch{fail("No se pudo guardar. Revisa el almacenamiento del navegador.")}
 }
 const quantity=rows.reduce((sum,p)=>sum+draft.items[p.id],0);
 return <>
 <main inert={!!drawer||!!staff}>
  <FloorPlan selected={drawer==="order"?active:null} occupied={occupied} heat={heat} onSelect={choose} focus={drawer==="order"} drawerWidth={width}/>
  <header>
   <div className="float">
    <button aria-label="Abrir menú" aria-expanded={drawer==="nav"} onClick={e=>{trigger.current=e.currentTarget;open("nav")}}><Menu/></button>
    <h1>Willy’s</h1>
   </div>
   {metric?<select className="float" aria-label="Mapa de calor" value={metric} onChange={e=>setMetric(e.target.value as typeof metric)}><option value="visits">Visitas</option><option value="people">Comensales</option></select>:
   <div className="float stats"><span><CircleCheck/>{tables.length-occupied.length} libres</span><span><Users/>{seated}</span></div>}
  </header>
  <div className="float legend">
   {metric?<><span>Menor</span><div className="gradient"/><span>Mayor</span></>:<>
    <span><i/>Libre</span><span><i className="busy"/>Ocupada</span></>}
   <span title="Los pedidos solo se guardan en este navegador"><HardDrive/>Local</span>
  </div>
 </main>
 <div className={"shade"+(drawer?" visible":"")} aria-hidden="true" onClick={()=>open(null)}/>
 <aside ref={nav} inert={drawer!=="nav"} role="dialog" aria-modal="true" aria-label="Navegación" className={"navigation"+(drawer==="nav"?" visible":"")}>
  <div className="row"><h2>Willy’s</h2><button aria-label="Cerrar menú" onClick={()=>open(null)}><X/></button></div>
  <nav>
   <button aria-pressed={!metric} onClick={()=>{setMetric(null);open(null)}}><Grid2X2/>Mesas</button>
   <button aria-pressed={!!metric} onClick={()=>{setMetric("visits");open(null)}}><ChartNoAxesColumn/>Mapa de calor</button>
   <button onClick={()=>{open(null);setStaff("profile")}}><UserRound/>Mi perfil</button>
   {profile.role==="admin"&&<button onClick={()=>{open(null);setStaff("admin")}}><Settings/>Administración</button>}
   <button onClick={()=>{if(confirm("¿Cerrar sesión? Esto no termina tu turno. Para marcar la salida, ve a Mi perfil."))logout()}}><LogOut/>Cerrar sesión</button>
  </nav>
  <p><HardDrive/>Pedidos locales en este navegador</p>
 </aside>
 <aside ref={panel} inert={drawer!=="order"} role="dialog" aria-modal="true" aria-label="Mesa seleccionada" className={"order"+(drawer==="order"?" visible":"")}>
  <div className="row"><h2>Mesa</h2><span className="pill">{order?"Ocupada":"Libre"}</span><button aria-label="Cerrar panel" onClick={()=>open(null)}><X/></button></div>
  <p><MapPin/>{table.zone}<Armchair/>{table.seats} puestos</p>
  {metric&&<strong>{metric==="people"?"Comensales":"Visitas"}: {counts.find(t=>t.id===active)?.value}</strong>}
  <div className="row guests"><strong>Comensales</strong><div className="step">
   <button aria-label="Menos personas" disabled={draft.people<=1} onClick={()=>edit({...draft,people:draft.people-1})}><Minus/></button>{draft.people}
   <button aria-label="Más personas" onClick={()=>edit({...draft,people:draft.people+1})}><Plus/></button></div></div>
  <div className="tabs">
   <button aria-pressed={!review} onClick={()=>showReview(false)}><Coffee/>Carta</button>
   <button aria-pressed={review} onClick={()=>showReview(true)}><ShoppingBag/>Pedido ({quantity})</button>
  </div>
  {!review?<><div className="filters"><label><Search/><input placeholder="Buscar producto" aria-label="Buscar producto" type="search" value={search} onChange={e=>find(e.target.value)}/></label>
   <select aria-label="Categoría" value={category} onChange={e=>filter(e.target.value)}><option value="">Toda la carta</option>{categories.map(c=><option key={c}>{c}</option>)}</select></div>
  <div className="catalog" key={active+category+search}>
   {menu.filter(p=>(!category||p.category===category)&&clean(p.name+" "+p.description).includes(clean(search))).map(p=>
    <button key={p.id} disabled={pending(p)} onClick={()=>change(p.id,1)}><span>{p.name}<small>{pending(p)?"Por confirmar":money(p.price!)}{p.description?" · "+p.description:""}</small></span>{!!draft.items[p.id]&&<b>×{draft.items[p.id]}</b>}<Plus/></button>)}
  </div></>:<div className="items">
   {!rows.length&&<p>Sin productos</p>}
   {rows.map(p=><div className="row product" key={p.id}><div>{p.name}<small>{money(p.price!*draft.items[p.id])}</small></div><div className="step"><button aria-label={"Quitar "+p.name} onClick={()=>change(p.id,-1)}><Minus/></button>{draft.items[p.id]}<button aria-label={"Más "+p.name} onClick={()=>change(p.id,1)}><Plus/></button></div></div>)}
  </div>}
  <footer>
   <div className="row total" aria-live="polite">Subtotal<b>{money(total)}</b></div>
   <button className="primary" disabled={!ready|| (!!order&&!dirty)} onClick={()=>save()}>{order?(dirty?"Guardar cambios":"Pedido guardado"):"Abrir mesa"}{order?<CircleCheck/>:<ChevronRight/>}</button>
   {order&&<button className="close" onClick={()=>save(true)}><ReceiptText/>Cerrar cuenta</button>}
   {error&&<p role="alert">{error}</p>}
  </footer>
 </aside>
 {staff&&<Staff client={client} profile={profile} admin={staff==="admin"&&profile.role==="admin"} onClose={()=>setStaff(null)} onShiftEnded={()=>{setStaff(null);endShift()}}/>}
 </>;
}
