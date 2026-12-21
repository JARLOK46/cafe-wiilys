import {useCallback,useEffect,useRef,useState} from "react";
import type {SupabaseClient} from "@supabase/supabase-js";

export const strengthOptions={light:"Claro",medium:"Medio",dark:"Oscuro"};
export type Strength = keyof typeof strengthOptions;
type Strengths=Record<string,Partial<Record<Strength,number>>>;
type Stay={table_id:number;started_at:string;ended_at:string};
type Route={table_stays?:Stay[];current_table_since?:string|null};
export type Move={from:number;to:number;fromVersion:number;toVersion:number};
export type Order = {
  route?:Route;
  strengths?:Strengths;
  deliveredStrengths?:Strengths;
  barSeats?:number[];
  seatVersions?:Record<number,number>;
  people:number;
  items:Record<string,number>;
  deliveredItems?:Record<string,number>;
  version?:number;
  total?:number;
  unitPrices?:Record<string,number>;
  employeeName?:string;
  orderedAt?:number;
  openedAt?:number;
  waitingSince?:number;
  deliveredAt?:number;
};

export function hasItems(order?:Order) {
  return !!order && Object.values(order.items).some(quantity=>quantity>0);
}

export function serviceFor(order:Order){
  return {
    name:order.employeeName??"",
    openedAt:order.openedAt!,
    deliveredAt:order.deliveredAt??null,
    waitingSince:order.deliveredAt?null:order.waitingSince??null,
    delivered:!!order.deliveredAt
  };
}

type Row = Route & {
  strengths?:Strengths; delivered_strengths?:Strengths;
  bar_seats?:number[];
  table_id:number; version:number; guests:number; items:Record<string,number>;
  delivered_items:Record<string,number>; opened_at:string|null; ordered_at:string|null;
  ordered_by:string|null; delivered_at:string|null; total:number; unit_prices:Record<string,number>;
};
type Book = {orders:Record<number,Order>; versions:Record<number,number>};
type Visit = Route & {table_id:number; guests:number;opened_at:string;closed_at:string;bar_seats?:number[]};

export function duration(ms:number){
  const seconds=Math.max(0,Math.floor(ms/1000));
  return [Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60]
    .map(v=>String(v).padStart(2,"0")).join(":");
}

export function occupiedTime(visits:Visit[],orders:Record<number,Order>,now:number){
  const totals:Record<number,number>={};
  const closed=new Set<string>();
  function add(id:number,start:number,end:number,route?:Route,seats?:number[]){
    for(const stay of route?.table_stays??[]){
      const elapsed=Date.parse(stay.ended_at)-Date.parse(stay.started_at);
      if(elapsed>0)totals[stay.table_id]=(totals[stay.table_id]??0)+elapsed;
    }
    const since=route?.current_table_since?Date.parse(route.current_table_since):start;
    for(const seat of seats?.length?seats:[id])
      totals[seat]=(totals[seat]??0)+Math.max(0,end-since);
  }
  for(const v of visits){
    const start=Date.parse(v.opened_at),end=Date.parse(v.closed_at);
    if(!(end>start))continue;
    add(v.table_id,start,end,v,v.bar_seats);
    for(const stay of v.table_stays??[])closed.add(stay.table_id+":"+start);
    closed.add(v.table_id+":"+start);
  }
  for(const [id,order] of Object.entries(orders)){
    if(!order.openedAt||closed.has(id+":"+order.openedAt))continue;
    add(+id,order.openedAt,now,order.route,order.barSeats);
  }
  return totals;
}

