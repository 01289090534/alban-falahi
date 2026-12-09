(()=>{
  const sw='./sw.js';
  const diagnostics=window.__siwanaPwaDiagnostics=window.__siwanaPwaDiagnostics||{serviceWorker:'pending'};
  if('serviceWorker'in navigator){
    window.addEventListener('load',()=>navigator.serviceWorker.register(sw,{scope:'./',updateViaCache:'none'})
      .then(reg=>{diagnostics.serviceWorker='registered';diagnostics.scope=reg.scope;console.info('[Siwana PWA] Service worker registered',reg.scope);})
      .catch(error=>{diagnostics.serviceWorker='error';diagnostics.error=String(error);console.warn('[Siwana PWA] Service worker registration failed',error);}));
  }
})();