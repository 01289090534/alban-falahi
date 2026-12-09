(()=>{
  const sw='./sw.js';
  let deferredInstall=null;
  const standalone=()=>window.matchMedia('(display-mode: standalone)').matches||window.navigator.standalone===true;
  const diagnostics=window.__siwanaPwaDiagnostics=window.__siwanaPwaDiagnostics||{serviceWorker:'pending',beforeInstallPrompt:false};
  const ensureButton=()=>{
    if(standalone())return null;
    let button=document.getElementById('siwanaInstallButton');
    if(!button){
      const actions=document.querySelector('.top-actions');
      if(!actions)return null;
      button=document.createElement('button');
      button.id='siwanaInstallButton';
      button.type='button';
      button.className='btn ghost';
      button.textContent='📲 تثبيت البرنامج';
      button.style.cssText='white-space:nowrap;border-color:#2f7a50;color:#173f32;font-weight:900';
      actions.prepend(button);
      button.addEventListener('click',install);
    }
    button.hidden=false;
    return button;
  };
  const showHelp=()=>{
    if(document.getElementById('siwanaInstallHelp'))return;
    const p=document.createElement('div');
    p.id='siwanaInstallHelp';p.dir='rtl';
    p.style.cssText='position:fixed;inset:0;z-index:100001;background:#0008;display:grid;place-items:center;padding:20px;font-family:Tahoma,Arial,sans-serif';
    const ua=navigator.userAgent||'',ios=/iphone|ipad|ipod/i.test(ua),inApp=/FBAN|FBAV|Instagram|WhatsApp|Messenger|TikTok/i.test(ua);
    const message=ios?'افتح الصفحة في Safari، واضغط مشاركة ثم «إضافة إلى الشاشة الرئيسية».':inApp?'افتح الصفحة في Google Chrome من قائمة المتصفح الخارجي، ثم من قائمة Chrome (⋮) اختر «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية».':'افتح قائمة Chrome (⋮)، ثم اختر «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية».';
    p.innerHTML='<div style="width:100%;max-width:360px;background:#fff;border-radius:16px;padding:18px;line-height:1.9;color:#173f32;box-shadow:0 12px 35px #0003"><b>تثبيت برنامج محل سيوانا</b><p style="margin:8px 0">'+message+'</p><button id="siwanaInstallHelpClose" style="border:0;border-radius:10px;padding:10px 16px;background:#173f32;color:#fff;font-weight:900">تمام</button></div>';
    document.body.appendChild(p);
    document.getElementById('siwanaInstallHelpClose').onclick=()=>p.remove();
  };
  async function install(){
    const button=ensureButton();
    if(deferredInstall&&typeof deferredInstall.prompt==='function'){
      try{
        const event=deferredInstall;deferredInstall=null;
        await event.prompt();
        const choice=await event.userChoice;
        if(choice&&choice.outcome==='accepted'){if(button)button.hidden=true;return;}
        showHelp();
      }catch(error){console.warn('[Siwana PWA] install prompt failed',error);showHelp();}
    }else showHelp();
  }
  if('serviceWorker'in navigator){
    window.addEventListener('load',()=>navigator.serviceWorker.register(sw,{scope:'./',updateViaCache:'none'})
      .then(reg=>{diagnostics.serviceWorker='registered';diagnostics.scope=reg.scope;console.info('[Siwana PWA] Service worker registered',reg.scope);})
      .catch(error=>{diagnostics.serviceWorker='error';diagnostics.error=String(error);console.warn('[Siwana PWA] Service worker registration failed',error);}));
  }
  window.addEventListener('beforeinstallprompt',event=>{
    event.preventDefault();deferredInstall=event;diagnostics.beforeInstallPrompt=true;
    diagnostics.lastEvent=new Date().toISOString();ensureButton();
  });
  window.addEventListener('appinstalled',()=>{
    deferredInstall=null;diagnostics.installed=true;
    const button=document.getElementById('siwanaInstallButton');if(button)button.remove();
    document.getElementById('siwanaInstallHelp')?.remove();
  });
  const show=()=>{if(!standalone())ensureButton();};
  window.addEventListener('pageshow',show);
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',show,{once:true});else show();
  setTimeout(show,800);
})();