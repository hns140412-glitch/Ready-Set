"""Ready & Set browser integration smoke using same synthetic API contract
as Hide profile UI test. No production data/Google login or site deployment.
"""
import pathlib,importlib.util,json,base64,asyncio,urllib.parse,datetime,tempfile,subprocess,time,shutil
import http.server,threading,urllib.request,websockets
modfile=pathlib.Path(r'D:\Git PWA\Hide & Seek\tools\qa-hide-profile-browser-20261124.py')
spec=importlib.util.spec_from_file_location('hide_browser_fixture',modfile)
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
m.ROOT=pathlib.Path(__file__).resolve().parents[1]
identity={
 'schemaVersion':6,'status':'READY','onboardingStep':'DONE',
 'setupMode':'GUARDIAN_FOR_CHILD','operator':{'role':'PARENT','name':'SYNTHETIC'},
 'userId':'USER_FIXTURE_A','memberId':m.CHILD,'profileVersion':2,
 'legalName':'SYNTHETIC_CHILD','nickname':'SYNTHETIC_CHILD',
 'familyRole':'CHILD','birthDate':'2015-03-01','schoolStage':'E5',
 'shareNameMode':'NAME_NICKNAME','sourcePhoto':'',
 'characterVisualId':'SYNTHETIC_CHARACTER', 'characterSetupState':'CONFIRMED',
 'explorerId':'SYNTHETIC_EXPLORER','explorerName':'SYNTHETIC_GUIDE',
 'journeyTheme':'forest','teamName':'TEST_TEAM'
}
class ReadyHandler(m.Handler):
 planner_entry={
  **m.SNAPSHOT,
  'payload':{
   'planner':{
    'version':1,'days':{
     m.DATE:{'localDate':m.DATE,'tasks':m.SNAPSHOT['payload']['planner']['days'][m.DATE]['tasks']}
    }
   },
   'foundation':{
    'mode':'STANDALONE','profiles':[],'overrides':[],'sourceStatus':{},
    'assignments':[],'units':[],'batches':[],
    'conditionEvidence':{},'plans':[]
   }
  }
 }
 planner_etag='TEST_SYNTHETIC_ETAG_1'
 planner_post_count=0
 def do_POST(self):
  if urllib.parse.urlsplit(self.path).path=='/api/family/user-data':
   size=int(self.headers.get('content-length') or 0)
   if size>262144:return self.json_reply(413,{'ok':False,'reason':'BODY_TOO_LARGE'})
   try:body=json.loads(self.rfile.read(size))
   except:return self.json_reply(400,{'ok':False,'reason':'INVALID_JSON'})
   record=body.get('record') or {}
   if self.headers.get('authorization')!='Bearer '+m.TOKEN or \
       record.get('family_id')!=m.FAMILY or record.get('member_id')!=m.CHILD:
    return self.json_reply(403,{'ok':False,'reason':'SYNTHETIC_SCOPE_MISMATCH'})
   if record.get('record_type')!='PLANNER_SNAPSHOT' or \
       record.get('record_id')!='ready-planner-current-v1':
    return self.json_reply(422,{'ok':False,'reason':'UNKNOWN_SNAPSHOT'})
   if body.get('expected_etag')!=type(self).planner_etag:
    return self.json_reply(409,{'ok':False,'reason':'ETAG_CONFLICT'})
   type(self).planner_post_count+=1
   type(self).planner_etag='TEST_SYNTHETIC_ETAG_'+str(type(self).planner_post_count+1)
   type(self).planner_entry={**record}
   return self.json_reply(200,{'ok':True,'storage_confirmed':True,
       'etag':type(self).planner_etag,'backup_outbox_queued':True})
  return super().do_POST()
 def do_GET(self):
  if urllib.parse.urlsplit(self.path).path=='/api/family/user-data':
   q=urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
   if self.headers.get('authorization')!='Bearer '+m.TOKEN or \
      q.get('family_id')!=[m.FAMILY] or q.get('member_id')!=[m.CHILD] or \
      q.get('record_type')!=['PLANNER_SNAPSHOT']:
    return self.json_reply(403,{'ok':False,'reason':'SYNTHETIC_SCOPE_MISMATCH'})
   return self.json_reply(200,{'ok':True,'record':type(self).planner_entry,
     'etag':type(self).planner_etag})
  if urllib.parse.urlsplit(self.path).path in ['/','/index.html']:
   document=(m.ROOT/'index.html').read_text('utf-8')
   fixture='localStorage.setItem("readyset_identity_v1",JSON.stringify('+json.dumps(identity,ensure_ascii=False)+'));'
   assert '<script id="identityPreboot">' in document
   document=document.replace('<script id="identityPreboot">',
     '<script>'+fixture+'</script><script id="identityPreboot">',1)
   target='<script src="./taky-google-account-auth-v1.js?v=20260930-accountauth2"></script>'
   assert target in document
   login=("if(!new URLSearchParams(location.search).has('simulate_signedout')){"
     "window.TAKY_FAMILY_RUNTIME={apiBaseUrl:location.origin,"
     "getToken:async()=>"+json.dumps(m.TOKEN)+","
     "getFamilyId:async()=>"+json.dumps(m.FAMILY)+","
     "currentSession:async()=>({family_id:"+json.dumps(m.FAMILY)+","
     "self_member_id:'PARENT_BROWSER',authorized_member_ids:['PARENT_BROWSER',"
     +json.dumps(m.CHILD)+"]}),fetchImpl:fetch};}")
   document=document.replace(target,'<script>'+login+'</script>',1)
   b=document.encode('utf-8')
   self.send_response(200);self.send_header('content-type','text/html; charset=utf-8')
   self.send_header('content-length',str(len(b)));self.end_headers();self.wfile.write(b);return
  return super().do_GET()
