"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ArrowLeft, ArrowRight, ArrowRightLeft, CircleAlert, History, Pencil, Plus, RefreshCw, Search, X } from "lucide-react";
import s from "./products.module.css";

type Ingredient={id:string; name:string; unit:string; minimum:number; stock:number};
type Product={id:string; name:string; category:string; price:number|null};
type RecipeRow={ingredient_id:string;quantity:number};
type Movement={id:number;ingredient_id:string;delta:number;balance:number;note:string;created_at:string};
type Actions={client:SupabaseClient; close:()=>void; saved:(notice:string)=>void};
const quantity=(n:number)=>Number(n).toLocaleString("es-CO",{maximumFractionDigits:3});
const stamp=new Intl.DateTimeFormat("es-CO",{timeZone:"America/Bogota",dateStyle:"medium",timeStyle:"short"});
const available=(p:Ingredient)=>quantity(p.stock)+" "+p.unit;
const decimal={type:"number",step:"0.001",max:"999999999.999",inputMode:"decimal",required:true} as const;

function message(error:{code:string;message:string}){
  if(error.code==="23505")return "Ya existe un registro con ese nombre.";
  if(error.code==="42501")return "Solo administración puede hacer este cambio.";
  return error.code==="P0001" ? error.message : "No se pudo guardar. Comprueba los datos y la conexión antes de reintentar.";
}

async function ingredients(client:SupabaseClient, signal:AbortSignal){
  const rows:Ingredient[]=[];
  for(;;){
    const {data,error,count}=await client.from("ingredients").select("id,name,unit,minimum,stock",{count:"exact"})
      .order("name").order("id").range(rows.length,rows.length+499).abortSignal(signal);
    if(error||!data)throw error;
    rows.push(...data);
    if(!data.length||rows.length===count)return rows;
  }
}

function Editor({title,close,children,submit,button,disabled=false,error=""}:{
  title:string;close:()=>void;children:ReactNode;submit:()=>Promise<string|void>;
  button:string;disabled?:boolean;error?:string
}){
  const dialog=useRef<HTMLDialogElement>(null);
  const [saving,setSaving]=useState(false);
  const [warning,warn]=useState("");
  const dirty=useRef(false);
  useEffect(()=>{
    const el=dialog.current!;
    el.showModal();
    return ()=>el.close();
  },[]);
  const cancel=()=>{if(!saving&&(!dirty.current||window.confirm("¿Descartar los cambios sin guardar?")))close()};
  return <dialog ref={dialog} className={s.dialog} aria-label={title} onCancel={e=>{e.preventDefault();cancel()}}>
    <form onChange={()=>{dirty.current=true;warn("")}} onSubmit={async e=>{
      e.preventDefault();
      if(saving||disabled)return;
      setSaving(true);warn("");
      try{const result=await submit();if(result)warn(result)}
      catch{warn("No se pudo confirmar la operación. Actualiza antes de repetirla.")}
      finally{setSaving(false)}
    }}>
      <div className={s.heading}><h2>{title}</h2><button type="button" onClick={cancel} aria-label="Cerrar" disabled={saving}><X/></button></div>
      <div className={s.scroll}><fieldset disabled={saving}>{children}</fieldset></div>
      <div className={s.submit}>
        {(warning||error)&&<div role="alert">{warning||error}</div>}
        <button type="button" onClick={cancel} disabled={saving}>Cancelar</button>
        <button className={s.action} disabled={disabled||saving}>{saving?"Guardando…":button}</button>
      </div>
    </form>
  </dialog>;
}

