'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),
path=require('node:path'),vm=require('node:vm'),os=require('node:os'),
fsa=require('node:fs/promises'),http=require('node:http');
const root=path.resolve(__dirname,'..'),T=path.resolve(root,'../TAKY/LEARNING/transport');
const {LocalJsonStrongStore}=require(path.join(T,'local-json-strong-store'));
const Member=require(path.join(T,'family-member-profile-http-endpoint'));
const Host=require(path.join(T,'central-learning-production-host'));
const F='FAMILY_TEST_SWITCH',P='PARENT_TEST_SWITCH',A='CHILD_A_SWITCH',
 B='CHILD_B_SWITCH',C='CHILD_UNCONFIRMED_SWITCH';
const TOKEN='SYNTHETIC_GOOGLE_BEARER_PROFILE_12345';
const now=Math.floor(Date.now()/1000);
const oauth2Client={verifyIdToken:async({idToken,audience})=>{
 assert.equal(idToken,TOKEN);assert.deepEqual(audience,['TEST_CLIENT_ID']);
 return {getPayload:()=>({iss:'https://accounts.google.com',aud:'TEST_CLIENT_ID',
   sub:'SYNTHETIC_PARENT',iat:now-30,exp:now+300})};
}};
const lookupMemberships=async()=>[{status:'ACTIVE',family_id:F,
 self_member_id:P,role:'PARENT',learning_evidence_submit_member_ids:[A,B,C],permissions:[]}];
