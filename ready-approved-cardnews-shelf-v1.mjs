// Ready & Set approved storybook / cardnews bookshelf (UPD-004 UI slice).
//
// This is a VIEW over the existing content engine only:
//   - verification/download: updateReadyStorybooks (ready-remote-learning-content-v1.mjs)
//   - durable storage:       createReadyContentStore (ready-content-durable-store-v1.mjs)
// It does not parse manifests, verify signatures or store packages itself.
//
// Safety contract:
//   - Nothing is rendered unless TAKY_FAMILY_RUNTIME is bound (auth gate).
//   - One IndexedDB per authorized family (hashed, deterministic name).
//   - Publisher keys come only from the STATIC config module.
//   - Content strings are inserted with textContent only.
//   - Blob object URLs are revoked on page change / reader close / unmount.
//   - No automatic network refresh; refresh runs only on explicit user action
//     and never activates a new version while the reader or a learning session
//     is active.
//   - The Google ID token is fetched per refresh and never persisted.
import {updateReadyStorybooks} from './ready-remote-learning-content-v1.mjs';
import {createReadyContentStore} from './ready-content-durable-store-v1.mjs';
import {READY_SHELF_PUBLISHER_KEYS} from './ready-approved-cardnews-shelf-config-v1.mjs';

export const VERSION='TAKY_READY_APPROVED_CARDNEWS_SHELF_V1';
export const DB_PREFIX='TAKY_READY_APPROVED_CONTENT_V1__family_';
const KID=/^[A-Za-z0-9_-]{1,64}$/;
const IMAGE_MIME=new Set(['image/png','image/jpeg','image/webp']);
const clean=v=>typeof v==='string'?v.trim():'';
const hex=b=>Array.from(new Uint8Array(b),v=>v.toString(16).padStart(2,'0')).join('');
const err=code=>Object.assign(new Error(code),{code});
const codeOf=e=>String(e?.code||e?.message||e||'UNKNOWN').slice(0,80);

const TEXT={
  entryLabel:'그림책 책장',
  loading:'불러오는 중…',
  empty:'아직 승인된 책이 없어요',
  failed:'책장을 열 수 없어요',
  sheetTitle:'승인된 그림책',
  close:'닫기',
  closeAria:'책장 닫기',
  emptyLong:'아직 보호자가 승인한 그림책이 없어요. 승인된 책이 도착하면 여기에 보여요.',
  failedLong:'저장된 책장을 읽지 못했어요. 잠시 후 다시 열어 주세요.',
  read:'읽기',
  pages:n=>n+'쪽',
  prev:'이전',
  next:'다음',
  back:'책장으로',
  noImage:'그림을 불러올 수 없어요',
  refresh:'새 책 확인',
  ask:'새 이야기 부탁하기',
  askTitle:'궁금한 이야기를 알려주세요',
  askHint:'역사·과학·사회 등 알고 싶은 것을 질문해 주세요.',
  askPlaceholder:'예: 삼별초는 왜 끝까지 저항했을까?',
  askSubmit:'질문 보내기',
  askSuccess:'질문이 안전하게 저장됐어요. 자료를 확인한 뒤 책장에 보여줄게요.',
  askFailure:'지금은 질문을 저장하지 못했어요. 다시 보내기를 눌러 주세요.',
  refreshState:{
    IDLE:'',
    CHECKING:'새 책을 확인하는 중…',
    ACTIVATED:'새 책이 책장에 들어왔어요.',
    UNCHANGED:'이미 최신 책장이에요.',
    STAGED:'새 책을 받아 두었어요. 읽기를 마친 뒤 다시 확인하면 열려요.',
    PUBLISHER_KEY_NOT_CONFIGURED:'새 책 받기는 아직 준비 중이에요.',
    FAILED:'지금은 새 책을 확인할 수 없어요. 저장된 책은 그대로 읽을 수 있어요.'
  }
};

/** Deterministic, family-scoped DB name. Family id is hashed (not leaked in DB list). */
export async function familyScopedDbName(familyId,subtle=globalThis.crypto?.subtle){
  const id=clean(familyId);
  if(!id||id.length>256)throw err('FAMILY_ID_REQUIRED');
  if(!subtle)throw err('CRYPTO_REQUIRED');
  const digest=await subtle.digest('SHA-256',new TextEncoder().encode('TAKY_READY_SHELF_FAMILY_V1|'+id));
  return DB_PREFIX+hex(digest).slice(0,40);
}

