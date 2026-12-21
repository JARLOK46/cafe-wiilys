import {sendNotification} from "web-push";

export const runtime = "nodejs";
export const maxDuration = 60;
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const providers = /^(?:fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)$/;
type Job = {id:string;endpoint:string;p256dh:string;auth:string;alert_id:string;kind:string};
const messages=new Map(Object.entries({
  wait:"Pedido demorado",critical:"Pedido con demora crítica",stay:"Permanencia prolongada",
  product:"Producto agotado",idle:"Tu turno está por cerrarse",ingredient:"Revisa el inventario",
  rate:"Revisa las tarifas del equipo",overtime:"Jornada prolongada",cash_sessions:"Revisa el cierre de caja",
  order_cancellations:"Revisa una cancelación",shifts:"Cierre automático de turno"
}));

function allowed(url:string) {
  try {
    const parsed = new URL(url);
    return parsed.protocol==="https:" && !parsed.port && !parsed.username && !parsed.password &&
      !parsed.hash && parsed.href===url && providers.test(parsed.hostname);
  } catch {return false;}
}

async function send(job:Job, vapidDetails:{publicKey:string;privateKey:string;subject:string}) {
  if (!allowed(job.endpoint)) return {id:job.id,status:"expired"};
  try {
    // Never include order, payment, employee or inventory details on a locked phone.
    const message = JSON.stringify({id:job.alert_id,heading:messages.get(job.kind)});
    await sendNotification(
      {endpoint:job.endpoint,keys:{p256dh:job.p256dh,auth:job.auth}},message,
      {TTL:120,timeout:5000,urgency:"high",vapidDetails}
    );
    return {id:job.id,status:"sent"};
  } catch(err) {
    const code = (err as {statusCode?:number})?.statusCode;
    return {id:job.id,status:code===404||code===410?"expired":"retry"};
  }
}

export async function POST(request:Request) {
  if (!request.headers.get("content-type")?.startsWith("application/json") ||
      Number(request.headers.get("content-length"))>512) return new Response(null,{status:400});
  const input=await request.json().catch(()=>null);
  if (typeof input?.token!=="string" || !uuid.test(input.token)) return new Response(null,{status:400});
  const base=process.env.SUPABASE_URL;
  const apikey=process.env.SUPABASE_PUBLISHABLE_KEY;
  const publicKey=process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const privateKey=process.env.VAPID_PRIVATE_KEY;
  const secret=process.env.PUSH_DISPATCH_SECRET;
  if (!base || !apikey?.startsWith("sb_publishable_") || !publicKey || !privateKey || !secret)
    return new Response(null,{status:503});
  const rpc=(name:string,params:object={})=>fetch(new URL("/rest/v1/rpc/"+name,base), {
    method:"POST",headers:{apikey,"Content-Type":"application/json"},
    body:JSON.stringify({p_token:input.token,p_secret:secret,...params}),
    cache:"no-store",redirect:"error",signal:AbortSignal.timeout(6000),
  });
  try {
    // Only a single-use batch token issued by the database can claim jobs.
    const claim=await rpc("claim_push");
    if (!claim.ok) return new Response(null,{status:claim.status>=500?503:403});
    const jobs:Job[]=await claim.json();
    if (!Array.isArray(jobs) || !jobs.length) return new Response(null,{status:204});
    const vapid={publicKey,privateKey,subject:"https://cafe-willys.vercel.app"};
    const results=[];
    for (let i=0;i<jobs.length;i+=8)
      results.push(...await Promise.all(jobs.slice(i,i+8).map(job=>send(job,vapid))));
    const finish=await rpc("finish_push",{p_results:results});
    return new Response(null,{status:finish.ok?204:503});
  } catch {return new Response(null,{status:503});}
}
