'use strict';
const $=id=>document.getElementById(id);
let profiles=[],activeProfile=null,progressTimer=null,snapshotList=[],diffResult=null,diffPage=1,editingProfileId=null;
let currentView='instances',importMode='batch',previewDescription='',previewAuditResult=null;
let auditResult=null,reportList=[],reportPage=1,reportDetail=null,reportRowPage=1,snapshotPage=1;
let session='',busy=false,groups=[],page=1,total=0,preview=null,previewPage=1,lastReport='';
const statusNames={planned:'计划新增',unchanged:'配置一致',conflict:'配置冲突'};
let messageTimer;
function message(s,error=false){clearTimeout(messageTimer);$('message').textContent=s;$('message').className=error?'error':'';$('message').hidden=false;if(!busy)messageTimer=setTimeout(()=>{$('message').hidden=true},8000)}
function setBusy(v){busy=v;document.querySelectorAll('button,input,select,textarea').forEach(e=>{if(v){e.dataset.previousDisabled=e.disabled?'1':'0';e.disabled=true}else if('previousDisabled' in e.dataset){e.disabled=e.dataset.previousDisabled==='1';delete e.dataset.previousDisabled}});if(!v)updateApply()}
async function task(fn){if(busy)return;setBusy(true);message('正在处理，请勿重复提交…');try{await fn();if($('message').textContent==='正在处理，请勿重复提交…')$('message').hidden=true}catch(e){const detail=e.message||String(e);if(currentView==='import')showImportError(detail);message(detail,true)}finally{setBusy(false);if(!$('message').hidden){clearTimeout(messageTimer);messageTimer=setTimeout(()=>{$('message').hidden=true},10000)}}}
async function call(action){const headers={'Content-Type':'application/json'};if(session)headers['X-TenSunS-Session']=session;
 const r=await fetch('/api/action',{method:'POST',headers,body:JSON.stringify(action),cache:'no-store',credentials:'same-origin'});
 const raw=await r.text();let d;try{d=JSON.parse(raw)}catch{d={error:raw.slice(0,300)||'响应不是 JSON'}}
 if(r.status===401&&action.action!=='login'){reset();throw Error('会话已失效，请重新登录')}
 if(!r.ok)throw Error('HTTP '+r.status+'：'+(d.error||'操作失败'));return d}
function reset(){clearVmagent();$('vmagentUrl').value='';invalidate();clearProfileForm();auditResult=null;reportList=[];reportDetail=null;reportPage=reportRowPage=snapshotPage=1;$('auditCard').hidden=true;$('auditDetails').replaceChildren();$('reportDetail').hidden=true;$('reportDetailBody').replaceChildren();for(const id of ['portFilter','reportQuery','reportFilter','reportRowQuery','snapshotSearch','snapshotScope','diffQuery','diffField','exportSearch'])$(id).value='';$('exportScope').value='all';$('exportPicker').hidden=true;currentView='instances';importMode='batch';session='';activeProfile=null;snapshotList=[];diffResult=null;$('diffResult').hidden=true;['snapshotsBody','diffBody','diffCounts','sourceSnapshot','targetSnapshot','snapshotGroups','diffGroups'].forEach(id=>$(id).replaceChildren());groups=[];page=1;total=0;preview=null;lastReport='';$('workspace').hidden=true;$('login').hidden=false;$('logout').hidden=true;$('connection').textContent='未连接';$('password').value='';$('importText').value='';$('importFile').value='';$('query').value='';$('singleName').value='';$('singleId').value='';$('singleAddress').value='';$('singleTags').value='[]';$('singleMeta').value='{}';['instancesBody','previewBody','reportsBody','exportGroups','group'].forEach(id=>$(id).replaceChildren());$('previewCard').hidden=true;$('resultCard').hidden=true;$('singleCard').hidden=true;$('batchCard').hidden=false;$('groupCount').textContent='—';$('instanceCount').textContent='—';$('matchCount').textContent='—'}
function show(view,mode='batch'){
 // Every import entry starts a new UI flow. No stale preview, confirmation or result
 // can carry from single-instance, batch or cross-environment sync to another flow.
 if(currentView==='import'||view==='import'){
  invalidate();lastReport='';$('resultCard').hidden=true;$('previewBody').replaceChildren();$('resultSummary').textContent='';
 }
 if(view==='import'){
  importMode=mode;
  $('batchCard').hidden=mode!=='batch';$('singleCard').hidden=mode!=='single';
  $('importHeading').textContent=mode==='single'?'新增单个实例':mode==='sync'?'跨环境新增同步':'批量导入';
  $('importDescription').textContent=mode==='single'?'填写单个实例配置，预览并确认后新增。':mode==='sync'?'检查同步来源、目标及导入计划。':'先校验并预览，明确确认后才写入 TenSunS。';
  $('backFromImport').hidden=mode==='batch';
  if(mode==='single')$('singleForm').reset();
 }
 if(currentView==='profiles'&&view!=='profiles')clearProfileForm();
 currentView=view;
 document.querySelectorAll('.content>section').forEach(x=>x.hidden=x.id!=='view-'+view);
 document.querySelectorAll('.nav').forEach(x=>x.classList.toggle('active',x.dataset.view===(view==='import'&&mode==='single'?'instances':view==='import'&&mode==='sync'?'diff':view)))
}
function cell(tr,value,cls){const td=document.createElement('td');td.textContent=value==null?'':String(value);if(cls)td.className=cls;tr.append(td);return td}
function row(body,values){const tr=document.createElement('tr');values.forEach(x=>cell(tr,x));body.append(tr);return tr}
function contains(value,q){return JSON.stringify(value??'').toLowerCase().includes(q.trim().toLowerCase())}
function compactDetails(td,label,value){const d=document.createElement('details'),s=document.createElement('summary'),pre=document.createElement('pre');s.textContent=label;pre.textContent=JSON.stringify(value,null,2);d.append(s,pre);td.append(d);}
function actionButton(text,fn,cls){const b=document.createElement('button');b.type='button';b.textContent=text;if(cls)b.className=cls;b.onclick=fn;return b;}
function empty(body,text,span){const tr=row(body,[text]);tr.firstChild.colSpan=span;tr.firstChild.className='empty';}
function localPage(items,p,size){const pages=Math.max(1,Math.ceil(items.length/size));p=Math.min(Math.max(1,p),pages);return {p,pages,rows:items.slice((p-1)*size,p*size),total:items.length};}
function download(filename,content,encoding){if(encoding==='base64')content=Uint8Array.from(atob(content),c=>c.charCodeAt(0));const u=URL.createObjectURL(new Blob([content],{type:'application/octet-stream'}));const a=document.createElement('a');a.href=u;a.download=filename;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),2000)}
async function loadGroups(){const d=await call({action:'groups'});groups=d.groups;const old=$('group').value;const selected=new Set(Array.from($('exportGroups').querySelectorAll('input:checked'),e=>e.value));$('group').replaceChildren(new Option('全部服务组',''));$('exportGroups').replaceChildren();for(const g of groups){$('group').append(new Option(g.name+' ('+g.count+')',g.name));const label=document.createElement('label'),c=document.createElement('input');c.type='checkbox';c.value=g.name;c.checked=selected.has(g.name);label.append(c,document.createTextNode(g.name+' ('+g.count+')'));$('exportGroups').append(label)}if(groups.some(g=>g.name===old))$('group').value=old;$('groupCount').textContent=groups.length.toLocaleString();$('instanceCount').textContent=groups.reduce((s,g)=>s+g.count,0).toLocaleString();renderExport()}
async function loadInstances(){const size=Number($('pageSize').value),query=$('query').value,service=$('group').value||null;const params={action:'instances',service,query,port:$('portFilter').value===''?null:Number($('portFilter').value),sort:$('instanceSort').value,desc:$('instanceOrder').value==='desc',page,page_size:size};let d=await call(params);total=d.total;const pages=Math.max(1,Math.ceil(total/size));if(page>pages){page=pages;d=await call({...params,page});total=d.total}
 const body=$('instancesBody');body.replaceChildren();for(const r of d.rows){const tr=row(body,[r.name,r.ID,r.address,r.port]);cell(tr,r.tags.join(', ')||'—');compactDetails(cell(tr,''),Object.keys(r.meta).length+' 个字段',r.meta);}
 if(!d.rows.length){const tr=row(body,['没有匹配的实例']);tr.firstChild.colSpan=6}
 $('instanceJump').max=Math.max(1,Math.ceil(total/size));$('instanceJump').value=page;$('matchCount').textContent=total.toLocaleString();$('pageInfo').textContent='共 '+total.toLocaleString()+' 条 · '+page+' / '+Math.max(1,Math.ceil(total/size))+' 页';setPager('previous',page<=1);setPager('next',page*size>=total)}