/** Normalizes a STATIC key map (kid -> base64 or Uint8Array, 32 raw bytes) into a frozen copy. */
export function resolveTrustedKeys(source){
  const out=Object.create(null);
  if(source==null)return Object.freeze(out);
  if(typeof source!=='object'||Array.isArray(source))throw err('PUBLISHER_KEY_CONFIG_INVALID');
  for(const [kid,value] of Object.entries(source)){
    if(!KID.test(kid))throw err('PUBLISHER_KEY_CONFIG_INVALID');
    let bytes;
    if(value instanceof Uint8Array)bytes=value.slice();
    else if(typeof value==='string'){
      try{bytes=Uint8Array.from(atob(value),c=>c.charCodeAt(0));}
      catch{throw err('PUBLISHER_KEY_CONFIG_INVALID');}
    }else throw err('PUBLISHER_KEY_CONFIG_INVALID');
    if(bytes.byteLength!==32)throw err('PUBLISHER_KEY_CONFIG_INVALID');
    out[kid]=bytes;
  }
  return Object.freeze(out);
}

function validRuntime(r){
  return !!(r&&typeof r==='object'&&typeof r.getToken==='function'&&
    typeof r.getFamilyId==='function'&&typeof r.apiBaseUrl==='string'&&r.apiBaseUrl);
}

function readBook(content){
  const book=content?.book;
  if(!book||typeof book.title!=='string'||!Array.isArray(book.pages)||!book.pages.length)return null;
  return {
    key:[content.packageId,content.version,content.generation].join('|'),
    packageId:String(content.packageId),version:String(content.version),
    title:book.title,
    pages:book.pages.map(p=>({heading:String(p?.heading??''),body:String(p?.body??''),
      imageId:String(p?.image_asset_id??''),
      learnerPrompt:typeof p?.learner_prompt==='string'?p.learner_prompt.slice(0,500):'',
      sourceLinks:(Array.isArray(p?.source_urls)?p.source_urls:[]).slice(0,6).map(v=>{
        try{const u=new URL(v);return u.protocol==='https:'&&!u.username&&!u.password&&
          !['drive.google.com','docs.google.com'].includes(u.hostname)?u.href:null;}
        catch{return null;}
      }).filter(Boolean),
      conceptualImage:book.image_provenance==='ILLUSTRATIVE_CONCEPT_DIAGRAMS_NOT_HISTORICAL_MAPS'})),
    mimes:new Map((Array.isArray(content.assets)?content.assets:[]).map(a=>[a?.id,a?.mime])),
    files:content.files instanceof Map?content.files:new Map()
  };
}

/**
 * Pure creation API. Nothing touches the DOM or IndexedDB until mount().
 * trustedKeys must come from static code; production uses installReadyCardnewsShelf()
 * which passes READY_SHELF_PUBLISHER_KEYS only.
 */
