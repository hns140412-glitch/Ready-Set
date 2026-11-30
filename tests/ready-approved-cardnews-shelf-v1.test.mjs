// Unit-level contract tests for the Ready & Set approved cardnews shelf.
// Node built-ins only (no npm). The DOM and IndexedDB below are MINIMAL FAKES
// written for this test; they are NOT a real browser and prove only the
// module's contract (gating, scoping, cleanup, text-only insertion).
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {createReadyContentStore} from '../ready-content-durable-store-v1.mjs';
import {createCardnewsShelf,installReadyCardnewsShelf,familyScopedDbName,resolveTrustedKeys,DB_PREFIX}
  from '../ready-approved-cardnews-shelf-v1.mjs';
import {READY_SHELF_PUBLISHER_KEYS,READY_SHELF_CONFIG_STATUS} from '../ready-approved-cardnews-shelf-config-v1.mjs';

const subtle=webcrypto.subtle;
let assertions=0;
const ok=(v,m)=>{assert.ok(v,m);assertions++;};
const eq=(a,b,m)=>{assert.equal(a,b,m);assertions++;};
const tick=()=>new Promise(r=>setTimeout(r,0));

// ---------------- minimal fake DOM ----------------
class FakeEl{
  constructor(tag,doc){
    this.tagName=tag.toUpperCase();this.ownerDocument=doc;this.children=[];this.parentNode=null;
    this.attributes=new Map();this.listeners=new Map();this.dataset={};this.className='';this._text='';
  }
  appendChild(c){c.parentNode?.removeChild(c);c.parentNode=this;this.children.push(c);return c;}
  insertBefore(c,ref){
    if(!ref)return this.appendChild(c);
    c.parentNode?.removeChild(c);const i=this.children.indexOf(ref);
    c.parentNode=this;this.children.splice(i,0,c);return c;
  }
  removeChild(c){const i=this.children.indexOf(c);if(i>=0)this.children.splice(i,1);c.parentNode=null;return c;}
  remove(){this.parentNode?.removeChild(this);}
  replaceChildren(...n){for(const c of this.children)c.parentNode=null;this.children=[];n.forEach(x=>this.appendChild(x));}
  get nextSibling(){const p=this.parentNode;if(!p)return null;return p.children[p.children.indexOf(this)+1]||null;}
  set textContent(v){for(const c of this.children)c.parentNode=null;this.children=[];this._text=String(v);}
  get textContent(){return this._text+this.children.map(c=>c.textContent).join('');}
  set innerHTML(v){this.ownerDocument.unsafeWrites.push(v);throw Error('UNSAFE_INNERHTML_USED');}
  set outerHTML(v){this.ownerDocument.unsafeWrites.push(v);throw Error('UNSAFE_OUTERHTML_USED');}
  insertAdjacentHTML(_,v){this.ownerDocument.unsafeWrites.push(v);throw Error('UNSAFE_HTML_USED');}
  setAttribute(k,v){this.attributes.set(k,String(v));if(k.startsWith('data-'))this.ownerDocument._attrChanged(this,k);}
  getAttribute(k){return this.attributes.has(k)?this.attributes.get(k):null;}
  removeAttribute(k){this.attributes.delete(k);}
  addEventListener(t,f){(this.listeners.get(t)||this.listeners.set(t,[]).get(t)).push(f);}
  removeEventListener(t,f){const l=this.listeners.get(t)||[];const i=l.indexOf(f);if(i>=0)l.splice(i,1);}
  dispatch(t,ev={}){for(const f of [...(this.listeners.get(t)||[])])f({target:this,preventDefault(){},...ev});}
  click(){if(!this.disabled)this.dispatch('click');}
  focus(){this.ownerDocument.activeElement=this;}
  contains(n){for(let x=n;x;x=x.parentNode)if(x===this)return true;return false;}
}
function makeDoc({auth='BOUND',withHost=true}={}){
  const doc={unsafeWrites:[],activeElement:null,listeners:new Map(),observers:[]};
  doc.createElement=t=>{const e=new FakeEl(t,doc);doc.created.push(e);return e;};
  doc.created=[];
  doc._attrChanged=()=>{};
  doc.documentElement=new FakeEl('html',doc);
  doc.body=doc.documentElement.appendChild(new FakeEl('body',doc));
  if(auth)doc.documentElement.dataset.takyCentralAuth=auth;
  const homeView=doc.body.appendChild(new FakeEl('div',doc));homeView.id='homeView';
  doc.homeMain=withHost?homeView.appendChild(new FakeEl('main',doc)):null;
  if(doc.homeMain){doc.homeMain.className='homeMain';doc.baseToday=doc.homeMain.appendChild(new FakeEl('div',doc));
    doc.baseToday.className='baseToday';doc.homeMain.appendChild(new FakeEl('div',doc)).className='afterToday';}
  doc.querySelector=sel=>sel==='#homeView .homeMain'?doc.homeMain:sel==='#homeView .baseToday'?(doc.baseToday||null):null;
  doc.addEventListener=(t,f)=>{(doc.listeners.get(t)||doc.listeners.set(t,[]).get(t)).push(f);};
  doc.removeEventListener=(t,f)=>{const l=doc.listeners.get(t)||[];const i=l.indexOf(f);if(i>=0)l.splice(i,1);};
  doc.key=k=>{for(const f of [...(doc.listeners.get('keydown')||[])])f({key:k,preventDefault(){}});};
  return doc;
}
function makeWin(doc,runtime){
  const win={listeners:new Map(),TAKY_FAMILY_RUNTIME:runtime,document:doc};
  win.addEventListener=(t,f)=>{(win.listeners.get(t)||win.listeners.set(t,[]).get(t)).push(f);};
  win.dispatch=t=>{for(const f of [...(win.listeners.get(t)||[])])f({type:t});};
  win.MutationObserver=class{constructor(cb){this.cb=cb;this.on=false;doc.observers.push(this);}
    observe(){this.on=true;}disconnect(){this.on=false;}};
  return win;
}
const fireObservers=doc=>{for(const o of doc.observers)if(o.on)o.cb([]);};
const all=root=>[root,...root.children.flatMap(all)];
const byClass=(doc,c)=>all(doc.documentElement).filter(e=>String(e.className).split(' ').includes(c));
const one=(doc,c)=>byClass(doc,c)[0];
function signOut(doc,win){win.TAKY_FAMILY_RUNTIME=undefined;doc.documentElement.dataset.takyCentralAuth='UNBOUND';}