async def evaluate(url,base):
 output=[];exceptions=[]
 async with websockets.connect(url,max_size=9*1024*1024,origin='http://127.0.0.1') as ws:
  counter=0
  async def call(method,params=None):
   nonlocal counter
   counter+=1;id=counter
   await ws.send(json.dumps({'id':id,'method':method,'params':params or {}}))
   while True:
    msg=json.loads(await asyncio.wait_for(ws.recv(),12))
    if msg.get('method')=='Runtime.exceptionThrown':
     details=msg.get('params',{}).get('exceptionDetails',{})
     exception=details.get('exception') or {}
     exceptions.append((exception.get('description') or details.get('text',''))[:350])
    if msg.get('id')==id:
     if 'error' in msg:raise RuntimeError(str(msg['error']))
     return msg.get('result',{})
  await call('Page.enable');await call('Runtime.enable')
  for width,height,mobile in [(375,812,True),(390,844,True),(402,874,True),(1280,800,False)]:
   await call('Emulation.setDeviceMetricsOverride',{'width':width,'height':height,
     'deviceScaleFactor':1,'mobile':mobile})
   await call('Page.navigate',{'url':base+'/?role=parent'})
   await asyncio.sleep(2.7)
   js="""(() => ({
     profile_stage:window.ReadyIdentityV1?.get?.()?.schoolStage||null,
     profile_name:window.ReadyIdentityV1?.get?.()?.nickname||null,
     member_id:window.ReadyIdentityV1?.get?.()?.memberId||null,
     member_gate:window.ReadyFamilyRuntimeBootstrapV1?.status?.()?.member||null,
     family_gate:window.ReadyFamilyRuntimeBootstrapV1?.status?.()?.family||null,
     planner_gate:window.ReadyFamilyPlannerSyncV1?.status?.()?.state||null,
     planner_gate_detail:window.ReadyFamilyPlannerSyncV1?.status?.()?.detail?.reason||null,
     authenticated_family_id:window.TAKY_FAMILY_RUNTIME?.currentSession?null:'MISSING',
     viewport:innerWidth,scrollWidth:document.documentElement.scrollWidth,
     bodyWidth:document.body.scrollWidth,
     readyBaseMounted:!!document.getElementById('app'),
     appVisible:getComputedStyle(document.getElementById('app')).visibility!=='hidden',
     title:document.title
   }))()"""
   r=await call('Runtime.evaluate',{'expression':js,'returnByValue':True})
   x=r.get('result',{}).get('value')
   if not isinstance(x,dict):raise RuntimeError('READY_BROWSER_RESULT_INVALID')
   x['tested_width']=width;x['overflow']=x['scrollWidth']>x['viewport']+1
   cap=await call('Page.captureScreenshot',{'format':'png','captureBeyondViewport':False})
   path=m.RECEIPTS/('TAKY_READY_PROFILE_LOCAL_BROWSER_'+str(width)+'_20261124.png')
   path.write_bytes(base64.b64decode(cap['data']))
   x['screenshot_file']=str(path)
   output.append(x)
   print('READY_BROWSER_REAL_DOM',json.dumps(x,ensure_ascii=False),flush=True)
  # Real DOM lifecycle on the smallest supported mobile viewport.
  await call('Emulation.setDeviceMetricsOverride',{'width':375,'height':812,'deviceScaleFactor':1,'mobile':True})
  await call('Runtime.evaluate',{'expression':'window.TakyFamilyAuthRuntimeV1.clear()'})
  await asyncio.sleep(.15)
  inspect="""(() => {
    const veil=document.getElementById('readyExplicitSignoutPrivacy');
    const rect=veil?.getBoundingClientRect();
    return {signout_marker:localStorage.getItem('ready_explicit_signout_pending_auth_v1'),
      auth_runtime:!!window.TAKY_FAMILY_RUNTIME,
      veil_visible:!!veil&&!veil.hidden&&getComputedStyle(veil).display!=='none',
      veil_covers_window:!!rect&&rect.width>=innerWidth-1&&rect.height>=innerHeight-1,
      original_profile_preserved:window.ReadyIdentityV1?.get?.()?.nickname==='SYNTHETIC_CHILD'};
  })()"""
  async def inspectState():
   v=await call('Runtime.evaluate',{'expression':inspect,'returnByValue':True})
   return v.get('result',{}).get('value')
  immediate=await inspectState()
  await call('Page.navigate',{'url':base+'/?simulate_signedout=1'})
  await asyncio.sleep(1.8)
  reloaded=await inspectState()
  cap=await call('Page.captureScreenshot',{'format':'png','captureBeyondViewport':False})
  (m.RECEIPTS/'TAKY_READY_PROFILE_SIGNED_OUT_MASK_BROWSER_20261124.png').write_bytes(
    base64.b64decode(cap['data']))
  await call('Page.navigate',{'url':base+'/?role=parent'})
  await asyncio.sleep(2.3)
  recovered=await inspectState()
  recoveredProfile=await call('Runtime.evaluate',{
    'expression':'window.ReadyFamilyRuntimeBootstrapV1?.status?.()?.member',
    'returnByValue':True})
  privacy={'immediate':immediate,'after_reload':reloaded,
    'after_reauthentication':recovered,
    'member_gate_after_reauthentication':recoveredProfile.get('result',{}).get('value')}
  print('READY_BROWSER_PRIVACY_LIFECYCLE',json.dumps(privacy,ensure_ascii=False),flush=True)
  return output,exceptions,privacy
