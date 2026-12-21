self.addEventListener("install",event=>event.waitUntil(self.skipWaiting()));
self.addEventListener("activate",event=>event.waitUntil(self.clients.claim()));
self.addEventListener("push",event=>{
  let id,heading;
  try { ({id,heading}=event.data.json()); } catch {}
  if(!/^[a-z0-9-]{1,64}$/i.test(String(id||""))) id="";
  event.waitUntil(self.registration.showNotification("Café Willy’s",{
    body:(heading||"Hay una alerta que requiere tu atención")+". Toca para revisarla.",
    tag:"willys-alert-"+id,icon:"/icon-192.png",data:{id}
  }));
});
self.addEventListener("notificationclick",event=>{
  event.notification.close();
  const id=String(event.notification.data?.id||"");
  event.waitUntil((async()=>{
    const windows=await self.clients.matchAll({type:"window"});
    const active=windows.find(w=>new URL(w.url).pathname==="/");
    const url="/?alert="+encodeURIComponent(id);
    if(!active)return self.clients.openWindow(url);
    await active.focus();
    const channel=new MessageChannel();
    const acknowledged=new Promise(resolve=>{
      const timeout=setTimeout(()=>resolve(false),1200);
      channel.port1.onmessage=()=>{clearTimeout(timeout);resolve(true);};
    });
    active.postMessage({type:"OPEN_ALERT",id},[channel.port2]);
    if(!await acknowledged)await active.navigate(url);
    channel.port1.close();
  })());
});
