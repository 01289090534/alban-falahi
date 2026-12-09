self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('push',event=>{
  event.waitUntil((async()=>{
    const clients=await self.clients.matchAll({type:'window',includeUncontrolled:true});
    if(clients.some(client=>client.visibilityState==='visible'&&new URL(client.url).pathname.startsWith('/siwa-admin/')))return;
    let data={};
    try{data=event.data?event.data.json():{}}catch{data={body:event.data?.text()||'وصل طلب جديد من سيوانا'}}
    const title=data.title||'🔔 طلب جديد — سيوانا';
    await self.registration.showNotification(title,{
      body:data.body||'وصل طلب جديد من متجر سيوانا',
      icon:'/siwa-admin/icon.svg',
      badge:'/siwa-admin/icon.svg',
      tag:data.tag||('siwana-order-'+String(data.order_id||Date.now())),
      renotify:true,
      requireInteraction:true,
      silent:false,
      data:{url:data.url||'/siwa-admin/'}
    });
  })());
});
self.addEventListener('notificationclick',event=>{
  event.notification.close();
  const target=new URL(event.notification.data?.url||'/siwa-admin/',self.location.origin).href;
  event.waitUntil(self.clients.matchAll({type:'window',includeUncontrolled:true}).then(list=>{
    for(const client of list){
      const url=new URL(client.url);
      if(url.origin===self.location.origin&&url.pathname.startsWith('/siwa-admin/'))return client.navigate(target).then(c=>c?c.focus():client.focus());
    }
    return self.clients.openWindow(target);
  }));
});
