import type {SupabaseClient} from "@supabase/supabase-js";

const publicKey=process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
type PushState="install"|"unsupported"|"denied"|"enabled"|"disabled"|"unconfigured";

function capability():PushState {
  const ios=/iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform==="MacIntel" && navigator.maxTouchPoints>1);
  if(ios && !matchMedia("(display-mode: standalone)").matches &&
      !(navigator as Navigator & {standalone?:boolean}).standalone) return "install";
  if(!window.isSecureContext || !("serviceWorker" in navigator) ||
     !("PushManager" in window) || !("Notification" in window)) return "unsupported";
  if(!publicKey) return "unconfigured";
  return Notification.permission==="denied"?"denied":"disabled";
}

async function worker(){
  await navigator.serviceWorker.register("/sw.js",{scope:"/",updateViaCache:"none"});
  return navigator.serviceWorker.ready;
}

export async function pushStatus(client:SupabaseClient):Promise<PushState>{
  const state=capability();
  if(state!=="disabled")return state;
  const subscription=await (await worker()).pushManager.getSubscription();
  if(!subscription)return "disabled";
  const {data,error}=await client.rpc("push_enabled",{p_endpoint:subscription.endpoint});
  if(error)throw new Error("No se pudo consultar este dispositivo.");
  return data===true?"enabled":"disabled";
}

export async function enablePush(client:SupabaseClient){
  if(capability()!=="disabled" || !publicKey)throw new Error("Este dispositivo no está listo para recibir alertas.");
  if(await Notification.requestPermission()!=="granted")
    throw new Error("Permite las notificaciones en los ajustes del dispositivo.");
  try {
    const registration=await worker();
    const existing=await registration.pushManager.getSubscription();
    const subscription=existing??await registration.pushManager.subscribe({
      applicationServerKey:publicKey,userVisibleOnly:true
    });
    const {endpoint,keys}=subscription.toJSON();
    if(!endpoint || !keys?.p256dh || !keys?.auth)throw new Error();
    const {error}=await client.rpc("subscribe_push",{p_endpoint:endpoint,p_p256dh:keys.p256dh,p_auth:keys.auth});
    if(error){
      if(!existing)await subscription.unsubscribe();
      throw new Error();
    }
  } catch {throw new Error("No se pudieron activar las alertas en este dispositivo. Inténtalo de nuevo.");}
}

export async function disablePush(client:SupabaseClient){
  if(!("serviceWorker" in navigator))return;
  const registration=await navigator.serviceWorker.getRegistration("/");
  const subscription=await registration?.pushManager?.getSubscription();
  if(!subscription)return;
  const [local,remote]=await Promise.allSettled([
    subscription.unsubscribe(),
    client.rpc("unsubscribe_push",{p_endpoint:subscription.endpoint})
  ]);
  if(local.status==="rejected" || remote.status==="rejected" || remote.value.error)
    throw new Error("No se pudo confirmar la desactivación en el servidor.");
}
