#!/usr/bin/env python3
"""Web integration test: real local binary, isolated mock upstream, no external services."""
import json, os, pathlib, socket, subprocess, sys, tempfile, threading, time, urllib.request, urllib.error
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

binary=pathlib.Path(sys.argv[1]).resolve()
def row(i,g='bulk'):return dict(ID=i,name=g,address='192.0.2.1',port=9100,tags=[],meta={})
state={f'old-{i}':row(f'old-{i}') for i in range(6001)}
writes=[]
target_state={'first':dict(row('first','other'),port=161),'extra':row('extra','new')}
target_writes=[]
fail_id=None
native_extra=[]
target_native_extra=[]
native_transient=[]
vmagent_targets=[dict(labels=dict(job='node_exporter',instance=f'host-{i:02d}:9100'),health='down',lastError='timeout',scrapeUrl=f'http://host-{i:02d}:9100/metrics',lastScrape='2026-01-01T00:00:00Z') for i in range(25)]
vmagent_targets += [dict(vmagent_targets[0],scrapeUrl='http://host-00:9100/other'),dict(vmagent_targets[0],labels=dict(job='snmp_exporter',instance='host-00:9100')),dict(labels={},health='down',lastError='missing'),dict(labels=dict(job='node_exporter',instance='healthy'),health='up')]
class Upstream(BaseHTTPRequestHandler):
 def log_message(self,*a):pass
 def send(self,d,s=200):
  b=json.dumps(d,ensure_ascii=False).encode();self.send_response(s);self.send_header('Content-Type','application/json');self.send_header('Content-Length',str(len(b)));self.end_headers();self.wfile.write(b)
 def do_GET(self):
  if self.headers.get('Content-Type'):return self.send({'error':'unexpected Content-Type'},400)
  if urlparse(self.path).path=='/api/v1/targets':
   assert not self.headers.get('Authorization')
   assert parse_qs(urlparse(self.path).query)=={'state':['active']}
   return self.send({'status':'success','data':{'activeTargets':vmagent_targets,'droppedTargets':[]}})
  if self.headers.get('Authorization')!='Bearer mock':return self.send({'code':50000})
  u=urlparse(self.path);is_target=u.path.startswith('/target/');catalog=target_state if is_target else state;path=u.path.removeprefix('/target')
  if path=='/api/consul/services_name':return self.send({'code':20000,'services_name':sorted({r['name'] for r in catalog.values()})})
  if path=='/api/selfnode/service':return self.send({'code':20000,'all_list':[r['meta'] for r in catalog.values() if r['name']=='selfnode_exporter']+(native_extra+(native_transient.pop(0) if native_transient else []) if not is_target else target_native_extra)})
  if path=='/api/consul/instances':
   g=parse_qs(u.query)['service_name'][0]
   return self.send({'code':20000,'instances':[dict(r,tags=r['tags'] or '无',meta=[r['meta']] if r['meta'] else '无') for r in catalog.values() if r['name']==g]})
  return self.send({},404)
 def do_POST(self):
  data=json.loads(self.rfile.read(int(self.headers['Content-Length'])))
  is_target=self.path.startswith('/target/');path=self.path.removeprefix('/target');catalog=target_state if is_target else state;submitted=target_writes if is_target else writes
  if path=='/api/user/login':
   return self.send({'code':20000,'data':{'token':'Bearer mock'}} if data=={'username':'admin','password':'mock password'} else {'code':40000})
  assert path=='/api/consul/sid' and self.headers.get('Authorization')=='Bearer mock'
  d=data['instance_dict'];submitted.append(d['ID'])
  if d['ID']==fail_id:return self.send({'code':50000,'data':'mock failure'})
  assert d['checkInfo']['isCheck'] is False
  catalog[d['ID']]=dict(ID=d['ID'],name=d['name'],address=d['address'],port=d['port'],tags=d['tags'],meta=json.loads(d['metaInfo']['metaJson']) if d['metaInfo']['isMeta'] else {})
  return self.send({'code':20000})