// ---------------- minimal fake IndexedDB (durable across store instances) ----------------
function fakeIndexedDB(){
  const dbs=new Map();
  const clone=v=>v===undefined?undefined:structuredClone(v);
  function makeTx(rec,mode){
    const work=new Map([...rec.stores].map(([n,m])=>[n,new Map([...m].map(([k,v])=>[k,clone(v)]))]));
    let pending=0,finished=false;
    const tx={error:null,abort(){if(finished)throw Error('TX_FINISHED');finished=true;setTimeout(()=>tx.onabort?.());}};
    const check=()=>{if(finished||pending)return;setTimeout(()=>{if(finished||pending)return;finished=true;
      if(mode==='readwrite')for(const [n,m] of work)rec.stores.set(n,m);tx.oncomplete?.();});};
    const schedule=fn=>{pending++;setTimeout(()=>{pending--;if(!finished)fn();check();});};
    tx.objectStore=name=>{
      const s=work.get(name),kp=rec.keyPaths.get(name);
      const rw=()=>{if(mode!=='readwrite')throw Error('READ_ONLY');};
      const req=fn=>{const r={};schedule(()=>{r.result=fn();r.onsuccess?.({target:r});});return r;};
      return {
        get:k=>req(()=>clone(s.get(k))),
        put:v=>{rw();return req(()=>{s.set(v[kp],clone(v));return v[kp];});},
        delete:k=>{rw();return req(()=>{s.delete(k);});},
        openCursor(){const keys=[...s.keys()];let i=0;const r={};
          const step=()=>schedule(()=>{
            if(i<keys.length){const k=keys[i];r.result={value:clone(s.get(k)),delete(){s.delete(k);},continue(){i++;step();}};}
            else r.result=null;
            r.onsuccess?.({target:r});});
          step();return r;}
      };
    };
    setTimeout(check);
    return tx;
  }
  return {dbs,opens:[],open(name){
    this.opens.push(name);const r={};
    setTimeout(()=>{
      let rec=dbs.get(name),upgrade=false;
      if(!rec){rec={stores:new Map(),keyPaths:new Map()};dbs.set(name,rec);upgrade=true;}
      r.result={objectStoreNames:{contains:n=>rec.stores.has(n)},
        createObjectStore(n,{keyPath}){rec.stores.set(n,new Map());rec.keyPaths.set(n,keyPath);},
        transaction:(_,mode)=>makeTx(rec,mode)};
      if(upgrade)r.onupgradeneeded?.();
      r.onsuccess?.();
    });return r;}};
}

