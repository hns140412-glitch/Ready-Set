// Ready & Set consumer adapter for the existing TAKY V2 no-deploy package route.
// PRE-RELEASE CANDIDATE ONLY. Not linked in index.html; no Google credentials.
// Only public approved content; all private family data remains in Learning Core.
export const VERSION='TAKY_READY_REMOTE_LEARNING_CONTENT_CONSUMER_V1';
export const SCHEMA='TAKY_ASSET_DISTRIBUTION_MANIFEST_V2';
const textEncoder=new TextEncoder();
const allowedImage=new Set(['image/png','image/jpeg','image/webp']);
const ID=/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const SHA=/^[a-f0-9]{64}$/i;
const KID=/^[A-Za-z0-9_-]{1,64}$/;
const okId=x=>typeof x==='string'&&ID.test(x);
const sortDeep=x=>Array.isArray(x)?x.map(sortDeep):x&&typeof x==='object'
  ?Object.fromEntries(Object.keys(x).sort().filter(k=>k!=='__proto__').map(k=>[k,sortDeep(x[k])])):x;
const canonical=doc=>textEncoder.encode(JSON.stringify(sortDeep(Object.fromEntries(
  Object.entries(doc).filter(([k])=>k!=='signature')))));
const hex=bytes=>Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,'0')).join('');
const fail=reason=>{throw Object.assign(new Error(reason),{code:reason});};
const eqHash=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.toLowerCase()===b.toLowerCase()&&SHA.test(a);
const limited=x=>typeof x==='string'&&x.trim().length>0&&x.length<=500;
function validateStorybook(data, assetIds){
  if(!data||data.kind!=='TAKY_STORYBOOK_V1'||!limited(data.title)||
     !Array.isArray(data.pages)||data.pages.length<2||data.pages.length>20)fail('STORYBOOK_SCHEMA_INVALID');
  for(const page of data.pages){
    if(!page||!limited(page.heading)||!limited(page.body)||
       page.body.length>1000||!okId(page.image_asset_id)||
       !assetIds.has(page.image_asset_id))fail('STORYBOOK_PAGE_INVALID');
  }
  if(Object.keys(data).some(k=>['html','script','javascript','iframe'].includes(k)))fail('STORYBOOK_EXECUTABLE_CONTENT');
  return data;
}
export async function verifyManifest(doc, trustedKeys, subtle=globalThis.crypto?.subtle){
  if(!subtle||!doc||doc.schema!==SCHEMA||doc.kind!=='LEARNING_CONTENT'||
     doc.source_authority!=='HNS_DRIVE_APPROVED_ASSET_MASTER'||
     doc.distribution_authority!=='SIEZEALL_DRIVE_APPROVED_PACKAGE'||
     !okId(doc.package_id)||!okId(doc.package_version)||
     !Number.isSafeInteger(doc.effective_manifest_version)||doc.effective_manifest_version<1||
     !Number.isSafeInteger(doc.runtime_contract_min)||
     !Number.isSafeInteger(doc.runtime_contract_max)||
     doc.runtime_contract_min>1||doc.runtime_contract_max<1||
     !Array.isArray(doc.consumer_apps)||!doc.consumer_apps.includes('READY_SET')||
     doc.approval?.state!=='USER_APPROVED'||!limited(doc.approval?.evidence_ref)||
     !Array.isArray(doc.content_entries)||doc.content_entries.length!==1||
     !Array.isArray(doc.assets)||doc.assets.length<2||doc.assets.length>20||
     !Array.isArray(doc.required_slots)||!doc.required_slots.length||
     doc.required_slots.some(x=>!okId(x))||
     new Set(doc.required_slots).size!==doc.required_slots.length||
     !doc.required_slots.every(x=>doc.assets.some(a=>a?.slot_id===x))||
     (!Array.isArray(doc.revoked_package_ids)||doc.revoked_package_ids.some(x=>!okId(x))))fail('CONTENT_MANIFEST_INVALID');
  const sig=doc.signature;
  if(sig?.alg!=='Ed25519'||!KID.test(sig.kid||'')||typeof sig.value!=='string')fail('SIGNATURE_INVALID');
  const publicKey=trustedKeys?.[sig.kid];
  if(!(publicKey instanceof Uint8Array)||publicKey.byteLength!==32)fail('UNTRUSTED_PUBLISHER');
  let bytes;
  try{bytes=Uint8Array.from(atob(sig.value),c=>c.charCodeAt(0));}catch{fail('SIGNATURE_ENCODING_INVALID');}
  const key=await subtle.importKey('raw',publicKey,{name:'Ed25519'},false,['verify']);
  if(!await subtle.verify('Ed25519',key,bytes,canonical(doc)))fail('SIGNATURE_VERIFY_FAILED');
  if(doc.revoked_package_ids.includes(doc.package_id))fail('PACKAGE_REVOKED');
  const ids=new Set();
  const entries=[...doc.content_entries,...doc.assets];
  for(const e of entries){
    const id=e.entry_id||e.asset_id;
    if(!okId(id)||ids.has(id)||!eqHash(e.source_sha256,e.distribution_sha256)||
       !SHA.test(e.source_sha256)||e.release_scope!=='PUBLIC_RELEASE_SAFE'||
       !Number.isSafeInteger(e.bytes)||e.bytes<1||e.bytes>4*1024*1024||
       typeof e.distribution_ref!=='string'||!e.distribution_ref.startsWith('gdrive:siezeall:')||
       !(e.entry_id?e.source_ref:e.master_ref)?.startsWith?.('gdrive:hns:'))fail('CONTENT_ENTRY_INVALID');
    ids.add(id);
    if(e.entry_id&&e.mime_type!=='application/json')fail('CONTENT_MIME_INVALID');
    if(e.asset_id&&(!allowedImage.has(e.mime_type)||
      !Array.isArray(e.consumer_apps)||!e.consumer_apps.includes('READY_SET')||
      e.status!=='APPROVED_FOR_DISTRIBUTION'||!okId(e.slot_id)))fail('ASSET_INVALID');
  }
  if(doc.content_entries[0].bytes>1024*1024)fail('CONTENT_TOO_LARGE');
  return true;
}
async function fetchBytes(fetcher,url,token,expected,subtle){
  const res=await fetcher(url,{headers:{Authorization:'Bearer '+token},cache:'no-store'});
  if(!res?.ok)fail('CONTENT_FETCH_FAILED');
  const data=new Uint8Array(await res.arrayBuffer());
  if(data.byteLength!==expected.bytes)fail('CONTENT_LENGTH_MISMATCH');
  const digest=hex(await subtle.digest('SHA-256',data));
  if(!eqHash(digest,expected.distribution_sha256))fail('CONTENT_HASH_MISMATCH');
  return data;
}
export async function updateReadyStorybooks({
  baseUrl,token,trustedKeys,fetcher=fetch,store,isSafeToActivate=()=>false,
  subtle=globalThis.crypto?.subtle
}={}){
  const base=new URL(baseUrl);
  const local=['localhost','127.0.0.1'].includes(base.hostname);
  if((base.protocol!=='https:'&&!local)||base.username||base.password||base.search||
     !token||!store||typeof store.getActive!=='function'||
     typeof store.stage!=='function'||typeof store.activate!=='function'||
     typeof fetcher!=='function'||!subtle)fail('CONTENT_RUNTIME_NOT_READY');
  // The API must be authenticated; never pass raw Google Drive URLs or OAuth tokens.
  const catalog=await fetcher(new URL('/catalog',base),{
    headers:{Authorization:'Bearer '+token},cache:'no-store'
  });
  if(!catalog?.ok)fail('CATALOG_FETCH_FAILED');
  const doc=await catalog.json();
  try{await verifyManifest(doc,trustedKeys,subtle);}
  catch(e){
    // Only a signature-verified revocation can invalidate local content.
    if(e?.code==='PACKAGE_REVOKED'&&typeof store.revoke==='function')
      await store.revoke(doc.revoked_package_ids);
    throw e;
  }
  if(doc.revoked_package_ids.length&&typeof store.revoke==='function')
    await store.revoke(doc.revoked_package_ids);
  const policy=typeof store.getPolicy==='function'?await store.getPolicy():null;
  if(policy?.revokedIds?.includes(doc.package_id))fail('PACKAGE_REVOKED');
  const active=await store.getActive();
  const generation=doc.effective_manifest_version;
  if(active?.generation>generation||
     (policy&&generation<(policy.highestGeneration||0))||
     (policy&&generation===(policy.highestGeneration||0)&&!active))
    fail('CATALOG_REPLAY');
  if(active?.generation===generation){
    if(active.packageId!==doc.package_id||active.version!==doc.package_version)fail('CATALOG_EQUIVOCATION');
    return {status:'UNCHANGED',packageId:doc.package_id,generation};
  }
  const entry=doc.content_entries[0];
  const assets=doc.assets;
  const pathFor=e=>new URL('/blob/'+encodeURIComponent(e.entry_id||e.asset_id)+'@'+e.distribution_sha256.toLowerCase(),base);
  // Complete all validation BEFORE any state activation.
  const raw=await fetchBytes(fetcher,pathFor(entry),token,entry,subtle);
  let book;
  try{book=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw));}catch{fail('CONTENT_JSON_INVALID');}
  validateStorybook(book,new Set(assets.map(a=>a.asset_id)));
  const files=new Map([[entry.entry_id,raw]]);
  for(const a of assets)files.set(a.asset_id,await fetchBytes(fetcher,pathFor(a),token,a,subtle));
  const next={packageId:doc.package_id,version:doc.package_version,generation,
    contentId:entry.entry_id,book,assets:assets.map(a=>({id:a.asset_id,mime:a.mime_type,sha:a.distribution_sha256}))};
  await store.stage(next,files);
  if(!await isSafeToActivate())return {status:'STAGED',packageId:doc.package_id,generation};
  await store.activate({prior:active,next});
  return {status:'ACTIVATED',packageId:doc.package_id,generation,pageCount:book.pages.length};
}
