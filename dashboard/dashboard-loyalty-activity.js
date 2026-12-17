(function(){
  const money=n=>Number(n||0).toLocaleString('ar-EG',{minimumFractionDigits:2,maximumFractionDigits:2})+' ج';
  const num=n=>Number(n||0).toLocaleString('ar-EG');
  const dateTime=x=>x?new Date(x).toLocaleString('ar-EG',{dateStyle:'short',timeStyle:'short'}):'—';
  const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const shortId=x=>x?String(x).slice(0,8):'—';
  window.loyaltyActivityReport=async function(){
    const root=document.getElementById('content');
    if(!root)return;
    root.innerHTML='<div class="card">جاري تحميل عمليات النقاط...</div>';
    try{
      if(typeof window.api!=='function')throw new Error('واجهة الإدارة غير جاهزة. حدّث الصفحة وحاول مرة أخرى.');
      const [awards,redemptions,branches,customers,profiles]=await Promise.all([
        window.api('counter_sale_point_awards?select=*&order=created_at.desc&limit=1000'),
        window.api('counter_sale_point_redemptions?select=*&order=created_at.desc&limit=1000'),
        window.api('branches?select=id,name_ar'),
        window.api('customers?select=id,phone,user_id&limit=2000').catch(()=>[]),
        window.api('profiles?select=id,full_name,phone&limit=2000').catch(()=>[])
      ]);
      const branchMap=new Map((branches||[]).map(x=>[String(x.id),x.name_ar||'—']));
      const customerMap=new Map((customers||[]).map(x=>[String(x.id),x]));
      const profileMap=new Map((profiles||[]).map(x=>[String(x.id),x]));
      const employeeName=id=>{
        if(!id)return '—';
        const p=profileMap.get(String(id));
        return p?.full_name||p?.phone||shortId(id);
      };
      const customerName=id=>{
        const c=customerMap.get(String(id));
        const p=c?.user_id?profileMap.get(String(c.user_id)):null;
        return {name:p?.full_name||'عميل '+shortId(id),phone:c?.phone||p?.phone||'—'};
      };
      const rows=[
        ...(awards||[]).map(x=>({id:x.id,kind:'إضافة نقاط',kindKey:'award',branchId:x.branch_id,customerId:x.customer_id,employeeId:x.employee_id,invoice:x.invoice_number,invoiceAmount:Number(x.invoice_amount||0),points:Number(x.points_awarded||0),discount:0,createdAt:x.created_at})),
        ...(redemptions||[]).map(x=>({id:x.id,kind:'استبدال نقاط',kindKey:'redeem',branchId:x.branch_id,customerId:x.customer_id,employeeId:x.employee_id,invoice:x.invoice_number,invoiceAmount:Number(x.invoice_amount||0),points:Number(x.points_redeemed||0),discount:Number(x.discount_egp||0),createdAt:x.created_at}))
      ].sort((a,b)=>new Date(b.createdAt)-new Date(a.createdAt));
      rows.forEach(x=>{x.branch=branchMap.get(String(x.branchId))||'غير محدد';x.employee=employeeName(x.employeeId);x.customer=customerName(x.customerId)});
      const style='<style>.la-wrap{display:grid;gap:14px}.la-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(155px,1fr));gap:10px}.la-kpi{background:#fff;border:1px solid #e8e8e8;border-radius:13px;padding:14px}.la-kpi .label{font-size:13px;color:#777}.la-kpi .value{font-size:23px;font-weight:800;margin-top:5px}.la-filters{display:flex;gap:9px;flex-wrap:wrap;align-items:end}.la-field{display:grid;gap:5px;min-width:145px;flex:1}.la-field label{font-size:13px;color:#666}.la-field input,.la-field select{padding:10px;border:1px solid #ddd;border-radius:9px;font:inherit;background:#fff;min-width:0}.la-actions{display:flex;gap:8px;flex-wrap:wrap}.la-btn{border:0;border-radius:9px;padding:10px 13px;font:inherit;cursor:pointer;background:#4d3020;color:#fff}.la-btn.alt{background:#f0f0f0;color:#333}.la-muted{font-size:12px;color:#777}.la-table-wrap{overflow:auto}.la-operations-toggle{border:0;background:#f3f3f3;color:#333;border-radius:9px;padding:8px 12px;font:inherit;cursor:pointer;display:inline-flex;align-items:center;gap:7px}.la-operations-toggle .arrow{display:inline-block;transition:transform .18s ease}.la-operations-toggle[aria-expanded="false"] .arrow{transform:rotate(-90deg)}.la-table{width:100%;border-collapse:collapse;min-width:900px}.la-table th,.la-table td{padding:10px 9px;border-bottom:1px solid #eee;text-align:right;white-space:nowrap}.la-table th{background:#fafafa;position:sticky;top:0}.la-pill{display:inline-block;border-radius:20px;padding:4px 9px;background:#eef6f1;color:#176b53;font-size:12px}.la-pill.redeem{background:#fff3e8;color:#9a4d0a}.la-empty{padding:22px;text-align:center;color:#777}.la-branch-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:10px}.la-branch{border:1px solid #eee;border-radius:12px;padding:13px}.la-branch b{display:block;margin-bottom:8px}.la-branch div{display:flex;justify-content:space-between;gap:8px;padding:3px 0;font-size:13px}</style>';
      root.innerHTML=style+'<div class="la-wrap"><div class="card"><div class="head"><div><h2>⭐ متابعة نقاط العملاء</h2><div class="sub">متابعة عمليات إضافة النقاط واستبدالها المسجلة في الكاشير، حسب الفرع والموظف والفترة.</div></div><button class="btn light" id="laRefresh">↻ تحديث</button></div><div class="la-muted">هذا التقرير يعرض العمليات المسجلة فعليًا، وليس عدد مرات فتح أو مسح QR.</div></div><div class="la-kpis" id="laKpis"></div><div class="card"><div class="head"><h3>مقارنة الفروع</h3></div><div class="la-branch-grid" id="laBranches"></div></div><div class="card"><div class="head"><div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap"><h3 style="margin:0">العمليات</h3><button type="button" class="la-operations-toggle" id="laToggleOperations" aria-expanded="false" aria-controls="laOperationsContent"><span class="arrow">▼</span><span id="laToggleOperationsLabel">إظهار العمليات</span></button></div><div class="la-actions"><button class="la-btn alt" id="laReset">مسح الفلاتر</button><button class="la-btn" id="laCsv">تصدير Excel / CSV</button></div></div><div id="laOperationsContent" hidden><div class="la-filters"><div class="la-field"><label>من تاريخ</label><input type="date" id="laFrom"></div><div class="la-field"><label>إلى تاريخ</label><input type="date" id="laTo"></div><div class="la-field"><label>الفرع</label><select id="laBranch"><option value="">كل الفروع</option>'+(branches||[]).map(x=>'<option value="'+esc(x.id)+'">'+esc(x.name_ar)+'</option>').join('')+'</select></div><div class="la-field"><label>نوع العملية</label><select id="laKind"><option value="">الكل</option><option value="award">إضافة نقاط</option><option value="redeem">استبدال نقاط</option></select></div><div class="la-field"><label>الموظف</label><select id="laEmployee"><option value="">كل الموظفين</option>'+Array.from(new Map(rows.filter(x=>x.employeeId).map(x=>[String(x.employeeId),x.employee])).entries()).map(([id,name])=>'<option value="'+esc(id)+'">'+esc(name)+'</option>').join('')+'</select></div><div class="la-field"><label>بحث</label><input id="laSearch" placeholder="اسم العميل أو الموبايل أو الفاتورة"></div></div><div class="la-muted" id="laCount" style="margin:12px 0"></div><div class="la-table-wrap" id="laTable"></div></div></div><div class="la-muted">مصدر البيانات: counter_sale_point_awards و counter_sale_point_redemptions. لا يتم إجراء أي تعديل على أرصدة النقاط أو الفواتير من هذا التقرير.</div></div>';
      const ids=['laFrom','laTo','laBranch','laKind','laEmployee','laSearch'];
      const filtered=()=>{
        const from=document.getElementById('laFrom').value,to=document.getElementById('laTo').value,branch=document.getElementById('laBranch').value,kind=document.getElementById('laKind').value,employee=document.getElementById('laEmployee').value,q=document.getElementById('laSearch').value.trim().toLowerCase();
        let start=from?new Date(from+'T00:00:00').getTime():-Infinity,end=to?new Date(to+'T00:00:00').getTime()+86400000:Infinity;
        return rows.filter(x=>{const t=new Date(x.createdAt).getTime();return t>=start&&t<end&&(!branch||String(x.branchId)===branch)&&(!kind||x.kindKey===kind)&&(!employee||String(x.employeeId)===employee)&&(!q||[x.customer.name,x.customer.phone,x.invoice,x.employee,x.branch].some(v=>String(v||'').toLowerCase().includes(q)))});
      };
      let operationsExpanded=false;
      const setOperationsExpanded=expanded=>{operationsExpanded=expanded;const panel=document.getElementById('laOperationsContent'),button=document.getElementById('laToggleOperations'),label=document.getElementById('laToggleOperationsLabel');if(panel)panel.hidden=!expanded;if(button)button.setAttribute('aria-expanded',String(expanded));if(label)label.textContent=expanded?'إخفاء العمليات':'عرض العمليات';};
      const draw=()=>{
        const list=filtered(),issued=list.filter(x=>x.kindKey==='award'),used=list.filter(x=>x.kindKey==='redeem');
        const sum=(a,k)=>a.reduce((n,x)=>n+Number(x[k]||0),0);
        const customersCount=new Set(list.map(x=>String(x.customerId)).filter(Boolean)).size;
        document.getElementById('laKpis').innerHTML=[
          ['عمليات إضافة النقاط',num(issued.length)],['النقاط المضافة',num(sum(issued,'points'))],['قيمة فواتير الإضافة',money(sum(issued,'invoiceAmount'))],['عمليات الاستبدال',num(used.length)],['النقاط المستخدمة',num(sum(used,'points'))],['إجمالي الخصومات',money(sum(used,'discount'))],['عملاء لهم عمليات',num(customersCount)]
        ].map(x=>'<div class="la-kpi"><div class="label">'+x[0]+'</div><div class="value">'+x[1]+'</div></div>').join('');
        const bIds=Array.from(new Set((branches||[]).map(x=>String(x.id)).concat(list.map(x=>String(x.branchId||''))))).filter(Boolean);
        document.getElementById('laBranches').innerHTML=bIds.map(id=>{const br=list.filter(x=>String(x.branchId)===id),a=br.filter(x=>x.kindKey==='award'),r=br.filter(x=>x.kindKey==='redeem');return '<div class="la-branch"><b>'+esc(branchMap.get(id)||'فرع غير معروف')+'</b><div><span>عمليات إضافة</span><strong>'+num(a.length)+'</strong></div><div><span>نقاط مضافة</span><strong>'+num(sum(a,'points'))+'</strong></div><div><span>قيمة فواتير الإضافة</span><strong>'+money(sum(a,'invoiceAmount'))+'</strong></div><div><span>عمليات استبدال</span><strong>'+num(r.length)+'</strong></div><div><span>نقاط مستخدمة</span><strong>'+num(sum(r,'points'))+'</strong></div><div><span>خصومات</span><strong>'+money(sum(r,'discount'))+'</strong></div></div>'}).join('')||'<div class="la-empty">لا توجد بيانات للفترة المحددة.</div>';
        document.getElementById('laCount').textContent='عدد العمليات المعروضة: '+num(list.length);
        document.getElementById('laTable').innerHTML=list.length?'<table class="la-table"><thead><tr><th>التاريخ</th><th>العملية</th><th>الفرع</th><th>العميل</th><th>الموبايل</th><th>الفاتورة</th><th>قيمة الفاتورة</th><th>النقاط</th><th>الخصم</th><th>الموظف</th></tr></thead><tbody>'+list.map(x=>'<tr><td>'+dateTime(x.createdAt)+'</td><td><span class="la-pill '+(x.kindKey==='redeem'?'redeem':'')+'">'+x.kind+'</span></td><td>'+esc(x.branch)+'</td><td>'+esc(x.customer.name)+'</td><td>'+esc(x.customer.phone)+'</td><td>'+esc(x.invoice||'—')+'</td><td>'+money(x.invoiceAmount)+'</td><td>'+num(x.points)+'</td><td>'+money(x.discount)+'</td><td>'+esc(x.employee)+'</td></tr>').join('')+'</tbody></table>':'<div class="la-empty">لا توجد عمليات مطابقة للفلاتر.</div>';
      };
      ids.forEach(id=>document.getElementById(id).addEventListener('input',draw));
      document.getElementById('laToggleOperations').onclick=()=>setOperationsExpanded(!operationsExpanded);
      document.getElementById('laRefresh').onclick=()=>window.loyaltyActivityReport();
      document.getElementById('laReset').onclick=()=>{ids.forEach(id=>document.getElementById(id).value='');draw()};
      document.getElementById('laCsv').onclick=()=>{
        const list=filtered(),headers=['التاريخ','نوع العملية','الفرع','العميل','الموبايل','رقم الفاتورة','قيمة الفاتورة','النقاط','الخصم','الموظف'];
        const cells=list.map(x=>[dateTime(x.createdAt),x.kind,x.branch,x.customer.name,x.customer.phone,x.invoice,x.invoiceAmount,x.points,x.discount,x.employee]);
        const csv='\uFEFF'+[headers,...cells].map(row=>row.map(v=>'"'+String(v??'').replace(/"/g,'""')+'"').join(',')).join('\r\n');
        const blob=new Blob([csv],{type:'text/csv;charset=utf-8;'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='alban-falahi-loyalty-report.csv';a.click();URL.revokeObjectURL(url);
      };
      draw();
      if((awards||[]).length===1000||(redemptions||[]).length===1000){
        const n=document.createElement('div');n.className='notice';n.textContent='تنبيه: تم تحميل آخر 1000 سجل كحد أقصى لكل نوع عملية؛ قد توجد سجلات أقدم غير ظاهرة.';root.querySelector('.la-wrap').appendChild(n);
      }
    }catch(e){
      root.innerHTML='<div class="card"><h2>تعذر تحميل تقرير النقاط</h2><div class="notice bad">'+esc(e?.message||e)+'</div><p class="la-muted">لم يتم تغيير أي بيانات. لو استمرت المشكلة، نراجع صلاحية قراءة سجلات العمليات من واجهة الإدارة.</p><button class="btn light" onclick="window.loyaltyActivityReport()">إعادة المحاولة</button></div>';
      console.error('loyalty activity report',e);
    }
  };
})();