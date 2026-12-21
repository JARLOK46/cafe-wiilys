"use client";

import {useEffect, useRef, useState, type ReactNode} from "react";
import type {SupabaseClient} from "@supabase/supabase-js";
import {ArrowLeft, ArrowRight, ArrowRightLeft, Banknote, Check, ChevronRight, CircleAlert, History, ReceiptText, RefreshCw, Wallet} from "lucide-react";
import s from "./cash.module.css";

type Props={client:SupabaseClient;admin:boolean;onClose:()=>void;onChange?:()=>void};
type Session={
  id:string; opening_cash:number; cash_total:number; transfer_total:number; expected_cash:number;
  payment_count:number; opened_by:string; opened_at:string; closed_by:string|null; closed_at:string|null;
  counted_cash:number|null; difference:number|null; note:string|null;
};
type Payment={id:string;paid_by:string;payment_method:"cash"|"transfer";total:number;closed_at:string;takeaway_reference:number|null};
type Snapshot={session:Session|null;tables:number;takeaways:number|null};
const columns="id,opening_cash,cash_total,transfer_total,expected_cash,payment_count,opened_by,opened_at,closed_by,closed_at,counted_cash,difference,note";
const stamp=new Intl.DateTimeFormat("es-CO",{day:"numeric",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23",timeZone:"America/Bogota"});
const format=(iso:string)=>stamp.format(new Date(iso));
const reference=(session:Session)=>session.id.slice(0,8).toUpperCase();
const cop=(n:number)=>"$"+Number(n).toLocaleString("es-CO");
const balance=(n:number)=>n===0?"Sin diferencia":(n>0?"Sobrante: ":"Faltante: ")+cop(Math.abs(n));
const max=999999999999;
const countLabel=(n:number)=>n===1?"1 cobro":n+" cobros";
const version=(session?:Session|null)=>session?session.id+":"+session.payment_count:"closed";

function Summary({session}:{session:Session}){
  return <section className={s.summary}>
    <div className={s.headline}>
      <div><span>Ventas · {countLabel(session.payment_count)}</span>
        <strong>{cop(Number(session.cash_total)+Number(session.transfer_total))}</strong>
      </div>
      <div><span>Efectivo esperado</span><strong>{cop(session.expected_cash)}</strong></div>
    </div>
    <div className={s.breakdown}>
      <div><span><Wallet/>Base inicial</span><strong>{cop(session.opening_cash)}</strong></div>
      <div><span><Banknote/>En efectivo</span><strong>{cop(session.cash_total)}</strong></div>
      <div><span><ArrowRightLeft/>Transferencias</span><strong>{cop(session.transfer_total)}</strong></div>
    </div>
  </section>;
}

function Receipt({session}:{session:Session}){
  return <div className={s.receipt}>
    <div className={s.title}><ReceiptText/><h2>Comprobante de cierre</h2></div>
    <small>Referencia: {session.id}</small>
    <div className={s.person}><span>Apertura · {session.opened_by}</span><small>{format(session.opened_at)}</small></div>
    <div className={s.person}><span>Cierre · {session.closed_by}</span><small>{format(session.closed_at!)}</small></div>
    <Summary session={session}/>
    <div className={s.result}>
      <span>Efectivo contado <strong>{cop(session.counted_cash!)}</strong></span>
      <strong>{balance(session.difference!)}</strong>
    </div>
    {session.note&&<div className={s.note}>{session.note}</div>}
  </div>;
}

function Records({client,session,open,revision}:{client:SupabaseClient;session?:Session;open:(row:Session)=>void;revision:number}){
  const [page,setPage]=useState(0);
  const [result,setResult]=useState<{rows:Session[]|Payment[];count:number}|null>(null);
  const [error,setError]=useState(false);
  const [retry,setRetry]=useState(0);
  const limit=15;
  const id=session?.id, payments=session?.payment_count;
  useEffect(()=>{
    const ctrl=new AbortController();
    async function fetchRows(){
      const request=id?client.from("cash_payments").select("id,paid_by,payment_method,total,closed_at,takeaway_reference",{count:"exact"}).eq("cash_session_id",id):
        client.from("cash_sessions").select(columns,{count:"exact"}).not("closed_at","is",null);
      const {data,error,count}=await request.order("closed_at",{ascending:false}).order("id",{ascending:false})
        .range(page*limit,page*limit+limit-1).abortSignal(ctrl.signal);
      if(ctrl.signal.aborted)return;
      if(error||!data){setError(true);return}
      setError(false);setResult({rows:data as Payment[]|Session[],count:count??data.length});
    }
    void fetchRows().catch(()=>{if(!ctrl.signal.aborted)setError(true)});
    return ()=>ctrl.abort();
  },[client,id,page,payments,revision,retry]);
  function move(delta:number){setResult(null);setPage(n=>n+delta)}
  return <div className={s.records}>
    <h2>{session?"Detalle de cobros":"Historial de cierres"}</h2>
    {error?<button onClick={()=>setRetry(n=>n+1)}><RefreshCw/>No se pudo cargar. Reintentar</button>:
      !result?<p>Cargando…</p>:!result.count?<p>{session?"Aún no hay cobros.":"Aún no hay cierres registrados."}</p>:
      <>
        <div className={s.rows}>
          {session?(result.rows as Payment[]).map(row=>
            <div className={s.row} key={row.id}>
              {row.payment_method==="cash"?<Banknote/>:<ArrowRightLeft/>}
              <div><strong>{row.payment_method==="cash"?"Efectivo":"Transferencia"}</strong>
                <small>{row.takeaway_reference==null?"En el local":"Para llevar #"+row.takeaway_reference}</small>
                <small>{format(row.closed_at)} · {row.paid_by}</small>
              </div><strong>{cop(row.total)}</strong>
            </div>):
            (result.rows as Session[]).map(row=>
              <button className={s.row} key={row.id} onClick={()=>open(row)}>
                <div><strong>{format(row.closed_at!)}</strong><small>Caja {reference(row)} · {row.closed_by}</small><small>{countLabel(row.payment_count)}</small></div>
                <span>{cop(Number(row.cash_total)+Number(row.transfer_total))}<small>{balance(row.difference!)}</small></span>
                <ChevronRight/>
              </button>)}
        </div>
        {result.count>limit&&<div className={s.pages}>
          <button aria-label="Anterior" disabled={!page} onClick={()=>move(-1)}><ArrowLeft/></button>
          {page+1} / {Math.ceil(result.count/limit)}
          <button aria-label="Siguiente" disabled={(page+1)*limit>=result.count} onClick={()=>move(1)}><ArrowRight/></button>
        </div>}
      </>}
  </div>;
}

function Confirmation({children,accept,cancel,saving}:{children:ReactNode;accept:()=>void;cancel:()=>void;saving:boolean}){
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const el=dialog.current!;el.showModal();return ()=>el.close()},[]);
  return <dialog className={s.confirm} aria-labelledby="confirm-title" ref={dialog} onCancel={e=>{e.preventDefault();if(!saving)cancel()}}>
    {children}
    <div className={s.actions}>
      <button disabled={saving} onClick={cancel}>Cancelar</button>
      <button disabled={saving} className={s.primary} onClick={accept}><Check/>{saving?"Guardando…":"Confirmar"}</button>
    </div>
  </dialog>;
}