// ---------------- signed fixtures (same shape as upstream consumer test) ----------------
const enc=new TextEncoder();
const pair=await subtle.generateKey({name:'Ed25519'},true,['sign','verify']);
const pub=new Uint8Array(await subtle.exportKey('raw',pair.publicKey));
const attacker=await subtle.generateKey({name:'Ed25519'},true,['sign','verify']);
const attackerPub=new Uint8Array(await subtle.exportKey('raw',attacker.publicKey));
const STATIC_TEST_KEYS={'fixture-signing-key':Buffer.from(pub).toString('base64')};
const hex=b=>Buffer.from(b).toString('hex');
const sha=async b=>hex(await subtle.digest('SHA-256',b));
const tidy=x=>Array.isArray(x)?x.map(tidy):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,tidy(x[k])])):x;
async function sign(doc,key=pair.privateKey,kid='fixture-signing-key'){
  const src=enc.encode(JSON.stringify(tidy(Object.fromEntries(Object.entries(doc).filter(([k])=>k!=='signature')))));
  const s=await subtle.sign('Ed25519',key,src);
  return {...doc,signature:{alg:'Ed25519',kid,value:Buffer.from(s).toString('base64')}};
}
const img=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9by+4k4AAAAASUVORK5CYII=','base64');
const XSS='<img src=x onerror="alert(1)"><script>alert(2)</script>';
async function fixture({version,generation,title}){
  const book={kind:'TAKY_STORYBOOK_V1',title,pages:[
    {heading:'첫 장 '+XSS,body:'본문 하나 <b>bold</b>',image_asset_id:'PAGE_1'},
    {heading:'둘째 장',body:'본문 둘',image_asset_id:'PAGE_2'}]};
  const content=Buffer.from(JSON.stringify(book),'utf8');
  const shaBook=await sha(content),shaImage=await sha(img);
  const m='gdrive:hns:source',d='gdrive:siezeall:source';
  const manifest={schema:'TAKY_ASSET_DISTRIBUTION_MANIFEST_V2',package_id:'READY_STORYBOOK_KOREAN_001',
    package_version:version,kind:'LEARNING_CONTENT',source_authority:'HNS_DRIVE_APPROVED_ASSET_MASTER',
    distribution_authority:'SIEZEALL_DRIVE_APPROVED_PACKAGE',effective_manifest_version:generation,
    runtime_contract_min:1,runtime_contract_max:1,consumer_apps:['READY_SET'],revoked_package_ids:[],
    required_slots:['S1','S2'],approval:{state:'USER_APPROVED',evidence_ref:'fixture:local-only'},
    content_entries:[{entry_id:'BOOK_CONTENT',source_ref:m,distribution_ref:d,source_sha256:shaBook,
      distribution_sha256:shaBook,mime_type:'application/json',bytes:content.length,release_scope:'PUBLIC_RELEASE_SAFE'}],
    assets:['PAGE_1','PAGE_2'].map((id,i)=>({slot_id:'S'+(i+1),asset_id:id,master_ref:m,distribution_ref:d,
      source_sha256:shaImage,distribution_sha256:shaImage,mime_type:'image/png',bytes:img.length,
      release_scope:'PUBLIC_RELEASE_SAFE',consumer_apps:['READY_SET'],status:'APPROVED_FOR_DISTRIBUTION'}))};
  return {manifest,blobs:{BOOK_CONTENT:content,PAGE_1:img,PAGE_2:img}};
}
const TOKEN='google.id.token.fixture.0123456789';
function makeFetch(state){
  const calls=[];
  const fetcher=async(url,init)=>{
    calls.push(String(url));
    if(state.offline)throw TypeError('NETWORK_OFFLINE');
    if(init?.headers?.Authorization!=='Bearer '+TOKEN)return new Response('',{status:401});
    const u=new URL(url);
    if(u.pathname==='/catalog')return new Response(JSON.stringify(state.doc),{status:200});
    const id=decodeURIComponent(u.pathname.split('/').pop().split('@')[0]);
    return state.blobs?.[id]?new Response(state.blobs[id],{status:200}):new Response('',{status:404});
  };
  return {fetcher,calls};
}
function makeRuntime(familyId){
  return Object.freeze({apiBaseUrl:'https://central.example.invalid/',getToken:async()=>TOKEN,
    getFamilyId:async()=>familyId,currentSession:async()=>({family_id:familyId})});
}
function urlSpy(){
  let n=0;const live=new Set(),revoked=[];
  return {live,revoked,createObjectURL:b=>{ok(b instanceof Blob,'object URL from Blob');const u='blob:fake/'+(++n);live.add(u);return u;},
    revokeObjectURL:u=>{live.delete(u);revoked.push(u);}};
}
async function seedFamily(idb,familyId,{version='2026.11.23.1',generation=1,title='한글은 왜 만들었을까? '+XSS}={}){
  const dbName=await familyScopedDbName(familyId,subtle);
  const store=createReadyContentStore({indexedDB:idb,dbName});
  const f=await fixture({version,generation,title});
  const next={packageId:f.manifest.package_id,version,generation,contentId:'BOOK_CONTENT',
    book:JSON.parse(f.blobs.BOOK_CONTENT),assets:[{id:'PAGE_1',mime:'image/png',sha:'x'},{id:'PAGE_2',mime:'image/png',sha:'x'}]};
  await store.stage(next,new Map(Object.entries(f.blobs).map(([k,v])=>[k,new Uint8Array(v)])));
  await store.activate({prior:null,next});
  return dbName;
}
function setup({familyId='FAMILY_A',idb=fakeIndexedDB(),keys=STATIC_TEST_KEYS,net={},auth='BOUND',runtime,extra={}}={}){
  const doc=makeDoc({auth});const rt=runtime===undefined?makeRuntime(familyId):runtime;
  const win=makeWin(doc,rt);const url=urlSpy();const {fetcher,calls}=makeFetch(net);
  let storeCreates=0;
  const shelf=createCardnewsShelf({doc,win,runtime:rt,trustedKeys:keys,indexedDB:idb,fetcher,subtle,
    urlApi:url,BlobCtor:Blob,createStore:o=>{storeCreates++;return createReadyContentStore(o);},...extra});
  return {doc,win,url,calls,shelf,idb,rt,net,storeCreates:()=>storeCreates};
}

