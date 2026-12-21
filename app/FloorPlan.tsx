"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

// Numeración operativa provisional; coordenadas relativas al recorrido, no a escala.
const positions = [
  [126, 363], [101, 227], [223, 226],
  [279, 352], [352, 223], [313, 103],
  [493, 103], [642, 103], [787, 103],
  [803, 356], [555, 488]
];
const locationHint = ["junto al borde del árbol","junto al mural","junto a las jardineras","centro","cerca del acceso","izquierda del acceso","derecha del acceso","frente al quiosco","extremo derecho","junto a los taburetes","detrás del Willys"];
export const tables: {id:number;zone:string;seats:number}[] = positions.map((_,i)=>({
  id:i+1, zone:i<5?"Patio":i<9?"Calle":i===9?"Barra":"Parque",
  seats:i===0||i===2?3:4,
}));
type Service = {openedAt:number; deliveredAt:number|null; name:string; waitingSince:number|null; delivered:boolean};
type Props = {
  selected:number|null; onSelect:(id:number)=>void;
  occupied:number[]; heat:Record<number,number>|null;
  focus?:boolean; drawerWidth?:number;
  service?:Record<number,Service>;
  heatLabels?: Record<number,string>;
};
function elapsed(start:number, now:number) {
  const seconds = Math.max(0, Math.floor((now-start)/1000));
  return [Math.floor(seconds/3600), Math.floor(seconds/60)%60, seconds%60]
    .map(value=>String(value).padStart(2,"0")).join(":");
}

function ticketLayout(scale:number, active:boolean, info?:Service){
  // Reservar una banda a cada lado sin invadir las mesas vecinas.
  const stacked = scale<1.12 && (info?.delivered ? info.deliveredAt : info?.waitingSince)!=null;
  const height = Math.max(11,Math.min(stacked?22:27,19/scale));
  const half = Math.min(57, height+3+(active?52:46));
  const bottom = stacked ? height*1.9 : height;
  const offset = (height-bottom)/2;
  return {height,half,stacked,bottom,offset,ratio:(half-height-3+offset)/(active?52:46)};
}