def main():
 server=http.server.ThreadingHTTPServer(('127.0.0.1',0),ReadyHandler)
 t=threading.Thread(target=server.serve_forever,daemon=True);t.start()
 userdir=pathlib.Path(tempfile.mkdtemp(prefix='TAKY_READY_QA_CHROME_'))
 proc=None
 try:
  proc=subprocess.Popen([
   str(m.BROWSER),'--headless=new','--no-first-run','--disable-extensions',
   '--no-default-browser-check','--disable-background-networking','--disable-gpu',
   '--remote-debugging-port=49297','--remote-allow-origins=*',
   '--user-data-dir='+str(userdir),'about:blank'],
   stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
  url=None
  for _ in range(50):
   try:url=m.chrome_page();break
   except Exception:time.sleep(0.15)
  if not url:raise RuntimeError('READY_CHROME_DEBUG_UNAVAILABLE')
  out,exceptions,privacy=asyncio.run(evaluate(url,
   'http://127.0.0.1:'+str(server.server_address[1])))
  expected_planner_states={'SERVER_ACKNOWLEDGED','SERVER_RESTORED','SYNCED','SYNC_READY'}
  privacyPassed=all(privacy[key].get('signout_marker')=='1'
    and privacy[key].get('auth_runtime') is False
    and privacy[key].get('veil_visible') is True
    and privacy[key].get('veil_covers_window') is True
    and privacy[key].get('original_profile_preserved') is True
    for key in ['immediate','after_reload'])
  privacyPassed=privacyPassed and privacy['after_reauthentication'].get('signout_marker') is None
  privacyPassed=privacyPassed and privacy['after_reauthentication'].get('veil_visible') is False
  privacyPassed=privacyPassed and privacy['member_gate_after_reauthentication']=='CENTRAL_BOUND'
  passed=privacyPassed and all(x['planner_gate'] in expected_planner_states and
    x['planner_gate_detail'] is None and
    x['profile_stage']=='E5' and x['profile_name']=='SYNTHETIC_CHILD'
    and x['member_id']==m.CHILD and x['member_gate']=='CENTRAL_BOUND'
    and x['family_gate']=='BOUND' and x['readyBaseMounted'] and
    x['appVisible'] and not x['overflow'] for x in out)
  print('READY_LOCAL_BROWSER_ACCEPTANCE',json.dumps({
   'result':'PASS' if passed else 'HOLD','viewports':[x['tested_width'] for x in out],
   'script_exceptions':exceptions[-5:],
   'synthetic_server_successful_posts':ReadyHandler.planner_post_count,
   'explicit_logout_reload_reauthentication_privacy_pass':privacyPassed,
   'actual_login':False,'real_deployment':False
  },ensure_ascii=False),flush=True)
  if not passed:raise RuntimeError('READY_BROWSER_GATE_HOLD')
 finally:
  server.shutdown();server.server_close()
  if proc:
   subprocess.run(['taskkill','/PID',str(proc.pid),'/T','/F'],
     stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=6)
  shutil.rmtree(userdir,ignore_errors=True)
if __name__=='__main__':main()