export function createCardnewsShelf({
  doc=globalThis.document,win=globalThis.window,runtime,trustedKeys,
  indexedDB=globalThis.indexedDB,createStore=createReadyContentStore,
  updater=updateReadyStorybooks,fetcher=globalThis.fetch?.bind(globalThis),
  subtle=globalThis.crypto?.subtle,urlApi=globalThis.URL,BlobCtor=globalThis.Blob,
  isLearningActive=()=>false,
  hostSelector='#homeView .homeMain',anchorSelector='#homeView .baseToday'
}={}){
  if(!doc||typeof doc.createElement!=='function')throw err('DOCUMENT_REQUIRED');
  const keys=resolveTrustedKeys(trustedKeys);
  const keyCount=Object.keys(keys).length;
  let phase='IDLE',view='closed',pageIndex=0,mountSeq=0,refreshing=false;
  let asking=false,askDraft='',askRequestId=null;
  let refreshState=keyCount?'IDLE':'PUBLISHER_KEY_NOT_CONFIGURED',refreshCode=null;
  let store=null,dbName=null,book=null,observer=null;
  // Family id successfully claimed at mount. null => no family authorization:
  // every action (open/read/refresh) fails closed with AUTH_REQUIRED.
  let boundFamily=null;
  let entry=null,entryBtn=null,entryStatus=null,overlay=null,sheetBody=null,closeBtn=null,keyHandler=null;
  const liveUrls=new Set();
  const uid='trcs-'+Math.random().toString(36).slice(2,9);

  const h=(tag,cls,text)=>{
    const e=doc.createElement(tag);
    if(cls)e.className=cls;
    if(text!=null)e.textContent=String(text);
    return e;
  };
  const button=(cls,text)=>{const b=h('button',cls,text);b.type='button';return b;};
  const authOk=()=>validRuntime(runtime)&&(win?win.TAKY_FAMILY_RUNTIME===runtime:true)&&
    doc.documentElement?.dataset?.takyCentralAuth==='BOUND';
  const learningActive=()=>{
    try{return !!isLearningActive()||doc.documentElement?.dataset?.readyLearningSession==='ACTIVE';}
    catch{return true;} // fail safe: treat unknown as active
  };
  const guard=()=>{
    if(boundFamily&&store&&authOk())return true;
    if(entry||overlay||store||boundFamily)unmount();
    return false;
  };

  function revokeAll(){
    for(const u of liveUrls){try{urlApi?.revokeObjectURL?.(u);}catch{}}
    liveUrls.clear();
  }

  function updateEntry(){
    if(!entryStatus)return;
    const n=book?1:0;
    entryStatus.textContent=phase==='LOADING'?TEXT.loading:phase==='LOAD_FAILED'?TEXT.failed:
      n?'1권':TEXT.empty;
    entry.setAttribute('data-state',phase);
  }

  function renderEntry(host,anchor){
    entry=h('section','trcs-entry');
    entry.setAttribute('aria-label',TEXT.entryLabel);
    entryBtn=button('trcs-entry-btn');
    entryBtn.setAttribute('aria-haspopup','dialog');
    const icon=h('span','trcs-entry-icon'); // CSS-drawn book spines, no emoji
    icon.setAttribute('aria-hidden','true');
    const label=h('span','trcs-entry-label',TEXT.entryLabel);
    entryStatus=h('span','trcs-entry-status');
    entryStatus.setAttribute('aria-live','polite');
    entryBtn.appendChild(icon);entryBtn.appendChild(label);entryBtn.appendChild(entryStatus);
    entryBtn.addEventListener('click',()=>{open();});
    entry.appendChild(entryBtn);
    if(anchor&&anchor.parentNode)anchor.parentNode.insertBefore(entry,anchor.nextSibling||null);
    else host.appendChild(entry);
  }

  function setRefresh(state,code=null){
    refreshState=state;refreshCode=code;
    if(view==='shelf')renderShelf();
  }

  function renderShelf(){
    if(!overlay)return;
    revokeAll();
    view='shelf';
    const body=h('div','trcs-shelf');
    if(phase==='LOAD_FAILED')body.appendChild(h('p','trcs-empty',TEXT.failedLong));
    else if(phase==='LOADING')body.appendChild(h('p','trcs-empty',TEXT.loading));
    else if(!book)body.appendChild(h('p','trcs-empty',TEXT.emptyLong));
    else{
      const card=button('trcs-book');
      card.appendChild(h('span','trcs-book-spine'));
      const meta=h('span','trcs-book-meta');
      meta.appendChild(h('span','trcs-book-title',book.title));
      meta.appendChild(h('span','trcs-book-pages',TEXT.pages(book.pages.length)));
      card.appendChild(meta);
      card.appendChild(h('span','trcs-book-cta',TEXT.read));
      card.addEventListener('click',()=>{openBook();});
      body.appendChild(card);
    }
    const foot=h('div','trcs-foot');
    const rb=button('trcs-refresh',TEXT.refresh);
    rb.disabled=!keyCount||refreshing;
    rb.addEventListener('click',()=>{void refresh();});
    const note=h('p','trcs-note',TEXT.refreshState[refreshState]??'');
    note.setAttribute('aria-live','polite');
    foot.appendChild(rb);foot.appendChild(note);
    body.appendChild(foot);
    const askBtn=button('trcs-ask-entry',TEXT.ask);
    askBtn.addEventListener('click',()=>{if(guard())renderAsk();});
    body.appendChild(askBtn);
    sheetBody.replaceChildren(body);
  }

  function renderAsk(){
    if(!overlay||!guard())return;
    view='ask';
    const body=h('div','trcs-ask');
    body.appendChild(h('h3','trcs-ask-title',TEXT.askTitle));
    body.appendChild(h('p','trcs-ask-hint',TEXT.askHint));
    const area=h('textarea','trcs-ask-input');
    area.rows=4;area.maxLength=250;area.placeholder=TEXT.askPlaceholder;
    area.setAttribute('aria-label',TEXT.askTitle);
    area.value=askDraft;
    area.addEventListener('input',()=>{
      if(area.value!==askDraft)askRequestId=null;
      askDraft=area.value;
    });
    body.appendChild(area);
    const feedback=h('p','trcs-ask-feedback','');
    feedback.setAttribute('role','status');
    const send=button('trcs-ask-submit',TEXT.askSubmit);
    send.addEventListener('click',async()=>{
      if(asking)return;
      const question=area.value.trim();
      if(question.length<2||question.length>250){
        feedback.textContent='질문을 2~250자로 작성해 주세요.';return;
      }
      asking=true;send.disabled=true;feedback.textContent='질문을 저장하는 중이에요…';
      let token=null;
      try{
        if(!guard()||!runtime||typeof runtime.currentSession!=='function')
          throw err('FAMILY_AUTH_REQUIRED');
        const session=await runtime.currentSession();
        const identity=win?.ReadyIdentityV1?.get?.();
        const resolver=win?.ReadyFamilyRuntimeBootstrapV1?.resolveMemberBinding;
        const binding=typeof resolver==='function'?resolver(identity,session):null;
        const familyId=clean(session?.family_id),memberId=clean(binding?.member_id);
        if(!binding?.ok||!familyId||!memberId||familyId!==boundFamily||!authOk())
          throw err('LEARNER_BINDING_REQUIRED');
        const base=new URL(runtime.apiBaseUrl);
        if(base.protocol!=='https:'&&!['127.0.0.1','localhost'].includes(base.hostname))
          throw err('SECURE_SERVER_REQUIRED');
        if(typeof crypto==='undefined'||typeof crypto.randomUUID!=='function')
          throw err('SECURE_REQUEST_ID_REQUIRED');
        if(!askRequestId)askRequestId='CARDNEWS_REQ_'+crypto.randomUUID().replaceAll('-','');
        const rec={family_id:familyId,member_id:memberId,record_type:'CURIOSITY_RECORD',
          record_id:askRequestId,source_app:'ready-set',status:'CONFIRMED',
          recorded_at:new Date().toISOString(),
          payload:{question,requested_content_type:'CARDNEWS'}};
        token=await runtime.getToken();
        if(!token||!authOk())throw err('TOKEN_UNAVAILABLE');
        const endpoint=new URL('/api/family/user-data',base);
        const res=await fetcher(endpoint.href,{method:'POST',headers:{
          authorization:'Bearer '+token,'content-type':'application/json'},
          body:JSON.stringify({record:rec}),cache:'no-store'});
        let bodyResult=await res.json().catch(()=>({}));
        if(res.status===409){
          const query=new URLSearchParams({family_id:familyId,member_id:memberId,
            record_type:'CURIOSITY_RECORD',record_id:askRequestId});
          const get=await fetcher(endpoint.href+'?'+query,{headers:{
            authorization:'Bearer '+token},cache:'no-store'});
          bodyResult=await get.json().catch(()=>({}));
          if(!get.ok||bodyResult.record?.payload?.question!==question||
            bodyResult.record?.record_id!==askRequestId)throw err('REQUEST_CONFLICT');
        }else if(!res.ok||bodyResult.storage_confirmed!==true||
          bodyResult.record_id!==askRequestId)throw err('REQUEST_STORAGE_NOT_CONFIRMED');
        if(!authOk()||await runtime.getFamilyId()!==familyId)throw err('FAMILY_CHANGED');
        feedback.textContent=TEXT.askSuccess;
        send.textContent='저장 완료';area.disabled=true;
      }catch(e){
        if(!authOk()){unmount();return;}
        feedback.textContent=TEXT.askFailure;send.disabled=false;
      }finally{token=null;asking=false;if(area?.isConnected&& !area.disabled)send.disabled=false;}
    });
    body.appendChild(send);body.appendChild(feedback);
    const back=button('trcs-back',TEXT.back);
    back.addEventListener('click',()=>{if(guard())renderShelf();});
    body.appendChild(back);sheetBody.replaceChildren(body);
  }

  function renderPage(){
    if(!overlay||!book)return;
    revokeAll();
    view='reader';
    const total=book.pages.length;
    pageIndex=Math.min(Math.max(0,pageIndex),total-1);
    const page=book.pages[pageIndex];
    const wrap=h('article','trcs-reader');
    wrap.appendChild(h('p','trcs-reader-book',book.title));
    const fig=h('figure','trcs-figure');
    const bytes=book.files.get(page.imageId),mime=book.mimes.get(page.imageId);
    if(bytes instanceof Uint8Array&&IMAGE_MIME.has(mime)&&urlApi?.createObjectURL&&BlobCtor){
      const url=urlApi.createObjectURL(new BlobCtor([bytes],{type:mime}));
      liveUrls.add(url);
      const img=h('img','trcs-img');
      img.alt=page.heading;img.decoding='async';img.src=url;
      fig.appendChild(img);
    }else fig.appendChild(h('span','trcs-noimg',TEXT.noImage));
    wrap.appendChild(fig);
    wrap.appendChild(h('h3','trcs-heading',page.heading));
    wrap.appendChild(h('p','trcs-body',page.body));
    if(page.conceptualImage)wrap.appendChild(h('p','trcs-visual-note',
      '그림은 이해를 돕는 개념도이며 실제 역사 지도·현장 복원이 아닙니다.'));
    if(page.learnerPrompt){
      const prompt=h('aside','trcs-think');
      prompt.appendChild(h('strong','trcs-think-label','생각해 보기'));
      prompt.appendChild(h('p','trcs-think-text',page.learnerPrompt));
      wrap.appendChild(prompt);
    }
    if(page.sourceLinks.length){
      const proof=h('details','trcs-sources');
      proof.appendChild(h('summary','trcs-sources-head','자료 근거 '+page.sourceLinks.length+'건'));
      const list=h('ul','trcs-sources-list');
      page.sourceLinks.forEach((href,i)=>{
        const li=h('li');const link=h('a','trcs-source-link','자료 '+(i+1)+' 확인');
        link.href=href;link.target='_blank';link.rel='noopener noreferrer';
        li.appendChild(link);list.appendChild(li);
      });
      proof.appendChild(list);wrap.appendChild(proof);
    }
    const nav=h('div','trcs-nav');
    const prev=button('trcs-prev',TEXT.prev);prev.disabled=pageIndex===0;
    prev.addEventListener('click',()=>{prevPage();});
    const count=h('span','trcs-count',(pageIndex+1)+' / '+total);
    count.setAttribute('aria-live','polite');
    const next=button('trcs-next',TEXT.next);next.disabled=pageIndex>=total-1;
    next.addEventListener('click',()=>{nextPage();});
    nav.appendChild(prev);nav.appendChild(count);nav.appendChild(next);
    wrap.appendChild(nav);
    const back=button('trcs-back',TEXT.back);
    back.addEventListener('click',()=>{if(guard())renderShelf();});
    wrap.appendChild(back);
    sheetBody.replaceChildren(wrap);
  }

  function open(){
    if(!guard()||!entry)return false;
    if(overlay){renderShelf();return true;}
    overlay=h('div','trcs-overlay');
    overlay.addEventListener('click',ev=>{if(ev?.target===overlay)close();});
    const sheet=h('div','trcs-sheet');
    sheet.setAttribute('role','dialog');
    sheet.setAttribute('aria-modal','true');
    sheet.setAttribute('aria-labelledby',uid+'-title');
    const head=h('header','trcs-head');
    const title=h('h2','trcs-title',TEXT.sheetTitle);title.id=uid+'-title';
    closeBtn=button('trcs-close',TEXT.close);
    closeBtn.setAttribute('aria-label',TEXT.closeAria);
    closeBtn.addEventListener('click',()=>{close();});
    head.appendChild(title);head.appendChild(closeBtn);
    sheetBody=h('div','trcs-sheet-body');
    sheet.appendChild(head);sheet.appendChild(sheetBody);
    overlay.appendChild(sheet);
    (doc.body||doc.documentElement).appendChild(overlay);
    doc.documentElement?.setAttribute?.('data-trcs-open','true');
    keyHandler=ev=>{
      if(ev?.key==='Escape'){ev.preventDefault?.();close();}
      else if(view==='reader'&&ev?.key==='ArrowRight')nextPage();
      else if(view==='reader'&&ev?.key==='ArrowLeft')prevPage();
    };
    doc.addEventListener('keydown',keyHandler);
    renderShelf();
    try{closeBtn.focus();}catch{}
    return true;
  }

  function openBook(){
    if(!guard()||!overlay||!book)return false;
    pageIndex=0;renderPage();return true;
  }
  function nextPage(){
    if(!guard()||view!=='reader'||!book||pageIndex>=book.pages.length-1)return false;
    pageIndex++;renderPage();return true;
  }
  function prevPage(){
    if(!guard()||view!=='reader'||pageIndex<=0)return false;
    pageIndex--;renderPage();return true;
  }

  function close(){
    revokeAll();
    if(keyHandler){doc.removeEventListener('keydown',keyHandler);keyHandler=null;}
    if(overlay){
      overlay.remove();overlay=null;sheetBody=null;closeBtn=null;
      doc.documentElement?.removeAttribute?.('data-trcs-open');
      try{entryBtn?.focus();}catch{}
    }
    view='closed';pageIndex=0;
  }

  async function reloadContent(seq){
    try{
      const next=readBook(await store.getActiveContent());
      if(seq!==mountSeq)return;
      const changed=(next?.key||null)!==(book?.key||null);
      if(changed&&view==='reader'){book=next;phase=next?'READY':'EMPTY';renderShelf();}
      else{book=next;phase=next?'READY':'EMPTY';if(view==='shelf')renderShelf();}
    }catch{
      if(seq!==mountSeq)return;
      book=null;phase='LOAD_FAILED';
      if(view!=='closed')renderShelf();
    }
    updateEntry();
  }

  async function mount(){
    if(phase!=='IDLE'&&phase!=='AUTH_REQUIRED'&&phase!=='HOST_MISSING'&&phase!=='UNMOUNTED')return getState();
    const seq=++mountSeq;
    if(!authOk()){phase='AUTH_REQUIRED';return getState();}
    let familyId;
    try{familyId=clean(await runtime.getFamilyId());}catch{familyId='';}
    if(seq!==mountSeq)return getState();
    if(!familyId||!authOk()){phase='AUTH_REQUIRED';return getState();}
    const name=await familyScopedDbName(familyId,subtle);
    if(seq!==mountSeq||!authOk()){phase='AUTH_REQUIRED';return getState();}
    const host=doc.querySelector?.(hostSelector);
    if(!host){phase='HOST_MISSING';return getState();}
    dbName=name;
    store=createStore({indexedDB,dbName});
    boundFamily=familyId;
    phase='LOADING';
    renderEntry(host,doc.querySelector?.(anchorSelector));
    updateEntry();
    const MO=win?.MutationObserver;
    if(typeof MO==='function'&&doc.documentElement){
      observer=new MO(()=>{if(!authOk())unmount();});
      observer.observe(doc.documentElement,{attributes:true,attributeFilter:['data-taky-central-auth']});
    }
    await reloadContent(seq);
    return getState();
  }

  async function refresh(){
    if(!guard())return {status:'AUTH_REQUIRED'};
    if(refreshing)return {status:'BUSY'};
    if(!keyCount){setRefresh('PUBLISHER_KEY_NOT_CONFIGURED');return {status:'PUBLISHER_KEY_NOT_CONFIGURED'};}
    const seq=mountSeq,activeStore=store,family=boundFamily;
    refreshing=true;setRefresh('CHECKING');
    try{
      // Re-verify the family claim before any network use; a failed or changed
      // claim tears the shelf down instead of refreshing into the old family DB.
      let fam='';
      try{fam=clean(await runtime.getFamilyId());}catch{fam='';}
      if(seq!==mountSeq)return {status:'AUTH_CHANGED'};
      if(fam!==family||!authOk()){unmount();return {status:'AUTH_REQUIRED'};}
      let token=await runtime.getToken();
      if(seq!==mountSeq||!authOk())return {status:'AUTH_CHANGED'};
      const res=await updater({
        baseUrl:runtime.apiBaseUrl,token,trustedKeys:keys,fetcher,store:activeStore,subtle,
        isSafeToActivate:async()=>seq===mountSeq&&authOk()&&view!=='reader'&&!learningActive()
      });
      token=null;
      if(seq!==mountSeq)return {status:'AUTH_CHANGED'};
      if(res?.status==='ACTIVATED')await reloadContent(seq);
      refreshing=false;
      setRefresh(TEXT.refreshState[res?.status]!=null?res.status:'FAILED');
      return res;
    }catch(e){
      const code=codeOf(e);
      if(seq!==mountSeq)return {status:'AUTH_CHANGED'};
      if(code==='PACKAGE_REVOKED')await reloadContent(seq);
      refreshing=false;
      setRefresh('FAILED',code);
      return {status:'FAILED',code};
    }finally{refreshing=false;}
  }

  function unmount(){
    mountSeq++;
    close();
    revokeAll();
    try{observer?.disconnect();}catch{}
    observer=null;
    entry?.remove();
    entry=entryBtn=entryStatus=null;
    book=null;store=null;boundFamily=null;
    phase='UNMOUNTED';
  }

  function getState(){
    return Object.freeze({
      phase,view,dbName,pageIndex,
      bookTitle:book?.title??null,packageVersion:book?.version??null,
      pageCount:book?.pages.length??0,liveObjectUrls:liveUrls.size,
      refresh:refreshState,refreshCode,publisherKeysConfigured:keyCount>0
    });
  }

  return Object.freeze({version:VERSION,mount,unmount,open,openBook,next:nextPage,prev:prevPage,
    close,refresh,getState});
}