// ===== 1. explicit auth gate =====
{
  for(const variant of ['NO_RUNTIME','NOT_BOUND','FAMILY_THROWS','WRONG_GLOBAL']){
    const idb=fakeIndexedDB();
    const rt=variant==='NO_RUNTIME'?null:variant==='FAMILY_THROWS'
      ?Object.freeze({apiBaseUrl:'https://c.example.invalid/',getToken:async()=>TOKEN,getFamilyId:async()=>{throw Error('SETUP_REQUIRED')}})
      :makeRuntime('FAMILY_A');
    const s=setup({idb,runtime:rt,auth:variant==='NOT_BOUND'?'UNBOUND':'BOUND'});
    if(variant==='WRONG_GLOBAL')s.win.TAKY_FAMILY_RUNTIME=makeRuntime('FAMILY_A'); // different object
    const st=await s.shelf.mount();
    eq(st.phase,'AUTH_REQUIRED',variant+' gated');
    eq(byClass(s.doc,'trcs-entry').length,0,variant+' renders nothing');
    eq(s.storeCreates(),0,variant+' no store opened');
    eq(idb.opens.length,0,variant+' no IndexedDB opened');
    eq(s.shelf.open(),false,variant+' open refused');
    eq((await s.shelf.refresh()).status,'AUTH_REQUIRED',variant+' refresh refused');
    eq(s.calls.length,0,variant+' no network');
  }
  // family claim that fails/changes AFTER a good mount: refresh must fail closed
  for(const mode of ['THROWS_LATER','CHANGES_LATER']){
    let fam='FAMILY_A';
    const rt=Object.freeze({apiBaseUrl:'https://c.example.invalid/',getToken:async()=>TOKEN,
      getFamilyId:async()=>{if(fam===null)throw Error('SETUP_REQUIRED');return fam;}});
    const s=setup({runtime:rt});
    eq((await s.shelf.mount()).phase,'EMPTY',mode+' initial mount ok');
    s.shelf.open();
    fam=mode==='THROWS_LATER'?null:'FAMILY_B';
    eq((await s.shelf.refresh()).status,'AUTH_REQUIRED',mode+' refresh refused');
    eq(s.calls.length,0,mode+' no network');
    eq(s.shelf.getState().phase,'UNMOUNTED',mode+' torn down');
    eq(byClass(s.doc,'trcs-entry').length+byClass(s.doc,'trcs-overlay').length,0,mode+' UI removed');
    eq(s.shelf.open(),false,mode+' open refused after');
  }
  const src0=readFileSync(new URL('../ready-approved-cardnews-shelf-v1.mjs',import.meta.url),'utf8');
  ok(!/\p{Extended_Pictographic}/u.test(src0),'no emoji in shelf module');
  console.log('SHELF_AUTH_GATE_PASS');
}