export function ProductEditor({client,close,saved,product,categories}:Actions&{product?:Product;categories:string[]}){
  const [name,setName]=useState(product?.name??"");
  const [category,setCategory]=useState(product?.category??"");
  const [price,setPrice]=useState(product?.price?.toString()??"");
  const [description,setDescription]=useState("");
  const [allowStrength,setAllowStrength]=useState(false);
  const [all,setAll]=useState<Ingredient[]>([]);
  const [lines,setLines]=useState<Record<string,string>>({});
  const [original,setOriginal]=useState<Record<string,string>>({});
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState("");
  useEffect(()=>{
    const ctrl=new AbortController();
    async function read(){
      const list=await ingredients(client,ctrl.signal);
      if(product){
        const [detail,recipe]=await Promise.all([
          client.from("products").select("description,allow_strength").eq("id",product.id).abortSignal(ctrl.signal).single(),
          client.from("recipes").select("ingredient_id,quantity",{count:"exact"}).eq("product_id",product.id).abortSignal(ctrl.signal)
        ]);
        if(detail.error||recipe.error||recipe.count!==recipe.data?.length)throw Error();
        if(ctrl.signal.aborted)return;
        const initial=Object.fromEntries((recipe.data as RecipeRow[]).map(row=>[row.ingredient_id,String(row.quantity)]));
        if(Object.keys(initial).some(id=>!list.some(i=>i.id===id)))throw Error();
        if(typeof detail.data.allow_strength!=="boolean")throw Error();
        setAllowStrength(detail.data.allow_strength);
        setDescription(detail.data.description??"");
        setOriginal(initial);setLines(initial);
      }
      if(!ctrl.signal.aborted){setAll(list);setLoading(false)}
    }
    void read().catch(()=>{if(!ctrl.signal.aborted){setLoading(false);setError("No se pudo cargar la receta. Cierra y vuelve a abrir el editor.")}});
    return ()=>ctrl.abort();
  },[client,product]);

  async function save(){
    if(!name.trim()||!category.trim())return "Indica nombre y categoría.";
    const changed=JSON.stringify(original)!==JSON.stringify(lines);
    const recipe=Object.fromEntries(Object.entries(lines).map(([id,n])=>[id,Number(n)]));
    if(product&&changed&&!window.confirm(Object.keys(lines).length?"¿Guardar los cambios en la receta?":"¿Dejar este producto sin receta?"))return;
    const {error}=await client.rpc("save_strength_product",{p_id:product?.id??null,p_name:name.trim(),p_category:category.trim(),
      p_allow_strength:allowStrength,
      p_price:price===""?null:Number(price),p_description:description.trim(),p_recipe:product&&!changed?null:recipe});
    if(error)return message(error);
    saved(product?"Producto actualizado.":"Producto creado.");
  }
  const chosen=Object.keys(lines);
  return <Editor title={product?"Editar producto":"Nuevo producto"} close={close} submit={save}
    disabled={loading||!!error} error={error} button={product?"Guardar cambios":"Crear producto"}>
    {loading?<p>Cargando ingredientes…</p>:!error&&<>
      <label>Nombre<input required maxLength={120} value={name} placeholder="Nombre en la carta" onChange={e=>setName(e.target.value)}/></label>
      <div className={s.pair}>
        <label>Categoría<input list="product-categories" placeholder="Elige o escribe" maxLength={80} required value={category} onChange={e=>setCategory(e.target.value)}/></label>
        <datalist id="product-categories">{categories.map(c=><option key={c} value={c}/>)}</datalist>
        <label>Precio (COP)<input type="number" inputMode="numeric" min="1" step="1" max="999999999" placeholder="Por definir" value={price} onChange={e=>setPrice(e.target.value)}/></label>
      </div>
      <label>Descripción opcional<textarea maxLength={1000} rows={2} value={description} onChange={e=>setDescription(e.target.value)}/></label>
      <label className={s.strength}>
        <span>Permitir elegir término<small>Opcional al pedir: Claro, Medio u Oscuro.</small></span>
        <input type="checkbox" role="switch" aria-label="Permitir elegir término" checked={allowStrength}
          onChange={e=>setAllowStrength(e.target.checked)}/>
      </label>
      <div className={s.recipe}><strong>Receta por unidad</strong>
        <small>{chosen.length?"Cantidad que requiere una unidad del producto.":"Sin receta. Este producto no descontará existencias."}</small>
      </div>
      {chosen.map(id=>{
        const item=all.find(i=>i.id===id)!;
        return <div className={s.line} key={id}>
          <span>{item.name}<small>En stock: {available(item)}</small></span>
          <label><input {...decimal} aria-label={"Cantidad de "+item.name} min="0.001" value={lines[id]}
            onChange={e=>setLines({...lines,[id]:e.target.value})}/><span>{item.unit}</span></label>
          <button type="button" aria-label={"Quitar "+item.name} onClick={()=>{const next={...lines};delete next[id];setLines(next)}}><X/></button>
        </div>;
      })}
      {!all.length?<small>Crea primero los ingredientes en Inventario.</small>:all.length>chosen.length&&
        <select aria-label="Añadir ingrediente" value="" onChange={e=>setLines({...lines,[e.target.value]:""})}>
          <option value="" disabled>+ Añadir ingrediente</option>
          {all.filter(i=>!(i.id in lines)).map(i=><option key={i.id} value={i.id}>{i.name} ({i.unit})</option>)}
        </select>}
    </>}
  </Editor>;
}