const installs=new WeakMap();
/**
 * Browser installer. Uses ONLY the static publisher key config. Mounts after
 * `taky-central-auth-ready` (or immediately if already bound), re-binds on
 * family change and tears down on sign-out.
 */
export function installReadyCardnewsShelf({
  win=globalThis.window,doc=win?.document,indexedDB=win?.indexedDB,
  fetcher,urlApi,BlobCtor,subtle,isLearningActive,createStore,updater
}={}){
  if(!win||!doc)return null;
  if(installs.has(win))return installs.get(win);
  let current=null,currentRuntime=null,currentFamily=null,chain=Promise.resolve();
  const opt={doc,win,indexedDB,trustedKeys:READY_SHELF_PUBLISHER_KEYS};
  for(const [k,v] of Object.entries({fetcher,urlApi,BlobCtor,subtle,isLearningActive,createStore,updater}))
    if(v!==undefined)opt[k]=v;
  const rebind=()=>(chain=chain.then(async()=>{
    const r=win.TAKY_FAMILY_RUNTIME;
    if(!validRuntime(r)||doc.documentElement?.dataset?.takyCentralAuth!=='BOUND'){
      current?.unmount();current=currentRuntime=currentFamily=null;return;
    }
    let fam='';
    try{fam=clean(await r.getFamilyId());}catch{}
    if(current&&r===currentRuntime&&fam===currentFamily&&current.getState().phase!=='UNMOUNTED')return;
    current?.unmount();
    current=createCardnewsShelf({...opt,runtime:r});
    currentRuntime=r;currentFamily=fam;
    await current.mount();
  }).catch(()=>{}));
  win.addEventListener('taky-central-auth-ready',()=>{void rebind();});
  win.addEventListener('pagehide',()=>{current?.close();});
  void rebind();
  const api=Object.freeze({version:VERSION,rebind,controller:()=>current,
    status:()=>current?.getState()??{phase:'AUTH_REQUIRED'}});
  installs.set(win,api);
  return api;
}

// Auto-install only in a real browser page that explicitly imports this module.
if(typeof window==='object'&&window&&window.document&&typeof window.addEventListener==='function'){
  installReadyCardnewsShelf();
}