function Ticket({info,now,scale,portrait,active}:{
  info:Service; now:number; scale:number; portrait:boolean; active:boolean;
}) {
  const {half,height,stacked,bottom} = ticketLayout(scale, active,info);
  const font = height * .73;
  const name = info.name.trim();
  const short = name==="Sin registro" ? "Sin autor" : name.split(" ")[0];
  const width = Math.min(110,Math.max(50,(short.length*.64+1.6)*font));
  const since = info.delivered ? info.deliveredAt : info.waitingSince;
  const timers = [
    ...(since==null ? [] : [{kind:info.delivered?"check":"clock",value:elapsed(since,now)}]),
    {kind:"seat",value:elapsed(info.openedAt,now)}
  ];
  const units = timers.map(({value})=>1.12+value.length*.49);
  const length = stacked ? Math.max(...units) : units.reduce((a,b)=>a+b,0)+(timers.length-1)*.4;
  const size = Math.min(stacked?height*.81:font,106/length);
  const bottomWidth = size*length+8;
  return <g aria-hidden="true" transform={portrait?"rotate(-90)":undefined}>
    {name && <>
    <rect x={-width/2} y={-half} width={width} height={height} rx={height/2} fill="#333"/>
    <foreignObject x={-width/2} y={-half} width={width} height={height} pointerEvents="none">
      <div style={{fontSize:font,color:"white",fontWeight:600,textAlign:"center",lineHeight:height+"px",
        whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis",paddingInline:3}}>{short}</div>
    </foreignObject>
    </>}
    <rect x={-bottomWidth/2} y={half-bottom} width={bottomWidth} height={bottom} rx={height/2}
      fill="#ececec" stroke="#c7c7c7" strokeWidth=".9"/>
    {timers.map(({kind,value},i)=>{
      const x = size*(-length/2+(i&&!stacked?units[0]+.4:0));
      const y = half-bottom/2+(stacked ? (i-.5)*bottom*.46 : 0);
      return <g key={kind} transform={`translate(${x} ${y})`}>
        <g transform={`translate(0 ${-size/2}) scale(${size/20})`} stroke="#222" fill="none" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2">
          {kind==="clock" ? <><circle cx="10" cy="10" r="8.5"/><path d="M10 5V10L14 12"/></> :
           kind==="check" ? <path d="M2 10L8 16L18 4" strokeWidth="3"/> :
           <path d="M4 10V4Q4 2 6 2H14Q16 2 16 4V10M2 10H18V14H2ZM4 14V18M16 14V18"/>}
        </g>
        <text x={size*1.12} y={size*.35} fill="#202020" textAnchor="start"
          textLength={size*value.length*.49} lengthAdjust="spacingAndGlyphs"
          style={{fontSize:size,fontWeight:600,fontVariantNumeric:"tabular-nums"}}>{value}</text>
      </g>;
    })}
  </g>;
}
function intensity(value: number) {
  const level = Math.round(237 - Math.min(1, Math.max(0, value)) * 173);
  return `rgb(${level},${level},${level})`;
}

function Landmarks({portrait}: {portrait:boolean}) {
  return (
    <g aria-hidden="true" fill="#777" fontSize="13" fontWeight="500" letterSpacing="1.5">
      <path d="M0 33H900M0 550H900" stroke="#dedede"/>
      <rect x="-12" y="130" width="255" height="28" rx="6" fill="#ebebeb"/>
      <rect x="-12" y="165" width="41" height="145" rx="5" fill="#ececec"/>
      <circle cx="83" cy="548" r="112" fill="#efefef" stroke="#d8d8d8" strokeWidth="2"/>
      <path d="M402 83V109M394 101L402 109 410 101" fill="none" stroke="#939393" strokeWidth="2" strokeLinecap="round"/>
      <rect x="419" y="230" width="272" height="194" rx="10" fill="#efefef" stroke="#dadada" strokeWidth="2"/>
      <path d="M421 290V414Q421 422 429 422H681Q689 422 689 414V251" fill="none" stroke="#c6c6c6" strokeWidth="7" strokeLinecap="round"/>
      {[316,356,396].map(y=><circle key={y} cx="715" cy={y} r="11" fill="#dfdfdf" stroke="#bebebe"/>)}
      {portrait ? (
        <g transform="rotate(-90) translate(-580 0)" style={{fontSize:17, letterSpacing:1}}>
          <text x="528" y="207">CALLE</text>
          <text x="56" y="420">PARQUE</text>
          <text x="505" y="124">JARDINERAS</text>
          <text x="63" y="89">ÁRBOL</text>
          <text x="423" y="422">ACCESO</text>
          <text x="253" y="549" fontSize="20" fill="#666">CAFÉ WILLYS</text>
          <text x="228" y="671">BARRA</text>
        </g>
      ) : (
        <>
          <text x="450" y="22">CALLE</text>
          <text x="553" y="571">PARQUE</text>
          <text x="120" y="149" fontSize="12">JARDINERAS</text>
          <text x="83" y="524">ÁRBOL</text>
          <text x="402" y="133" fontSize="12">ACCESO</text>
          <text x="549" y="332" fontSize="16" fill="#666">CAFÉ WILLYS</text>
          <text transform="translate(664 353) rotate(90)" fontSize="12">BARRA</text>
        </>
      )}
    </g>
  );
}

export default function FloorPlan({selected, onSelect, occupied, heat, focus=false, drawerWidth=0, service, heatLabels}: Props) {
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
  const fit = Math.min(width / (portrait ? 580 : 900), space / (portrait ? 900 : 580));
  const target = focus && selected ? positions[selected - 1] : null;
  const left = target ? Math.min(drawerWidth, width) : 0;
  const [tx,ty] = target ?? [450,290];
  const scale = target ? Math.min(fit * 2.25, (width-left) / 116, space / 116) : fit;
  const dx = (width+left)/2 - scale * (portrait ? 580-ty : tx);
  const dy = 60 + space/2 - scale * (portrait ? tx : ty);
  return (
    <svg ref={viewport} width="100%" height="100%" style={{display:"block", background:"#fafafa", overflow:"hidden"}}
      role="group" aria-label="Plano de Café Willys. Selecciona una mesa."
      textAnchor="middle" fontFamily="inherit">
      <style>{`
        .willys-camera { transform-origin:0 0; transition:transform .48s cubic-bezier(.22,.8,.23,1) }
        @media (prefers-reduced-motion: reduce) { .willys-camera { transition:none } }
        .willys-seat { cursor:pointer; outline:none; touch-action:manipulation }
        .willys-seat:hover .table-outline { stroke:#202020; stroke-width:3 }
        .willys-seat:focus-visible .focus-ring { stroke:#171717; stroke-width:3; stroke-dasharray:4 4 }
      `}</style>
      {scale>0 && <g className="willys-camera" style={{transform:`translate(${dx}px,${dy}px) scale(${scale})`}}>
      <g transform={portrait ? "translate(580 0) rotate(90)" : undefined}>
      <Landmarks portrait={portrait}/>
      {tables.map(({id,zone,seats}, i) => {
        const [x,y] = positions[i];
        const active = selected === id;
        const info = heat ? undefined : service?.[id];
        const busy = occupied.includes(id) || !!info;
        const value = heat?.[id] ?? 0;
        const metric = value>0 ? heatLabels?.[id] : null;
        const layout = ticketLayout(scale,active,info);
        const fill = heat ? intensity(value) : active ? "#262626" : busy ? "#737373" : "#fff";
        const status = heat ? `${Math.round(value*100)}% de intensidad` : busy ? "ocupada" : "libre";
        const since = info?.delivered ? info.deliveredAt : info?.waitingSince;
        const detail = since==null ? "" : `, ${info?.delivered?"entregado hace":"en espera"} ${elapsed(since,now)}`;
        const details = info ? `${info.name?", "+info.name:""}${detail}, permanencia ${elapsed(info.openedAt,now)}` : metric?", "+metric:"";
        return (
          <g key={id} role="button" tabIndex={target && !active ? -1 : 0} aria-pressed={active}
            aria-label={`Mesa, ${zone}, ${locationHint[i]}, ${seats} puestos, ${status}${details}`}
            className="willys-seat" transform={`translate(${x} ${y})`}
            onClick={()=>onSelect(id)}
            onKeyDown={event=>{
              if (event.key==="Enter" || event.key===" ") {
                event.preventDefault();
                if(!event.repeat) onSelect(id);
              }
            }}>
            {info && <title>{details.slice(2)}</title>}
            <rect className="focus-ring" x="-55" y="-55" width="110" height="110" rx="26" fill="transparent"/>
            <g transform={info || heatLabels && heat ? `translate(${portrait?layout.offset:0} ${portrait?0:layout.offset}) scale(${layout.ratio})` : undefined}>
            {[0,90,180,270].map(angle =>
              (id===1 && angle===180) || (id===3 && angle===0) ? null :
              <rect key={angle} x="-16" y="-45" width="32" height="11" rx="5"
                fill="#dbdbdb" stroke="#bcbcbc" transform={`rotate(${angle})`}/>
            )}
            <rect className="table-outline" x="-29" y="-29" width="58" height="58"
              rx="10" fill={fill} stroke={active?"#262626":busy&&!heat?"#646464":"#a3a3a3"} strokeWidth="2"/>
            {active && <>
              <rect x="-51" y="-51" width="102" height="102" rx="23" fill="none" stroke="#262626" strokeWidth="2.5"/>
              <path d="M-10 0l7 7 14 -15" transform={portrait?"rotate(-90)":undefined} fill="none" stroke={heat&&value<.58?"#181818":"#fff"}
                strokeWidth="4" strokeLinecap="round" strokeLinejoin="round"/>
            </>}
            </g>
            {info && <Ticket info={info} now={now} portrait={portrait} scale={scale} active={active}/>}
            {metric && <g aria-hidden="true" transform={portrait?"rotate(-90)":undefined}>
              <rect x="-53" y={layout.half-layout.height} width="106" height={layout.height} rx={layout.height/2}
                fill={value===1?"#202020":"#e6e6e6"}/>
              <text y={layout.half-layout.height*.27} fill={value===1?"white":"#202020"}
                style={{fontSize:Math.min(layout.height*.7,160/metric.length),fontWeight:600}}>{metric}</text>
            </g>}
          </g>
        );
      })}
      </g>
      </g>}
    </svg>
  );
}