function merge(book:Book,rows:Row[]){
  const orders={...book.orders}, versions={...book.versions};
  for(const r of rows){
    const id=r.table_id;
    if(r.version<=(versions[id]??-1))continue;
    versions[id]=r.version;
    if(!r.opened_at){delete orders[id];continue}
    const time=r.ordered_at?Date.parse(r.ordered_at):undefined;
    orders[id]={strengths:r.strengths,deliveredStrengths:r.delivered_strengths,
      route:{table_stays:r.table_stays,current_table_since:r.current_table_since},
      barSeats:r.bar_seats,people:r.guests,items:r.items,deliveredItems:r.delivered_items,openedAt:Date.parse(r.opened_at),
      version:r.version,total:r.total,unitPrices:r.unit_prices,employeeName:r.ordered_by??undefined,orderedAt:time,
      waitingSince:time,deliveredAt:r.delivered_at?Date.parse(r.delivered_at):undefined};
  }
  return {orders,versions};
}

export function useOrders(client:SupabaseClient,refreshCatalog:()=>void){
  const [book,update]=useState<Book>({orders:{},versions:{}});
  const [visits,setVisits]=useState<Visit[]>([]);
  const [ready,setReady]=useState(false);
  const [online,status]=useState(false);
  const [heatError,setHeatError]=useState(false);
  const generation=useRef(0);
  const load=useCallback(async()=>{
    const current=++generation.current;
    const result=await client.from("table_orders").select("*").returns<Row[]>();
    if(current!==generation.current)return;
    if(!result.data?.length){setReady(false);return}
    update(prev=>merge(prev,result.data));setReady(true);
  },[client]);
  const heatGeneration=useRef(0);
  const loadHeat=useCallback(async()=>{
    const current=++heatGeneration.current;
    const all:Visit[]=[];
    while(current===heatGeneration.current){
      const result=await client.from("visits").select("table_id,guests,opened_at,closed_at,bar_seats,table_stays,current_table_since").order("closed_at").order("id")
        .range(all.length,all.length+499).returns<Visit[]>();
      if(current!==heatGeneration.current)return;
      if(!result.data){setHeatError(true);return}
      all.push(...result.data);
      if(result.data.length<500){setVisits(all);setHeatError(false);break}
    }
  },[client]);
  useEffect(()=>{
    let disposed=false;
    const refresh=()=>{void load();void loadHeat();refreshCatalog()};
    const channel=client.channel("cafe-shared-orders")
      .on("postgres_changes",{event:"*",schema:"public",table:"table_orders"},()=>void load())
      .on("postgres_changes",{event:"*",schema:"public",table:"visits"},()=>void loadHeat())
      .on("postgres_changes",{event:"*",schema:"public",table:"products"},refreshCatalog)
      .subscribe(state=>{
        if(disposed)return;
        status(state==="SUBSCRIBED");
        if(state==="SUBSCRIBED")refresh();
      });
    refresh();
    window.addEventListener("online",refresh);
    window.addEventListener("focus",refresh);
    return ()=>{
      disposed=true;generation.current++;heatGeneration.current++;
      window.removeEventListener("online",refresh);window.removeEventListener("focus",refresh);
      void client.removeChannel(channel);
    };
  },[client,load,loadHeat,refreshCatalog]);
  useEffect(()=>{
    const timer=setInterval(()=>{if(!document.hidden){void load();void loadHeat();refreshCatalog()}},online?45000:7000);
    return ()=>clearInterval(timer);
  },[online,load,loadHeat,refreshCatalog]);
  async function commit(table:number,version:number,action:"deliver"|"save",draft:Order,expectedTotal:number){
    const {data,error}=await client.rpc(action==="save"?"save_strength_order":"update_order",{
      p_table_id:table,p_version:version,
      ...(action==="save"?{p_guests:draft.people,p_items:draft.items,p_expected_total:expectedTotal,
        p_strengths:draft.strengths??{},p_seat_versions:draft.seatVersions}:{p_action:action})
    });
    if(error||!data){
      void load();
      if(error?.code==="P0001"){
        refreshCatalog();
        throw Error(error.message);
      }
      throw Error(error?.code==="40001"?"La mesa cambió en otro dispositivo.":"No se pudo guardar. Verifica la conexión y el turno.");
    }
    const row:Row=Array.isArray(data)?data[0]:data;
    update(prev=>merge(prev,[row]));
    if(table>=12)await load();
  }
  async function cancel(table:number,version:number,reason:string){
    const {data,error}=await client.rpc("cancel_order",{
      p_table_id:table,p_version:version,p_reason:reason.trim()
    });
    const row:Row=Array.isArray(data)?data[0]:data;
    if(error||!row||row.table_id!==table||row.opened_at!==null||row.version<=version){
      void load();
      if(error?.code==="P0001")throw Error(error.message);
      if(error?.code==="42501")throw Error("Tu turno o tus permisos no permiten cancelar este pedido.");
      if(error?.code==="40001")throw Error("La mesa cambió. Revisa el pedido antes de cancelar.");
      throw Error("No se pudo verificar la cancelación. Revisa el pedido.");
    }
    update(prev=>merge(prev,[row]));
    if(table>=12)await load();
  }
  async function pay(table:number,version:number,session:string,method:"cash"|"transfer",total:number){
    const {data,error}=await client.rpc("pay_order",{
      p_table_id:table,p_version:version,p_session_id:session,p_method:method,p_expected_total:total
    });
    const row:Row=Array.isArray(data)?data[0]:data;
    if(error||!row||row.table_id!==table||row.opened_at!==null||row.version<=version){
      void load();
      if(error?.code==="P0001")throw Error(error.message);
      if(error?.code==="42501")throw Error("Revisa tu turno y tus permisos para cobrar.");
      if(error?.code==="40001")throw Error("La mesa cambió en otro dispositivo. Revisa la cuenta.");
      throw Error("No se pudo verificar el cobro. Revisa la caja antes de reintentar.");
    }
    update(prev=>merge(prev,[row]));
    if(table>=12)await load();
    void loadHeat();
  }
  async function move({from,to,fromVersion,toVersion}:Move):Promise<Move>{
    const {data,error}=await client.rpc("move_order",{
      p_from_table:from,p_to_table:to,p_from_version:fromVersion,p_to_version:toVersion
    });
    const rows:Row[]=Array.isArray(data)?data:[];
    const source=rows.find(r=>r.table_id===from),target=rows.find(r=>r.table_id===to);
    if(error||rows.length!==2||source?.opened_at!==null||!target?.opened_at||
      !(source.version>fromVersion&&target.version>toVersion)){
      void load();
      if(error?.code==="40001")throw Error("Una mesa cambió. Revisa el plano antes de mover el pedido.");
      if(error?.code==="42501")throw Error("Revisa tu turno y tus permisos para mover pedidos.");
      if(error?.code==="P0001")throw Error(error.message);
      throw Error("No se pudo confirmar el traslado. Verifica las mesas antes de reintentar.");
    }
    update(prev=>merge(prev,rows));
    return {from:to,to:from,fromVersion:target.version,toVersion:source.version};
  }
  return {book,visits,ready,online,heatError,load,commit,pay,cancel,move};
}

export function useCashSession(client:SupabaseClient,enabled:boolean){
  const [session,setSession]=useState<string|null>();
  const [failed,setFailed]=useState(false);
  const generation=useRef(0);
  const refresh=useCallback(async()=>{
    const token=++generation.current;
    const result=await client.from("cash_sessions").select("id").is("closed_at",null).maybeSingle<{id:string}>();
    if(token!==generation.current)return;
    setFailed(!!result.error);
    setSession(result.error?undefined:result.data?.id??null);
  },[client]);
  useEffect(()=>{
    if(!enabled){setSession(undefined);setFailed(false);return}
    void refresh();
    const channel=client.channel("order-cash-status")
      .on("postgres_changes",{event:"*",schema:"public",table:"cash_sessions"},()=>void refresh())
      .subscribe();
    const timer=setInterval(()=>{if(!document.hidden)void refresh()},10000);
    window.addEventListener("focus",refresh);
    return ()=>{
      generation.current++;
      clearInterval(timer);
      window.removeEventListener("focus",refresh);
      void client.removeChannel(channel);
    };
  },[enabled,client,refresh]);
  return {session,failed,refresh};
}