up=ThreadingHTTPServer(('127.0.0.1',0),Upstream);threading.Thread(target=up.serve_forever,daemon=True).start()
with socket.socket() as sock:sock.bind(('127.0.0.1',0));port=sock.getsockname()[1]
origin=f'http://127.0.0.1:{port}'
opener=urllib.request.build_opener(urllib.request.ProxyHandler({}))
with tempfile.TemporaryDirectory() as d:
 env=dict(os.environ,NO_PROXY='127.0.0.1,localhost',TENSUNS_TOKEN='must-not-use-in-web')
 p=subprocess.Popen([str(binary),'--url',f'http://127.0.0.1:{up.server_port}','serve','--port',str(port),'--report-dir',d],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,env=env)
 token=''
 def req(path,body=None,expected=200,headers=None,auth=True):
  h=dict(headers or {})
  if body is not None:h.setdefault('Content-Type','application/json');h.setdefault('Origin',origin)
  if token and auth:h['X-TenSunS-Session']=token
  q=urllib.request.Request(origin+path,data=None if body is None else json.dumps(body).encode(),headers=h)
  try:
   with opener.open(q,timeout=30) as r:status=r.status;data=r.read();rh=r.headers
  except urllib.error.HTTPError as e:status=e.code;data=e.read();rh=e.headers
  assert status==expected,(path,body and body.get('action'),status,expected,data[:300])
  return data,rh
 def call(action,expected=200,**kw):
  return json.loads(req('/api/action',dict(action=action,**kw),expected)[0])
 try:
  for _ in range(100):
   try:req('/api/info');break
   except OSError:
    if p.poll() is not None:raise RuntimeError('Web server exited')
    time.sleep(.1)
  else:raise RuntimeError('Web server not ready')
  html,h=req('/');assert b'TenSunS Tools' in html and 'frame-ancestors' in h['Content-Security-Policy']
  assert b'fetch(' in req('/app.js')[0];req('/style.css')
  req('/api/info',expected=403,headers={'Host':'evil.example'})
  req('/api/action',{'action':'login','username':'admin','password':'mock password'},403,{'Origin':'https://evil.example'})
  call('groups',401)
  call('login',401,username='admin',password='wrong')
  token=call('login',username='admin',password='mock password')['session']
  req('/api/action',{'action':'groups'},401,auth=False)
  assert call('groups')['groups']==[{'name':'bulk','count':6001}]
  result=call('instances',service='bulk',query='old-1',page=1,page_size=20);assert len(result['rows'])==20 and result['total']>20
  print('PASS Web assets, Host/Origin, auth, large catalog, pagination',flush=True)
  vm_url=f'http://127.0.0.1:{up.server_port}/targets'
  req('/api/action',dict(action='vmagent_targets',url=vm_url),401,auth=False)
  vm=call('vmagent_targets',url=vm_url)
  assert vm['total']==29 and vm['failed']==28 and vm['unique_instances']==25 and vm['unique_job_instances']==26 and vm['missing_instance']==1
  assert len(vm['job_instances'])==26
  assert {x['job'] for x in vm['job_instances'] if x['instance']=='host-00:9100'}=={'node_exporter','snmp_exporter'}
  call('vmagent_targets',400,url='file:///etc/passwd')
  call('vmagent_targets',502,url=f'http://127.0.0.1:{up.server_port}/invalid')
  print('PASS vmagent read-only API, job pair deduplication, auth and errors',flush=True)
  data='new|first|192.0.2.1|9100||\nnew|second|192.0.2.1|9100|test|env=prod\n'
  plan=call('preview',format='txt',content=data);assert plan['counts']=={'planned':2} and not writes
  call('apply',400,ticket=plan['ticket'],confirm=False)
  result=call('apply',ticket=plan['ticket'],confirm=True);assert result['exit_code']==0 and result['counts']=={'verified':2} and writes==['first','second']
  call('apply',409,ticket=plan['ticket'],confirm=True)
  reports=call('reports')['reports'];assert len(reports)==1
  report=call('report',id=reports[0]['id']);assert 'verified' in report['content'];assert len(list(pathlib.Path(d).rglob('*.jsonl')))==1
  print('PASS preview, confirm, apply, verification, one-use ticket, report',flush=True)
  for fmt in ['txt','csv','json','jsonl','xlsx']:
   exported=call('export',format=fmt,services=['new']);assert exported['count']==2
   plan=call('preview',format=fmt,content=exported['content']);assert plan['counts']=={'unchanged':2}
  print('PASS five-format export/import roundtrip',flush=True)
  plan=call('preview',format='txt',content='new|third|192.0.2.1|9100||\n')
  state['third']=row('third','other');call('apply',409,ticket=plan['ticket'],confirm=True);assert 'third' not in writes
  plan=call('preview',format='txt',content='new|third|192.0.2.1|9100||\nnew|fourth|192.0.2.1|9100||\n');assert plan['counts']=={'conflict':1,'planned':1}
  call('apply',409,ticket=plan['ticket'],confirm=True);assert 'fourth' not in writes
  plan=call('preview',format='txt',content='new|third|192.0.2.1|9100||\nnew|fourth|192.0.2.1|9100||\n')
  assert call('apply',ticket=plan['ticket'],confirm=True,skip_conflicts=True)['exit_code']==0
  assert writes[-1]=='fourth'
  print('PASS stale plan and cross-service conflicts',flush=True)
  fail_id='fail'
  plan=call('preview',format='txt',content='new|fail|192.0.2.1|9100||\nnew|never|192.0.2.1|9100||\n')
  result=call('apply',ticket=plan['ticket'],confirm=True);assert result['exit_code']==1 and result['counts']=={'failed_or_uncertain':1,'not_attempted':1} and 'never' not in writes
  call('logout');call('groups',401);call('report',401,id=reports[0]['id']);token=call('login',username='admin',password='mock password')['session'];assert len(call('reports')['reports'])>=2;assert 'verified' in call('report',id=reports[0]['id'])['content'];assert call('template')['encoding']=='base64'
  print('PASS failed write stop, logout and persistent reports',flush=True)
  source_profile=json.loads(req('/api/info')[0])['default_id']
  saved=call('snapshot_create',label='source new group',services=['new'])['snapshot']
  assert saved['count']==3 and saved['profile_id']==source_profile
  source={'profile_id':source_profile,'snapshot_id':saved['id']}
  assert len(json.loads(call('snapshot_download',source=source)['content']))==3
  full=call('snapshot_create',label='source full',services=[])['snapshot']
  d1=call('compare',source=source,target={'profile_id':source_profile,'snapshot_id':full['id']},services=[])
  assert d1['counts']=={'unchanged':3}
  target=call('add_profile',name='target',url=f'http://127.0.0.1:{up.server_port}/target',username='admin')['profile']
  call('logout');token=call('login',username='admin',password='mock password',profile_id=target['id'])['session']
  assert not call('reports')['reports'];assert len(call('snapshots')['snapshots'])==2
  diff=call('compare',source=source,services=[])
  assert diff['counts']=={'changed':1,'missing_in_target':2,'target_only':1},diff['counts']
  assert next(x for x in diff['entries'] if x['ID']=='first')['changed_fields']==['name','port']
  assert not target_writes
  plan=call('sync_preview',source=source,services=[]);assert plan['counts']=={'conflict':1,'planned':2}
  call('apply',409,ticket=plan['ticket'],confirm=True);assert not target_writes
  plan=call('sync_preview',source=source,services=[])
  result=call('apply',ticket=plan['ticket'],confirm=True,skip_conflicts=True);assert result['exit_code']==0 and sorted(target_writes)==['fourth','second'] and target_state['first']['name']=='other' and 'extra' in target_state
  assert call('reports')['reports'][0]['source']==source
  print('PASS snapshot history, profile isolation, cross-environment diff and additive sync',flush=True)
  # Explicit login URL works even with a different selected profile ID.
  call('logout')
  before=json.loads(req('/api/info')[0])['profiles']
  call('login',400,username='admin',password='mock password',url='file:///tmp/x')
  call('login',401,username='admin',password='wrong',url=f'http://127.0.0.1:{up.server_port}/target/')
  assert json.loads(req('/api/info')[0])['profiles']==before
  res=call('login',username='admin',password='mock password',url=target['url']+'/',profile_id=source_profile)
  token=res['session'];assert res['profile']['id']==target['id'];assert len(json.loads(req('/api/info')[0])['profiles'])==len(before)
  call('logout')
  # A new URL spelling with a different but equivalent endpoint is a new saved profile.
  new_url=f'http://localhost:{up.server_port}/target'
  call('login',401,username='admin',password='wrong',url=new_url)
  assert json.loads(req('/api/info')[0])['profiles']==before
  res=call('login',username='admin',password='mock password',url=new_url,profile_id=source_profile)
  token=res['session'];assert res['profile']['url']==new_url and res['profile']['id'] not in (source_profile,target['id'])
  assert len(json.loads(req('/api/info')[0])['profiles'])==len(before)+1
  assert not call('reports')['reports']
  persisted=json.loads((pathlib.Path(d)/'profiles.json').read_text(encoding='utf-8'))
  assert all(set(p)=={'id','name','url','username'} for p in persisted)
  call('logout')
  print('PASS editable login URL, failed-login non-persistence and profile identity isolation',flush=True)
  token=call('login',username='admin',password='mock password')['session']
  assert call('instances',service='bulk',port=9100,sort='id',desc=True,page=1,page_size=10)['total']==6001
  assert call('instances',service='bulk',port=1,page=1,page_size=10)['total']==0
  call('preview',400,format='txt',content='new|CaseID|192.0.2.1|9100||\nnew|caseid|192.0.2.2|9100||\n')
  state['CaseID']=row('CaseID','new')
  case=call('preview',format='txt',content='new|caseid|192.0.2.2|9100||\n')
  assert case['counts']=={'conflict':1}
  call('apply',409,ticket=case['ticket'],confirm=True)
  del state['CaseID']
  node=dict(row('IDC/IT/SH/prod@BIProtal','selfnode_exporter'),meta=dict(vendor='IDC',account='IT',region='SH',group='prod',name='BIProtal',instance='192.0.2.1:9100',os='linux'))
  state[node['ID']]=node
  native_extra.append(dict(node['meta'],name='biprotal',instance='192.0.2.2:9100'))
  audit=call('audit')['selfnodes'];assert audit['native_count']==2 and audit['catalog_count']==1 and not audit['consistent'] and len(audit['native_only'])==1
  count=len(writes)
  blocked=call('preview',format='txt',content='new|safe-new|192.0.2.3|9100||\n')
  assert blocked['counts']=={'planned':1} and 'native=2, catalog=1' in blocked['write_blocked']
  assert blocked['consistency']==dict(status='mismatch',native_count=2,catalog_count=1,native_only_count=1,catalog_only_count=0)
  call('recheck_preview',409,ticket='invalid')
  again=call('recheck_preview',ticket=blocked['ticket'])
  assert again['write_blocked'] and again['ticket']!=blocked['ticket'] and again['entries']==blocked['entries']
  call('apply',409,ticket=again['ticket'],confirm=True,skip_conflicts=True)
  assert len(writes)==count
  blocked=call('preview',format='txt',content='new|safe-new|192.0.2.3|9100||\n')
  native_extra.clear()
  refreshed=call('recheck_preview',ticket=blocked['ticket'])
  assert refreshed['write_blocked'] is None and refreshed['consistency']['status']=='consistent' and refreshed['ticket']!=blocked['ticket']
  assert len(writes)==count
  audit=call('audit')['selfnodes'];assert audit['consistent']
  plan=call('preview',format='txt',content='new|safe-new|192.0.2.3|9100||\n')
  native_extra.append(dict(node['meta'],name='biprotal'))
  call('apply',409,ticket=plan['ticket'],confirm=True,skip_conflicts=True)
  assert len(writes)==count
  native_extra.clear()
  plan=call('preview',format='txt',content='new|retry-safe|192.0.2.3|9100||\n')
  assert plan['write_blocked'] is None
  native_transient.append([dict(node['meta'],name='temporary')])
  result=call('apply',ticket=plan['ticket'],confirm=True)
  assert result['exit_code']==0 and writes[-1]=='retry-safe' and len(writes)==count+1
  del state['retry-safe'];del state[node['ID']]
  call('snapshot_delete',400,source={'profile_id':source_profile,'snapshot_id':full['id']},confirm=False)
  temporary=call('snapshot_create',label='delete me',services=['new'])['snapshot']
  ref={'profile_id':source_profile,'snapshot_id':temporary['id']}
  assert call('snapshot_delete',source=ref,confirm=True)['deleted']
  assert all(x['id']!=temporary['id'] for x in call('snapshots')['snapshots'])
  call('snapshot_download',400,source=ref)
  print('PASS instance filters, case conflict and local snapshot deletion',flush=True)
  # Connection CRUD is local, authenticated, and must not rebind historical IDs.
  disposable=call('add_profile',name='disposable',url='https://example.invalid',username='admin')['profile']
  fields=dict(id=disposable['id'],name='updated',url='https://updated.invalid/',username='operator')
  req('/api/action',dict(action='update_profile',**fields),401,auth=False)
  req('/api/action',dict(action='delete_profile',id=disposable['id'],confirm=True),401,auth=False)
  call('update_profile',400,**dict(fields,url=target['url'],username=target['username']))
  call('update_profile',400,**dict(fields,url='file:///tmp/invalid'))
  updated=call('update_profile',**fields)['profile']
  assert updated==dict(id=disposable['id'],name='updated',url='https://updated.invalid',username='operator')
  persisted=json.loads((pathlib.Path(d)/'profiles.json').read_text(encoding='utf-8'))
  assert updated in persisted
  call('update_profile',400,id=source_profile,name='source',url='https://changed.invalid',username='admin')
  call('update_profile',400,id=target['id'],name='target',url='https://changed.invalid',username='admin')
  source_url=f'http://127.0.0.1:{up.server_port}'
  assert call('update_profile',id=source_profile,name='source renamed',url=source_url,username='admin')['profile']['name']=='source renamed'
  assert call('snapshot_download',source=source)['count']==3
  call('delete_profile',400,id=source_profile,confirm=True)
  call('delete_profile',400,id=disposable['id'],confirm=False)
  assert call('delete_profile',id=disposable['id'],confirm=True)['deleted']
  call('delete_profile',400,id=disposable['id'],confirm=True)
  assert disposable['id'] not in {x['id'] for x in json.loads(req('/api/info')[0])['profiles']}
  persisted=json.loads((pathlib.Path(d)/'profiles.json').read_text(encoding='utf-8'))
  assert disposable['id'] not in {x['id'] for x in persisted}
  call('logout')
  print('PASS connection edit, duplicate protection, authorization, deletion and persistence',flush=True)
  if os.environ.get('TENSUNS_BROWSER_TEST')=='1':
   from playwright.sync_api import sync_playwright, expect
   with sync_playwright() as pw:
    browser=pw.chromium.launch()
    page=browser.new_page()
    errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    page.goto(origin)
    expect(page.locator('#target')).to_have_value(f'http://127.0.0.1:{up.server_port}')
    expect(page.locator('#target')).to_be_editable()
    expect(page.locator('#username')).to_be_editable()
    page.locator('#target').fill(new_url)
    page.locator('#password').fill('mock password')
    page.locator('#loginForm button').click()
    expect(page.locator('#workspace')).to_be_visible(timeout=15000)
    expect(page.locator('#refresh')).to_be_enabled(timeout=15000)
    page.locator('[data-view="vmagent"]').click()
    page.locator('#vmagentUrl').fill(vm_url)
    page.locator('#vmagentForm button[type=submit]').click()
    expect(page.locator('#vmagentUnique')).to_have_text('26')
    expect(page.locator('#vmagentSelectFiltered')).to_be_enabled()
    page.locator('#vmagentJobToggle').click()
    expect(page.locator('#vmagentJobPanel')).to_be_visible()
    page.locator('#vmagentJobSearch').fill('node')
    expect(page.locator('#vmagentJobOptions input')).to_have_count(1)
    page.locator('#vmagentJobOptions').get_by_role('checkbox',name='node_exporter').check()
    expect(page.locator('#vmagentJobValue')).to_have_text('node_exporter')
    page.locator('#vmagentJobSearch').press('Escape')
    expect(page.locator('#vmagentJobPanel')).to_be_hidden()
    page.locator('#vmagentSize').select_option('20')
    expect(page.locator('#vmagentBody tr')).to_have_count(20)
    page.locator('#vmagentPageCheck').check()
    expect(page.locator('#vmagentSelectionSummary')).to_contain_text('已勾选 20 条')
    page.locator('#vmagentNext').click()
    expect(page.locator('#vmagentBody tr')).to_have_count(6)
    page.locator('#vmagentSelectFiltered').click()
    expect(page.locator('#vmagentSelectionSummary')).to_contain_text('已勾选 26 条')
    page.locator('#vmagentJobToggle').click()
    page.locator('#vmagentJobSearch').fill('snmp')
    page.locator('#vmagentJobSelectAll').click()
    expect(page.locator('#vmagentJobValue')).to_have_text('已选择 2 个 Job')
    page.locator('#vmagentJobSearch').fill('node')
    expect(page.locator('#vmagentJobOptions').get_by_role('checkbox',name='node_exporter')).to_be_checked()
    page.locator('#vmagentJobSearch').fill('no-such-job')
    expect(page.locator('#vmagentJobOptions')).to_contain_text('没有匹配的 Job')
    expect(page.locator('#vmagentJobSelectAll')).to_be_disabled()
    page.locator('#vmagentQuery').click()
    expect(page.locator('#vmagentJobPanel')).to_be_hidden()
    page.locator('#vmagentQuery').fill('host-00:9100')
    expect(page.locator('#vmagentBody tr')).to_have_count(3)
    expect(page.locator('#vmagentList')).to_have_value('job\tinstance\nnode_exporter\thost-00:9100\nsnmp_exporter\thost-00:9100')
    with page.expect_download() as di:
     page.locator('#vmagentFilteredJson').click()
    detail=json.loads(pathlib.Path(di.value.path()).read_text(encoding='utf-8'))
    assert detail['failed']==3 and detail['unique_job_instances']==2 and len(detail['rows'])==3
    page.locator('#vmagentSelectedOnly').check()
    expect(page.locator('#vmagentBody tr')).to_have_count(2)
    with page.expect_download() as di:
     page.locator('#vmagentFilteredJson').click()
    detail=json.loads(pathlib.Path(di.value.path()).read_text(encoding='utf-8'))
    assert detail['scope']=='selected_filtered' and detail['failed']==2 and detail['unique_job_instances']==1 and all(x['job']=='node_exporter' for x in detail['rows'])
    with page.expect_download() as di:
     page.locator('#vmagentTxt').click()
    assert pathlib.Path(di.value.path()).read_text(encoding='utf-8')=='job\tinstance\nnode_exporter\thost-00:9100\n'
    with page.expect_download() as di:
     page.locator('#vmagentCsv').click()
    import csv
    with pathlib.Path(di.value.path()).open(encoding='utf-8-sig',newline='') as cf:
     csv_rows=list(csv.DictReader(cf))
    assert len(csv_rows)==2 and all(x['job']=='node_exporter' and x['instance']=='host-00:9100' for x in csv_rows)
    with page.expect_download() as di:
     page.locator('#vmagentJson').click()
    assert json.loads(pathlib.Path(di.value.path()).read_text(encoding='utf-8'))['failed']==28
    page.locator('#vmagentClearSelection').click()
    expect(page.locator('#vmagentFilteredJson')).to_be_disabled()
    page.locator('#vmagentJobToggle').click()
    page.locator('#vmagentJobClear').click()
    expect(page.locator('#vmagentJobValue')).to_have_text('全部 Job')
    page.locator('#vmagentJobToggle').click()
    page.locator('#vmagentClearFilters').click()
    expect(page.locator('#vmagentSelectionSummary')).to_contain_text('当前显示 28 条')
    page.locator('#vmagentUrl').fill(vm_url+'/invalid')
    expect(page.locator('#vmagentResult')).to_be_hidden()
    page.locator('#vmagentForm button[type=submit]').click()
    expect(page.locator('#vmagentError')).to_be_visible()
    page.locator('[data-view="import"]').click()
    expect(page.locator('#batchCard')).to_be_visible()
    expect(page.locator('#singleCard')).to_be_hidden()
    # Conflicts deliberately occur after the original 50-row page boundary.
    # Use the actual remote fixture for a guaranteed unchanged entry.
    planned=[row('batch-ui','new')]+[row(f'ui-planned-{i}','new') for i in range(54)]
    entries=planned+[dict(row('first','new'),address='192.0.2.2'),dict(row('extra','other'),address='192.0.2.3'),target_state['second']]
    target_state[node['ID']]=node
    target_native_extra.append(dict(node['meta'],name='different'))
    page.locator('#importFormat').select_option('json')
    page.locator('#importText').fill(json.dumps(entries))
    page.locator('#importForm button[type=submit]').click()
    expect(page.locator('#previewCard')).to_be_visible()
    expect(page.locator('#confirm')).to_be_enabled()
    expect(page.locator('#previewWarning')).to_be_visible()
    expect(page.locator('#previewNativeCount')).to_have_text('2')
    expect(page.locator('#previewCatalogCount')).to_have_text('1')
    page.locator('#confirm').check()
    page.locator('#skip').check()
    expect(page.locator('#apply')).to_be_disabled()
    page.locator('#previewQuery').fill('NO-MATCH')
    expect(page.locator('#previewWarning')).to_be_visible()
    page.locator('#previewAudit').click()
    expect(page.locator('#previewAuditPanel')).to_be_visible()
    expect(page.locator('#previewAuditSummary')).to_contain_text('Agent 2 / Catalog 1')
    target_native_extra.clear()
    page.locator('#previewRecheck').click()
    expect(page.locator('#previewWarning')).to_be_hidden()
    expect(page.locator('#confirm')).not_to_be_checked()
    expect(page.locator('#skip')).not_to_be_checked()
    del target_state[node['ID']]
    expect(page.locator('#previewFilter')).to_have_value('conflict')
    expect(page.locator('#previewBody tr')).to_have_count(2)
    expect(page.locator('#previewBody')).to_contain_text('first')
    expect(page.locator('#previewBody')).to_contain_text('extra')
    page.locator('#previewGroup').select_option('other')
    expect(page.locator('#previewBody tr')).to_have_count(1)
    expect(page.locator('#previewBody')).to_contain_text('extra')
    page.locator('#previewQuery').fill('NO-MATCH')
    expect(page.locator('#previewBody')).to_contain_text('没有匹配的导入记录')
    expect(page.locator('#previewDownload')).to_be_disabled()
    page.locator('#previewClear').click()
    expect(page.locator('#previewBody tr')).to_have_count(50)
    page.locator('#previewSize').select_option('20')
    page.locator('#previewJump').fill('3')
    page.locator('#previewGo').click()
    expect(page.locator('#previewPage')).to_have_text('3 / 3')
    expect(page.locator('#previewNext')).to_be_disabled()
    page.locator('[data-preview-status="conflict"]').click()
    expect(page.locator('#previewPage')).to_have_text('1 / 1')
    expect(page.locator('#previewBody tr')).to_have_count(2)
    page.locator('[data-preview-status="unchanged"]').click()
    expect(page.locator('#previewBody tr')).to_have_count(1)
    expect(page.locator('#previewBody')).to_contain_text('second')
    page.locator('#confirm').check()
    expect(page.locator('#apply')).to_be_disabled()
    page.locator('#skip').check()
    expect(page.locator('#apply')).to_be_enabled()
    page.locator('[data-view="instances"]').click()
    page.locator('#addOne').click()
    expect(page.locator('#importHeading')).to_have_text('新增单个实例')
    expect(page.locator('#singleCard')).to_be_visible()
    expect(page.locator('#batchCard')).to_be_hidden()
    expect(page.locator('#previewCard')).to_be_hidden()
    expect(page.locator('#confirm')).not_to_be_checked()
    page.locator('#singleName').fill('new')
    page.locator('#singleId').fill('single-ui')
    page.locator('#singleAddress').fill('192.0.2.1')
    page.locator('#singleForm button[type=submit]').click()
    expect(page.locator('#previewCard')).to_be_visible()
    expect(page.locator('#confirm')).to_be_enabled()
    page.locator('#confirm').check()
    page.locator('[data-view="import"]').click()
    expect(page.locator('#importHeading')).to_have_text('批量导入')
    expect(page.locator('#batchCard')).to_be_visible()
    expect(page.locator('#singleCard')).to_be_hidden()
    expect(page.locator('#previewCard')).to_be_hidden()
    expect(page.locator('#confirm')).not_to_be_checked()
    expect(page.locator('#apply')).to_be_disabled()
    page.locator('[data-view="diff"]').click()
    expect(page.locator('#sourceSnapshot')).to_be_enabled(timeout=15000)
    page.locator('#sourceSnapshot').select_option(saved['id'])
    page.locator('#syncPreview').click()
    expect(page.locator('#importHeading')).to_have_text('跨环境新增同步')
    expect(page.locator('#batchCard')).to_be_hidden()
    expect(page.locator('#singleCard')).to_be_hidden()
    expect(page.locator('#previewCard')).to_be_visible()
    expect(page.locator('#backFromImport')).to_be_enabled()
    page.locator('#backFromImport').click()
    expect(page.locator('#view-diff')).to_be_visible()
    page.locator('[data-view="import"]').click()
    expect(page.locator('#batchCard')).to_be_visible()
    expect(page.locator('#previewCard')).to_be_hidden()
    page.locator('[data-view="export"]').click()
    page.locator('#exportScope').select_option('selected')
    expect(page.locator('#exportSummary')).to_contain_text('已选 0')
    page.locator('#exportSearch').fill('other')
    page.locator('#selectAll').click()
    expect(page.locator('#exportSummary')).to_contain_text('已选 1')
    page.locator('#exportSearch').fill('no-such-group')
    expect(page.locator('#exportSummary')).to_contain_text('已选 1')
    page.locator('[data-view="snapshots"]').click()
    expect(page.locator('#snapshotSearch')).to_be_enabled(timeout=15000)
    page.locator('#snapshotSearch').fill('no-such-snapshot')
    expect(page.locator('#snapshotsBody')).to_contain_text('没有匹配快照')
    page.locator('[data-view="profiles"]').click()
    expect(page.locator('#profileRefresh')).to_be_enabled(timeout=15000)
    active_row=page.locator('#profilesBody tr').filter(has_text='当前连接')
    expect(active_row.get_by_role('button',name='删除')).to_be_disabled()
    active_row.get_by_role('button',name='修改').click()
    expect(page.locator('#profileHeading')).to_have_text('修改连接')
    expect(page.locator('#profileUrl')).not_to_be_editable()
    page.locator('#profileCancel').click()
    expect(page.locator('#profileHeading')).to_have_text('新增连接')
    page.locator('#profileName').fill('ui disposable')
    page.locator('#profileUrl').fill('https://ui.example.invalid')
    page.locator('#profileSave').click()
    item=page.locator('#profilesBody tr').filter(has_text='ui disposable')
    expect(item).to_be_visible(timeout=15000)
    item.get_by_role('button',name='修改').click()
    expect(page.locator('#profileName')).to_have_value('ui disposable')
    expect(page.locator('#profileUrl')).to_have_value('https://ui.example.invalid')
    page.locator('#profileName').fill('ui renamed')
    page.locator('#profileSave').click()
    item=page.locator('#profilesBody tr').filter(has_text='ui renamed')
    expect(item).to_be_visible(timeout=15000)
    page.once('dialog',lambda dialog:dialog.dismiss())
    item.get_by_role('button',name='删除').click()
    expect(item).to_be_visible()
    page.once('dialog',lambda dialog:dialog.accept())
    item.get_by_role('button',name='删除').click()
    expect(item).to_have_count(0,timeout=15000)
    assert not errors,errors
    assert 'batch-ui' not in target_writes and 'single-ui' not in target_writes
    browser.close()
   print('PASS real Chromium login URL and batch/single/sync UI isolation',flush=True)
 finally:
  p.terminate();p.wait(timeout=15)
up.shutdown()
