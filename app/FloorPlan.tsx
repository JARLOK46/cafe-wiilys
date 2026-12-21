"use client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

// Numeración operativa provisional; coordenadas relativas al recorrido, no a escala.
const positions = [
  [126, 363], [101, 227], [223, 226],
  [279, 352], [352, 223], [313, 103],
  [493, 103], [642, 103], [787, 103],
  [803, 356], [555, 488], [715,316], [715,356], [715,396]
];
const locationHint = ["junto al borde del árbol","junto al mural","junto a las jardineras","centro","cerca del acceso","izquierda del acceso","derecha del acceso","frente al quiosco","extremo derecho","junto a los taburetes","detrás del Willys","hacia la calle","central","hacia el parque"];
export const tables: {id:number;zone:string;seats:number}[] = positions.map((_,i)=>({
  id:i+1, zone:i<5?"Patio":i<9?"Calle":i===10?"Parque":"Barra",
  seats:i>=11?1:i===0||i===2?3:4,
}));
type Service = {openedAt:number; deliveredAt:number|null; name:string; waitingSince:number|null; delivered:boolean};
type Props = {
  selected:number|null; onSelect:(id:number)=>void;
  occupied:number[]; heat:Record<number,number>|null;
  focus?:boolean; drawerWidth?:number;
  service?:Record<number,Service>;
  heatLabels?: Record<number,string>;
  barSelection?:number[];
  barGroups?:number[][];
  moveDisabled?:boolean;
  moveBlocked?:number[];
  onMoveStart?:(source:number)=>void;
  onMove?:(source:number,destination:number)=>void;
};
type Drag={source:number;destination:number|null;cursor:{x:number;y:number}|null};
type Press={pointer:number;x:number;y:number;timer:number;held:boolean};
function serviceTime(info:Service, now:number) {
  const waiting = !info.delivered && info.waitingSince!=null;
  const start = waiting ? info.waitingSince! : info.openedAt;
  const seconds = Math.max(0, Math.floor((now-start)/1000));
  const parts = waiting
    ? [Math.floor(seconds/60), seconds%60]
    : [Math.floor(seconds/3600), Math.floor(seconds/60)%60, seconds%60];
  return {waiting,value:parts.map(value=>String(value).padStart(2,"0")).join(":")};
}

// Mismo recorrido girado en vertical. Separamos los ejes del patio para
// que las dos líneas de servicio pertenezcan visualmente a una sola mesa.
const portraitPositions = [
  [204,116], [348,83], [348,241], [204,308], [348,400],
  [487,277], [487,467], [487,637], [487,807], [228,807], [77,557],
  [268,709], [228,709], [188,709]
];

function SymbolMark({kind,size}:{kind:"clock"|"check"|"seat";size:number}){
  return <g transform={`scale(${size/24})`} stroke="currentColor" fill="none" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.3">
    {kind==="clock" && <><circle r="10"/><path d="M0 -6V0L4 2"/></>}
    {kind==="check" && <path d="M-8 0L-2 6L9 -6" strokeWidth="3"/>}
    {kind==="seat" && <path d="M-7 0V-7Q-7 -10 -4 -10H4Q7 -10 7 -7V0M-9 0H9V5H-9ZM-7 5V10M7 5V10"/>}
  </g>;
}

