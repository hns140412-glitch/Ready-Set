// Offline contract simulation for UPD-004 candidate. No Drive/account/network.
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {updateReadyStorybooks, verifyManifest} from './ready-remote-learning-content-v1.mjs';
const subtle=webcrypto.subtle;
const enc=new TextEncoder();
const pair=await subtle.generateKey({name:'Ed25519'},true,['sign','verify']);
const pub=new Uint8Array(await subtle.exportKey('raw',pair.publicKey));
const keys={'fixture-signing-key':pub};
const hex=b=>Buffer.from(b).toString('hex');
const sha=async b=>hex(await subtle.digest('SHA-256',b));
const tidy=x=>Array.isArray(x)?x.map(tidy):x&&typeof x==='object'?Object.fromEntries(
  Object.keys(x).sort().map(k=>[k,tidy(x[k])])):x;
async function sign(doc){
  const src=enc.encode(JSON.stringify(tidy(Object.fromEntries(Object.entries(doc).filter(([k])=>k!=='signature')))));
  const s=await subtle.sign('Ed25519',pair.privateKey,src);
  return {...doc,signature:{alg:'Ed25519',kid:'fixture-signing-key',value:Buffer.from(s).toString('base64')}};
}
const img=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9by+4k4AAAAASUVORK5CYII=','base64');
const book={
  kind:'TAKY_STORYBOOK_V1',title:'한글은 왜 만들었을까?',
  pages:[
    {heading:'누구나 읽을 수 있도록',body:'책 속 글자를 누구나 쉽게 읽지는 못했어요.',image_asset_id:'PAGE_1'},
    {heading:'세종과 훈민정음',body:'백성이 자신의 말을 적을 수 있는 문자를 만들었어요.',image_asset_id:'PAGE_2'}
  ]
};
const content=Buffer.from(JSON.stringify(book),'utf8');
const shaBook=await sha(content),shaImage=await sha(img);
const blobby={BOOK_CONTENT:content,PAGE_1:img,PAGE_2:img};
const master='gdrive:hns:source';
const dist='gdrive:siezeall:source';
const manifestBase={
  schema:'TAKY_ASSET_DISTRIBUTION_MANIFEST_V2',
  package_id:'READY_STORYBOOK_KOREAN_001',package_version:'2026.11.23.1',
  generated_at:'2026-11-23T20:10:00+09:00',
  kind:'LEARNING_CONTENT',source_authority:'HNS_DRIVE_APPROVED_ASSET_MASTER',
  distribution_authority:'SIEZEALL_DRIVE_APPROVED_PACKAGE',
  effective_manifest_version:1,runtime_contract_min:1,runtime_contract_max:1,
  consumer_apps:['READY_SET'],revoked_package_ids:[],
  required_slots:['READY_STORYBOOK_PAGE_1','READY_STORYBOOK_PAGE_2'],
  approval:{state:'USER_APPROVED',evidence_ref:'fixture:local-only'},
  content_entries:[{
    entry_id:'BOOK_CONTENT',source_ref:master,distribution_ref:dist,
    source_sha256:shaBook,distribution_sha256:shaBook,
    mime_type:'application/json',bytes:content.length,release_scope:'PUBLIC_RELEASE_SAFE'
  }],
  assets:['PAGE_1','PAGE_2'].map((id,i)=>({
    slot_id:'READY_STORYBOOK_PAGE_'+(i+1),asset_id:id,master_ref:master,
    master_revision:'fixture:001',distribution_ref:dist,source_sha256:shaImage,
    distribution_sha256:shaImage,mime_type:'image/png',bytes:img.length,
    release_scope:'PUBLIC_RELEASE_SAFE',consumer_apps:['READY_SET'],
    status:'APPROVED_FOR_DISTRIBUTION'
  }))
};
function mockStore(){
  return {
    active:null,staged:null,stageCount:0,activateCount:0,
    async getActive(){return this.active;},
    async stage(next,files){this.staged={next,files};this.stageCount++;},
    async activate({prior,next}){
      assert.equal(prior,this.active,'atomic compare prior pointer');
      assert.equal(this.staged?.next,next,'only complete stage may activate');
      this.active=next;this.activateCount++;
    }
  };
}
function mockFetch(doc,overrides={}){
  const calls=[];
  const fetcher=async(url,init)=>{
    const u=new URL(url),id=decodeURIComponent(u.pathname.split('/').pop().split('@')[0]);
    calls.push({path:u.pathname,token:init.headers.Authorization});
    if(init.headers.Authorization!=='Bearer dummy.test.token')throw Error('BAD_TEST_AUTH');
    if(u.pathname==='/catalog')return new Response(JSON.stringify(doc),{status:200});
    if(!u.pathname.startsWith('/blob/'))return new Response('',{status:404});
    if(Object.hasOwn(overrides,id)&&overrides[id]===null)return new Response('',{status:404});
    const data=Object.hasOwn(overrides,id)?overrides[id]:blobby[id];
    return data?new Response(data,{status:200}):new Response('',{status:404});
  };
  return {fetcher,calls};
}
const args=(doc,store,fetcher,safe=true)=>({
  baseUrl:'https://books.example.invalid',token:'dummy.test.token',trustedKeys:keys,fetcher,
  store,isSafeToActivate:async()=>safe,subtle
});
let assertions=0;
async function expectedFail(fn,code){
  await assert.rejects(fn,e=>e.code===code,'wanted '+code); assertions++;
}
{
  const doc=await sign(manifestBase);const store=mockStore();const {fetcher,calls}=mockFetch(doc);
  const res=await updateReadyStorybooks(args(doc,store,fetcher));
  assert.equal(res.status,'ACTIVATED');assert.equal(res.pageCount,2);
  assert.equal(store.stageCount,1);assert.equal(store.activateCount,1);
  assert.equal(store.active.packageId,manifestBase.package_id);
  assert.equal(calls.length,4); // 1 catalog + 1 JSON + 2 images
  const again=await updateReadyStorybooks(args(doc,store,fetcher));
  assert.equal(again.status,'UNCHANGED');assert.equal(store.activateCount,1);
  assertions+=7;
}
{
  const doc=await sign(manifestBase);const store=mockStore();const {fetcher}=mockFetch(doc);
  const result=await updateReadyStorybooks(args(doc,store,fetcher,false));
  assert.equal(result.status,'STAGED');
  assert.equal(store.active,null);assert.equal(store.stageCount,1);assert.equal(store.activateCount,0);
  assertions+=4;
}
{
  const doc=await sign(manifestBase);const store=mockStore();
  await expectedFail(()=>updateReadyStorybooks(args(doc,store,mockFetch(
    {...doc,package_version:'tampered'}).fetcher)),'SIGNATURE_VERIFY_FAILED');
  assert.equal(store.active,null);assertions++;
}
{
  const doc=await sign(manifestBase);const store=mockStore();
  await expectedFail(()=>updateReadyStorybooks(args(doc,store,mockFetch(doc,
    {PAGE_2:Buffer.from('tampered')}).fetcher)),'CONTENT_LENGTH_MISMATCH');
  assert.equal(store.active,null);assertions++;
}
{
  const doc=await sign(manifestBase);const store=mockStore();
  await expectedFail(()=>updateReadyStorybooks(args(doc,store,mockFetch(doc,
    {PAGE_2:null}).fetcher)),'CONTENT_FETCH_FAILED');
  assert.equal(store.active,null);assertions++;
}
{
  const doc=await sign({...manifestBase,revoked_package_ids:[manifestBase.package_id]});
  await expectedFail(()=>verifyManifest(doc,keys,subtle),'PACKAGE_REVOKED');
}
{
  const doc=await sign({...manifestBase,consumer_apps:['HIDE_SEEK']});
  await expectedFail(()=>verifyManifest(doc,keys,subtle),'CONTENT_MANIFEST_INVALID');
}
{
  const doc=await sign({...manifestBase,content_entries:[{
    ...manifestBase.content_entries[0],release_scope:'FAMILY_PRIVATE_AUTHENTICATED'
  }]});
  await expectedFail(()=>verifyManifest(doc,keys,subtle),'CONTENT_ENTRY_INVALID');
}
{
  const doc=await sign(manifestBase);const store=mockStore();
  await expectedFail(()=>updateReadyStorybooks({...args(doc,store,mockFetch(doc).fetcher),
    baseUrl:'http://public.example.invalid'}),'CONTENT_RUNTIME_NOT_READY');
}
{
  const doc=await sign({...manifestBase,effective_manifest_version:2});
  const store=mockStore();store.active={packageId:'OTHER',version:'3',generation:3};
  await expectedFail(()=>updateReadyStorybooks(args(doc,store,mockFetch(doc).fetcher)),'CATALOG_REPLAY');
}
{
  const bad={...book,pages:[{heading:'x',body:'y',image_asset_id:'UNKNOWN'},{...book.pages[1]}]};
  const raw=Buffer.from(JSON.stringify(bad));const hash=await sha(raw);
  const doc=await sign({...manifestBase,content_entries:[{
    ...manifestBase.content_entries[0],bytes:raw.length,source_sha256:hash,distribution_sha256:hash
  }]});
  const store=mockStore();
  await expectedFail(()=>updateReadyStorybooks(args(doc,store,mockFetch(doc,{BOOK_CONTENT:raw}).fetcher)),
    'STORYBOOK_PAGE_INVALID');
}
console.log('READY_STORYBOOK_REMOTE_LOADER_LOCAL_CONTRACT_PASS assertions='+assertions+' API_CALLS=MOCK_ONLY');