function profile(id,label,grade){
 return {member_id:id,profile_version:2,display_name:label,
  legal_name:label,nickname:label,family_role:'CHILD',
  birth_date:'2015-03-01',school_stage:grade,share_name_mode:'NAME_NICKNAME',
  status:'CONFIRMED',updated_at:'2026-11-24T06:00:00Z'};
}
(async()=>{
 const scratch=await fsa.mkdtemp(path.join(os.tmpdir(),'taky-ready-member-switch-'));
 let server;
 try{
  const store=await new LocalJsonStrongStore(scratch).init();
  for(const [id,label,stage] of [[A,'ALPHA_CHILD','E5'],[B,'BETA_CHILD','E4']]){
   const p=profile(id,label,stage);
   assert.equal(Member.normalizeProjection(p).ok,true);
   await store.setJSON(Member.key(F,id),p,{onlyIfNew:true});
  }
  const host=Host.create({clientIds:['TEST_CLIENT_ID'],oauth2Client,lookupMemberships,
    store,verifySpecialistEvidence:async()=>({ok:false}),
    resolveIndexedEvidence:async()=>null,independentIndexOwnerVerifier:()=>null,
    allowedOrigins:['https://ready.test.invalid']});
  server=http.createServer((req,res)=>host.handler(req,res));
  await new Promise(done=>server.listen(0,'127.0.0.1',done));
  const base='http://127.0.0.1:'+server.address().port;
  const local=new Map(),els=new Map();
  const storage={getItem:k=>local.get(k)||null,
    setItem:(k,v)=>local.set(k,String(v)),removeItem:k=>local.delete(k)};
  const el=tag=>({
   tag,children:[],hidden:false,style:{},attributes:{},textContent:'',
   setAttribute(k,v){this.attributes[k]=v},
   appendChild(c){this.children.push(c);if(c.id)els.set(c.id,c)},
   replaceChildren(){this.children=[];},
   addEventListener(){},
  });
  const listeners=new Map(),classes=new Set();
  const doc={readyState:'loading',
    documentElement:{dataset:{},classList:{
      add:v=>classes.add(v),remove:v=>classes.delete(v),contains:v=>classes.has(v)}},
    body:el('body'),getElementById:id=>els.get(id)||null,
    createElement:el,addEventListener(){}};
  const on=(name,fn)=>listeners.set(name,[...(listeners.get(name)||[]),fn]);
  const dispatch=event=>{for(const fn of listeners.get(event.type)||[])fn(event)};
  const context={window:null,document:doc,localStorage:storage,
    URL,fetch,location:{href:'https://ready.test.invalid'},
    CustomEvent:class{constructor(type,init){this.type=type;this.detail=init?.detail}},
    console,Date,Math,JSON,Object,Array,Set,String,Number,Promise,
    addEventListener:on,dispatchEvent:dispatch};
  context.window=context;context.globalThis=context;
  vm.createContext(context);
  for(const name of ['taky-family-auth-runtime-v1.js',
    'ready-family-member-profile-adapter-v1.js',
    'ready-family-runtime-bootstrap-v1.js'])
    vm.runInContext(fs.readFileSync(path.join(root,name),'utf8'),context,
      {filename:name});
  let current={
    setupMode:'GUARDIAN_FOR_CHILD',memberId:A,userId:'LOCAL_A',
    legalName:'ALPHA_CHILD',nickname:'ALPHA_CHILD',familyRole:'CHILD',
    birthDate:'2015-03-01',schoolStage:'E5',shareNameMode:'NAME_NICKNAME',
    profileVersion:2,sourcePhoto:'TEST_DATA_IMAGE_ALPHA',
    characterVisualId:'CHAR_ALPHA',characterTimeline:[{version:1}],
    explorerId:'EXP_A',explorerName:'COMPANION_A'
  };
  let syncCount=0;
  context.ReadyIdentityV1={
   get:()=>({...current}),
   displayName:i=>i.nickname||i.legalName,
   patch:patch=>{current={...current,...patch};return {...current}},
   syncCore(){syncCount++},render(){}
  };
  context.TAKY_FAMILY_RUNTIME={
   apiBaseUrl:base,fetchImpl:fetch,getToken:async()=>TOKEN,
   getFamilyId:async()=>F,
   currentSession:async()=>({family_id:F,self_member_id:P,
    authorized_member_ids:[P,A,B,C]})
  };
  let plannerCalls=0;
  context.ReadyFamilyPlannerSyncV1={
    sync:async()=>{plannerCalls++;return {state:'SYNCED'}}
  };
  const adapter=context.ReadyFamilyMemberProfileAdapterV1;
  adapter.registerHttpProvider({baseUrl:base,getToken:async()=>TOKEN,
    getFamilyId:async()=>F,fetchImpl:fetch});
  const bootstrap=context.ReadyFamilyRuntimeBootstrapV1;
  let initial=await bootstrap.syncMemberProfile();
  assert.equal(initial.state,'CENTRAL_BOUND');
  assert.equal(current.memberId,A);
  assert.equal(storage.getItem('ready_member_profile_last_verified_scope_v1'),F+'/'+A);
  let b=await bootstrap.selectMember(B);
  assert.equal(b.state,'CENTRAL_BOUND',JSON.stringify(b));
  assert.equal(current.memberId,B);
  assert.equal(current.legalName,'BETA_CHILD');
  assert.equal(current.schoolStage,'E4');
  assert.equal(current.sourcePhoto,'','Previous child photo must be cleared');
  assert.equal(current.characterVisualId,null);
  assert.equal(current.explorerId,null);
  assert.equal(storage.getItem('ready_member_profile_last_verified_scope_v1'),F+'/'+B);
  assert.ok(local.has('ready_member_local_identity_cache_v1_'+encodeURIComponent(F+'/'+A)),
   'Original child ancillary profile must be preserved');
  assert.equal(plannerCalls,1);
  context.ReadyIdentityV1.patch({sourcePhoto:'TEST_DATA_IMAGE_BETA',
    characterVisualId:'CHAR_BETA',explorerId:'EXP_B',explorerName:'COMPANION_B'});
  let a=await bootstrap.selectMember(A);
  assert.equal(a.state,'CENTRAL_BOUND');
  assert.equal(current.memberId,A);
  assert.equal(current.schoolStage,'E5');
  assert.equal(current.sourcePhoto,'TEST_DATA_IMAGE_ALPHA','A local photo restored only to A');
  assert.equal(current.characterVisualId,'CHAR_ALPHA');
  assert.equal(current.explorerId,'EXP_A');
  b=await bootstrap.selectMember(B);
  assert.equal(b.state,'CENTRAL_BOUND');
  assert.equal(current.sourcePhoto,'TEST_DATA_IMAGE_BETA');
  assert.equal(current.explorerId,'EXP_B');
  const beforeUnconfirmed=JSON.stringify(current),marker=storage.getItem('ready_member_profile_last_verified_scope_v1');
  const missing=await bootstrap.selectMember(C);
  assert.equal(missing.state,'TARGET_MEMBER_PROFILE_NOT_CONFIRMED');
  assert.equal(JSON.stringify(current),beforeUnconfirmed);
  assert.equal(storage.getItem('ready_member_profile_last_verified_scope_v1'),marker);
  await assert.rejects(bootstrap.selectMember('UNAUTHORIZED_CHILD'),
    /READY_MEMBER_NOT_AUTHORIZED/);
  storage.setItem('readyset_state',JSON.stringify({activeSession:{id:'TASK_STILL_ACTIVE'}}));
  const blocked=await bootstrap.selectMember(A);
  assert.equal(blocked.state,'ACTIVE_SESSION_SWITCH_BLOCKED');
  assert.equal(current.memberId,B);
  storage.removeItem('readyset_state');
  // Local/browser memberId tamper MUST NOT publish A's or B's identity to C.
  context.ReadyIdentityV1.patch({memberId:C});
  const spoof=await bootstrap.syncMemberProfile();
  assert.equal(spoof.state,'PROFILE_OWNERSHIP_REVIEW_REQUIRED');
  const central=await adapter.resolve(C);
  assert.equal(central.projection,null,'No false C profile created');
  context.ReadyIdentityV1.patch({memberId:null,userId:null,
    setupMode:'GUARDIAN_FOR_CHILD'});
  const multi=await bootstrap.syncMemberProfile();
  assert.equal(multi.state,'MEMBER_SELECTION_REQUIRED');
  assert.equal(multi.ok,false);
  await new Promise(resolve=>setTimeout(resolve,120));
  const gate=doc.getElementById('readyMemberSelectionGate');
  assert.ok(gate&&!gate.hidden);
  assert.equal(gate.children.filter(x=>x.tag==='button').length,3);
  assert.ok(gate.children.some(x=>x.textContent==='ALPHA_CHILD'));
  assert.ok(gate.children.some(x=>x.textContent==='BETA_CHILD'));
  // A multi-child selection is explicit, not silently inferred from order.
  assert.equal(current.memberId,null);
  // Explicit logout is a privacy boundary, not a data deletion.
  const trustedRuntime=context.TAKY_FAMILY_RUNTIME;
  context.ReadyFamilyCharacterProfileAdapterV1={
    registerHttpProvider(){},resolve:async()=>({projection:null})};
  context.ReadyCharacterAssetStorageAdapterV1={
    registerHttpProvider(){},resolveRead:async()=>null};
  context.ReadyIdentityV1.patch({memberId:B});
  const preserved=storage.getItem('ready_member_profile_last_verified_scope_v1');
  context.TakyFamilyAuthRuntimeV1.clear();
  assert.equal(context.TAKY_FAMILY_RUNTIME,undefined);
  assert.equal(doc.documentElement.dataset.familyRuntime,'SIGNED_OUT');
  assert.equal(storage.getItem('ready_explicit_signout_pending_auth_v1'),'1');
  assert.ok(doc.getElementById('readyExplicitSignoutPrivacy'));
  assert.equal(doc.getElementById('readyExplicitSignoutPrivacy').hidden,false);
  assert.equal(storage.getItem('ready_member_profile_last_verified_scope_v1'),preserved);
  assert.equal((await bootstrap.boot()).state,'UNBOUND');
  assert.equal(doc.getElementById('readyExplicitSignoutPrivacy').hidden,false);
  context.TAKY_FAMILY_RUNTIME=trustedRuntime;
  let reauth=await bootstrap.boot();
  assert.equal(reauth.state,'BOUND',JSON.stringify(reauth));
  assert.equal(reauth.member.state,'CENTRAL_BOUND');
  assert.equal(storage.getItem('ready_explicit_signout_pending_auth_v1'),null);
  assert.equal(doc.getElementById('readyExplicitSignoutPrivacy').hidden,true);
  // An in-flight server read from an older session must not unmask a
  // previously signed-out learner even if its response arrives afterward.
  let releaseFetch,markFetch;
  const waiting=new Promise(done=>{markFetch=done});
  const barrier=new Promise(done=>{releaseFetch=done});
  let parked=false;
  context.TAKY_FAMILY_RUNTIME={...trustedRuntime,fetchImpl:async(...args)=>{
    if(!parked&&String(args[0]).includes('/api/family/member-profile')){
      parked=true;markFetch();await barrier;
    }
    return fetch(...args);
  }};
  const stale=bootstrap.boot();
  await waiting;
  context.TakyFamilyAuthRuntimeV1.clear();
  assert.equal(doc.getElementById('readyExplicitSignoutPrivacy').hidden,false);
  releaseFetch();
  const staleResult=await stale;
  assert.equal(staleResult.state,'STALE_AUTH_BOOT_DISCARDED');
  assert.equal(doc.getElementById('readyExplicitSignoutPrivacy').hidden,false);
  context.TAKY_FAMILY_RUNTIME=trustedRuntime;
  reauth=await bootstrap.boot();
  assert.equal(reauth.member.state,'CENTRAL_BOUND');
  assert.equal(doc.getElementById('readyExplicitSignoutPrivacy').hidden,true);
  // A Google account/family changes without tapping sign-out. Old local child
  // must be hidden immediately; a verified replacement picker must exist.
  context.ReadyIdentityV1.patch({memberId:A,setupMode:'GUARDIAN_FOR_CHILD'});
  context.TAKY_FAMILY_RUNTIME={...trustedRuntime,
    currentSession:async()=>({family_id:F,self_member_id:P,authorized_member_ids:[P,B]})};
  const accountSwitched=await bootstrap.boot();
  assert.equal(accountSwitched.state,'MEMBER_PROFILE_VERIFICATION_REQUIRED');
  assert.equal(accountSwitched.member.state,'MEMBER_NOT_AUTHORIZED');
  assert.equal(doc.getElementById('readyExplicitSignoutPrivacy').hidden,false);
  assert.equal(storage.getItem('ready_explicit_signout_pending_auth_v1'),null,
    'Family mismatch mask must not masquerade as explicit logout');
  await new Promise(resolve=>setTimeout(resolve,80));
  const replacement=doc.getElementById('readyMemberSelectionGate');
  assert.ok(replacement&&!replacement.hidden,'Member picker must not dead-end');
  assert.equal(replacement.children.filter(x=>x.tag==='button').length,1);
  const acceptedReplacement=await bootstrap.selectMember(B);
  assert.equal(acceptedReplacement.state,'CENTRAL_BOUND');
  assert.equal(acceptedReplacement.planner_state,'SYNCED');
  assert.equal(doc.getElementById('readyExplicitSignoutPrivacy').hidden,true);
  assert.equal(current.memberId,B);
  console.log('READY_PROFILE_PUBLISH_AND_MEMBER_SWITCH_E2E_PASS',JSON.stringify({
    real_family_http:true,synthetic_family_only:true,
    two_member_confirmed_profiles:true,stable_member_ids:true,
    sibling_private_photos_scoped_and_restored:true,
    unconfirmed_child_not_auto_published:true,
    unauthorized_child_denied:true,active_session_switch_blocked:true,
    malformed_local_member_not_published:true,
    explicit_three_child_picker_visible:true,
    parent_confirmed_canonical_source:true,
    actual_user_data:false,remote_deployment:false
  }));
 }finally{
  if(server)await new Promise(done=>server.close(done));
  await fsa.rm(scratch,{recursive:true,force:true});
 }
})().catch(e=>{console.error(e);process.exitCode=1});