function IngredientEditor({client,close,saved,item}:Actions&{item?:Ingredient}){
  const [name,setName]=useState(item?.name??"");
  const [unit,setUnit]=useState(item?.unit??"");
  const [minimum,setMinimum]=useState(String(item?.minimum??0));
  const [initial,setInitial]=useState("0");
  async function save(){
    if(!name.trim()||!unit.trim())return "Indica el nombre y la unidad de medida.";
    const {error}=await client.rpc("save_ingredient",{p_id:item?.id??null,p_name:name.trim(),p_unit:unit.trim(),p_minimum:Number(minimum),p_initial:Number(initial)});
    if(error)return message(error);
    saved(item?"Ingrediente actualizado.":"Ingrediente creado.");
  }
  return <Editor title={item?"Editar ingrediente":"Nuevo ingrediente"} close={close} submit={save} button={item?"Guardar cambios":"Crear ingrediente"}>
    <label>Ingrediente<input required maxLength={120} value={name} onChange={e=>setName(e.target.value)}/></label>
    <label>Unidad de medida<input required list="stock-units" readOnly={!!item} placeholder="g, ml, unidad…" maxLength={24} value={unit} onChange={e=>setUnit(e.target.value)}/></label>
    <datalist id="stock-units">{["g","kg","ml","L","unidad"].map(u=><option key={u} value={u}/>)}</datalist>
    <small>Las recetas usan esta misma unidad. No se puede cambiar después de crear el ingrediente.</small>
    <div className={s.pair}>
      {!item&&<label>Stock inicial<input {...decimal} min="0" value={initial} onChange={e=>setInitial(e.target.value)}/></label>}
      <label>Stock mínimo<input {...decimal} min="0" value={minimum} onChange={e=>setMinimum(e.target.value)}/></label>
    </div>
    <small>Se marcará como bajo cuando el stock sea igual o inferior al mínimo.</small>
  </Editor>;
}

function Adjustment({client,close,saved,item}:Actions&{item:Ingredient}){
  const [sign,setSign]=useState(1);
  const [amount,setAmount]=useState("");
  const [reason,setReason]=useState("");
  const delta=Number(amount)*sign;
  async function save(){
    if(!reason.trim())return "Escribe el motivo del movimiento.";
    if(Number(item.stock)+delta<0)return "El retiro supera el stock disponible.";
    if(!window.confirm((sign===1?"¿Añadir ":"¿Retirar ")+quantity(Number(amount))+" "+item.unit+" de "+item.name+"?"))return;
    const {error}=await client.rpc("adjust_stock",{p_ingredient_id:item.id,p_delta:delta,p_note:reason.trim()});
    if(error)return message(error);
    saved("Movimiento registrado.");
  }
  return <Editor title="Ajustar stock" close={close} submit={save} button="Registrar">
    <div><strong>{item.name}</strong><small>Stock actual: {available(item)}</small></div>
    <div className={s.pair}>
      <label>Movimiento<select value={sign} onChange={e=>setSign(Number(e.target.value))}><option value="1">Entrada</option><option value="-1">Salida</option></select></label>
      <label>Cantidad ({item.unit})<input {...decimal} min="0.001" value={amount} onChange={e=>setAmount(e.target.value)}/></label>
    </div>
    <label>Motivo<textarea required maxLength={240} rows={3} value={reason} onChange={e=>setReason(e.target.value)}/></label>
    <div className={s.recipe}>Saldo previsto: <strong>{quantity(Number(item.stock)+delta)} {item.unit}</strong></div>
  </Editor>;
}