// Real local HTTP roundtrip: the only mocked component is the upstream Drive
// publisher. The client uses real fetch over an ephemeral loopback TCP port.
{
  const {createServer}=await import('node:http');
  const doc=await sign(manifestBase);
  const requests=[];
  const server=createServer((req,res)=>{
    const pathname=new URL(req.url,'http://127.0.0.1').pathname;
    requests.push(pathname);
    if(req.headers.authorization!=='Bearer dummy.test.token'){
      res.writeHead(401);res.end();return;
    }
    if(pathname==='/catalog'){
      res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});
      res.end(JSON.stringify(doc));return;
    }
    if(pathname.startsWith('/blob/')){
      const id=decodeURIComponent(pathname.split('/').pop().split('@')[0]);
      if(!blobby[id]){res.writeHead(404);res.end();return;}
      res.writeHead(200,{'Content-Type':id==='BOOK_CONTENT'?'application/json':'image/png'});
      res.end(blobby[id]);return;
    }
    res.writeHead(404);res.end();
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const address=server.address();
  const store=mockStore();
  try{
    const result=await updateReadyStorybooks({
      baseUrl:'http://127.0.0.1:'+address.port,token:'dummy.test.token',
      trustedKeys:keys,fetcher:globalThis.fetch,store,isSafeToActivate:()=>true,subtle
    });
    assert.equal(result.status,'ACTIVATED');
    assert.equal(store.active.book.pages.length,2);
    assert.equal(requests.length,4);
    assertions+=3;
  }finally{
    await new Promise(resolve=>server.close(resolve));
  }
  // Network loss must not replace a previously verified active version.
  const previous=store.active;
  await expectedFail(()=>updateReadyStorybooks({
    baseUrl:'http://127.0.0.1:'+address.port,token:'dummy.test.token',
    trustedKeys:keys,fetcher:async()=>({ok:false}),store,
    isSafeToActivate:()=>true,subtle
  }),'CATALOG_FETCH_FAILED');
  assert.equal(store.active,previous);assertions++;
  console.log('READY_STORYBOOK_REAL_LOCAL_HTTP_PASS requests=4, network_recovery=FAIL_CLOSED');
}