function Ticket({name,timer,half,span,font}:{
  name:string; timer:ReturnType<typeof serviceTime>; half:number; span:number; font:number;
}){
  const short = name==="Sin registro" ? "Sin autor" : name.trim().split(" ")[0];
  const height = font*1.26;
  const length = 1.15+timer.value.length*.53;
  const size = Math.min(font,(span-14)/length);
  const width = size*length+10;
  return <g aria-hidden="true" pointerEvents="none">
    {short && <foreignObject x={6-span/2} y={-half+2} width={span-12} height={height}>
      <div style={{color:"#383838",textAlign:"center",fontWeight:600,fontSize:font,lineHeight:height+"px",
        whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{short}</div>
    </foreignObject>}
    <g transform={`translate(0 ${half-height/2-2})`}>
      <rect x={-width/2} y={-height/2} width={width} height={height} rx={height/2} fill="#fff"/>
      <g transform={`translate(${-size*length/2+size*.5} 0)`} color="#303030">
        <SymbolMark kind={timer.waiting?"clock":"seat"} size={size}/>
        <text x={size*.65} y={size*.35} fill="#191919" textAnchor="start"
          textLength={size*timer.value.length*.53} lengthAdjust="spacingAndGlyphs"
          style={{fontSize:size,fontWeight:650,fontVariantNumeric:"tabular-nums"}}>{timer.value}</text>
      </g>
    </g>
  </g>;
}
function intensity(value: number) {
  const level = Math.round(250 - Math.min(1, Math.max(0, value)) * 211);
  return `rgb(${level},${level},${level})`;
}

function Landmarks({portrait}: {portrait:boolean}) {
  if(portrait) return <g aria-hidden="true" fill="#666" fontSize="16" fontWeight="500" letterSpacing="1">
    <path d="M560 0V900M12 0V900" stroke="#d8d8d8" strokeWidth="2"/>
    <circle cx="18" cy="83" r="109" fill="#ededed" stroke="#d2d2d2" strokeWidth="2"/>
    <text x="60" y="91">ÁRBOL</text>
    <rect x="425" y="5" width="18" height="181" rx="6" fill="#e1e1e1"/>
    <text x="497" y="100" fontSize="15">JARDINERAS</text>
    <text x="497" y="180">CALLE</text>
    <text x="73" y="437">PARQUE</text>
    <text x="477" y="377">ACCESO</text>
    <rect x="153" y="490" width="203" height="200" rx="12" fill="#eee" stroke="#d5d5d5" strokeWidth="2"/>
    <path d="M285 492H164Q155 492 155 500V679Q155 688 164 688H337" fill="none" stroke="#bbb" strokeWidth="7" strokeLinecap="round"/>
    <text x="255" y="576" fontSize="20">CAFÉ WILLYS</text>
    <text x="228" y="670">BARRA</text>
  </g>;
  return (
    <g aria-hidden="true" fill="#777" fontSize="13" fontWeight="500" letterSpacing="1.5">
      <path d="M0 33H900M0 550H900" stroke="#dedede"/>
      <rect x="-12" y="130" width="255" height="28" rx="6" fill="#ebebeb"/>
      <rect x="-12" y="165" width="41" height="145" rx="5" fill="#ececec"/>
      <circle cx="83" cy="548" r="112" fill="#efefef" stroke="#d8d8d8" strokeWidth="2"/>
      <path d="M402 83V109M394 101L402 109 410 101" fill="none" stroke="#939393" strokeWidth="2" strokeLinecap="round"/>
      <rect x="419" y="230" width="272" height="194" rx="10" fill="#efefef" stroke="#dadada" strokeWidth="2"/>
      <path d="M421 290V414Q421 422 429 422H681Q689 422 689 414V251" fill="none" stroke="#c6c6c6" strokeWidth="7" strokeLinecap="round"/>
          <text x="450" y="22">CALLE</text>
          <text x="553" y="571">PARQUE</text>
          <text x="120" y="149" fontSize="12">JARDINERAS</text>
          <text x="83" y="524">ÁRBOL</text>
          <text x="402" y="133" fontSize="12">ACCESO</text>
          <text x="549" y="332" fontSize="16" fill="#666">CAFÉ WILLYS</text>
          <text transform="translate(664 353) rotate(90)" fontSize="12">BARRA</text>
    </g>
  );
}

export default function FloorPlan({selected, onSelect, occupied, heat, focus=false, drawerWidth=0, service, heatLabels,barSelection=[],barGroups=[],
  moveDisabled,moveBlocked=[],onMoveStart,onMove}: Props) {
  const viewport = useRef<SVGSVGElement>(null);
  const [now,setNow] = useState(Date.now);
  const timing = !heat && !!service && Object.keys(service).length>0;
  useEffect(()=>{
    if(!timing) return;
    const tick = ()=>setNow(Date.now());
    tick();
    const timer = window.setInterval(tick,1000);
    document.addEventListener("visibilitychange",tick);
    return ()=>{
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange",tick);
    };
  },[timing]);
  const [{width, height}, setSize] = useState({width:0, height:0});
  useLayoutEffect(() => {
    const element = viewport.current!;
    const measure = () => setSize({width:element.clientWidth, height:element.clientHeight});
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Las barras flotantes dejan 60 px arriba y 48 abajo. El cajón no cambia la orientación.
  const space = Math.max(1, height - 108);
  const portrait = width < space;
  const fit = portrait ? Math.min(width/580,space/855) : Math.min(width/900,space/580);
  const stretch = portrait && fit>0 ? Math.min(space/(900*fit),1.35) : 1;
  const points = portrait ? portraitPositions : positions;
  const target = focus && selected ? points[selected - 1] : null;
  const left = target ? Math.min(drawerWidth, width) : 0;
  const [tx,ty] = target ?? (portrait ? [290,450] : [450,290]);
  const span = portrait ? 124 : 108;
  const half = portrait ? 74*stretch : 56;
  const scale = target ? Math.min(fit*2.25, (width-left)/(span+10), space/(2*half+10)) : fit;
  const dx = (width+left)/2 - scale*tx;
  const dy = 60 + space/2 - scale*ty*stretch;
  const font = portrait ? Math.min(19,Math.max(13,12.5/scale)) : Math.min(14.5,Math.max(10,14/scale));
  const tableW = portrait ? 78 : 68;
  const tableH = Math.min(tableW,(half-font*1.26-6)*2-21);
  const press=useRef<Press|null>(null);
  const skipClick=useRef(false);
  const [drag,setDrag]=useState<Drag|null>(null);
  const enabled=!!onMoveStart&&!!onMove&&!moveDisabled&&!focus&&!heat;
  const available=(id:number)=>enabled&&id>=1&&id<=11&&!moveBlocked.includes(id);
  const busyAt=(id:number)=>occupied.includes(id)||!!service?.[id];
  const destinations=tables.filter(t=>available(t.id)&&!busyAt(t.id)).map(t=>t.id);
  const keyboard=drag?.cursor===null;
  const reset=useCallback(()=>{
    if(press.current){
      window.clearTimeout(press.current.timer);
      press.current=null;
      // A captured pointer can still generate a click on the source after a cancelled drag.
      skipClick.current=true;
    }
    setDrag(null);
  },[]);
  const movable=tables.filter(t=>available(t.id)&&busyAt(t.id)).map(t=>t.id).join(",");
  useLayoutEffect(()=>{
    const escape=(event:KeyboardEvent)=>{if(event.key==="Escape")reset()};
    const extraPointer=(event:PointerEvent)=>{if(!event.isPrimary)reset()};
    window.addEventListener("keydown",escape);
    window.addEventListener("pointerdown",extraPointer,true);
    window.addEventListener("blur",reset);
    window.addEventListener("resize",reset);
    window.visualViewport?.addEventListener("resize",reset);
    document.addEventListener("visibilitychange",reset);
    return ()=>{
      reset();
      window.removeEventListener("keydown",escape);
      window.removeEventListener("pointerdown",extraPointer,true);
      window.removeEventListener("blur",reset);
      window.removeEventListener("resize",reset);
      window.visualViewport?.removeEventListener("resize",reset);
      document.removeEventListener("visibilitychange",reset);
    };
  },[reset,movable,width,height]);

  // Hit-test the rendered table, not the pointer capture owner or the closest centroid.
  function hit(x:number,y:number){
    const node=document.elementFromPoint(x,y)?.closest("[data-table]");
    const id=Number(node?.getAttribute("data-table"));
    return node&&viewport.current?.contains(node)&&destinations.includes(id)?id:null;
  }
  function keyboardTarget(id:number){
    viewport.current?.querySelector<SVGGElement>('[data-table="'+id+'"]')?.focus();
  }
  const instruction=keyboard?"Tab: elegir mesa · Enter: mover · Esc: salir":
    !destinations.length?"No hay mesas libres":drag?.destination?"Suelta para trasladar el pedido":"Arrastra el pedido a una mesa libre";
  return (
    <>
    <svg ref={viewport} width="100%" height="100%" className={drag?"willys-moving":undefined}
      style={{display:"block", background:"#fafafa", overflow:"hidden",
      // Chrome can start a pan on the SVG even when the inner g has touch-action:none.
      touchAction:movable?"none":undefined}}
      role="group" aria-label="Plano de Café Willys. Selecciona una mesa."
      onPointerDownCapture={e=>{if(e.isPrimary)skipClick.current=false}}
      onPointerCancel={e=>{if(press.current?.pointer===e.pointerId)reset()}}
      onLostPointerCapture={e=>{if(press.current?.pointer===e.pointerId)reset()}}
      onPointerMove={e=>{
        const pending=press.current;
        if(!pending||pending.pointer!==e.pointerId)return;
        const {clientX:x,clientY:y}=e;
        if(!pending.held){
          if(Math.hypot(x-pending.x,y-pending.y)>10)reset();
          return;
        }
        const destination=hit(x,y);
        setDrag(prev=>prev&&{...prev,destination,cursor:{x,y}});
      }}
      onPointerUp={e=>{
        const pending=press.current;
        if(!pending||pending.pointer!==e.pointerId)return;
        if(!pending.held){
          window.clearTimeout(pending.timer);
          press.current=null;
          skipClick.current=Math.hypot(e.clientX-pending.x,e.clientY-pending.y)>10;
          return;
        }
        const destination=hit(e.clientX,e.clientY);
        reset();
        if(drag&&destination&&destination===drag.destination)onMove?.(drag.source,destination);
      }}
      textAnchor="middle" fontFamily="inherit">
      <style>{`
        .willys-camera { transform-origin:0 0; transition:transform .48s cubic-bezier(.22,.8,.23,1) }
        @media (prefers-reduced-motion: reduce) { .willys-camera { transition:none } }
        .willys-seat { cursor:pointer; outline:none; touch-action:manipulation }
        .willys-seat[data-movable] { touch-action:none; user-select:none; -webkit-user-select:none; -webkit-touch-callout:none; cursor:grab }
        .willys-seat[data-dragging] { cursor:grabbing }
        .willys-moving ~ header { visibility:hidden }
        .willys-seat:hover .table-outline { stroke:#202020; stroke-width:3 }
        .willys-seat:focus-visible .focus-ring { stroke:#171717; stroke-width:3; stroke-dasharray:4 4 }
      `}</style>
      {scale>0 && <g className="willys-camera" style={{transform:`translate(${dx}px,${dy}px) scale(${scale})`}}>
      <g transform={`scale(1 ${stretch})`}><Landmarks portrait={portrait}/></g>
      {tables.map(({id,zone,seats}, i) => {
        const [x,y] = points[i];
        const stool = seats===1;
        const active = selected===id || (stool && barSelection.includes(id));
        const linked = stool && !heat && (barGroups.some(group=>group.length>1&&group.includes(id))||
          (barSelection.length>1 && barSelection.includes(id)));
        const radius = portrait ? 10 : 11;
        const info = heat ? undefined : service?.[id];
        const busy = occupied.includes(id) || !!info;
        const canMove=available(id)&&busy;
        const receiving=!!drag&&destinations.includes(id);
        const hovered=drag?.destination===id;
        const value = heat?.[id] ?? 0;
        const metric = value>0 ? heatLabels?.[id] : null;
        const timer = info ? serviceTime(info,now) : null;
        const state = !busy ? "libre" : info?.delivered ? "entregada" : "en espera";
        const fill = heat ? intensity(value) : !busy ? "#fff" : info?.delivered ? "#626262" : "#232323";
        const status = heat ? `${Math.round(value*100)}% de intensidad` : state;
        const grouped = !!info || !!metric;
        const details = timer ? `${info?.name?", "+info.name:""}, ${timer.waiting?"en espera":"permanencia"} ${timer.value}` : metric?", "+metric:"";
        return (
          <g key={id} role="button" tabIndex={(target&&!active)||(keyboard&&!receiving)?-1:0} aria-pressed={active}
            data-table={id} data-movable={canMove?"":undefined} data-dragging={drag?"":undefined}
            aria-keyshortcuts={canMove?"M":undefined}
            aria-label={`${stool?"Taburete":"Mesa"}, ${zone}, ${locationHint[i]}, ${stool?"1 puesto":seats+" puestos"}, ${status}${linked?", cuenta compartida":""}${details}${canMove?", M para mover el pedido":""}`}
            className="willys-seat" transform={`translate(${x} ${y*stretch})`}
            opacity={drag&&!receiving&&id!==drag.source?0.35:1}
            onContextMenu={e=>{if(canMove||drag)e.preventDefault()}}
            onPointerDown={e=>{
              if(!e.isPrimary||e.button!==0||drag||!canMove||press.current)return;
              e.currentTarget.setPointerCapture(e.pointerId);
              const {pointerId:pointer,clientX:x,clientY:y}=e;
              const timer=window.setTimeout(()=>{
                if(!press.current)return;
                press.current.held=true;
                skipClick.current=true;
                onMoveStart?.(id);
                setDrag({source:id,destination:null,cursor:{x,y}});
              },400);
              press.current={pointer,x,y,timer,held:false};
            }}
            onClick={e=>{
              if(keyboard){
                reset();
                if(receiving)onMove?.(drag.source,id);
              }else if(!drag&&(!skipClick.current||!e.detail))onSelect(id);
            }}
            onKeyDown={event=>{
              if(keyboard){
                if(event.key==="Tab"){
                  event.preventDefault();
                  const index=destinations.indexOf(id)+(event.shiftKey?-1:1);
                  const next=destinations[(index+destinations.length)%destinations.length];
                  setDrag({...drag,destination:next});keyboardTarget(next);
                }else if(event.key==="Enter"||event.key===" "){
                  event.preventDefault();
                  reset();if(receiving)onMove?.(drag.source,id);
                }
                return;
              }
              if(press.current||drag)return;
              if(event.key.toLowerCase()==="m"&&!event.ctrlKey&&!event.altKey&&!event.metaKey&&canMove&&destinations.length){
                event.preventDefault();
                onMoveStart?.(id);
                setDrag({source:id,destination:destinations[0],cursor:null});
                keyboardTarget(destinations[0]);
                return;
              }
              if (event.key==="Enter" || event.key===" ") {
                event.preventDefault();
                if(!event.repeat) onSelect(id);
              }
            }}>
            {stool ? <>
              <title>{locationHint[i]+": "+status+details+(linked?", cuenta compartida":"")}</title>
              <rect x={portrait?-20:-32} y={portrait?-21*stretch:-20}
                width={portrait?40:64} height={portrait?42*stretch:40} fill="transparent"/>
              <g transform={"scale(1 "+stretch+")"} pointerEvents="none">
                <circle className="focus-ring" r="16" fill="none"
                  stroke={active?"#151515":linked?"#666":"none"}
                  strokeWidth={active?3:2} strokeDasharray={linked?"4 2":undefined}/>
                <circle className="table-outline" r={radius} fill={busy||heat?fill:portrait?"#d2d2d2":"#dfdfdf"}
                  stroke={busy||heat?"#444":portrait?"none":"#bebebe"}/>
              </g>
            </> : <>
            {info && !drag && <title>{details.slice(2)+(canMove?" · Mantén pulsado y arrastra o pulsa M para mover":"")}</title>}
            <rect className="focus-ring" x={-span/2} y={-half} width={span} height={half*2} rx={portrait?20:14}
              fill={grouped?"#ececec":"transparent"} stroke={active?"#151515":grouped?"#d3d3d3":"none"}
              strokeWidth={active?3.5:1.2}/>
            <g aria-hidden="true" pointerEvents="none">
              {[0,90,180,270].map(angle=>{
                if((id===1&&angle===180)||(id===3&&angle===0)) return null;
                const side = (angle+(portrait?90:0))%360;
                const depth = side%180===0 ? tableH/2 : tableW/2;
                const length = side%180===0 ? tableW*.55 : tableH*.62;
                return <rect key={angle} x={-length/2} y={-depth-11} width={length} height={7} rx={3.5}
                  fill="#999" stroke="#676767" strokeWidth="1.3" transform={`rotate(${side})`}/>;
              })}
              <rect className="table-outline" x={-tableW/2} y={-tableH/2} width={tableW} height={tableH}
                rx={portrait?13:10} fill={fill} stroke={timer?.waiting?"#181818":"#444"} strokeWidth={portrait?3.5:2.25}/>
              {busy && !heat && <g color="white">
                <SymbolMark kind={info?.delivered?"check":"clock"} size={tableH*.59}/>
              </g>}
            </g>
            {info && timer && <Ticket name={info.name} timer={timer} half={half} span={span} font={font}/>}
            {(receiving||drag?.source===id)&&<rect x={-span/2} y={-half} width={span} height={half*2}
              rx={portrait?20:14} fill="none" pointerEvents="none" stroke="#191919" vectorEffect="non-scaling-stroke"
              strokeDasharray={!hovered&&receiving?"5 4":undefined} strokeWidth={hovered?4:2}/>}
            {hovered&&<g pointerEvents="none" color="white">
              <rect x={-tableW/2} y={-tableH/2} width={tableW} height={tableH} rx={portrait?13:10} fill="#1d1d1d"/>
              <SymbolMark kind="check" size={tableH*.6}/>
            </g>}
            {metric && <g aria-hidden="true" pointerEvents="none">
              <rect x={5-span/2} y={half-font*1.3-2} width={span-10} height={font*1.3} rx={font*.65}
                fill={value===1?"#202020":"white"}/>
              <text y={half-font*.3-2} fill={value===1?"white":"#202020"}
                style={{fontSize:Math.min(font,(span-18)*1.62/metric.length),fontWeight:650}}>{metric}</text>
            </g>}
            </>}
          </g>
        );
      })}
      </g>}
      {drag?.cursor&&<g pointerEvents="none" aria-hidden="true" transform={`translate(${drag.cursor.x} ${drag.cursor.y})`}>
        {!drag.destination&&<circle r="10" stroke="white" strokeWidth="2" fill="#191919" opacity=".8"/>}
        <g transform={`translate(0 ${drag.cursor.y>108?-52:52})`}>
          <rect x="-21" y="-21" width="42" height="42" rx="12" fill="#232323" stroke="#fff" strokeWidth="2"/>
          <g color="#fff"><SymbolMark kind={drag.destination?"check":service?.[drag.source]?.delivered?"seat":"clock"} size={22}/></g>
        </g>
      </g>}
    </svg>
    <div role="status" style={{position:"absolute",top:10,left:"50%",transform:"translateX(-50%)",pointerEvents:"none",
      zIndex:2,fontSize:13,fontWeight:600,color:"white",background:"#232323",textAlign:"center",borderRadius:14,
      width:"max-content",maxWidth:"96%",padding:drag?"14px 12px":0}}>{drag&&instruction}</div>
    </>
  );
}
