"use client";

import { useEffect, useMemo, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ArrowLeft, ArrowRight, ChevronRight, Clock3, RefreshCw, Search } from "lucide-react";
import type { Profile } from "./Auth";
import { duration, periods, total, type Shift } from "./staffHours";
import s from "./staff.module.css";

type Props = {
  client: SupabaseClient;
  profile: Profile;
  admin: boolean;
  onClose: () => void;
  onShiftEnded: () => void;
};
type Data = { people: Profile[]; shifts: Shift[] };
const columns = "id,user_id,started_at,ended_at,auto_closed,hourly_rate";
const labels = ["Hoy", "Esta semana", "Este mes"];
const money = new Intl.NumberFormat("es-CO", {style:"currency", currency:"COP", minimumFractionDigits:0, maximumFractionDigits:2});
const date = new Intl.DateTimeFormat("es-CO", {timeZone:"America/Bogota",day:"numeric",month:"short",year:"numeric"});
const time = new Intl.DateTimeFormat("es-CO", {timeZone:"America/Bogota",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
const when = (value:string) => date.format(Date.parse(value)) + " · " + time.format(Date.parse(value));
const plain = (text:string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();

async function readData(client:SupabaseClient, user:string|null, signal:AbortSignal): Promise<Data> {
  // El cursor por ID no depende del límite de filas configurado en PostgREST.
  async function read<T extends {id:string}>(table:"profiles"|"shifts", fields:string) {
    const all:T[] = [];
    const since = new Date(Math.min(...periods(Date.now()))).toISOString();
    for (;;) {
      let query = client.from(table).select(fields, {count:"exact"}).order("id").limit(500);
      if (user) query = query.eq(table==="profiles" ? "id" : "user_id", user);
      // Solo Mi perfil necesita todas las jornadas para el acumulado.
      if (table==="shifts" && !user) query = query.or("ended_at.is.null,ended_at.gt."+since);
      if (all.length) query = query.gt("id", all[all.length-1].id);
      const {data,error,count} = await query.abortSignal(signal);
      if (error || !data) throw error;
      all.push(...(data as unknown as T[]));
      if (!data.length || data.length === count) return all;
    }
  }
  const [people,shifts] = await Promise.all([
    read<Profile>("profiles","id,full_name,email,role,hourly_rate"),
    read<Shift>("shifts",columns)
  ]);
  return {people:people.map(p=>p.role==="admin" && p.email==="admin@willys.invalid" ? {...p,email:"admin@willys.com"} : p).sort((a,b)=>a.full_name.localeCompare(b.full_name,"es")),shifts};
}

function Metrics({shifts,now}:{shifts:Shift[];now:number}) {
  return <div className={s.metrics}>
    {periods(now).map((since,i)=>{
      const {ms,pay} = total(shifts,now,since);
      return <div key={i}><span>{labels[i]}</span><strong>{duration(ms)}</strong><small>{money.format(Math.round(pay))}</small></div>;
    })}
  </div>;
}

function Earnings({shifts,now}:{shifts:Shift[];now:number}) {
  const lifetime = total(shifts,now);
  return <section className={s.earnings} aria-label="Ganancias estimadas">
    <div className={s.balance}>
      <h2>Ganancias estimadas · COP</h2>
      <strong>{money.format(Math.round(lifetime.pay))}</strong>
      <span>Acumulado histórico · {duration(lifetime.ms)}</span>
    </div>
    {periods(now).map((since,i)=>{
      const {ms,pay}=total(shifts,now,since);
      return <div key={i} className={s.period}>
        <span>{labels[i]}<small>{duration(ms)}</small></span>
        <strong>{money.format(Math.round(pay))}</strong>
      </div>;
    })}
    <div className={s.notes}>
      {!shifts.length ? <p>No tienes turnos registrados.</p> :
        shifts.some(row=>Number(row.hourly_rate)===0) &&
        <p>Hay turnos con tarifa de $0. Sus horas cuentan, pero no suman dinero. Consulta con administración.</p>}
      <small>Incluye el turno en curso y usa la tarifa de cada turno. No descuenta pagos recibidos.</small>
    </div>
  </section>;
}

function History({client,id,now,revision}:{client:SupabaseClient;id:string;now:number;revision:number}) {
  const [page,setPage] = useState(0);
  const [rows,setRows] = useState<Shift[]>([]);
  const [count,setCount] = useState(0);
  const [failed,setFailed] = useState(false);
  const limit = 10;
  useEffect(()=>{
    const controller = new AbortController();
    async function read(){
      const {data,error,count} = await client.from("shifts").select(columns,{count:"exact"})
        .eq("user_id",id).order("started_at",{ascending:false}).order("id",{ascending:false})
        .range(page*limit,page*limit+limit-1).abortSignal(controller.signal);
      if(controller.signal.aborted) return;
      setFailed(!!error);
      setRows(data ?? []);
      setCount(count ?? 0);
    }
    void read();
    return ()=>controller.abort();
  },[client,id,page,revision]);
  function move(delta:number) {
    setRows([]);
    setPage(page+delta);
  }
  return <section className={s.history}>
    <h3>Historial de turnos</h3>
    {failed ? <p role="alert">No se pudo cargar el historial. Pulsa actualizar.</p> :
      !rows.length && <p>{count ? "Cargando…" : "Sin turnos registrados."}</p>}
    {rows.map(shift=>{
      const {ms,pay} = total([shift],now);
      const end = shift.ended_at;
      const start = Date.parse(shift.started_at);
      const overnight = end && date.format(start)!==date.format(Date.parse(end));
      return <div className={s.entry} key={shift.id}>
        <div><strong>{date.format(start)}</strong>
          <small>{time.format(start)} → {end ? overnight ? when(end) : time.format(Date.parse(end)) : "En curso"}</small>
          {shift.auto_closed && <small>Cierre por inactividad</small>}
        </div>
        <div>{duration(ms)}<small>{money.format(shift.hourly_rate)}/h · {money.format(Math.round(pay))}</small></div>
      </div>;
    })}
    {count>limit && <div className={s.actions}>
      <button aria-label="Página anterior" disabled={!page} onClick={()=>move(-1)}><ArrowLeft/></button>
      {page+1} / {Math.ceil(count/limit)}
      <button aria-label="Página siguiente" disabled={(page+1)*limit>=count} onClick={()=>move(1)}><ArrowRight/></button>
    </div>}
  </section>;
}

function Rate({person,client,refresh}:{person:Profile;client:SupabaseClient;refresh:()=>void}) {
  const [value,setValue] = useState(String(person.hourly_rate));
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState("");
  useEffect(()=>setValue(String(person.hourly_rate)),[person.hourly_rate]);
  async function save(){
    setBusy(true);
    const {error} = await client.rpc("set_hourly_rate",{p_user_id:person.id,p_rate:Number(value)});
    setBusy(false);
    setMessage(error ? "No se pudo guardar la tarifa." : "Tarifa guardada.");
    if(!error) refresh();
  }
  return <form className={s.rate} onSubmit={e=>{e.preventDefault();void save();}}>
    <strong>Tarifa por hora (COP)</strong>
    <div className={s.actions}>
      <input aria-label="Tarifa por hora en pesos colombianos" value={value} type="number" required min="0" max="999999999.99"
        step="0.01" inputMode="decimal" disabled={busy} onChange={e=>{setValue(e.target.value);setMessage("");}}/>
      <button className={s.dark} disabled={busy || Number(value)===Number(person.hourly_rate)}>{busy?"Guardando…":"Guardar"}</button>
    </div>
    <small>Se aplica desde el próximo turno. No modifica los anteriores ni el actual.</small>
    <span role="status">{message}</span>
  </form>;
}

export default function Staff({client,profile,admin,onClose,onShiftEnded}:Props) {
  const team = admin && profile.role==="admin";
  const owner = team ? null : profile.id;
  const [selected,setSelected] = useState<string|null>(null);
  const [now,setNow] = useState(Date.now);
  const [revision,setRevision] = useState(0);
  const [query,setQuery] = useState("");
  const [error,setError] = useState("");
  const [data,setData] = useState<Data|null>(null);
  const [confirming,setConfirming] = useState(false);
  const [ending,setEnding] = useState(false);
  const refresh = ()=>setRevision(n=>n+1);

  useEffect(()=>{
    const timer = window.setInterval(()=>{setNow(Date.now());refresh();},60_000);
    return ()=>window.clearInterval(timer);
  },[]);
  useEffect(()=>{
    const controller = new AbortController();
    setError("");
    readData(client,owner,controller.signal).then(result=>{
      if(!controller.signal.aborted){setData(result);setNow(Date.now());}
    }).catch(()=>{
      if(!controller.signal.aborted) setError("No se pudo actualizar la información. Inténtalo de nuevo.");
    });
    return ()=>controller.abort();
  },[client,owner,revision]);

  const grouped = useMemo(()=>{
    const map = new Map<string,Shift[]>();
    for (const shift of data?.shifts ?? []) {
      const rows = map.get(shift.user_id) ?? [];
      rows.push(shift);
      map.set(shift.user_id,rows);
    }
    return map;
  },[data]);
  const person = data?.people.find(p=>p.id===(team?selected:owner));
  const shifts = person ? grouped.get(person.id) ?? [] : data?.shifts ?? [];
  const current = shifts.find(shift=>!shift.ended_at);
  useEffect(()=>{
    if(team || !current) return;
    const tick = window.setInterval(()=>setNow(Date.now()),1000);
    return ()=>window.clearInterval(tick);
  },[team,current]);
  const filtered = data?.people.filter(p=>plain(p.full_name+" "+p.email).includes(plain(query.trim()))) ?? [];
  async function end(){
    setEnding(true);
    const {error} = await client.rpc("end_shift");
    if(!error) return onShiftEnded();
    setEnding(false);
    setError("No se pudo confirmar la salida. Actualiza antes de volver a intentarlo.");
  }
  return <div className={s.screen} role="region" aria-label={team?"Equipo":"Mi perfil"}>
    <div className={s.body}>
      <div className={s.top}>
        <button onClick={onClose} disabled={ending}><ArrowLeft/> Volver al mapa</button>
        <button aria-label="Actualizar" onClick={refresh} disabled={ending}><RefreshCw/></button>
      </div>
      {error && <p role="alert">{error}</p>}
      {!data && !error && <p role="status">Cargando turnos…</p>}
      {data && <>
        {team && person && <button onClick={()=>setSelected(null)}><ArrowLeft/> Equipo</button>}
        <h1>{person ? person.full_name : team ? "Equipo" : "Mi perfil"}</h1>
        {person && <p>{person.email}</p>}
        {!person && team && <p>{data.people.length} perfiles · {data.shifts.filter(x=>!x.ended_at).length} en turno</p>}
        {team ? <Metrics shifts={shifts} now={now}/> : <Earnings shifts={shifts} now={now}/>}
        <small>{team && "Horas y pago estimado en COP · "}Semana desde el lunes · Hora de Bogotá</small>
        {person ? <>
          <section className={s.shift}>
            <div><Clock3/><strong>{current ? "En turno" : "Sin turno activo"}</strong></div>
            {!team && current && <div className={s.live}>Ganado en este turno <strong>{money.format(Math.round(total([current],now).pay))}</strong></div>}
            {current && <small>Entrada: {when(current.started_at)} · {duration(total([current],now).ms)}</small>}
            <small>{money.format(current?.hourly_rate ?? person.hourly_rate)} por hora{current?" en este turno":""}</small>
            {!team && current && (confirming ?
              <div className={s.confirm}>
                <strong>¿Registrar tu salida ahora?</strong>
                <div className={s.actions}>
                  <button disabled={ending} onClick={()=>setConfirming(false)}>Cancelar</button>
                  <button className={s.dark} disabled={ending} onClick={end}>{ending?"Registrando…":"Confirmar salida"}</button>
                </div>
              </div> :
              <button className={s.dark} onClick={()=>setConfirming(true)}>Registrar salida</button>)}
          </section>
          {team && <Rate key={person.id} person={person} client={client} refresh={refresh}/>}
          <History key={"history"+person.id} client={client} id={person.id} now={now} revision={revision}/>
        </> : team && <>
          <label className={s.search}><Search/><input type="search" placeholder="Buscar por nombre o correo" aria-label="Buscar por nombre o correo" value={query} onChange={e=>setQuery(e.target.value)}/></label>
          {!filtered.length && <p>Sin coincidencias.</p>}
          {filtered.map(p=>{
            const rows = grouped.get(p.id) ?? [];
            return <button key={p.id} className={s.employee} onClick={e=>{e.currentTarget.closest("."+s.screen)?.scrollTo(0,0);setSelected(p.id);setError("");}}>
              <span><strong>{p.full_name}</strong><small>{p.email}</small>
                <small>{rows.some(x=>!x.ended_at)?"En turno · ":""}{money.format(p.hourly_rate)}/h</small></span>
              <span className={s.hours}>{periods(now).map((since,i)=><span key={i}><small>{labels[i]}</small>{duration(total(rows,now,since).ms)}</span>)}</span>
              <ChevronRight/>
            </button>;
          })}
        </>}
      </>}
    </div>
  </div>;
}