// Signed revocation must invalidate local eligibility and anti-replay policy
// must survive even when there is no active pointer to compare.
{
  const revokedDoc=await sign({...manifestBase,
    revoked_package_ids:[manifestBase.package_id]});
  const store=mockStore();let revoked=[];
  store.revoke=async ids=>{revoked.push(...ids);store.active=null};
  await expectedFail(()=>updateReadyStorybooks(
    args(revokedDoc,store,mockFetch(revokedDoc).fetcher)),'PACKAGE_REVOKED');
  assert.deepEqual(revoked,[manifestBase.package_id]);assertions++;
}
{
  const doc=await sign(manifestBase);
  const store=mockStore();
  store.getPolicy=async()=>({highestGeneration:3,revokedIds:[]});
  await expectedFail(()=>updateReadyStorybooks(
    args(doc,store,mockFetch(doc).fetcher)),'CATALOG_REPLAY');
  assert.equal(store.stageCount,0);assertions++;
}
{
  const doc=await sign(manifestBase);
  const store=mockStore();
  store.getPolicy=async()=>({highestGeneration:3,revokedIds:[doc.package_id]});
  await expectedFail(()=>updateReadyStorybooks(
    args(doc,store,mockFetch(doc).fetcher)),'PACKAGE_REVOKED');
  assert.equal(store.stageCount,0);assertions++;
}
console.log('READY_STORYBOOK_SIGNED_REVOCATION_AND_REPLAY_PASS');

{
  const doc=await sign({...manifestBase,required_slots:[]});
  await expectedFail(()=>verifyManifest(doc,keys,subtle),'CONTENT_MANIFEST_INVALID');
}
{
  const doc=await sign({...manifestBase,required_slots:['READY_STORYBOOK_PAGE_999']});
  await expectedFail(()=>verifyManifest(doc,keys,subtle),'CONTENT_MANIFEST_INVALID');
}
console.log('READY_V2_REQUIRED_SLOTS_NEGATIVE_REGRESSION_PASS');