function setPager(id,disabled){const e=$(id);if(busy){e.dataset.previousDisabled=disabled?'1':'0';e.disabled=true}else e.disabled=disabled}
function updateApply(){const conflicts=preview?.counts?.conflict||0;const planned=preview?.counts?.planned||0;$('apply').disabled=busy||!preview||!!preview.write_blocked||!$('confirm').checked||planned===0||(conflicts>0&&!$('skip').checked)}
function showImportError(detail){$('importErrorText').textContent=detail;$('importError').hidden=false}
function clearImportError(){$('importError').hidden=true;$('importErrorText').textContent=''}
function invalidate(){preview=null;previewDescription='';previewAuditResult=null;clearImportError();$('previewWarning').hidden=true;$('previewAuditPanel').hidden=true;$('previewApplyNotice').hidden=true;$('previewCard').hidden=true;$('confirm').checked=false;$('skip').checked=false;updateApply()}
function renderPreviewWarning(d){
 const blocked=!!d.write_blocked,c=d.consistency||{};
 $('previewWarning').hidden=!blocked;$('previewApplyNotice').hidden=!blocked;
 $('previewAuditPanel').hidden=true;previewAuditResult=null;$('previewAuditDetails').replaceChildren();
 $('previewWarningCounts').hidden=!(blocked&&c.status==='mismatch');
 $('previewWarningText').textContent=c.status==='mismatch'?'原生自建主机与 Catalog 的 Meta 数据不一致，可能存在缺失或配置差异。即使实例总数相同，也可能存在差异。':c.status==='query_failed'?'无法完成原生自建主机查询，无法确认数据完整性。':'远端数据一致性无法确认。';
 for(const [id,key] of [['previewNativeCount','native_count'],['previewCatalogCount','catalog_count'],['previewNativeOnly','native_only_count'],['previewCatalogOnly','catalog_only_count']])$(id).textContent=c[key]??'—';
 $('previewWarningRaw').textContent=d.write_blocked||'';
}
$('previewAudit').onclick=()=>task(async()=>{
 const d=await call({action:'audit'});previewAuditResult=d;const s=d.selfnodes;
 $('previewAuditSummary').textContent='诊断为当前远端只读结果；不会解除导入限制。'+(s.error?' 原生查询失败：'+s.error:' Agent '+s.native_count+' / Catalog '+s.catalog_count+' · '+(s.consistent?'一致':'不一致'))+' · ID 冲突组 '+d.collisions.length;
 const body=$('previewAuditDetails');body.replaceChildren();
 for(const [label,value] of [['原生独有（Meta）',s.native_only||[]],['Catalog 独有',s.catalog_only||[]],['全局 ID 冲突',d.collisions]]){const div=document.createElement('div');compactDetails(div,label+' ('+value.length+' 组)',value);body.append(div)}
 $('previewAuditPanel').hidden=false;
});
$('previewAuditDownload').onclick=()=>{if(previewAuditResult)download('tensuns-audit.json',JSON.stringify(previewAuditResult,null,2))};
$('previewRecheck').onclick=()=>task(async()=>{
 if(!preview)return;const ticket=preview.ticket,description=previewDescription;
 // Never reuse a ticket after the server starts rebuilding the plan.
 try{const d=await call({action:'recheck_preview',ticket});showPreview(d,description)}
 catch(e){invalidate();throw e}
});
const previewReasons={case_conflict:'大小写冲突',ambiguous:'ID 歧义',id_conflict:'配置冲突'};
function filteredPreview(){
 if(!preview)return [];
 const status=$('previewFilter').value,group=$('previewGroup').value,reason=$('previewReason').value,q=$('previewQuery').value.trim();
 return preview.entries.filter(e=>(!status||e.status===status)&&(!group||e.instance.name===group)&&(!reason||e.reason===reason)&&(!q||contains([e,statusNames[e.status],previewReasons[e.reason]],q)));
}
function resetPreviewFilters(status=''){
 $('previewFilter').value=status;$('previewGroup').value='';$('previewReason').value='';$('previewQuery').value='';previewPage=1;
}
function renderPreview(){
 if(!preview)return;
 const p=localPage(filteredPreview(),previewPage,Number($('previewSize').value));previewPage=p.p;
 const body=$('previewBody');body.replaceChildren();
 for(const entry of p.rows){
  const tr=document.createElement('tr');
  if(entry.status==='conflict')tr.className='preview-conflict';
  cell(tr,statusNames[entry.status]||entry.status,'status-'+entry.status);
  for(const v of [entry.instance.name,entry.instance.ID,entry.instance.address,entry.instance.port,[entry.existing_groups.join(', '),previewReasons[entry.reason],(entry.existing_ids||[]).join(', ')].filter(Boolean).join('\n')])cell(tr,v);
  body.append(tr);
 }
 if(!p.rows.length)empty(body,'没有匹配的导入记录',6);
 $('previewMatch').textContent='全部 '+preview.entries.length.toLocaleString()+' 条 · 匹配 '+p.total.toLocaleString()+' 条 · 当前显示 '+(p.total?((p.p-1)*Number($('previewSize').value)+1)+'–'+((p.p-1)*Number($('previewSize').value)+p.rows.length):'0')+' 条';
 $('previewPage').textContent=p.p+' / '+p.pages;
 $('previewJump').max=p.pages;$('previewJump').value=p.p;
 for(const b of document.querySelectorAll('[data-preview-status]'))b.setAttribute('aria-pressed',String(b.dataset.previewStatus===$('previewFilter').value));
 setPager('previewPrev',p.p<=1);setPager('previewNext',p.p>=p.pages);setPager('previewGo',p.pages<=1);setPager('previewDownload',p.total===0);
}
function showPreview(d,description=''){clearImportError();preview=d;previewDescription=description;$('confirm').checked=false;$('skip').checked=false;renderPreviewWarning(d);$('previewGroup').replaceChildren(new Option('全部服务组',''),...[...new Set(d.entries.map(e=>e.instance.name))].sort().map(g=>new Option(g,g)));$('previewSize').value='50';resetPreviewFilters(d.counts.conflict?'conflict':'');for(const [id,k] of [['planned','planned'],['unchanged','unchanged'],['conflicts','conflict']])$(id).textContent=preview.counts[k]||0;$('previewInfo').textContent=(description?description+' · ':'')+'共 '+preview.entries.length+' 条，预览有效期 10 分钟。执行前重新核对远端配置。'+(d.counts.conflict?' 已默认显示配置冲突，可切换全部状态。':'')+(d.write_blocked?' 当前仅供查看，禁止执行；请查看上方告警。':'');$('previewCard').hidden=false;renderPreview();updateApply();message(d.write_blocked?'预览完成，但数据一致性检查未通过，禁止写入':'预览完成，尚未写入远端',!!d.write_blocked)}
async function makePreview(format,content){invalidate();$('resultCard').hidden=true;showPreview(await call({action:'preview',format,content}))}
const taskNames={completed:'已完成',failed:'失败',interrupted:'已中断',running:'执行中'};
const reportNames={...statusNames,submitting:'提交中',accepted:'已接受',verified:'已验证',unverified:'未验证',failed_or_uncertain:'失败或不确定',not_attempted:'未执行'};
async function loadReports(){const d=await call({action:'reports'});reportList=d.reports;reportPage=1;reportDetail=null;$('reportDetail').hidden=true;renderReports()}
function renderReports(){const q=$('reportQuery').value,filter=$('reportFilter').value;const p=localPage(reportList.filter(r=>(!filter||r.state===filter)&&contains([r,dateText(r.created)],q)),reportPage,20);reportPage=p.p;const body=$('reportsBody');body.replaceChildren();for(const x of p.rows){const tr=row(body,[x.id,dateText(x.created),taskNames[x.state]||x.state,x.source?.snapshot_id||'—',x.exit_code??'—']);cell(tr,'').append(actionButton('查看明细',()=>task(()=>openReport(x.id))),actionButton('下载',()=>task(async()=>{const r=await call({action:'report',id:x.id});download(r.filename,r.content)})));}if(!p.rows.length)empty(body,'没有匹配任务',6);$('reportSummary').textContent='共 '+reportList.length+' 个任务 · 匹配 '+p.total+' 个';$('reportPage').textContent=p.p+' / '+p.pages;setPager('reportPrev',p.p<=1);setPager('reportNext',p.p>=p.pages)}
async function openReport(id){const r=await call({action:'report',id});const latest=new Map();let invalid=0;for(const line of r.content.split(/\r?\n/)){if(!line.trim())continue;try{const x=JSON.parse(line);if(typeof x.ID!=='string'||typeof x.status!=='string'){invalid++;continue}latest.set(x.ID,{...latest.get(x.ID),...x})}catch{invalid++}}reportDetail={...r,rows:[...latest.values()],invalid};reportRowPage=1;$('reportTitle').textContent='任务明细 · '+id;$('reportRowQuery').value='';$('reportRowFilter').replaceChildren(new Option('全部',''),...[...new Set(reportDetail.rows.map(x=>x.status))].map(s=>new Option(reportNames[s]||s,s)));$('reportDetail').hidden=false;renderReportDetail();$('reportDetail').scrollIntoView({block:'start'})}
function renderReportDetail(){if(!reportDetail)return;const filter=$('reportRowFilter').value,q=$('reportRowQuery').value,p=localPage(reportDetail.rows.filter(r=>(!filter||r.status===filter)&&contains(r,q)),reportRowPage,50);reportRowPage=p.p;const body=$('reportDetailBody');body.replaceChildren();for(const r of p.rows)row(body,[r.ID,r.service,reportNames[r.status]||r.status,r.phase,(r.existing_groups||[]).join(', ')]);if(!p.rows.length)empty(body,'没有匹配记录',5);const counts={};for(const r of reportDetail.rows)counts[r.status]=(counts[r.status]||0)+1;$('reportDetailSummary').textContent='最终记录 '+reportDetail.rows.length+' · 匹配 '+p.total+' · '+Object.entries(counts).map(([k,v])=>(reportNames[k]||k)+': '+v).join(' / ')+(reportDetail.invalid?' · 无法解析 '+reportDetail.invalid+' 行':'');$('reportRowPage').textContent=p.p+' / '+p.pages;setPager('reportRowPrev',p.p<=1);setPager('reportRowNext',p.p>=p.pages)}
$('reportQuery').oninput=$('reportFilter').onchange=()=>{reportPage=1;renderReports()};$('reportPrev').onclick=()=>{reportPage--;renderReports()};$('reportNext').onclick=()=>{reportPage++;renderReports()};
$('reportRowQuery').oninput=$('reportRowFilter').onchange=()=>{reportRowPage=1;renderReportDetail()};$('reportRowPrev').onclick=()=>{reportRowPage--;renderReportDetail()};$('reportRowNext').onclick=()=>{reportRowPage++;renderReportDetail()};$('reportClose').onclick=()=>{$('reportDetail').hidden=true;reportDetail=null};$('reportDetailDownload').onclick=()=>{if(reportDetail)download(reportDetail.filename,reportDetail.content)};
$('loginForm').addEventListener('submit',e=>{e.preventDefault();task(async()=>{let password=$('password').value;$('password').value='';try{const d=await call({action:'login',username:$('username').value.trim(),password,url:$('target').value.trim(),profile_id:$('profileSelect').value});session=d.session;activeProfile=d.profile}finally{password=''}$('login').hidden=true;$('workspace').hidden=false;$('logout').hidden=false;$('connection').textContent='已连接 · '+activeProfile.name+' · '+activeProfile.url;show('instances');await loadProfiles(activeProfile.id);await loadGroups();await loadInstances();message('TenSunS 登录成功')})});
$('logout').addEventListener('click',()=>task(async()=>{try{await call({action:'logout'})}finally{reset()}}));
document.querySelectorAll('.nav').forEach(e=>e.addEventListener('click',()=>task(async()=>{show(e.dataset.view);if(e.dataset.view==='reports')await loadReports();if(e.dataset.view==='profiles')await loadProfiles();if(['snapshots','diff'].includes(e.dataset.view))await loadSnapshots()})));
$('refresh').onclick=()=>task(async()=>{page=1;await loadGroups();await loadInstances()});
$('searchForm').onsubmit=e=>{e.preventDefault();task(async()=>{page=1;await loadInstances()})};
$('group').onchange=$('pageSize').onchange=$('instanceSort').onchange=$('instanceOrder').onchange=()=>task(async()=>{page=1;await loadInstances()});
$('clearInstances').onclick=()=>task(async()=>{for(const id of ['group','query','portFilter'])$(id).value='';$('instanceSort').value='service';$('instanceOrder').value='asc';page=1;await loadInstances()});
$('instanceGo').onclick=()=>task(async()=>{page=Math.max(1,Math.min(Number($('instanceJump').max)||1,Math.floor(Number($('instanceJump').value))||1));await loadInstances()});
$('audit').onclick=()=>task(async()=>{auditResult=null;$('auditCard').hidden=true;const d=await call({action:'audit'});auditResult=d;$('auditCard').hidden=false;const s=d.selfnodes;$('auditSummary').textContent='大小写/重复 ID 冲突组：'+d.collisions.length+'；'+(s.error?'原生自建主机查询失败：'+s.error:'原生 '+s.native_count+' / Catalog '+s.catalog_count+' · '+(s.consistent?'一致':'不一致，写入受保护'));const body=$('auditDetails');body.replaceChildren();for(const [label,value] of [['冲突候选',d.collisions],['原生独有（Meta）',s.native_only||[]],['Catalog 独有',s.catalog_only||[]]]){const div=document.createElement('div');compactDetails(div,label+' ('+value.length+')',value);body.append(div)}});
$('auditClose').onclick=()=>{$('auditCard').hidden=true};$('auditDownload').onclick=()=>{if(auditResult)download('tensuns-audit.json',JSON.stringify(auditResult,null,2))};
$('previous').onclick=()=>task(async()=>{if(page>1)page--;await loadInstances()});
$('next').onclick=()=>task(async()=>{if(page*Number($('pageSize').value)<total)page++;await loadInstances()});
$('addOne').onclick=()=>{if(busy)return;show('import','single');$('singleName').value=$('group').value;$('singleId').focus()};
$('backFromImport').onclick=()=>{if(!busy)show(importMode==='sync'?'diff':'instances')};
$('importFile').onchange=()=>{invalidate();const f=$('importFile').files[0];if(f){const ext=f.name.split('.').pop().toLowerCase();if(['txt','csv','json','jsonl','xlsx'].includes(ext))$('importFormat').value=ext}};
$('importText').oninput=$('importFormat').onchange=invalidate;
$('singleForm').addEventListener('input',invalidate);
$('importForm').onsubmit=e=>{e.preventDefault();task(async()=>{const f=$('importFile').files[0];if(f&&f.size>8*1024*1024)throw Error('文件最大 8 MiB（浏览器上传限制）');let content;if($('importFormat').value==='xlsx'){if(!f)throw Error('请选择 XLSX 文件');const bytes=new Uint8Array(await f.arrayBuffer());let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));content=btoa(binary)}else content=f?await f.text():$('importText').value;if(!content.trim())throw Error('请选择文件或输入配置');if(content.length>12*1024*1024)throw Error('配置内容过大');await makePreview($('importFormat').value,content)})};
$('singleForm').onsubmit=e=>{e.preventDefault();task(async()=>{const r={ID:$('singleId').value.trim(),name:$('singleName').value.trim(),address:$('singleAddress').value.trim(),port:Number($('singlePort').value),tags:JSON.parse($('singleTags').value||'[]'),meta:JSON.parse($('singleMeta').value||'{}')};await makePreview('json',JSON.stringify([r]))})};
$('template').onclick=()=>{const f=$('importFormat').value;if(f==='xlsx'){task(async()=>{const d=await call({action:'template'});download(d.filename,d.content,d.encoding)});return;}const r={ID:'switch-01',name:'snmp_exporter',address:'192.0.2.11',port:161,tags:[],meta:{vendor:'huawei'}};const samples={txt:'# ServiceName|InstanceID|IP|Port|Tags|Meta\nsnmp_exporter|switch-01|192.0.2.11|161||vendor=huawei\n',csv:'ServiceName,InstanceID,IP,Port,Tags,Meta\nsnmp_exporter,switch-01,192.0.2.11,161,[],"{""vendor"":""huawei""}"\n',json:JSON.stringify([r],null,2)+'\n',jsonl:JSON.stringify(r)+'\n'};download('instances.'+f,samples[f])};
$('confirm').onchange=$('skip').onchange=updateApply;
function changePreviewFilter(){previewPage=1;renderPreview()}
$('previewQuery').oninput=$('previewFilter').onchange=$('previewGroup').onchange=$('previewReason').onchange=$('previewSize').onchange=changePreviewFilter;
for(const b of document.querySelectorAll('[data-preview-status]'))b.onclick=()=>{if(!preview)return;const selected=b.dataset.previewStatus;const next=$('previewFilter').value===selected?'':selected;resetPreviewFilters(next);renderPreview()};
$('previewClear').onclick=()=>{resetPreviewFilters();renderPreview()};
$('previewPrev').onclick=()=>{previewPage--;renderPreview()};
$('previewNext').onclick=()=>{previewPage++;renderPreview()};
$('previewGo').onclick=()=>{previewPage=Math.floor(Number($('previewJump').value))||1;renderPreview()};
$('previewJump').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();$('previewGo').click()}};
$('previewDownload').onclick=()=>{const entries=filteredPreview();if(entries.length)download('import-preview-filtered.json',JSON.stringify(entries,null,2))};
$('apply').onclick=()=>task(async()=>{if(!preview||preview.write_blocked||!$('confirm').checked)return;const ticket=preview.ticket,skip=$('skip').checked;invalidate();let d;progressTimer=setInterval(async()=>{try{const r=await fetch('/api/progress',{headers:{'X-TenSunS-Session':session},cache:'no-store'});const x=await r.json();if(x.running)message('执行中 · '+Object.entries(x.counts).map(([k,n])=>k+': '+n).join(' / '))}catch{}},1000);try{d=await call({action:'apply',ticket,confirm:true,skip_conflicts:skip})}finally{clearInterval(progressTimer)}lastReport=d.report||'';$('resultCard').hidden=false;$('resultSummary').textContent=(d.exit_code===0?'执行完成':'执行失败或结果未完全验证，请先核对报告')+' · '+Object.entries(d.counts).map(([k,n])=>k+': '+n).join(' / ')+(d.message?' · '+d.message:'');setPager('downloadResult',!lastReport);message(d.exit_code===0?'执行完成，请查看报告':'存在失败或未验证结果，请查看报告',d.exit_code!==0);await loadGroups()});
$('downloadResult').onclick=()=>{if(lastReport)download('import-result.jsonl',lastReport)};
$('exportRefresh').onclick=()=>task(loadGroups);
function exportSelected(){return Array.from($('exportGroups').querySelectorAll('input:checked'),x=>x.value)}
function renderExport(){const all=$('exportScope').value==='all',q=$('exportSearch').value.toLowerCase().trim();$('exportPicker').hidden=all;for(const label of $('exportGroups').querySelectorAll('label'))label.hidden=!label.querySelector('input').value.toLowerCase().includes(q);const names=new Set(exportSelected()),chosen=all?groups:groups.filter(g=>names.has(g.name));$('exportSummary').textContent=(all?'全部':'已选')+' '+chosen.length+' 个服务组 · 预计 '+chosen.reduce((n,g)=>n+g.count,0)+' 条实例'+(!all&&!chosen.length?' · 请至少选择一个服务组':'')}
$('exportScope').onchange=$('exportSearch').oninput=renderExport;$('exportGroups').onchange=renderExport;
$('selectAll').onclick=()=>{for(const l of $('exportGroups').querySelectorAll('label'))if(!l.hidden)l.querySelector('input').checked=true;renderExport()};
$('clearSelection').onclick=()=>{$('exportGroups').querySelectorAll('input').forEach(x=>x.checked=false);renderExport()};
$('exportForm').onsubmit=e=>{e.preventDefault();task(async()=>{const all=$('exportScope').value==='all',services=all?[]:exportSelected();if(!all&&!services.length)throw Error('请至少选择一个服务组；不会自动改为全量导出');const d=await call({action:'export',format:$('exportFormat').value,services});download(d.filename,d.content,d.encoding);message('已导出 '+d.count+' 条实例')})};
$('reportRefresh').onclick=()=>task(loadReports);
function clearProfileForm(){
 editingProfileId=null;$('profileForm').reset();$('profileHeading').textContent='新增连接';
 $('profileUrl').readOnly=false;$('profileUser').readOnly=false;$('profileSave').textContent='保存连接';
 $('profileCancel').hidden=true;$('profileEditHint').hidden=true;
}
function editProfile(p){
 if(busy)return;editingProfileId=p.id;$('profileHeading').textContent='修改连接';
 $('profileName').value=p.name;$('profileUrl').value=p.url;$('profileUser').value=p.username;
 const active=p.id===activeProfile?.id;
 $('profileUrl').readOnly=active;$('profileUser').readOnly=active;
 $('profileEditHint').textContent=active?'当前连接仅可修改名称。请切换连接后修改地址或用户名。':'如已有历史数据，仅可修改名称。';
 $('profileEditHint').hidden=false;$('profileSave').textContent='保存修改';$('profileCancel').hidden=false;
 $('profileName').focus();
}
function renderProfiles(){
 const body=$('profilesBody');body.replaceChildren();
 for(const p of profiles){
  const active=p.id===activeProfile?.id;
  const tr=row(body,[p.name,p.url,p.username,active?'当前连接':'未连接']);
  const td=cell(tr,'');
  const remove=actionButton('删除',()=>{
   if(busy||!window.confirm('删除本地连接「'+p.name+'」？不会删除远端实例或磁盘历史数据，但该连接的历史记录将不再出现在控制台中。'))return;
   task(async()=>{await call({action:'delete_profile',id:p.id,confirm:true});if(editingProfileId===p.id)clearProfileForm();invalidate();await loadProfiles();message('连接已删除')});
  },'danger');
  remove.disabled=active;remove.title=active?'请先切换到其他连接':'删除本地连接配置';
  td.append(actionButton('修改',()=>editProfile(p)),remove);
 }
 if(!profiles.length)empty(body,'暂无保存的连接',5);
}
async function loadProfiles(preferred){
 const r=await fetch('/api/info',{cache:'no-store'});if(!r.ok)throw Error('无法读取连接配置');
 const d=await r.json();profiles=d.profiles;
 if(activeProfile){const p=profiles.find(p=>p.id===activeProfile.id);if(p){activeProfile=p;$('connection').textContent='已连接 · '+p.name+' · '+p.url;}}
 const sel=$('profileSelect'),old=preferred||sel.value;
 sel.replaceChildren(...profiles.map(p=>new Option(p.name+' · '+p.url,p.id)));
 sel.value=profiles.some(p=>p.id===old)?old:d.default_id;renderProfile();
 $('version').textContent='V'+d.version;
 if(editingProfileId&&!profiles.some(p=>p.id===editingProfileId))clearProfileForm();
 renderProfiles();
}
function renderProfile(){const p=profiles.find(p=>p.id===$('profileSelect').value);if(p){$('target').value=p.url;$('username').value=p.username;$('password').value=''}}
$('profileSelect').onchange=renderProfile;
$('target').oninput=$('username').oninput=()=>{$('password').value=''};
$('profileCancel').onclick=clearProfileForm;
$('profileRefresh').onclick=()=>task(async()=>{clearProfileForm();await loadProfiles()});
$('profileForm').onsubmit=e=>{e.preventDefault();task(async()=>{
 const id=editingProfileId,fields={name:$('profileName').value,url:$('profileUrl').value,username:$('profileUser').value};
 await call(id?{action:'update_profile',id,...fields}:{action:'add_profile',...fields});
 clearProfileForm();await loadProfiles();message(id?'连接已修改':'连接已保存，退出后可切换');
})};
function dateText(n){return new Date(n*1000).toLocaleString()}
function snapshotRef(value){if(!value)return null;const x=snapshotList.find(s=>s.id===value);if(!x)throw Error('快照不存在，请刷新');return {profile_id:x.profile_id,snapshot_id:x.id}}
function selected(id){return Array.from($(id).selectedOptions,o=>o.value)}
function snapshotTitle(s){return s.profile_name+' / '+s.label+' / '+dateText(s.created)+' / '+s.count+' 条'}
function refreshDiffScope(){const s=snapshotList.find(x=>x.id===$('sourceSnapshot').value);$('diffGroups').replaceChildren(...(s?.services||[]).map(g=>new Option(g,g)));$('syncNotice').textContent='新增同步目标：'+(activeProfile?.name||'—')+' ('+(activeProfile?.url||'—')+')。同步不会覆盖冲突、不会删除目标独有实例。';$('diffResult').hidden=true;diffResult=null}
async function loadSnapshots(){
 const d=await call({action:'snapshots'});snapshotList=d.snapshots;
 const sp=$('snapshotProfile'),oldProfile=sp.value;sp.replaceChildren(new Option('全部连接',''),...[...new Map(snapshotList.map(s=>[s.profile_id,s.profile_name]))].map(([id,name])=>new Option(name,id)));if([...sp.options].some(o=>o.value===oldProfile))sp.value=oldProfile;renderSnapshots();
 $('snapshotGroups').replaceChildren(...groups.map(g=>new Option(g.name+' ('+g.count+')',g.name)));
 const source=$('sourceSnapshot'),target=$('targetSnapshot'),s0=source.value,t0=target.value;
 source.replaceChildren(new Option('选择来源快照',''),...snapshotList.map(s=>new Option(snapshotTitle(s),s.id)));
 target.replaceChildren(new Option('当前连接（实时）',''),...snapshotList.filter(s=>s.all_groups).map(s=>new Option(snapshotTitle(s),s.id)));
 if(snapshotList.some(s=>s.id===s0))source.value=s0;
 if(snapshotList.some(s=>s.id===t0&&s.all_groups))target.value=t0;refreshDiffScope()
}
function renderSnapshots(){const q=$('snapshotSearch').value,profile=$('snapshotProfile').value,scope=$('snapshotScope').value,p=localPage(snapshotList.filter(s=>(!profile||s.profile_id===profile)&&(!scope||(scope==='full')===s.all_groups)&&contains(s,q)),snapshotPage,20);snapshotPage=p.p;const body=$('snapshotsBody');body.replaceChildren();for(const s of p.rows){const tr=row(body,[s.label,s.profile_name,s.all_groups?'全量':s.services.join(', '),s.count,dateText(s.created)]);const td=cell(tr,'');td.append(actionButton('下载 JSON',()=>task(async()=>{const r=await call({action:'snapshot_download',source:snapshotRef(s.id)});download(r.filename,r.content)})),actionButton('删除',()=>{if(busy||!window.confirm('永久删除本地快照「'+s.label+'」？不会修改远端实例或历史报告。'))return;task(async()=>{await call({action:'snapshot_delete',source:snapshotRef(s.id),confirm:true});await loadSnapshots();message('本地快照已删除')})},'danger'));}if(!p.rows.length)empty(body,'没有匹配快照',6);$('snapshotSummary').textContent='共 '+snapshotList.length+' 份 · 匹配 '+p.total+' 份';$('snapshotPage').textContent=p.p+' / '+p.pages;setPager('snapshotPrev',p.p<=1);setPager('snapshotNext',p.p>=p.pages)}
$('snapshotSearch').oninput=$('snapshotProfile').onchange=$('snapshotScope').onchange=()=>{snapshotPage=1;renderSnapshots()};$('snapshotPrev').onclick=()=>{snapshotPage--;renderSnapshots()};$('snapshotNext').onclick=()=>{snapshotPage++;renderSnapshots()};
$('snapshotRefresh').onclick=$('diffRefresh').onclick=()=>task(async()=>{await loadGroups();await loadSnapshots()});
$('snapshotForm').onsubmit=e=>{e.preventDefault();task(async()=>{await call({action:'snapshot_create',label:$('snapshotLabel').value,services:selected('snapshotGroups')});$('snapshotLabel').value='';await loadSnapshots();message('快照已保存')})};
$('sourceSnapshot').onchange=refreshDiffScope;
$('targetSnapshot').onchange=$('diffGroups').onchange=()=>{diffResult=null;$('diffResult').hidden=true};
const diffNames={missing_in_target:'目标缺失',changed:'字段差异',target_only:'目标独有',case_conflict:'大小写冲突',ambiguous:'ID 歧义',unchanged:'配置一致'};
function filteredDiff(){const filter=$('diffFilter').value,field=$('diffField').value,q=$('diffQuery').value;return (diffResult?.entries||[]).filter(e=>(!filter||e.status===filter)&&(!field||e.changed_fields.includes(field))&&contains(e,q))}
function renderDiff(){
 if(!diffResult)return;const p=localPage(filteredDiff(),diffPage,Number($('diffSize').value));diffPage=p.p;
 const body=$('diffBody');body.replaceChildren();for(const e of p.rows){const tr=row(body,[e.ID]);cell(tr,diffNames[e.status]||e.status,e.status==='missing_in_target'?'status-planned':e.status==='unchanged'?'status-unchanged':'status-conflict');cell(tr,e.changed_fields.join(', ')||'—');for(const values of [e.source,e.target]){const td=cell(tr,values.map(v=>v.name+' · '+v.address+':'+v.port).join('\n')||'—');if(values.length)compactDetails(td,'完整配置 ('+values.length+')',values)}}
 if(!p.rows.length)empty(body,'没有匹配差异',5);$('diffPage').textContent=p.total+' / '+diffResult.entries.length+' 条 · '+p.p+' / '+p.pages;setPager('diffPrev',p.p<=1);setPager('diffNext',p.p>=p.pages)
}
$('diffForm').onsubmit=e=>{e.preventDefault();task(async()=>{const source=snapshotRef($('sourceSnapshot').value);if(!source)throw Error('请选择来源快照');diffResult=await call({action:'compare',source,target:snapshotRef($('targetSnapshot').value),services:selected('diffGroups')});diffPage=1;for(const id of ['diffFilter','diffField','diffQuery'])$(id).value='';$('diffCounts').replaceChildren();for(const [k,v] of Object.entries(diffNames)){const box=document.createElement('div'),label=document.createElement('small'),n=document.createElement('strong');label.textContent=v;n.textContent=diffResult.counts[k]||0;box.append(label,n);$('diffCounts').append(box)}$('diffResult').hidden=false;renderDiff();message('差异比较完成，未写入远端')})};
$('diffFilter').onchange=$('diffField').onchange=$('diffSize').onchange=$('diffQuery').oninput=()=>{diffPage=1;renderDiff()};$('downloadFilteredDiff').onclick=()=>{if(diffResult){const entries=filteredDiff(),counts={};for(const e of entries)counts[e.status]=(counts[e.status]||0)+1;download('tensuns-diff-filtered.json',JSON.stringify({counts,entries},null,2))}};$('diffPrev').onclick=()=>{if(diffPage>1)diffPage--;renderDiff()};$('diffNext').onclick=()=>{diffPage++;renderDiff()};$('downloadDiff').onclick=()=>{if(diffResult)download('tensuns-diff.json',JSON.stringify(diffResult,null,2))};
$('syncPreview').onclick=()=>task(async()=>{if($('targetSnapshot').value)throw Error('新增同步仅能写入当前连接，比较目标请选择当前连接');const source=snapshotRef($('sourceSnapshot').value);if(!source)throw Error('请选择来源快照');const label=snapshotTitle(snapshotList.find(s=>s.id===source.snapshot_id));invalidate();$('resultCard').hidden=true;const d=await call({action:'sync_preview',source,services:selected('diffGroups')});show('import','sync');showPreview(d,'来源：'+label+' → 当前目标：'+activeProfile.name+' ('+activeProfile.url+')')});
loadProfiles().catch(e=>{message(e.message,true);$('target').placeholder='请输入 TenSunS Web URL'});

