let state={files:[],devices:[],selected:new Set(),settings:{},pending:null};
const $=id=>document.getElementById(id);
function toast(s){$('toast').textContent=s;$('toast').classList.add('show');setTimeout(()=>$('toast').classList.remove('show'),2800);}
function size(n){return n<1048576?(n/1024).toFixed(1)+' KB':(n/1048576).toFixed(1)+' MB';}
function page(p){document.querySelectorAll('.page').forEach(x=>x.classList.remove('active'));$('page-'+p).classList.add('active');document.querySelectorAll('.nav').forEach(x=>x.classList.toggle('active',x.dataset.page===p));$('pageTitle').textContent={send:'إرسال الملفات',devices:'الأجهزة',settings:'الإعدادات',history:'سجل النقل'}[p];}
document.querySelectorAll('.nav').forEach(b=>b.onclick=()=>page(b.dataset.page));document.querySelectorAll('[data-goto]').forEach(b=>b.onclick=()=>page(b.dataset.goto));
function renderFiles(){$('fileList').innerHTML=state.files.length?state.files.map((f,i)=>`<div class="fileitem"><span>${esc(f.split(/[\\/]/).pop())}</span><span>${i+1}</span></div>`).join(''):'لم يتم اختيار ملفات بعد';}
function esc(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
function renderDevices(){
 const html=state.devices.length?state.devices.map(d=>`<div class="device-row"><div><b>${esc(d.name)}</b><div class="muted">${esc(d.ip)} · ${d.trusted?'موثوق':'غير موثوق'} ${d.blocked?'· محظور':''}</div></div><div><button class="secondary" data-block="${esc(d.ip)}">${d.blocked?'إلغاء الحظر':'حظر'}</button> <button class="danger" data-remove="${esc(d.ip)}">حذف</button></div></div>`).join(''):'لا توجد أجهزة محفوظة';
 $('deviceList').innerHTML=html;
 $('sendDevices').innerHTML=state.devices.length?state.devices.map(d=>`<div class="devicecheck"><label><input type="checkbox" data-select="${esc(d.ip)}" ${state.selected.has(d.ip)?'checked':''}> <span>${esc(d.name)}<small class="muted"><br>${esc(d.ip)}</small></span></label></div>`).join(''):'لا توجد أجهزة مضافة';
 document.querySelectorAll('[data-select]').forEach(x=>x.onchange=()=>x.checked?state.selected.add(x.dataset.select):state.selected.delete(x.dataset.select));
 document.querySelectorAll('[data-remove]').forEach(x=>x.onclick=async()=>{
  const ip=x.dataset.remove;
  state.devices=await window.iotc.removeDevice(ip);state.selected.delete(ip);renderDevices();
});
 document.querySelectorAll('[data-block]').forEach(x=>x.onclick=async()=>{const d=state.devices.find(y=>y.ip===x.dataset.block);state.devices=await window.iotc.blockDevice(d.ip,!d.blocked);renderDevices();});
}
function renderHistory(rows){$('historyList').innerHTML=rows.length?rows.map(x=>`<div class="history-row"><div><b>${esc(x.name||'(طلب)')}</b><div class="muted">${esc(x.direction||'')} · ${esc(x.ip||'')} · ${x.time?new Date(x.time).toLocaleString():''}</div></div><span>${esc(x.status||'')}</span></div>`).join(''):'لا توجد عمليات بعد';}
async function refresh(){const d=await window.iotc.initial();state.settings=d.settings;state.devices=d.devices;renderDevices();renderHistory(d.history);$('localIps').innerHTML=d.localIps.map(x=>`<span class="chip">${esc(x)}</span>`).join('');$('portLabel').textContent=d.settings.Port;$('port').value=d.settings.Port;$('requestTimeout').value=d.settings.RequestTimeoutSeconds||120;$('receiveFolder').value=d.settings.ReceiveFolder;$('autoAccept').checked=!!d.settings.AutoAcceptTrusted;$('notifications').checked=d.settings.NotificationsEnabled!==false;}
$('pickFiles').onclick=async()=>{state.files=[...new Set([...state.files,...await window.iotc.pickFiles()])];renderFiles();};
$('pickFolder').onclick=async()=>{const p=await window.iotc.pickFolder();if(p)toast('إرسال المجلدات غير متاح في هذه النسخة الأولية؛ اختر الملفات داخله حالياً.');};
const drop=$('drop');drop.ondragover=e=>{e.preventDefault();drop.classList.add('drag')};drop.ondragleave=()=>drop.classList.remove('drag');drop.ondrop=e=>{e.preventDefault();drop.classList.remove('drag');state.files.push(...[...e.dataTransfer.files].map(f=>f.path).filter(Boolean));renderFiles();};
$('addDevice').onclick=async()=>{try{state.devices=await window.iotc.addDevice($('deviceIp').value,$('deviceName').value);$('deviceIp').value='';$('deviceName').value='';renderDevices();toast('تمت إضافة الجهاز');}catch(e){toast(e.message);}};
$('clearFiles').onclick=()=>{state.files=[];renderFiles();};
$('sendBtn').onclick=async()=>{
 const ips=[...state.selected];
 if(!state.files.length||!ips.length)return toast('اختر ملفات وجهازاً مستقبلاً أولاً');
 $('sendBtn').disabled=true;$('transferProgress').classList.remove('hidden');
 $('progressFill').style.width='0%';$('progressPercent').textContent='0%';$('progressLabel').textContent='بدء الإرسال…';
 try{
   const r=await window.iotc.sendFiles(state.files,ips,$('sendPin').value);
   const ok=r.filter(x=>x.ok).length;
   $('progressFill').style.width='100%';$('progressPercent').textContent='100%';
   $('progressLabel').textContent=`اكتمل ${ok} من ${r.length}`;
   toast(`اكتمل الإرسال: ${ok} من ${r.length}`);
 }catch(e){toast(e.message);}
 finally{$('sendBtn').disabled=false;}
};
$('chooseFolder').onclick=async()=>{const p=await window.iotc.chooseFolder();if(p)$('receiveFolder').value=p;};
$('saveSettings').onclick=async()=>{try{const s=await window.iotc.saveSettings( {Port:Number($('port').value),RequestTimeoutSeconds:Number($('requestTimeout').value),ReceiveFolder:$('receiveFolder').value,AutoAcceptTrusted:$('autoAccept').checked,NotificationsEnabled:$('notifications').checked});$('portLabel').textContent=s.Port;toast('تم حفظ الإعدادات');}catch(e){toast(e.message);}};
$('savePin').onclick=async()=>{try{await window.iotc.setPin($('pin').value);$('pin').value='';toast('تم حفظ PIN');}catch(e){toast(e.message);}};
$('exportHistory').onclick=async()=>{
 try{
   const r=await window.iotc.exportHistory();
   if(!r.canceled)toast('تم تصدير سجل النقل');
 }catch(e){toast('فشل تصدير السجل: '+e.message);}
};
window.iotcAskIncoming=async req=>new Promise(resolve=>{state.pending=resolve;$('incomingInfo').textContent=`الجهاز: ${req.device} (${req.ip}) · الملف: ${req.name} · الحجم: ${size(req.size)}. هل تريد استلامه؟`;$('incoming').classList.remove('hidden');});
function answer(v){$('incoming').classList.add('hidden');if(state.pending){state.pending(v);state.pending=null;}}
$('deny').onclick=()=>answer('deny');$('accept').onclick=()=>answer('accept');$('trust').onclick=()=>answer('trust');
window.iotc.onEvent(e=>{
 if(e.type==='error')toast(e.message);
 if(e.type==='complete')toast('اكتمل النقل: '+e.name);
 if(e.type==='progress' && e.total>0){
   const pct=Math.max(0,Math.min(100,Math.floor(e.done/e.total*100)));
   $('transferProgress').classList.remove('hidden');
   $('progressFill').style.width=pct+'%';$('progressPercent').textContent=pct+'%';
   $('progressLabel').textContent=(e.direction==='upload'?'إرسال: ':'استلام: ')+e.name;
 }
 if(e.type==='history')renderHistory(e.rows||[]);
});
refresh().catch(e=>toast(e.message));