// ===== 2. authenticated empty state: small entry, clearly worded, no large blank card =====
{
  const s=setup();
  const st=await s.shelf.mount();
  eq(st.phase,'EMPTY');
  const entry=one(s.doc,'trcs-entry');
  ok(entry,'entry rendered for authenticated user');
  eq(entry.parentNode,s.doc.homeMain,'entry inside .homeMain');
  eq(s.doc.baseToday.nextSibling,entry,'entry placed right after .baseToday');
  eq(one(s.doc,'trcs-entry-status').textContent,'아직 승인된 책이 없어요');
  eq(byClass(s.doc,'trcs-overlay').length,0,'no overlay on default screen');
  eq(byClass(s.doc,'trcs-book').length,0,'no book cards on default screen');
  s.shelf.open();
  ok(one(s.doc,'trcs-empty').textContent.includes('승인한 그림책이 없어요'),'empty sheet worded');
  eq(byClass(s.doc,'trcs-book').length,0,'no sample/fake book shown');
  s.shelf.close();
  eq(s.calls.length,0,'mount/open never auto-fetches');
  console.log('SHELF_EMPTY_STATE_PASS');
}

// ===== 3. family-specific durable DB, no family mixing, no token persisted =====
{
  const idb=fakeIndexedDB();
  const nameA=await seedFamily(idb,'FAMILY_A');
  const nameB=await familyScopedDbName('FAMILY_B',subtle);
  ok(nameA!==nameB,'distinct DB per family');
  eq(nameA,await familyScopedDbName(' FAMILY_A ',subtle),'deterministic');
  ok(nameA.startsWith(DB_PREFIX)&&!nameA.includes('FAMILY_A'),'family id hashed, not leaked in DB name');
  const b=setup({familyId:'FAMILY_B',idb});
  const stB=await b.shelf.mount();
  eq(stB.dbName,nameB);eq(stB.phase,'EMPTY','family B does not see family A content');
  ok(!b.doc.documentElement.textContent.includes('한글은'),'no family A text in B DOM');
  const a=setup({familyId:'FAMILY_A',idb});
  const stA=await a.shelf.mount();
  eq(stA.dbName,nameA);eq(stA.phase,'READY');
  ok(stA.bookTitle.startsWith('한글은'),'family A sees own book');
  await assert.rejects(familyScopedDbName('',subtle),e=>e.code==='FAMILY_ID_REQUIRED');assertions++;
  console.log('SHELF_FAMILY_SCOPED_DB_PASS',nameA.slice(0,DB_PREFIX.length+8)+'…');
}

// ===== 4. offline cached content (durable store, network down, no auto-refresh) =====
{
  const idb=fakeIndexedDB();
  await seedFamily(idb,'FAMILY_A');
  const s=setup({idb,net:{offline:true}});
  const st=await s.shelf.mount();
  eq(st.phase,'READY','cached content loads offline');
  eq(one(s.doc,'trcs-entry-status').textContent,'1권');
  s.shelf.open();s.shelf.openBook();
  eq(s.shelf.getState().view,'reader');
  ok(one(s.doc,'trcs-img').src.startsWith('blob:fake/'),'image via object URL from cached bytes');
  eq(s.calls.length,0,'zero network calls while reading offline');
  const r=await s.shelf.refresh(); // explicit user refresh while offline
  eq(r.status,'FAILED');eq(s.shelf.getState().bookTitle.startsWith('한글은'),true,'cache kept on offline refresh');
  console.log('SHELF_OFFLINE_CACHE_PASS');
}