let vmagentResult=null,vmagentPage=1;
const vmagentSelection=new Set();
const vmagentJobs=new Set(),vmagentJobCounts=new Map();
function clearVmagent(){
 vmagentResult=null;vmagentPage=1;vmagentSelection.clear();$('vmagentResult').hidden=true;$('vmagentError').hidden=true;
 $('vmagentErrorText').textContent='';$('vmagentList').value='';$('vmagentBody').replaceChildren();
 $('vmagentQuery').value='';vmagentJobs.clear();vmagentJobCounts.clear();$('vmagentJobSearch').value='';closeVmagentJobs();renderVmagentJobs();$('vmagentSummary').textContent='';
 $('vmagentSelectedOnly').checked=false;$('vmagentPageCheck').checked=false;$('vmagentPageCheck').indeterminate=false;
 $('vmagentSelectionSummary').textContent='';
}
function vmagentJobName(job){return job||'（缺少 Job）'}
function matchingVmagentJobs(){
 const q=$('vmagentJobSearch').value.trim().toLowerCase();
 return [...vmagentJobCounts.keys()].sort().filter(j=>vmagentJobName(j).toLowerCase().includes(q));
}
function closeVmagentJobs(focus=false){
 $('vmagentJobPanel').hidden=true;$('vmagentJobToggle').setAttribute('aria-expanded','false');
 if(focus)$('vmagentJobToggle').focus();
}
function updateVmagentJobSummary(){
 const n=vmagentJobs.size,total=vmagentJobCounts.size,matched=matchingVmagentJobs();
 $('vmagentJobValue').textContent=n===0?'全部 Job':n===1?vmagentJobName([...vmagentJobs][0]):'已选择 '+n+' 个 Job';
 $('vmagentJobToggle').title=n?[...vmagentJobs].sort().map(vmagentJobName).join(', '):'全部 Job';
 $('vmagentJobSummary').textContent='已选择 '+n+' / '+total+' 个 Job · 搜索匹配 '+matched.length+' 个';
 setPager('vmagentJobSelectAll',!matched.length||matched.every(j=>vmagentJobs.has(j)));
 setPager('vmagentJobClear',!n);
 const tags=$('vmagentJobTags');tags.replaceChildren();tags.hidden=!n;
 for(const j of [...vmagentJobs].sort().slice(0,3)){
  const tag=document.createElement('span');tag.className='vmagent-job-tag';tag.textContent=vmagentJobName(j);tag.title=vmagentJobName(j);tags.append(tag);
 }
 if(n>3){const more=document.createElement('span');more.className='vmagent-job-tag';more.textContent='+'+(n-3);tags.append(more);}
}
function renderVmagentJobs(){
 const list=$('vmagentJobOptions');list.replaceChildren();
 for(const j of matchingVmagentJobs()){
  const label=document.createElement('label'),c=document.createElement('input'),name=document.createElement('span'),count=document.createElement('span');
  c.type='checkbox';c.checked=vmagentJobs.has(j);c.setAttribute('aria-label',vmagentJobName(j));c.disabled=busy;
  if(busy)c.dataset.previousDisabled='0';
  name.className='vmagent-job-name';name.textContent=vmagentJobName(j);count.className='vmagent-job-count';count.textContent=vmagentJobCounts.get(j);
  c.onchange=()=>{if(c.checked)vmagentJobs.add(j);else vmagentJobs.delete(j);updateVmagentJobSummary();vmagentPage=1;renderVmagent()};
  label.append(c,name,count);list.append(label);
 }
 if(!list.children.length){const p=document.createElement('p');p.className='muted';p.textContent='没有匹配的 Job';list.append(p);}
 updateVmagentJobSummary();
}
$('vmagentJobToggle').onclick=()=>{
 if(!$('vmagentJobPanel').hidden){closeVmagentJobs();return;}
 $('vmagentJobSearch').value='';renderVmagentJobs();$('vmagentJobPanel').hidden=false;
 $('vmagentJobToggle').setAttribute('aria-expanded','true');$('vmagentJobSearch').focus();
};
$('vmagentJobSearch').oninput=renderVmagentJobs;
$('vmagentJobSelectAll').onclick=()=>{for(const j of matchingVmagentJobs())vmagentJobs.add(j);renderVmagentJobs();vmagentPage=1;renderVmagent()};
$('vmagentJobClear').onclick=()=>{vmagentJobs.clear();renderVmagentJobs();vmagentPage=1;renderVmagent()};
document.addEventListener('click',e=>{if(!$('vmagentJobPicker').contains(e.target))closeVmagentJobs()});
$('vmagentJobPicker').addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('vmagentJobPanel').hidden){e.preventDefault();closeVmagentJobs(true)}});
$('vmagentJobPicker').addEventListener('focusout',e=>{if(e.relatedTarget&&!$('vmagentJobPicker').contains(e.relatedTarget))closeVmagentJobs()});
function filteredVmagent(){
 const q=$('vmagentQuery').value,jobs=vmagentJobs;
 return (vmagentResult?.rows||[]).map((row,index)=>({row,index})).filter(({row:r})=>(!jobs.size||jobs.has(r.job))&&contains(r,q));
}
function displayedVmagent(items=filteredVmagent()){
 return $('vmagentSelectedOnly').checked?items.filter(x=>vmagentSelection.has(x.index)):items;
}
function vmagentPairs(rows){
 const seen=new Map();
 for(const r of rows){if(!r.instance.trim())continue;const key=JSON.stringify([r.job,r.instance]);if(!seen.has(key))seen.set(key,{job:r.job,instance:r.instance});}
 return [...seen.values()];
}
function vmagentTsv(pairs){
 const escape=v=>v.replace(/\\/g,'\\\\').replace(/\t/g,'\\t').replace(/\r/g,'\\r').replace(/\n/g,'\\n');
 return pairs.length?['job\tinstance',...pairs.map(r=>escape(r.job)+'\t'+escape(r.instance))].join('\n'):'';
}
function vmagentCsvText(rows){
 const cols=['job','instance','health','last_error','scrape_url','last_scrape'];
 const field=v=>{let s=String(v??'');if(/^[\s\u0000-\u001f]*[=+\-@]|^[\t\r\n]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};
 return '\uFEFF'+[cols.join(','),...rows.map(r=>cols.map(k=>field(r[k])).join(','))].join('\r\n')+'\r\n';
}
function renderVmagent(){
 if(!vmagentResult)return;
 const filtered=filteredVmagent(),items=displayedVmagent(filtered),p=localPage(items,vmagentPage,Number($('vmagentSize').value));vmagentPage=p.p;
 const body=$('vmagentBody');body.replaceChildren();
 for(const {row:r,index} of p.rows){
  const tr=document.createElement('tr'),c=document.createElement('input');c.type='checkbox';c.checked=vmagentSelection.has(index);c.setAttribute('aria-label','选择 '+(r.job||'缺少 Job')+' / '+(r.instance||'缺少 instance'));
  c.onchange=()=>{if(c.checked)vmagentSelection.add(index);else vmagentSelection.delete(index);renderVmagent()};
  cell(tr,'','vmagent-check').append(c);cell(tr,r.job||'（缺少 Job）');cell(tr,r.instance||'（缺少 instance）');cell(tr,r.health,'status-conflict');
  for(const v of [r.last_error,r.scrape_url,r.last_scrape])cell(tr,v||'—');body.append(tr);
 }
 if(!p.rows.length)empty(body,vmagentResult.failed?'没有匹配的异常记录':'当前未发现采集失败的 Target',7);
 const selectedFiltered=filtered.filter(x=>vmagentSelection.has(x.index)).length,selectedPage=p.rows.filter(x=>vmagentSelection.has(x.index)).length;
 $('vmagentSelectionSummary').textContent='已勾选 '+vmagentSelection.size+' 条 · 当前筛选内 '+selectedFiltered+' 条 · 筛选外 '+(vmagentSelection.size-selectedFiltered)+' 条（不会导出） · 当前显示 '+items.length+' 条';
 $('vmagentPageCheck').checked=p.rows.length>0&&selectedPage===p.rows.length;$('vmagentPageCheck').indeterminate=selectedPage>0&&selectedPage<p.rows.length;
 setPager('vmagentPageCheck',!p.rows.length);
 $('vmagentPageCheck').onchange=()=>{for(const x of p.rows){if($('vmagentPageCheck').checked)vmagentSelection.add(x.index);else vmagentSelection.delete(x.index);}renderVmagent()};
 $('vmagentPage').textContent='显示 '+p.total+' / '+vmagentResult.failed+' 条 · '+p.p+' / '+p.pages;
 setPager('vmagentPrev',p.p<=1);setPager('vmagentNext',p.p>=p.pages);
 setPager('vmagentSelectFiltered',!filtered.length||selectedFiltered===filtered.length);
 setPager('vmagentDeselectFiltered',!selectedFiltered);setPager('vmagentClearSelection',!vmagentSelection.size);
 const rows=items.map(x=>x.row),pairs=vmagentPairs(rows);
 $('vmagentList').value=vmagentTsv(pairs);
 $('vmagentListCount').textContent=rows.length+' 条 Target 明细 · '+pairs.length+' 个 Job + instance 组合（全部匹配页） · '+rows.filter(r=>!r.instance.trim()).length+' 条缺少 instance（仅保留在明细）';
 setPager('vmagentCopy',!pairs.length);setPager('vmagentTxt',!pairs.length);setPager('vmagentFilteredJson',!rows.length);setPager('vmagentCsv',!rows.length);
}
$('vmagentUrl').oninput=clearVmagent;
$('vmagentForm').onsubmit=e=>{e.preventDefault();task(async()=>{
 clearVmagent();
 try{
  const d=await call({action:'vmagent_targets',url:$('vmagentUrl').value.trim()});vmagentResult=d;
  $('vmagentTotal').textContent=d.total.toLocaleString();$('vmagentFailed').textContent=d.failed.toLocaleString();$('vmagentUnique').textContent=d.unique_job_instances.toLocaleString();
  $('vmagentSummary').textContent='查询时间：'+new Date().toLocaleString()+' · 缺少 instance 的异常 Target '+d.missing_instance+' 条 · 非 UP/DOWN 状态 '+d.unknown_health+' 条。不同 Job 的同名 instance 单独统计。';
  for(const r of d.rows)vmagentJobCounts.set(r.job,(vmagentJobCounts.get(r.job)||0)+1);
  renderVmagentJobs();
  $('vmagentResult').hidden=false;renderVmagent();
 }catch(e){if(session){$('vmagentErrorText').textContent=e.message;$('vmagentError').hidden=false;}throw e}
})};
$('vmagentQuery').oninput=$('vmagentSize').onchange=$('vmagentSelectedOnly').onchange=()=>{vmagentPage=1;renderVmagent()};
$('vmagentClearFilters').onclick=()=>{$('vmagentQuery').value='';vmagentJobs.clear();$('vmagentJobSearch').value='';closeVmagentJobs();renderVmagentJobs();$('vmagentSelectedOnly').checked=false;vmagentPage=1;renderVmagent()};
$('vmagentSelectFiltered').onclick=()=>{for(const x of filteredVmagent())vmagentSelection.add(x.index);renderVmagent()};
$('vmagentDeselectFiltered').onclick=()=>{for(const x of filteredVmagent())vmagentSelection.delete(x.index);renderVmagent()};
$('vmagentClearSelection').onclick=()=>{vmagentSelection.clear();renderVmagent()};
$('vmagentPrev').onclick=()=>{vmagentPage--;renderVmagent()};$('vmagentNext').onclick=()=>{vmagentPage++;renderVmagent()};
$('vmagentCopy').onclick=async()=>{const value=$('vmagentList').value;if(!value)return;try{await navigator.clipboard.writeText(value);message('已复制当前 Job + instance 清单')}catch{$('vmagentList').focus();$('vmagentList').select();message('无法自动复制，已选中清单，请使用 Ctrl/Cmd+C')}};
$('vmagentTxt').onclick=()=>{const value=$('vmagentList').value;if(value)download('vmagent-current-job-instances.txt',value+'\n')};
$('vmagentFilteredJson').onclick=()=>{const rows=displayedVmagent().map(x=>x.row);if(!rows.length)return;const job_instances=vmagentPairs(rows);download('vmagent-current-targets.json',JSON.stringify({scope:$('vmagentSelectedOnly').checked?'selected_filtered':'filtered',filters:{jobs:[...vmagentJobs].sort(),query:$('vmagentQuery').value},failed:rows.length,unique_job_instances:job_instances.length,missing_instance:rows.filter(r=>!r.instance.trim()).length,job_instances,rows},null,2))};
$('vmagentCsv').onclick=()=>{const rows=displayedVmagent().map(x=>x.row);if(rows.length)download('vmagent-current-targets.csv',vmagentCsvText(rows))};
$('vmagentJson').onclick=()=>{if(vmagentResult)download('vmagent-all-failed-targets.json',JSON.stringify(vmagentResult,null,2))};
