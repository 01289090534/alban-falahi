self.addEventListener('push',event=>{
 let data={};
 try{data=event.data.json()}catch{}
 const isChecklist=String(data.tag||'').startsWith('branch-checklist-');
 const options={
  body:data.body||'لديك تنبيه جديد',
  icon:'/icons/icon-192.png',
  badge:'/icons/icon-192.png',
  tag:data.tag||('branch-alert-'+Date.now()),
  renotify:true,
  silent:isChecklist,
  vibrate:isChecklist?[]:[500,250,500,250,900],
  requireInteraction:!isChecklist,
  timestamp:Date.now(),
  dir:'rtl',
  lang:'ar',
  data:{url:data.url||'/branch-alerts/'}
 };
 event.waitUntil(self.registration.showNotification(data.title||'ألبان فلاحي',options));
});
self.addEventListener('notificationclick',event=>{
 event.notification.close();
 const url=event.notification.data?.url||'/branch-alerts/';
 event.waitUntil(clients.matchAll({type:'window',includeUncontrolled:true}).then(list=>{
  for(const c of list){if('focus'in c){c.navigate(url);return c.focus()}}
  return clients.openWindow(url)
 }));
});