// ===== 5. no unsafe HTML insertion; textContent only =====
{
  const idb=fakeIndexedDB();
  await seedFamily(idb,'FAMILY_A');
  const s=setup({idb});
  await s.shelf.mount();s.shelf.open();
  eq(one(s.doc,'trcs-book-title').textContent,'한글은 왜 만들었을까? '+XSS,'title is literal text');
  s.shelf.openBook();
  eq(one(s.doc,'trcs-heading').textContent,'첫 장 '+XSS,'heading literal');
  eq(one(s.doc,'trcs-body').textContent,'본문 하나 <b>bold</b>','body literal');
  eq(s.doc.unsafeWrites.length,0,'no innerHTML/insertAdjacentHTML/outerHTML');
  const tags=new Set(s.doc.created.map(e=>e.tagName));
  ok(!tags.has('SCRIPT')&&!tags.has('IFRAME')&&!tags.has('B'),'no element parsed from content');
  eq(byClass(s.doc,'trcs-img').length,1,'only our own single page image element');
  const src=readFileSync(new URL('../ready-approved-cardnews-shelf-v1.mjs',import.meta.url),'utf8');
  ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/.test(src),'static scan: no HTML sinks');
  ok(!/localStorage|sessionStorage/.test(src),'static scan: no web storage');
  console.log('SHELF_TEXT_ONLY_RENDER_PASS');
}

// ===== 6. object URL cleanup, prev/next, ESC, focus restore =====
{
  const idb=fakeIndexedDB();
  await seedFamily(idb,'FAMILY_A');
  const s=setup({idb});
  await s.shelf.mount();
  one(s.doc,'trcs-entry-btn').click();
  ok(one(s.doc,'trcs-overlay'),'overlay opened from entry');
  eq(one(s.doc,'trcs-sheet').getAttribute('role'),'dialog');
  eq(one(s.doc,'trcs-sheet').getAttribute('aria-modal'),'true');
  eq(s.doc.activeElement,one(s.doc,'trcs-close'),'focus on close button');
  one(s.doc,'trcs-book').click();
  eq(s.url.live.size,1);eq(one(s.doc,'trcs-count').textContent,'1 / 2');
  eq(one(s.doc,'trcs-prev').disabled,true,'prev disabled on first page');
  const first=[...s.url.live][0];
  one(s.doc,'trcs-next').click();
  eq(one(s.doc,'trcs-count').textContent,'2 / 2');
  ok(s.url.revoked.includes(first),'previous page URL revoked');eq(s.url.live.size,1);
  eq(one(s.doc,'trcs-next').disabled,true,'next disabled on last page');
  eq(s.shelf.next(),false,'no overflow');
  s.doc.key('ArrowLeft');eq(s.shelf.getState().pageIndex,0,'keyboard prev');
  s.doc.key('Escape');
  eq(byClass(s.doc,'trcs-overlay').length,0,'ESC closes overlay');
  eq(s.url.live.size,0,'all object URLs revoked on close');
  eq(s.doc.activeElement,one(s.doc,'trcs-entry-btn'),'focus restored to entry');
  eq((s.doc.listeners.get('keydown')||[]).length,0,'key listener removed');
  eq(s.doc.documentElement.getAttribute('data-trcs-open'),null,'scroll lock released');
  // backdrop click closes too
  s.shelf.open();s.shelf.openBook();
  one(s.doc,'trcs-overlay').dispatch('click');
  eq(byClass(s.doc,'trcs-overlay').length,0);eq(s.url.live.size,0);
  console.log('SHELF_READER_CLEANUP_PASS');
}

