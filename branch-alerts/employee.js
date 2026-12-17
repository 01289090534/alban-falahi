(()=>{
const SUPA='https://qxwvuxkbcghbkztjrzon.supabase.co',KEY='sb_publishable_JI9lC4YPTCQ8CwMxzvHNIA_C24ULpWH';
const AUTH=SUPA+'/functions/v1/shop-auth',API=SUPA+'/functions/v1/branch-alerts';
const cfg={smoha:{id:'b1842f05-c352-4737-abf1-a33ff544d3e5',name:'سموحة'},asafra:{id:'ca48bdde-6fb0-4ba6-b279-fbf980cae2df',name:'العصافرة'}};
const branch=document.body.dataset.branch||'smoha',expected=cfg[branch]||cfg.smoha;
let session=(()=>{try{return JSON.parse(localStorage.getItem('branch_alert_session_'+branch)||'null')}catch{return null}})(),soundTimer=null,ctx=null,alarmOscillator=null,alarmGain=null;
if(!session||typeof session.access_token!=='string')session=null;
const soundPrefKey='branch_alert_sound_enabled_'+branch;
let soundEnabled=localStorage.getItem(soundPrefKey)==='1',lastSnapshot=null,polling=false;
const $=id=>document.getElementById(id),esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function call(payload){const r=await fetch(API,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+session.access_token},body:JSON.stringify(payload)});const d=await r.json().catch(()=>({}));if(!r.ok){const e=Error(d.error||'تعذر الاتصال');e.status=r.status;throw e}return d}
function layout(html){$('app').innerHTML=html}
function login(){layout('<div class="login card"><h1>🥛 ألبان فلاحي</h1><h2>متابعة فرع '+expected.name+'</h2><p>سجّل الدخول بحساب الموظف الحالي.</p><label>رقم الموبايل</label><input id="phone" inputmode="tel" autocomplete="username" placeholder="رقم الموبايل"><label>كلمة المرور</label><input id="password" type="password" autocomplete="current-password" placeholder="كلمة المرور"><button id="loginBtn">دخول</button><div id="msg"></div></div>');$('loginBtn').onclick=async()=>{const b=$('loginBtn');b.disabled=true;try{const r=await fetch(AUTH,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'login_shop',phone:$('phone').value,password:$('password').value})});const d=await r.json();if(!r.ok||!d.success)throw Error(d.error||'بيانات الدخول غير صحيحة');if(d.user.branch_id!==expected.id)throw Error('هذا الحساب لا يتبع فرع '+expected.name);session={...d.session,user:d.user};localStorage.setItem('branch_alert_session_'+branch,JSON.stringify(session));if(new URLSearchParams(location.search).get('return')==='qr-scan'){location.replace('/branch-alerts/qr-scan.html?branch='+encodeURIComponent(branch));return}home()}catch(e){$('msg').textContent=e.message}finally{b.disabled=false}}}
async function refresh(){if(!session?.refresh_token)return false;const r=await fetch(SUPA+'/auth/v1/token?grant_type=refresh_token',{method:'POST',headers:{'Content-Type':'application/json',apikey:KEY},body:JSON.stringify({refresh_token:session.refresh_token})});const d=await r.json().catch(()=>({}));if(!r.ok||!d.access_token)return false;session={...session,...d};localStorage.setItem('branch_alert_session_'+branch,JSON.stringify(session));return true}
async function load(){try{return await call({action:'employee_home'})}catch(e){if((e.status===401||String(e.message).includes('الجلسة'))&&await refresh())return call({action:'employee_home'});throw e}}
async function beep(){try{ctx=ctx||new (window.AudioContext||window.webkitAudioContext)();if(ctx.state==='suspended')await ctx.resume();if(ctx.state!=='running')return false;const o=ctx.createOscillator(),g=ctx.createGain();o.type='sine';o.frequency.value=880;g.gain.value=.12;o.connect(g);g.connect(ctx.destination);o.start();o.stop(ctx.currentTime+.28);return true}catch{return false}}
function startAlarm(){if(alarmOscillator)return;try{ctx=ctx||new (window.AudioContext||window.webkitAudioContext)();if(ctx.state==='suspended')ctx.resume();alarmOscillator=ctx.createOscillator();alarmGain=ctx.createGain();alarmOscillator.type='square';alarmOscillator.frequency.value=920;alarmGain.gain.value=.16;alarmOscillator.connect(alarmGain);alarmGain.connect(ctx.destination);alarmOscillator.start()}catch{alarmOscillator=null;alarmGain=null}}
function stopAlarm(){if(soundTimer)clearInterval(soundTimer);soundTimer=null;if(alarmOscillator){try{alarmOscillator.stop()}catch{}try{alarmOscillator.disconnect();alarmGain?.disconnect()}catch{}}alarmOscillator=null;alarmGain=null}
function showSoundGate(){
 if(document.getElementById('soundGate'))return;
 const gate=document.createElement('div');gate.id='soundGate';
 gate.style.cssText='position:fixed;inset:0;z-index:99999;background:rgba(0,0,0,.72);display:flex;align-items:center;justify-content:center;padding:20px;cursor:pointer';
 gate.innerHTML='<div style="max-width:390px;width:100%;background:#fff;border-radius:22px;padding:28px;text-align:center;box-shadow:0 18px 60px #0006;color:#172b24"><div style="font-size:54px">🔊</div><h2 style="margin:12px 0">تفعيل صوت التنبيهات</h2><p style="line-height:1.8;color:#66756e">اضغط في أي مكان لتفعيل الصوت وسماع تنبيهات الفرع.</p><div style="background:#176b53;color:#fff;border-radius:12px;padding:14px;font-weight:bold">اضغط للتفعيل</div></div>';
 const activate=async()=>{try{soundEnabled=true;localStorage.setItem(soundPrefKey,'1');await beep();if((document.querySelectorAll('.alert').length)>0)startAlarm();gate.remove()}catch{gate.remove()}};
 gate.addEventListener('click',activate,{once:true});document.body.appendChild(gate);
}
async function enablePush(){try{if(!('serviceWorker'in navigator)||!('PushManager'in window))throw Error('المتصفح لا يدعم الإشعارات');const permission=await Notification.requestPermission();if(permission!=='granted')throw Error('لم يتم السماح بالإشعارات');const reg=await navigator.serviceWorker.register('/branch-alerts/sw.js',{scope:'/branch-alerts/'});const {public_key}=await call({action:'push_key'});let sub=await reg.pushManager.getSubscription();if(!sub)sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:Uint8Array.from(atob(public_key.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0))});await call({action:'subscribe',subscription:sub.toJSON()});alert('تم تفعيل إشعارات الفرع على هذا الجهاز');}catch(e){alert(e.message)}}
function connectionStatus(ok,message=''){let el=document.getElementById('connectionStatus');if(!el){el=document.createElement('div');el.id='connectionStatus';el.style.cssText='position:fixed;bottom:12px;left:12px;z-index:9998;padding:8px 12px;border-radius:10px;background:#176b53;color:#fff;font:13px Tahoma,Arial;box-shadow:0 2px 10px #0002';document.body.appendChild(el)}el.style.background=ok?'#176b53':'#a63b32';el.textContent=ok?'متصل — المزامنة تعمل':('انقطع تحديث التنبيهات: '+(message||'جارٍ إعادة المحاولة'));}\nasync function home(isPoll=false){
 if(isPoll&&polling)return; if(isPoll)polling=true;
 let savedValues=[];
 try{const d=await load();connectionStatus(true);if(d.branch_id!==expected.id)throw Error('حساب الموظف لا يتبع الفرع المحدد');
 const alerts=d.alerts||[],lists=d.lists||[];
 const snapshot=JSON.stringify({alerts:alerts.map(x=>x.id),lists:lists.map(x=>[x.id,x.submitted_at])});
 const previous=lastSnapshot;lastSnapshot=snapshot;
 if(isPoll&&snapshot===previous)return;
 const previousData=previous?JSON.parse(previous):{alerts:[],lists:[]};
 const oldListIds=new Set(previousData.lists.map(x=>x[0]));
 const oldAlertIds=new Set(previousData.alerts);
 const newLists=isPoll?lists.filter(x=>!oldListIds.has(x.id)):[];
 const newAlerts=isPoll?alerts.filter(x=>!oldAlertIds.has(x.id)):[];
 // Capture input values immediately before replacing the DOM, not before the network request.
 savedValues=isPoll?[...document.querySelectorAll('[data-item]')].map(x=>[x.dataset.item,x.value]):[];
 const visibleLists=lists.filter(r=>!r.submitted_at);
 layout('<header><div><h1>🥛 ألبان فلاحي</h1><p>فرع '+expected.name+' — '+esc(session.user.full_name||'الموظف')+'</p></div><div class="head-actions"><button class="secondary" id="soundBtn">'+(soundEnabled?'الصوت مفعّل':'تفعيل صوت التنبيه')+'</button><button class="secondary" id="pushBtn">تفعيل إشعارات الموبايل</button><button class="secondary" id="refreshBtn">تحديث</button><button class="logout" id="logoutBtn">خروج</button></div></header>'+
 '<section class="panel"><h2>🔔 التنبيهات</h2>'+(alerts.length?alerts.map(x=>'<article class="alert"><h3>'+esc(x.branch_alerts?.title||'تنبيه')+'</h3><p>'+esc(x.branch_alerts?.body||'')+'</p><small>وصل '+new Date(x.scheduled_for).toLocaleString('ar-EG')+'</small><button class="ack" data-ack="'+x.id+'">استلام وإيقاف التنبيه</button></article>').join(''):'<p class="empty">لا توجد تنبيهات جديدة.</p>')+'</section>'+
 '<section class="panel"><h2>📋 قوائم المتابعة</h2>'+(visibleLists.length?visibleLists.map(r=>'<article class="checklist"><h3>'+esc(r.template_name)+'</h3><small>وصلت '+new Date(r.sent_at).toLocaleString('ar-EG')+'</small>'+(r.submitted_at?'<p class="done">تم إرسال الكميات بالفعل</p>':'<div class="items">'+(r.branch_checklist_run_items||[]).sort((a,b)=>a.sort_order-b.sort_order).map(i=>'<label class="item"><span>'+esc(i.item_name)+'</span><input type="number" min="0" step="any" inputmode="decimal" placeholder="الكمية" data-item="'+i.id+'"></label>').join('')+'</div><button class="submit" data-submit="'+r.id+'">إرسال الكميات</button>')+'</article>').join(''):'<p class="empty">لا توجد قوائم متابعة حاليًا.</p>')+'</section>');
 savedValues.forEach(([id,value])=>{const input=document.querySelector('[data-item="'+CSS.escape(id)+'"]');if(input)input.value=value});
 if(newAlerts.length){document.title='🔔 لديك تنبيه جديد - '+expected.name+' | ألبان فلاحي';if('vibrate'in navigator)navigator.vibrate([250,120,250]);if('Notification'in window&&Notification.permission==='granted')try{new Notification('تنبيه جديد - '+expected.name,{body:'لديك تنبيه جديد، افتح صفحة المتابعة.'})}catch{}if(soundEnabled)startAlarm()}
 $('soundBtn').onclick=()=>{soundEnabled=true;localStorage.setItem(soundPrefKey,'1');beep();startAlarm();$('soundBtn').textContent='الصوت مفعّل'};
 $('pushBtn').onclick=enablePush;$('refreshBtn').onclick=()=>home(false);
 $('logoutBtn').onclick=()=>{stopAlarm();localStorage.removeItem('branch_alert_session_'+branch);session=null;login()};
 document.querySelectorAll('[data-ack]').forEach(btn=>btn.onclick=async()=>{try{await call({action:'ack_alert',run_id:btn.dataset.ack});stopAlarm();home()}catch(e){alert(e.message)}});
 document.querySelectorAll('[data-submit]').forEach(btn=>btn.onclick=async()=>{const inputs=[...btn.parentElement.querySelectorAll('[data-item]')];if(!inputs.length)return;const answers=inputs.map(x=>({id:x.dataset.item,quantity:x.value===''?NaN:Number(x.value)}));if(answers.some(x=>!Number.isFinite(x.quantity)||x.quantity<0)){alert('اكتب كمية صحيحة لكل بند');return}btn.disabled=true;try{await call({action:'submit_checklist',run_id:btn.dataset.submit,answers});alert('تم إرسال الكميات بنجاح');home()}catch(e){alert(e.message);btn.disabled=false}});
 if(alerts.length&&soundEnabled)startAlarm();else if(!alerts.length)stopAlarm();
 
 }catch(e){if(isPoll){connectionStatus(false,e.message)}else{layout('<div class="card"><h2>تعذر تحميل المتابعة</h2><p>'+esc(e.message)+'</p><button id="retry">إعادة المحاولة</button><button id="logoutBtn">خروج</button></div>');$('retry').onclick=()=>home(false);$('logoutBtn').onclick=()=>{localStorage.removeItem('branch_alert_session_'+branch);session=null;login()}}}}finally{if(isPoll)polling=false}
}
showSoundGate();
if(new URLSearchParams(location.search).get('return')==='qr-scan'&&session?.access_token){location.replace('/branch-alerts/qr-scan.html?branch='+encodeURIComponent(branch));}
else if(!session)login();else home();
// Poll for new alerts/checklists without a page refresh; preserve any quantities already typed.
setInterval(()=>{if(session)home(true)},15000);
})();