"use client";

import { useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ArrowLeft, Pencil, Plus, RefreshCw, Search } from "lucide-react";
import { Inventory, ProductEditor } from "./Inventory";
import s from "./products.module.css";

type Product = {
  id:string; name:string; category:string; price:number|null; unit_cost:number|null;
  active_units:number; closed_units:number; revenue:number|null;
};
type Props = {client:SupabaseClient; onClose:()=>void; initialTab?:"inventory"|"products"; onCatalogChange?:()=>void};
const units = (p:Product)=>p.active_units+p.closed_units;
const money = (n:number|null)=>n===null?"Sin dato":"$"+n.toLocaleString("es-CO");
const plain = (q:string)=>q.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();

function Leader({title,rows,value,empty,count=false}:{
  title:string; rows:Product[]; value:(p:Product)=>number|null; empty:string; count?:boolean
}) {
  const best=Math.max(-1,...rows.map(p=>value(p)??-1));
  const leaders=rows.filter(p=>value(p)===best && (!count || best>0));
  return <div className={s.card}>
    <small>{title}</small>
    <strong>{leaders.length ? (count ? best+" uds." : money(best)) : "—"}</strong>
    {leaders.length===0 ? empty : leaders.length===1 ? leaders[0].name :
      <details><summary>Empate: {leaders.length} productos</summary>
        {leaders.map(p=><div key={p.id}>{p.name} · {p.category}</div>)}
      </details>}
  </div>;
}