// ===== 7. sign-out hides shelf and cached family data =====
{
  const idb=fakeIndexedDB();
  await seedFamily(idb,'FAMILY_A');
  const s=setup({idb});
  await s.shelf.mount();s.shelf.open();s.shelf.openBook();
  eq(s.url.live.size,1);
  signOut(s.doc,s.win);fireObservers(s.doc);
  eq(s.shelf.getState().phase,'UNMOUNTED');
  eq(byClass(s.doc,'trcs-entry').length+byClass(s.doc,'trcs-overlay').length,0,'UI removed');
  eq(s.url.live.size,0,'URLs revoked on sign-out');
  ok(!s.doc.documentElement.textContent.includes('한글은'),'no cached text left in DOM');
  eq(s.shelf.getState().bookTitle,null,'book dropped from memory');
  eq((await s.shelf.mount()).phase,'AUTH_REQUIRED','cannot remount while signed out');
  // without MutationObserver: next user action detects sign-out
  const t=setup({idb});t.win.MutationObserver=undefined;
  await t.shelf.mount();signOut(t.doc,t.win);
  eq(t.shelf.open(),false);eq(byClass(t.doc,'trcs-entry').length,0,'action-time gate also tears down');
  console.log('SHELF_SIGN_OUT_PASS');
}

// ===== 8. publisher keys: static only; catalog/global/localStorage keys never trusted =====
{
  eq(READY_SHELF_CONFIG_STATUS,'UNPROVISIONED','shipped static config is empty');
  ok(Object.isFrozen(READY_SHELF_PUBLISHER_KEYS),'static config frozen');
  assert.throws(()=>resolveTrustedKeys({'bad kid!':Buffer.from(pub).toString('base64')}));assertions++;
  assert.throws(()=>resolveTrustedKeys({k:'AAAA'}));assertions++;
  // (a) attacker-signed catalog that embeds its own key is rejected
  const f=await fixture({version:'evil.1',generation:5,title:'가짜 책'});
  const evil=await sign({...f.manifest,trusted_keys:{attacker:Buffer.from(attackerPub).toString('base64')},
    publisher_keys:{attacker:Buffer.from(attackerPub).toString('base64')}},attacker.privateKey,'attacker');
  const net={doc:evil,blobs:f.blobs};
  const s=setup({net});await s.shelf.mount();
  const r=await s.shelf.refresh();
  eq(r.status,'FAILED');eq(r.code,'UNTRUSTED_PUBLISHER','catalog-supplied key ignored');
  eq(s.calls.length,1,'stopped after catalog, no blob download');
  eq(s.shelf.getState().phase,'EMPTY','nothing activated');
  // (b) installer ignores runtime/global/localStorage injected keys and does no remote activation
  const doc=makeDoc();const rt=makeRuntime('FAMILY_A');const win=makeWin(doc,rt);
  win.TAKY_READY_TRUSTED_KEYS={attacker:attackerPub};
  win.localStorage={getItem:()=>JSON.stringify({attacker:Buffer.from(attackerPub).toString('base64')})};
  const state={doc:evil,blobs:f.blobs};const {fetcher,calls}=makeFetch(state);
  const inst=installReadyCardnewsShelf({win,doc,indexedDB:fakeIndexedDB(),fetcher,subtle,urlApi:urlSpy(),BlobCtor:Blob});
  await inst.rebind();
  eq(inst.status().phase,'EMPTY');eq(inst.status().publisherKeysConfigured,false,'no static key -> none trusted');
  const r2=await inst.controller().refresh();
  eq(r2.status,'PUBLISHER_KEY_NOT_CONFIGURED');eq(calls.length,0,'no remote activation attempted without static key');
  inst.controller().open();
  eq(one(doc,'trcs-refresh').disabled,true,'refresh button disabled');
  ok(one(doc,'trcs-note').textContent.includes('준비 중'),'clearly worded');
  console.log('SHELF_STATIC_KEY_PIN_PASS');
}