export default function CashRegister({client,admin,onClose,onChange}:Props){
  const [snapshot,setSnapshot]=useState<Snapshot|null>(null);
  const [revision,reload]=useState(0);
  const [offline,setOffline]=useState(false);
  const [history,setHistory]=useState(false);
  const [receipt,setReceipt]=useState<Session|null>(null);
  const [closing,setClosing]=useState(false);
  const [amount,setAmount]=useState("");
  const [note,setNote]=useState("");
  const [review,setReview]=useState<string|null>(null);
  const [notice,setNotice]=useState("");
  const [saving,setSaving]=useState(false);
  const lock=useRef(false);
  const screen=useRef<HTMLDivElement>(null);
  const opening=useRef<HTMLInputElement>(null);
  const session=snapshot?.session;
  const tables=snapshot?.tables??0;
  const takeaways=snapshot?.takeaways??null;
  const valid=/^\d{1,12}$/.test(amount)&&Number(amount)<=max;
  const difference=Number(amount)-Number(session?.expected_cash??0);
  const pending=[
    tables>0&&(tables===1?"1 cuenta en el local":tables+" cuentas en el local"),
    takeaways!==null&&takeaways>0&&(takeaways===1?"1 pedido para llevar":takeaways+" pedidos para llevar")
  ].filter(Boolean).join(" y ");
  function reset(){
    setNote("");setAmount("");setClosing(false);setReview(null);
  }
  useEffect(()=>{
    const ctrl=new AbortController();
    let sequence=0;
    async function read(){
      if(document.hidden)return;
      const seq=++sequence;
      try{
        const [cash,orders,pickups]=await Promise.all([
          client.from("cash_sessions").select(columns).is("closed_at",null).abortSignal(ctrl.signal).maybeSingle(),
          client.from("table_orders").select("table_id",{count:"exact",head:true}).not("opened_at","is",null).abortSignal(ctrl.signal),
          client.from("takeaway_orders").select("id",{count:"exact",head:true}).in("status",["pending","delivered"]).abortSignal(ctrl.signal)
        ]);
        if(ctrl.signal.aborted||seq!==sequence||lock.current)return;
        if(cash.error||orders.error||orders.count===null)throw Error();
        setSnapshot({session:cash.data as Session|null,tables:orders.count,takeaways:pickups.count});
        setOffline(false);
      }catch{
        if(!ctrl.signal.aborted&&seq===sequence){setOffline(true);setReview(null)}
      }
    }
    void read();
    const channel=client.channel("cash-register-panel")
      .on("postgres_changes",{event:"*",schema:"public",table:"cash_sessions"},()=>void read())
      .on("postgres_changes",{event:"*",schema:"public",table:"table_orders"},()=>void read())
      .on("postgres_changes",{event:"*",schema:"public",table:"takeaway_orders"},()=>void read())
      .subscribe(state=>{if(state==="SUBSCRIBED")void read()});
    const poll=window.setInterval(read,12000);
    document.addEventListener("visibilitychange",read);
    return ()=>{
      ctrl.abort();window.clearInterval(poll);
      document.removeEventListener("visibilitychange",read);
      void client.removeChannel(channel);
    };
  },[client,revision]);

  const last=useRef<string|null>(null);
  useEffect(()=>{
    if(!snapshot||saving)return;
    const current=version(snapshot.session);
    if(last.current!==null&&last.current!==current&&(closing||amount||review)){
      reset();setNotice("La caja cambió en otro dispositivo. Revisa los saldos antes de continuar.");
    }
    last.current=current;
  },[snapshot,closing,amount,review,saving]);
  useEffect(()=>{screen.current?.scrollTo(0,0)},[history,receipt,closing]);

  async function commit(){
    if(lock.current||!valid||offline||review!==version(session))return;
    lock.current=true;setSaving(true);setNotice("");
    try{
      const {data,error}=session?
        await client.rpc("close_cash",{p_session_id:session.id,p_payment_count:session.payment_count,p_counted_cash:Number(amount),p_note:note.trim()||null}):
        await client.rpc("open_cash",{p_opening_cash:Number(amount)});
      if(error){
        setNotice(error.code==="42501"?"No tienes permiso o tu turno terminó.":error.code==="P0001"||error.code==="40001"?error.message:"No se pudo completar la operación. Verifica el estado de la caja.");
        return;
      }
      const row:Session=Array.isArray(data)?data[0]:data;
      if(!row?.id||!!row.closed_at!==!!session)throw Error();
      last.current=version(session?null:row);
      setSnapshot({session:session?null:row,tables,takeaways});
      if(session)setReceipt(row);
      reset();onChange?.();
    }catch{setNotice("No se pudo confirmar el resultado. Actualiza la caja antes de repetir la operación.")}
    finally{
      lock.current=false;setSaving(false);setReview(null);reload(n=>n+1);
    }
  }
  function back(){
    if(saving)return;
    if(receipt){setReceipt(null);return}
    if(history){setHistory(false);return}
    if((amount||note)&&!window.confirm("¿Descartar los datos introducidos?"))return;
    if(closing){reset();setNotice("");return}
    onClose();
  }
  function nextSession(){
    if(history||saving)return;
    reset();
    setNotice("");
    setReceipt(null);
    reload(n=>n+1);
    requestAnimationFrame(()=>opening.current?.focus());
  }

  const mode=receipt?"Comprobante":history?"Historial":closing?"Cierre de caja":"Caja";
  return <div className={s.screen} ref={screen} role="region" aria-label="Caja">
    <div className={s.body}>
      <div className={s.top}>
        <button disabled={saving} aria-label="Volver" onClick={back}><ArrowLeft/></button><h1>{mode}</h1>
        {admin&&!history&&!receipt&&!closing&&<button onClick={()=>setHistory(true)}><History/>Historial</button>}
        {!receipt&&<button aria-label="Actualizar caja" disabled={saving} onClick={()=>reload(n=>n+1)}><RefreshCw/></button>}
      </div>
      <small>Pesos colombianos · Hora de Bogotá</small>
      {receipt?<>
        <Receipt session={receipt}/>
        {history?<button className={s.primary} onClick={back}>Volver al historial</button>:
          <div className={s.next}>
            <div><strong>{session?"Otra caja está abierta":"Caja cerrada"}</strong>
              <small>{session?"La nueva sesión ya está disponible.":"Puedes abrir una nueva caja con su propia base y sus ventas en cero."}</small>
              {pending&&<small>Hay {pending}. Los pedidos se mantienen activos.</small>}
            </div>
            <button className={s.primary} disabled={saving} onClick={nextSession}>
              {session?"Ver caja actual":offline?"Actualizar estado":"Abrir nueva caja"}<ArrowRight/>
            </button>
          </div>}
        {admin&&<Records client={client} session={receipt} open={setReceipt} revision={revision}/>}
      </>:history&&admin?<Records client={client} open={setReceipt} revision={revision}/>:<>
        {(offline||notice)&&<div role="alert"><CircleAlert/>{offline?"No se pudo sincronizar la caja. Actualiza para continuar.":notice}</div>}
        {!snapshot?!offline&&<p>Cargando caja…</p>:<>
          {session&&<>
            <div className={s.person}><strong>Caja {reference(session)} · {session.opened_by}</strong><small>Abierta · {format(session.opened_at)}</small></div>
            <Summary session={session}/>
          </>}
          {takeaways===null&&<small>No se pudo consultar cuántos pedidos para llevar siguen activos.</small>}
          {pending&&<div role="status"><CircleAlert/>Hay {pending}. {session?"Puedes cerrar la caja sin cancelar los pedidos. Se cobrarán en la próxima caja.":"Los pedidos siguen activos. Abre una caja para cobrarlos."}</div>}
          {session&&!closing?<button className={s.primary} disabled={offline} onClick={()=>{setClosing(true);setNotice("")}}>Cerrar caja</button>:
          <form className={s.entry} onSubmit={e=>{e.preventDefault();if(valid&&!offline)setReview(version(session))}}>
            {!session&&<><div className={s.title}><Wallet/><h2>Abrir caja</h2></div>
              <p>Cuenta el efectivo disponible. Esta apertura inicia un registro nuevo para todo el equipo, sin arrastrar los cobros del cierre anterior.</p></>}
            <label>{session?"Efectivo contado (COP)":"Base inicial (COP)"}
              <input ref={session?undefined:opening} type="text" inputMode="numeric" autoComplete="off" required maxLength={12} pattern="[0-9]{1,12}" value={amount} placeholder="0"
                onChange={e=>setAmount(e.target.value)}/>
            </label>
            {amount&&<small>{valid?cop(Number(amount)):"Escribe un valor entero sin puntos ni comas."}</small>}
            {session&&<>
              {valid&&<div className={s.result}><strong>{balance(difference)}</strong></div>}
              <label>Nota de cierre (opcional)<textarea maxLength={500} rows={3} value={note} onChange={e=>setNote(e.target.value)}/></label>
            </>}
            <button className={s.primary} disabled={!valid||saving||offline}>{session?"Revisar cierre":"Abrir caja"}</button>
          </form>}
          {session&&!closing&&<Records key={session.id} session={session} client={client} revision={revision} open={setReceipt}/>}
          {review!==null&&<Confirmation accept={commit} cancel={()=>setReview(null)} saving={saving}>
            <h2 id="confirm-title">{session?"¿Cerrar la caja?":"¿Abrir la caja?"}</h2>
            {session?<><p>Efectivo esperado: {cop(session.expected_cash)}</p>
              <p>Efectivo contado: {cop(Number(amount))}</p><strong>{balance(difference)}</strong>
              {pending&&<div role="status"><CircleAlert/>Hay {pending}. Los pedidos se conservan para la próxima caja y no se suman a este cierre.</div>}
              <small>El cierre es definitivo para todo el equipo.</small></>:
              <p>La caja compartida comenzará con {cop(Number(amount))} de base.</p>}
          </Confirmation>}
        </>}
      </>}
    </div>
  </div>;
}