export default function Products({client,onClose,initialTab="products",onCatalogChange}:Props) {
  const [tab,setTab]=useState(initialTab);
  const [editor,setEditor]=useState<Product|"new"|null>(null);
  const [notice,setNotice]=useState("");
  const [rows,setRows]=useState<Product[]>([]);
  const [period,setPeriod]=useState("all");
  const [query,setQuery]=useState("");
  const [category,setCategory]=useState("");
  const [revision,refresh]=useState(0);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState("");
  const [editing,edit]=useState("");
  const [cost,setCost]=useState("");
  const [saving,setSaving]=useState(false);
  const [saveError,setSaveError]=useState("");

  useEffect(()=>{
    if(!notice)return;
    const timer=setTimeout(()=>setNotice(""),4500);
    return ()=>clearTimeout(timer);
  },[notice]);
  useEffect(()=>{
    if(tab!=="products")return;
    const ctrl=new AbortController();
    async function load(){
      setLoading(true);
      setError("");
      const {data,error}=await client.rpc("product_stats",{p_period:period}).abortSignal(ctrl.signal);
      if(ctrl.signal.aborted)return;
      setRows(error?[]:data??[]);
      if(error)setError(error.code==="42501"?"Solo administración puede consultar estos datos.":"No se pudieron cargar los productos. Intenta actualizar.");
      setLoading(false);
    }
    void load();
    return ()=>ctrl.abort();
  },[client,period,revision,tab]);

  async function save(id:string){
    if(saving)return;
    setSaving(true);
    const value=cost.trim()===""?null:Number(cost);
    const {error}=await client.rpc("set_product_cost",{p_product_id:id,p_cost:value});
    setSaving(false);
    if(error){setSaveError("No se pudo guardar el costo.");return}
    setRows(prev=>prev.map(p=>p.id===id?{...p,unit_cost:value}:p));
    edit("");
  }
  const filtered=rows.filter(p=>(!category||category===p.category)
    &&plain(p.name+" "+p.category).includes(plain(query.trim())))
    .sort((a,b)=>units(b)-units(a)||a.name.localeCompare(b.name,"es"));
  const missing=filtered.filter(p=>p.unit_cost===null).length;
  const categories=Array.from(new Set(rows.map(p=>p.category)));
  const title=tab==="products"?"Productos":"Inventario";
  return <section className={s.panel} aria-label={title}>
    <div className={s.body}>
      <div className={s.bar}>
        <button aria-label="Volver" onClick={onClose} disabled={saving}><ArrowLeft/></button><h1>{title}</h1>
        <button aria-label={"Actualizar "+title.toLowerCase()} disabled={(tab==="products"&&loading)||saving} onClick={()=>refresh(n=>n+1)}><RefreshCw/></button>
      </div>
      <div className={s.switcher}>
        <button disabled={saving} aria-pressed={tab==="products"} onClick={()=>{setNotice("");setTab("products")}}>Productos</button>
        <button disabled={saving} aria-pressed={tab==="inventory"} onClick={()=>{setNotice("");setTab("inventory")}}>Inventario</button>
      </div>
      {notice&&<div className={s.notice} role="status">{notice}</div>}
      {tab==="inventory"?<Inventory client={client} revision={revision} saved={setNotice}/>:<>
      <div className={s.heading}>
        <strong>{filtered.length} {filtered.length===1?"producto":"productos"}</strong>
        <button className={s.action} disabled={saving||loading||!!error} onClick={()=>setEditor("new")}><Plus/>Producto</button>
      </div>
      <div className={s.filters}>
        <label><Search/><input type="search" placeholder="Buscar producto" aria-label="Buscar producto"
          value={query} onChange={e=>setQuery(e.target.value)}/></label>
        <select aria-label="Categoría" value={category} onChange={e=>setCategory(e.target.value)}>
          <option value="">Todas las categorías</option>
          {categories.map(c=><option key={c}>{c}</option>)}
        </select>
        <select aria-label="Período" disabled={saving} value={period} onChange={e=>setPeriod(e.target.value)}>
          <option value="all">Histórico</option><option value="day">Hoy</option>
          <option value="week">Esta semana</option><option value="month">Este mes</option>
        </select>
      </div>
      {loading||error||!filtered.length ? <div role="status">{loading?"Cargando productos…":error||"Sin productos para estos filtros."}</div> :
      <>
        <div className={s.cards}>
          <Leader title="Más pedido" rows={filtered} value={units} count empty="Sin pedidos"/>
          <Leader title="Mayor precio de venta" rows={filtered} value={p=>p.price} empty="Sin precios"/>
          <Leader title="Mayor costo unitario" rows={filtered} value={p=>p.unit_cost} empty="Sin costos"/>
        </div>
        <div className={s.note}>Incluye pedidos del local y para llevar: los iniciados en el período que siguen activos y los cobrados en el período (Bogotá).
          Solo se factura al cobrar. Precios y costos actuales en COP.{missing>0 && " Sin costo registrado: "+missing+"."}</div>
        <div className={s.list}>
          {filtered.map(p=><div className={s.item} key={p.id}>
            <div className={s.name}><button disabled={saving} aria-label={"Editar producto "+p.name} onClick={()=>setEditor(p)}>
              <span><strong>{p.name}</strong><small>{p.category}</small></span><Pencil/>
            </button></div>
            <div><small>Pedidas</small><strong>{units(p)}</strong></div>
            <div><small>Cerradas</small>{p.closed_units}</div>
            <div><small>Facturado</small>{money(p.revenue)}</div>
            <div><small>Venta / ud.</small>{money(p.price)}</div>
            <button disabled={saving} aria-label={"Editar costo de "+p.name+" · "+p.category}
              onClick={()=>{edit(p.id);setCost(p.unit_cost?.toString()??"");setSaveError("")}}>
              <span><small>Costo / ud.</small>{p.unit_cost===null?"Añadir":money(p.unit_cost)}</span><Pencil/>
            </button>
            {editing===p.id && <form className={s.form} onSubmit={e=>{e.preventDefault();void save(p.id)}}>
              <label>Costo unitario (COP)
                <input type="number" inputMode="numeric" min={0} max={999999999} step={1}
                  value={cost} onChange={e=>setCost(e.target.value)} placeholder="Sin costo registrado" disabled={saving}/>
              </label>
              <button type="button" onClick={()=>edit("")} disabled={saving}>Cancelar</button>
              <button className={s.save} disabled={saving||(!cost.trim()&&p.unit_cost===null)}>
                {saving?"Guardando…":cost.trim()?"Guardar":"Quitar costo"}
              </button>
              {saveError&&<div role="alert">{saveError}</div>}
            </form>}
          </div>)}
        </div>
      </>}
      {editor&&<ProductEditor client={client} product={editor==="new"?undefined:editor} categories={categories}
        close={()=>setEditor(null)} saved={text=>{
          setEditor(null);setNotice(text);setCategory("");setQuery("");refresh(n=>n+1);onCatalogChange?.();
        }}/>}
      </>}
    </div>
  </section>;
}
