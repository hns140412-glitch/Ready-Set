(() => {
'use strict';
if (window.ReadyFamilyRuntimeBootstrapV1) return;
const VERSION='2026.11.24-family-runtime-bootstrap-privacy-v4';
const clean=v=>typeof v==='string'?v.trim():'';
const SIGNED_OUT_MARK='ready_explicit_signout_pending_auth_v1';
let authLifecycle=0;
// Explicit sign-out is different from temporarily losing the network. Keep
// every child's data in its original storage, but do not render that data to a
// different account while the family identity is unverified.
function privacyNotice(reason='SIGNED_OUT'){
  if(!document.body||!document.createElement)return;
  let element=document.getElementById?.('readyExplicitSignoutPrivacy');
  if(!element){
    element=document.createElement('section');
    element.id='readyExplicitSignoutPrivacy';
    element.setAttribute('role','status');
    element.setAttribute('aria-live','polite');
    element.style.cssText='position:fixed!important;inset:0!important;left:0!important;top:0!important;right:0!important;bottom:0!important;width:100vw!important;height:100dvh!important;max-width:none!important;box-sizing:border-box;z-index:3100;display:flex;justify-content:center;align-items:center;text-align:center;padding:22px;background:#e6f4ed;color:#24503c;font:700 17px/1.6 system-ui';
    document.body.appendChild(element);
  }
  element.textContent=reason==='MEMBER_REVIEW'
    ?'가족 계정이 변경되었습니다. 학습자를 다시 확인한 후 해당 자녀의 학습 기록을 불러옵니다.'
    :'가족 계정 연결이 해제되었습니다. 다시 로그인하면 자녀별 프로필과 학습 기록을 안전하게 불러옵니다.';
  element.hidden=false;
  document.documentElement.classList?.add?.('authSignedOutFirstPaint');
}
function hasSignedOutMark(){try{return localStorage.getItem(SIGNED_OUT_MARK)==='1'}catch{return false}}
function signOutMask(){
  authLifecycle++;
  try{localStorage.setItem(SIGNED_OUT_MARK,'1')}catch{}
  document.documentElement.dataset.familyRuntime='SIGNED_OUT';
  document.documentElement.dataset.readyMemberProfile='SIGNED_OUT';
  document.documentElement.dataset.readyCharacterRuntime='SIGNED_OUT';
  try{delete window.ReadyCharacterRuntimeProjection}catch{window.ReadyCharacterRuntimeProjection=null}
  try{delete window.ReadyCharacterRuntimeAssetRef}catch{window.ReadyCharacterRuntimeAssetRef=null}
  privacyNotice();
}
function clearSignOutMask(){
  try{localStorage.removeItem(SIGNED_OUT_MARK)}catch{}
  const element=document.getElementById?.('readyExplicitSignoutPrivacy');
  if(element)element.hidden=true;
  document.documentElement.classList?.remove?.('authSignedOutFirstPaint');
}

function runtimeConfig(){
  const r=window.TAKY_FAMILY_RUNTIME;
  if(!r||typeof r!=='object')return null;
  if(typeof r.getToken!=='function'||typeof r.getFamilyId!=='function'||!r.apiBaseUrl)return null;
  return r;
}

function allowedMemberSet(session){
  return new Set([
    clean(session?.self_member_id),
    ...(Array.isArray(session?.authorized_member_ids)?session.authorized_member_ids.map(clean):[])
  ].filter(Boolean));
}

function resolveMemberBinding(identity,session){
  const allowed=allowedMemberSet(session);
  const explicit=clean(identity?.memberId);
  if(explicit){
    if(!allowed.has(explicit))return {ok:false,state:'MEMBER_NOT_AUTHORIZED'};
    return {ok:true,member_id:explicit,source:'EXPLICIT_STABLE_MEMBER'};
  }
  const legacy=clean(identity?.userId);
  if(legacy&&allowed.has(legacy))
    return {ok:true,member_id:legacy,source:'LEGACY_ALREADY_STABLE'};
  const self=clean(session?.self_member_id);
  if(identity?.setupMode==='SELF'&&self&&allowed.has(self))
    return {ok:true,member_id:self,source:'SELF_MEMBER'};
  if(identity?.setupMode==='GUARDIAN_FOR_CHILD'){
    const children=[...allowed].filter(id=>id!==self);
    if(children.length===1)return {ok:true,member_id:children[0],source:'ONLY_AUTHORIZED_CHILD'};
    if(children.length>1)return {ok:false,state:'MEMBER_SELECTION_REQUIRED',candidates:children};
  }
  return {ok:false,state:'MEMBER_BINDING_REQUIRED'};
}

function localProjection(identity,memberId,version){
  const display=clean(window.ReadyIdentityV1?.displayName?.(identity))||clean(identity?.nickname)||clean(identity?.legalName);
  return {
    member_id:memberId,
    profile_version:version,
    display_name:display,
    legal_name:clean(identity?.legalName),
    nickname:clean(identity?.nickname),
    family_role:clean(identity?.familyRole).toUpperCase()||'OTHER',
    birth_date:clean(identity?.birthDate),
    school_stage:clean(identity?.schoolStage).toUpperCase(),
    share_name_mode:clean(identity?.shareNameMode).toUpperCase()||'NAME_NICKNAME',
    status:'CONFIRMED',
    updated_at:new Date().toISOString()
  };
}

const PROFILE_SCOPE_MARKER='ready_member_profile_last_verified_scope_v1';
function markerScope(){try{return clean(localStorage.getItem(PROFILE_SCOPE_MARKER))}catch{return ''}}
function scopeOf(ctx){return clean(ctx?.session?.family_id)+'/'+clean(ctx?.member_id)}
function markScope(ctx){try{if(ctx?.member_id&&ctx?.session?.family_id)localStorage.setItem(PROFILE_SCOPE_MARKER,scopeOf(ctx))}catch{}}
const CACHE_PREFIX='ready_member_local_identity_cache_v1_';
function identityCacheKey(scope){return CACHE_PREFIX+encodeURIComponent(scope)}
function preserveIdentityBeforeSwitch(nextScope,id){
  const previous=markerScope();
  if(!previous||previous===nextScope)return {ok:true,restored:null};
  try{
    const current=window.ReadyIdentityV1?.get?.();
    if(current&&clean(current.memberId)&&previous.endsWith('/'+clean(current.memberId))){
      // Keep original child-only local photo/companion fields behind its
      // verified member scope. Abort rather than losing unsynced photo data.
      localStorage.setItem(identityCacheKey(previous),JSON.stringify({
        scope:previous,member_id:current.memberId,identity:current
      }));
    }
    const record=JSON.parse(localStorage.getItem(identityCacheKey(nextScope))||'null');
    if(record&&record.scope===nextScope&&record.member_id===id&&record.identity)
      return {ok:true,restored:record.identity};
    return {ok:true,restored:null};
  }catch{return {ok:false,reason:'MEMBER_LOCAL_IDENTITY_PRESERVATION_FAILED'}}
}
function restoreMemberOnlyFields(cached){
  if(!cached)return;
  const fields=['sourcePhoto','characterVisualId','characterStyle',
    'characterTimeline','explorerId','explorerName'];
  const extras={};
  for(const k of fields)if(Object.hasOwn(cached,k))extras[k]=cached[k];
  if(Object.keys(extras).length){
    const next=window.ReadyIdentityV1?.patch?.(extras);
    try{window.ReadyIdentityV1?.syncCore?.(next)}catch{}
  }
}
function localProfileReady(identity){
  return !!(clean(identity?.legalName)&&clean(identity?.nickname)&&clean(identity?.familyRole)&&
    clean(identity?.birthDate)&&clean(identity?.schoolStage));
}

function sameShared(identity,profile){
  return clean(identity?.legalName)===clean(profile?.legal_name)&&
    clean(identity?.nickname)===clean(profile?.nickname)&&
    clean(identity?.familyRole).toUpperCase()===clean(profile?.family_role).toUpperCase()&&
    clean(identity?.birthDate)===clean(profile?.birth_date)&&
    clean(identity?.schoolStage).toUpperCase()===clean(profile?.school_stage).toUpperCase()&&
    clean(identity?.shareNameMode).toUpperCase()===clean(profile?.share_name_mode).toUpperCase();
}

function applyCentralProfile(profile,scope=''){
  if(!profile||!window.ReadyIdentityV1?.patch)return null;
  const current=window.ReadyIdentityV1.get?.()||{};
  const switching=(clean(current.memberId)&&clean(current.memberId)!==clean(profile.member_id))||
    (scope&&markerScope()&&markerScope()!==scope);
  const patch={
    ...(switching?{
      // A sibling's photo, character, nickname-dependent guide and local
      // identity must not bleed into the newly verified child's profile.
      sourcePhoto:'',characterVisualId:null,characterStyle:null,
      characterTimeline:[],explorerId:null,explorerName:null,
      userId:null,profileVersion:0
    }:{}),
    memberId:clean(profile.member_id),
    profileVersion:Number(profile.profile_version)||1,
    legalName:clean(profile.legal_name)||current.legalName,
    nickname:clean(profile.nickname)||current.nickname,
    familyRole:clean(profile.family_role)||current.familyRole,
    birthDate:clean(profile.birth_date)||current.birthDate,
    schoolStage:clean(profile.school_stage)||current.schoolStage,
    shareNameMode:clean(profile.share_name_mode)||current.shareNameMode
  };
  const next=window.ReadyIdentityV1.patch(patch);
  try{window.ReadyIdentityV1.syncCore?.(next)}catch{}
  try{window.ReadyIdentityV1.render?.()}catch{}
  try{window.dispatchEvent(new CustomEvent('taky-ready-member-profile',{detail:{member_id:patch.memberId,source:'TAKY_CENTRAL'}}))}catch{}
  return next;
}

async function memberContext(){
  const r=runtimeConfig();
  if(!r)return {ok:false,state:'TAKY_FAMILY_RUNTIME_REQUIRED'};
  const session=typeof r.currentSession==='function'?await r.currentSession():await window.TakyFamilyAuthRuntimeV1?.currentSession?.();
  if(!session)return {ok:false,state:'TAKY_CENTRAL_SESSION_REQUIRED'};
  const identity=window.ReadyIdentityV1?.get?.();
  if(!identity)return {ok:false,state:'READY_IDENTITY_REQUIRED'};
  const binding=resolveMemberBinding(identity,session);
  if(!binding.ok)return {...binding,identity,session};
  return {ok:true,identity,session,member_id:binding.member_id,binding_source:binding.source};
}

async function showVerifiedMemberChoices(ctx){
  if(!document.body||!document.createElement||!Array.isArray(ctx?.candidates))return;
  let host=document.getElementById?.('readyMemberSelectionGate');
  if(!host){
    host=document.createElement('section');
    host.id='readyMemberSelectionGate';host.setAttribute('role','dialog');
    host.setAttribute('aria-label','학습할 자녀 선택');
    host.style.cssText='position:fixed;inset:auto 12px max(14px,env(safe-area-inset-bottom)) 12px;z-index:3200;margin:auto;max-width:430px;border-radius:20px;background:#fffdf5;border:1px solid #d4ddce;box-shadow:0 16px 40px #1233;padding:17px;font:600 13px system-ui;color:#304d42';
    document.body.appendChild(host);
  }
  host.hidden=false;host.replaceChildren();
  const title=document.createElement('strong');
  title.textContent='학습할 아이를 선택해 주세요';host.appendChild(title);
  const note=document.createElement('p');
  note.textContent='여러 자녀의 학습 기록은 자동 합치지 않습니다.';
  host.appendChild(note);
  for(const [i,id] of ctx.candidates.entries()){
    let display='학습자 '+(i+1);
    try{
      const info=await window.ReadyFamilyMemberProfileAdapterV1?.resolve?.(id);
      if(info?.projection?.member_id===id)display=info.projection.display_name;
    }catch{}
    const button=document.createElement('button');
    button.type='button';button.textContent=display;
    button.style.cssText='margin:6px 7px 0 0;padding:10px 13px;border:0;border-radius:12px;background:#e5f1e5;color:#1b5542;font-weight:800';
    button.onclick=()=>void selectMember(id).then(result=>{
      if(result?.state==='ACTIVE_SESSION_SWITCH_BLOCKED')
        note.textContent='진행 중인 학습을 끝낸 후 자녀를 변경해 주세요.';
      else if(result?.state==='TARGET_MEMBER_PROFILE_NOT_CONFIRMED')
        note.textContent='이 학습자의 확정된 가족 프로필이 아직 없습니다.';
      else if(result?.requires_review)
        note.textContent='기존 학습 기록의 소유자 확인이 필요합니다.';
    }).catch(()=>{note.textContent='프로필을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.'});
    host.appendChild(button);
  }
}
async function syncMemberProfile(expectedLifecycle=null){
  const adapter=window.ReadyFamilyMemberProfileAdapterV1;
  if(!adapter?.resolve||!adapter?.publish)return {state:'ADAPTER_MISSING'};
  const ctx=await memberContext();
  if(!ctx.ok){
    document.documentElement.dataset.readyMemberProfile=ctx.state;
    if(ctx.state==='MEMBER_SELECTION_REQUIRED')
      void showVerifiedMemberChoices(ctx);
    else if(ctx.state==='MEMBER_NOT_AUTHORIZED'){
      const all=[...allowedMemberSet(ctx.session)];
      const children=all.filter(id=>id!==clean(ctx.session?.self_member_id));
      if(children.length)void showVerifiedMemberChoices({candidates:children});
    }
    return ctx;
  }
  const identity=ctx.identity;
  if(clean(identity.memberId)!==ctx.member_id)window.ReadyIdentityV1.patch({memberId:ctx.member_id});
  const resolved=await adapter.resolve(ctx.member_id);
  if(expectedLifecycle!==null&&(expectedLifecycle!==authLifecycle||!runtimeConfig()))
    return {state:'STALE_AUTH_BOOT_DISCARDED'};
  if(resolved?.projection){
    applyCentralProfile(resolved.projection,scopeOf(ctx));
    markScope(ctx);
    document.documentElement.dataset.readyMemberProfile='CENTRAL_BOUND';
    return {state:'CENTRAL_BOUND',member_id:ctx.member_id,source:resolved.source};
  }
  // An existing child's local form must never be copied to a different
  // family/member, even if the chosen ID is otherwise authorized.
  if(markerScope()&&markerScope()!==scopeOf(ctx)){
    document.documentElement.dataset.readyMemberProfile='PROFILE_OWNERSHIP_REVIEW_REQUIRED';
    return {state:'PROFILE_OWNERSHIP_REVIEW_REQUIRED',member_id:ctx.member_id};
  }
  if(!localProfileReady(identity)){
    document.documentElement.dataset.readyMemberProfile='LOCAL_PROFILE_INCOMPLETE';
    return {state:'LOCAL_PROFILE_INCOMPLETE',member_id:ctx.member_id};
  }
  const version=Math.max(1,Number(identity.profileVersion)||1);
  const published=await adapter.publish(localProjection(identity,ctx.member_id,version));
  if(expectedLifecycle!==null&&(expectedLifecycle!==authLifecycle||!runtimeConfig()))
    return {state:'STALE_AUTH_BOOT_DISCARDED'};
  const projection=published?.projection;
  if(projection)applyCentralProfile(projection,scopeOf(ctx));
  markScope(ctx);
  document.documentElement.dataset.readyMemberProfile='CENTRAL_PUBLISHED';
  return {state:'CENTRAL_PUBLISHED',member_id:ctx.member_id};
}

async function publishLocalMemberProfile(){
  const adapter=window.ReadyFamilyMemberProfileAdapterV1;
  if(!adapter?.resolve||!adapter?.publish)return {state:'ADAPTER_MISSING'};
  const ctx=await memberContext();
  if(!ctx.ok){
    document.documentElement.dataset.readyMemberProfile=ctx.state;
    return ctx;
  }
  const identity=window.ReadyIdentityV1.get();
  if(!localProfileReady(identity))return {state:'LOCAL_PROFILE_INCOMPLETE',member_id:ctx.member_id};
  const remote=await adapter.resolve(ctx.member_id);
  if(markerScope()&&markerScope()!==scopeOf(ctx)){
    if(remote?.projection){
      applyCentralProfile(remote.projection,scopeOf(ctx));
      markScope(ctx);
      return {state:'CENTRAL_CONFLICT_REBOUND',member_id:ctx.member_id};
    }
    return {state:'PROFILE_OWNERSHIP_REVIEW_REQUIRED',member_id:ctx.member_id};
  }
  if(remote?.projection&&sameShared(identity,remote.projection)){
    applyCentralProfile(remote.projection,scopeOf(ctx));
    markScope(ctx);
    document.documentElement.dataset.readyMemberProfile='CENTRAL_BOUND';
    return {state:'CENTRAL_BOUND',member_id:ctx.member_id,unchanged:true};
  }
  const version=Math.max(Number(identity.profileVersion)||0,Number(remote?.projection?.profile_version)||0)+1;
  try{
    const published=await adapter.publish(localProjection(identity,ctx.member_id,version));
    if(published?.projection)applyCentralProfile(published.projection,scopeOf(ctx));
    markScope(ctx);
    document.documentElement.dataset.readyMemberProfile='CENTRAL_PUBLISHED';
    return {state:'CENTRAL_PUBLISHED',member_id:ctx.member_id,profile_version:version};
  }catch(error){
    if(error?.status===409){
      const latest=await adapter.resolve(ctx.member_id);
      if(latest?.projection){applyCentralProfile(latest.projection,scopeOf(ctx));markScope(ctx);return {state:'CENTRAL_CONFLICT_REBOUND',member_id:ctx.member_id};}
    }
    throw error;
  }
}

async function syncCharacter(){
  const identity=window.ReadyIdentityV1?.get?.();
  const memberId=clean(identity?.memberId)||clean(identity?.userId);
  if(!memberId)return {state:'NO_MEMBER'};
  const profile=window.ReadyFamilyCharacterProfileAdapterV1;
  const asset=window.ReadyCharacterAssetStorageAdapterV1;
  if(!profile?.resolve||!asset?.resolveRead)return {state:'ADAPTER_MISSING'};
  const resolved=await profile.resolve(memberId);
  const p=resolved?.projection;
  if(!p)return {state:'NO_PROFILE'};
  const read=await asset.resolveRead({member_id:p.member_id,character_id:p.character_id,asset_ref:p.master_asset_ref});
  const runtimeRef=read?.read_url||null;
  if(!runtimeRef)return {state:'POINTER_ONLY',character_id:p.character_id};
  window.ReadyCharacterRuntimeAssetRef=runtimeRef;
  window.ReadyCharacterRuntimeProjection=Object.freeze({...p,master_private_ref:p.master_asset_ref,master_asset_ref:runtimeRef});
  document.documentElement.dataset.readyCharacterRuntime='SIGNED_READ';
  try{window.dispatchEvent(new CustomEvent('taky-ready-character-runtime',{detail:{...window.ReadyCharacterRuntimeProjection}}))}catch{}
  return {state:'BOUND',character_id:p.character_id,source:resolved.source};
}

async function selectMember(memberId){
  const r=runtimeConfig();
  if(!r)throw new Error('TAKY_FAMILY_RUNTIME_REQUIRED');
  const session=typeof r.currentSession==='function'?await r.currentSession():await window.TakyFamilyAuthRuntimeV1?.currentSession?.();
  const id=clean(memberId);
  if(!allowedMemberSet(session).has(id))throw new Error('READY_MEMBER_NOT_AUTHORIZED');
  // Never switch an active study session to another child's account.
  let core=null;
  try{core=JSON.parse(localStorage.getItem('readyset_state')||'null')}catch{}
  if(core?.activeSession&&!core.activeSession.completed&&
     core.activeSession.rev07?.session_state!=='ENDED')
    return {state:'ACTIVE_SESSION_SWITCH_BLOCKED',member_id:id};
  const currentMember=clean(window.ReadyIdentityV1?.get?.()?.memberId);
  if(id!==currentMember||(markerScope()&&markerScope()!==clean(session.family_id)+'/'+id)){
    // Read the trusted member's own confirmed profile BEFORE replacing the
    // active local identity. Otherwise sibling A's local profile fields can
    // be auto-published as sibling B's central profile.
    const adapter=window.ReadyFamilyMemberProfileAdapterV1;
    if(!adapter?.resolve)return {state:'PROFILE_ADAPTER_REQUIRED',member_id:id};
    const resolved=await adapter.resolve(id);
    if(!resolved?.projection||resolved.projection.member_id!==id)
      return {state:'TARGET_MEMBER_PROFILE_NOT_CONFIRMED',member_id:id};
    const preserved=preserveIdentityBeforeSwitch(clean(session.family_id)+'/'+id,id);
    if(!preserved.ok)return {state:preserved.reason,member_id:id};
    applyCentralProfile(resolved.projection,clean(session.family_id)+'/'+id);
    restoreMemberOnlyFields(preserved.restored);
    markScope({session,member_id:id});
  }
  const profile=await syncMemberProfile();
  const sync=await window.ReadyFamilyPlannerSyncV1?.sync?.();
  if(sync&&['LOCAL_OWNERSHIP_REVIEW_REQUIRED','REMOTE_AND_LOCAL_CONFLICT',
    'CONFLICT_REVIEW_REQUIRED','UNBOUND_LOCAL_OWNER'].includes(sync.state))
    return {...profile,planner_state:sync.state,requires_review:true};
  const accepted=['SYNCED','SYNC_READY','SERVER_RESTORED','SERVER_ACKNOWLEDGED','SERVER_ACK_RECOVERED'];
  if(['CENTRAL_BOUND','CENTRAL_PUBLISHED','CENTRAL_CONFLICT_REBOUND'].includes(profile?.state)&&
    accepted.includes(sync?.state))clearSignOutMask();
  const gate=document.getElementById?.('readyMemberSelectionGate');
  if(gate)gate.hidden=true;
  return {...profile,planner_state:sync?.state||'UNKNOWN'};
}

async function boot(){
  const lifecycle=++authLifecycle;
  const priorScope=markerScope();
  if(hasSignedOutMark())privacyNotice();
  const r=runtimeConfig();
  if(r&&priorScope&&!hasSignedOutMark())privacyNotice('MEMBER_REVIEW');
  if(!r){
    document.documentElement.dataset.familyRuntime=hasSignedOutMark()?'SIGNED_OUT':'UNBOUND';
    return {state:'UNBOUND',reason:'TAKY_FAMILY_RUNTIME_REQUIRED'};
  }
  const args={baseUrl:r.apiBaseUrl,getToken:r.getToken,getFamilyId:r.getFamilyId,fetchImpl:r.fetchImpl||fetch};
  const memberProfile=window.ReadyFamilyMemberProfileAdapterV1;
  const characterProfile=window.ReadyFamilyCharacterProfileAdapterV1;
  const asset=window.ReadyCharacterAssetStorageAdapterV1;
  if(!memberProfile?.registerHttpProvider||!characterProfile?.registerHttpProvider||!asset?.registerHttpProvider){
    document.documentElement.dataset.familyRuntime='ADAPTER_MISSING';
    return {state:'ADAPTER_MISSING'};
  }
  memberProfile.registerHttpProvider(args);
  characterProfile.registerHttpProvider(args);
  asset.registerHttpProvider(args);
  document.documentElement.dataset.familyRuntime='BOUND';
  let member;
  try{member=await syncMemberProfile(lifecycle);}
  catch(error){member={state:'FAILED',error:String(error?.code||error?.message||error)};document.documentElement.dataset.readyMemberProfile='RESOLVE_FAILED';}
  if(lifecycle!==authLifecycle||!runtimeConfig()){
    return {state:'STALE_AUTH_BOOT_DISCARDED'};
  }
  const memberConfirmed=['CENTRAL_BOUND','CENTRAL_PUBLISHED','CENTRAL_CONFLICT_REBOUND'].includes(member?.state);
  if(!memberConfirmed&&(hasSignedOutMark()||priorScope)){
    privacyNotice(hasSignedOutMark()?'SIGNED_OUT':'MEMBER_REVIEW');
    return {state:'MEMBER_PROFILE_VERIFICATION_REQUIRED',member};
  }
  if(memberConfirmed){
    const verifiedFamily=clean(await r.getFamilyId());
    if(lifecycle!==authLifecycle||!runtimeConfig())return {state:'STALE_AUTH_BOOT_DISCARDED'};
    const nextScope=verifiedFamily+'/'+clean(member.member_id);
    if(priorScope&&priorScope!==nextScope){
      // The old sibling's Ready Planner remains under unscoped browser keys
      // until its original scope is archived and the target scope restored.
      let syncedScope='';
      try{syncedScope=clean(JSON.parse(localStorage.getItem('ready_planner_sync_scope_v1')||'null')?.scope)}catch{}
      const state=window.ReadyFamilyPlannerSyncV1?.status?.()?.state||'UNKNOWN';
      const accepted=['SYNCED','SYNC_READY','SERVER_RESTORED','SERVER_ACKNOWLEDGED','SERVER_ACK_RECOVERED'];
      if(syncedScope!==nextScope||!accepted.includes(state)){
        privacyNotice('MEMBER_REVIEW');
        return {state:'MEMBER_PLANNER_SWITCH_REVIEW_REQUIRED',member,planner_state:state};
      }
    }
    clearSignOutMask();
  }
  let character;
  try{character=await syncCharacter();}
  catch(error){character={state:'FAILED',error:String(error?.code||error?.message||error)};document.documentElement.dataset.readyCharacterRuntime='RESOLVE_FAILED';}
  if(lifecycle!==authLifecycle||!runtimeConfig())
    return {state:'STALE_AUTH_BOOT_DISCARDED'};
  return {state:'BOUND',member,character};
}

window.ReadyFamilyRuntimeBootstrapV1={
  version:VERSION,boot,syncMemberProfile,publishLocalMemberProfile,selectMember,syncCharacter,
  resolveMemberBinding,
  status:()=>({
    family:document.documentElement.dataset.familyRuntime||'NOT_BOOTED',
    member:document.documentElement.dataset.readyMemberProfile||'NOT_RESOLVED',
    character:document.documentElement.dataset.readyCharacterRuntime||'NOT_RESOLVED'
  })
};
window.addEventListener('taky-central-auth-ready',()=>void boot());
window.addEventListener('taky-central-auth-cleared',signOutMask);
window.addEventListener('ready-planner-sync-state',event=>{
  const veil=document.getElementById?.('readyExplicitSignoutPrivacy');
  if(!veil||veil.hidden||!runtimeConfig())return;
  const state=event?.detail?.state;
  if(['SYNCED','SYNC_READY','SERVER_RESTORED','SERVER_ACKNOWLEDGED','SERVER_ACK_RECOVERED'].includes(state))
    void boot();
});
window.addEventListener('ready-member-profile-local-commit',()=>void publishLocalMemberProfile().catch(()=>{document.documentElement.dataset.readyMemberProfile='PUBLISH_FAILED'}));
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',()=>void boot(),{once:true});else void boot();
})();