// ===== 9. safe version switch: no activation while reading/learning; cleanup on switch =====
{
  const v1=await fixture({version:'2026.11.23.1',generation:1,title:'첫 번째 책'});
  const v2=await fixture({version:'2026.11.24.1',generation:2,title:'두 번째 책'});
  const net={doc:await sign(v1.manifest),blobs:v1.blobs};
  const s=setup({net});await s.shelf.mount();
  s.shelf.open();
  eq((await s.shelf.refresh()).status,'ACTIVATED');eq(s.shelf.getState().bookTitle,'첫 번째 책');
  ok(one(s.doc,'trcs-note').textContent.includes('들어왔어요'));
  // reader open -> refresh stages but must not activate
  s.shelf.openBook();
  net.doc=await sign(v2.manifest);net.blobs=v2.blobs;
  eq((await s.shelf.refresh()).status,'STAGED','no activation during reading');
  eq(s.shelf.getState().bookTitle,'첫 번째 책');eq(s.shelf.getState().view,'reader');
  s.shelf.close();eq(s.url.live.size,0);
  // learning session flag -> still staged
  s.doc.documentElement.dataset.readyLearningSession='ACTIVE';
  s.shelf.open();
  eq((await s.shelf.refresh()).status,'STAGED','no activation during learning session');
  delete s.doc.documentElement.dataset.readyLearningSession;
  eq((await s.shelf.refresh()).status,'ACTIVATED','activates only when idle');
  eq(s.shelf.getState().bookTitle,'두 번째 책');eq(s.shelf.getState().packageVersion,'2026.11.24.1');
  eq(one(s.doc,'trcs-book-title').textContent,'두 번째 책','shelf re-rendered');
  // durable: fresh controller on same device/family sees v2 offline
  const again=setup({idb:s.idb,net:{offline:true}});
  eq((await again.shelf.mount()).bookTitle,'두 번째 책');
  // token never persisted in IndexedDB
  let dump='';
  for(const rec of s.idb.dbs.values())for(const st of rec.stores.values())for(const v of st.values())
    dump+=JSON.stringify(v,(k,x)=>x instanceof Uint8Array?'[bytes]':x);
  ok(dump.length>0&&!dump.includes(TOKEN)&&!/token/i.test(dump),'no token stored in IndexedDB');
  console.log('SHELF_SAFE_VERSION_SWITCH_PASS');
}

// ===== 10. installer: mounts after auth event, rebinds on family change, no auto refresh =====
{
  const idb=fakeIndexedDB();
  await seedFamily(idb,'FAMILY_A');
  const doc=makeDoc({auth:'UNBOUND'});const win=makeWin(doc,undefined);
  const {fetcher,calls}=makeFetch({});
  const inst=installReadyCardnewsShelf({win,doc,indexedDB:idb,fetcher,subtle,urlApi:urlSpy(),BlobCtor:Blob});
  await inst.rebind();
  eq(byClass(doc,'trcs-entry').length,0,'nothing before auth');
  eq(installReadyCardnewsShelf({win,doc}),inst,'idempotent install');
  win.TAKY_FAMILY_RUNTIME=makeRuntime('FAMILY_A');doc.documentElement.dataset.takyCentralAuth='BOUND';
  win.dispatch('taky-central-auth-ready');await inst.rebind();
  eq(inst.status().phase,'READY');
  win.TAKY_FAMILY_RUNTIME=makeRuntime('FAMILY_B');
  win.dispatch('taky-central-auth-ready');await inst.rebind();
  eq(inst.status().phase,'EMPTY','family B gets its own empty shelf');
  eq(byClass(doc,'trcs-entry').length,1,'old family entry removed, single entry');
  ok(!doc.documentElement.textContent.includes('한글은'),'no family A data after switch');
  eq(calls.length,0,'installer never auto-refreshes');
  console.log('SHELF_INSTALLER_PASS');
}

// ===== 11. upstream modules unchanged (hash pin from task start) =====
{
  const {createHash}=await import('node:crypto');
  const pins={
    'ready-content-durable-store-v1.mjs':'A70DE00CA1E46F6FC3C92C460964AD1EBE0DBEC16856EDBAC06FF06C4BAA710F',
    'ready-remote-learning-content-v1.mjs':'5E8AA73247248900301C8379744DDDB15A9B474BAC1A2952FF08A1521DF9A45C',
    'ready-family-runtime-bootstrap-v1.js':'09DBF42070F0B3DE295C4CE49B5DCD6177FB713A67F8DBDF6F281AE64CDC73C5',
    'taky-family-auth-runtime-v1.js':'515C428D8E1D015E34DF0D9439931BF021FA4AF763BC13567907122BC0473A20'
  };
  for(const [f,h] of Object.entries(pins))
    eq(createHash('sha256').update(readFileSync(new URL('../'+f,import.meta.url))).digest('hex').toUpperCase(),h,f+' unchanged');
  console.log('UPSTREAM_UNCHANGED_PASS');
}

console.log('READY_CARDNEWS_SHELF_CONTRACT_PASS assertions='+assertions+' DOM=FAKE_MINIMAL IDB=FAKE_MINIMAL NETWORK=MOCK_ONLY');