export function Inventory({client,revision,saved}:{client:SupabaseClient;revision:number;saved:(message:string)=>void}){
  const [rows,setRows]=useState<Ingredient[]>([]);
  const [history,setHistory]=useState<Movement[]>([]);
  const [page,setPage]=useState(0);
  const [count,setCount]=useState(0);
  const [mode,setMode]=useState<"all"|"low"|"history">("all");
  const [query,setQuery]=useState("");
  const [filter,setFilter]=useState("");
  const [editor,setEditor]=useState<{item?:Ingredient;adjust?:boolean}|null>(null);
  const [error,setError]=useState("");
  const [loading,setLoading]=useState(true);
  const [reload,setReload]=useState(0);
  const showing=mode==="history";
  useEffect(()=>{
    const ctrl=new AbortController();
    async function load(){
      setLoading(true);setError("");
      const list=await ingredients(client,ctrl.signal);
      if(showing){
        let request=client.from("stock_movements").select("id,ingredient_id,delta,balance,note,created_at",{count:"exact"})
          .order("id",{ascending:false}).range(page*20,page*20+19);
        if(filter)request=request.eq("ingredient_id",filter);
        const {data,error,count}=await request.abortSignal(ctrl.signal);
        if(error||!data)throw error;
        if(ctrl.signal.aborted)return;
        setHistory(data);setCount(count??0);
      }
      if(!ctrl.signal.aborted){setRows(list);setLoading(false)}
    }
    void load().catch(()=>{if(!ctrl.signal.aborted){setError("No se pudo cargar el inventario. Pulsa actualizar.");setLoading(false)}});
    return ()=>ctrl.abort();
  },[client,revision,showing,page,filter,reload]);
  const low=rows.filter(i=>Number(i.stock)<=Number(i.minimum));
  const plain=(q:string)=>q.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"");
  const filtered=(mode==="low"?low:rows).filter(i=>plain(i.name).includes(plain(query.trim())));
  const close=()=>setEditor(null);
  const actions={client,close,saved:(message:string)=>{close();saved(message);setQuery("");setMode("all");setReload(n=>n+1)}};
  return <>
    <div className={s.heading}>
      <strong>{rows.length} {rows.length===1?"ingrediente":"ingredientes"}</strong>
      <button className={s.action} onClick={()=>setEditor({})}><Plus/>Ingrediente</button>
    </div>
    <div className={s.switcher}>
      <button aria-pressed={mode==="all"} onClick={()=>setMode("all")}>Stock</button>
      <button aria-pressed={mode==="low"} onClick={()=>setMode("low")}>Bajo ({low.length})</button>
      <button aria-pressed={showing} onClick={()=>{setMode("history");setPage(0)}}><History/>Movimientos</button>
    </div>
    {showing?<select className={s.lookup} aria-label="Filtrar movimientos" value={filter} onChange={e=>{setFilter(e.target.value);setPage(0)}}>
      <option value="">Todos los ingredientes</option>{rows.map(i=><option key={i.id} value={i.id}>{i.name}</option>)}
    </select>:<label className={s.lookup}><Search/><input type="search" placeholder="Buscar ingrediente" value={query} onChange={e=>setQuery(e.target.value)}/></label>}
    {loading||error?<div role="status">{error||"Cargando inventario…"}</div>:showing?
      <>
        <small>Hora de Bogotá · {count} {count===1?"movimiento":"movimientos"}</small>
        <div className={s.list}>
          {history.map(m=>{
            const item=rows.find(i=>i.id===m.ingredient_id);
            return <div key={m.id} className={s.movement}>
              <span><strong>{item?.name??"Ingrediente"}</strong><small>{stamp.format(Date.parse(m.created_at))}</small><small>{m.note}</small></span>
              <span><strong>{m.delta>0?"+":""}{quantity(m.delta)} {item?.unit}</strong><small>Saldo: {quantity(m.balance)} {item?.unit}</small></span>
            </div>;
          })}
        </div>
        {count>20&&<div className={s.heading}>
          <button disabled={!page} aria-label="Anterior" onClick={()=>setPage(page-1)}><ArrowLeft/></button>
          {page+1} / {Math.ceil(count/20)}
          <button disabled={(page+1)*20>=count} aria-label="Siguiente" onClick={()=>setPage(page+1)}><ArrowRight/></button>
        </div>}
      </> :
      filtered.length?<div className={s.list}>{filtered.map(item=><div className={s.stock} key={item.id}>
        <div><strong>{item.name}</strong><small>Mínimo: {quantity(item.minimum)} {item.unit}</small></div>
        <div><strong>{available(item)}</strong>{low.includes(item)&&<small className={s.low}><CircleAlert/>Stock bajo</small>}</div>
        <div>
          <button aria-label={"Editar "+item.name} onClick={()=>setEditor({item})}><Pencil/></button>
          <button onClick={()=>setEditor({item,adjust:true})}><ArrowRightLeft/>Ajustar</button>
        </div>
      </div>)}</div>:<p>{query?"Sin coincidencias.":mode==="low"?"No hay ingredientes con stock bajo.":"Añade ingredientes para crear recetas y controlar el stock."}</p>}
    {editor&&(editor.adjust&&editor.item?<Adjustment {...actions} item={editor.item}/>:<IngredientEditor {...actions} item={editor.item}/>)}
  </>;
}
