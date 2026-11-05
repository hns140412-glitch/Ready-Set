// Uses an already installed Playwright (or pass its module entry path as argv[2]).
// Only the disposable QA origin is reachable; paid endpoints are always blocked.
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {createServer} from './visual-qa/server.mjs';
const __pw=await import(pathToFileURL(process.argv[2]||'D:/Git PWA/Play Camp/node_modules/playwright-core/index.js').href);const chromium=__pw.chromium||__pw.default.chromium;
const server = createServer();
await new Promise(resolve => server.listen(4177, '127.0.0.1', resolve));
let browser;
try {
 browser = await chromium.launch({headless:true,timeout:15000,...(process.argv[3]?{executablePath:process.argv[3]}:{})});
 for (const scenario of ['normal','quota','candidate-unavailable']) {
  const context = await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true,serviceWorkers:'block'});
  let apiCalls=0;
  await context.route('**/*',route=>{
   const url=new URL(route.request().url());
   if(url.pathname.startsWith('/api/'))apiCalls++;
   if(url.origin!=='http://127.0.0.1:4177'||url.pathname.startsWith('/api/')||
      (scenario==='candidate-unavailable'&&url.pathname==='/ready-character-candidate-v1.js'))return route.abort();
   return route.continue();
  });
  const page=await context.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',dialog=>dialog.dismiss());
  await page.goto('http://127.0.0.1:4177/__visual/?state=onboarding-photo',{waitUntil:'load',timeout:15000});
  await page.waitForFunction(()=>window.ReadyIdentityV1&&(document.documentElement.dataset.readyBootState==='ONBOARDING'||document.documentElement.dataset.readyStageLoader));
  await page.locator('#gal').setInputFiles({name:'fixture.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64')});
  await page.waitForFunction(()=>!document.querySelector('#readyFirstRun #next')?.disabled);
  const photo=await page.evaluate(()=>ReadyIdentityV1.get().sourcePhoto);
  assert.match(photo,/^data:image\/jpeg/);
  assert.ok((await page.locator('.photoPreview').getAttribute('style')).includes(photo));
  await page.evaluate(()=>{
   window.originalNext=document.querySelector('#readyFirstRun #next');
   window.dispatchEvent(new Event('focus'));
   window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));
   document.dispatchEvent(new Event('visibilitychange'));
  });
  assert.equal(await page.evaluate(()=>originalNext===document.querySelector('#readyFirstRun #next')),true);
  assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).position),'static');
  if(scenario==='quota')await page.evaluate(()=>{
   window.originalSetItem=Storage.prototype.setItem;
   Storage.prototype.setItem=function(k,v){if(k==='readyset_identity_v1')throw new DOMException('full','QuotaExceededError');return originalSetItem.call(this,k,v)};
  });
  await page.evaluate(()=>{
   window.transitionEvents=0;
   window.addEventListener('ready-character-consultation',()=>transitionEvents++);
   document.documentElement.classList.add('worldFirstPaint','identityFirstPaint');
   const overlay=document.querySelector('#worldJourneyOverlay');if(overlay)overlay.hidden=false;
  });
  await page.locator('#readyFirstRun #next').tap();
  if(scenario==='candidate-unavailable'){
   // The 2026-09-14 degraded fallback markup ([data-fallback-handoff]) no longer exists in the app (removed 2026-09-15, f6115d0).
   // Guaranteed current behavior: with the candidate module unavailable the user is never dead-ended; the photo is kept
   // and the explicit zero-cost deferral still continues the journey with no API call.
   await page.waitForFunction(()=>ReadyIdentityV1.get().onboardingStep==='CHARACTER',{timeout:12000});
   await page.waitForSelector('#rofCharacterDefer',{timeout:12000});
   assert.equal(await page.evaluate(()=>ReadyIdentityV1.get().sourcePhoto),photo);
   assert.equal(apiCalls,0);
   await page.locator('#rofCharacterDefer').tap();
   await page.waitForFunction(()=>ReadyIdentityV1.get().onboardingStep==='PACK_BAG',{timeout:12000});
   await page.waitForSelector('[data-rfj-step="PACK_BAG"]',{timeout:12000});
   assert.equal(await page.evaluate(()=>ReadyIdentityV1.get().sourcePhoto),photo);
   assert.equal(apiCalls,0);
   assert.deepEqual(errors,[]);
   console.log('PASS candidate-unavailable: upload, CHARACTER reached, deferral continues to PACK_BAG, photo preserved, zero API calls (legacy fallback markup retired)');
   await context.close();
   continue;
  }
  const candidateSelector='#readyCharacterCandidateMount .takyConsult';
  await page.waitForSelector(candidateSelector,{timeout:12000});
  assert.equal(await page.evaluate(()=>ReadyIdentityV1.get().onboardingStep),'CHARACTER');
  assert.equal(await page.evaluate(()=>transitionEvents),1);
  assert.equal(await page.evaluate(()=>ReadyIdentityV1.get().sourcePhoto),photo);
  assert.equal(await page.evaluate(()=>document.documentElement.classList.contains('worldFirstPaint')),false);
  assert.equal(await page.locator('#readyFirstRun #next').count(),0);

  await page.addScriptTag({url:'/ready-onboarding-identity-v1.js'});
  await page.addScriptTag({url:'/ready-stage-c.js'});
  await page.addScriptTag({url:'/ready-character-candidate-v1.js'});
  await page.evaluate(()=>{
   window.originalMount=document.querySelector('#readyCharacterCandidateMount');
   window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));
   window.dispatchEvent(new Event('focus'));
  });
  assert.equal(await page.evaluate(()=>originalMount===document.querySelector('#readyCharacterCandidateMount')),true);
  // Canonical contract §19: two direct child choices (each confirmed), third contrast direction derived by the system.
  for(const key of ['FEEL_BRIGHT','LOOK_ACTIVE']){
   await page.locator('[data-taky-choice="'+key+'"]').tap();
   await page.locator('[data-taky-confirm]').tap();
  }
  await page.waitForSelector('#readyCharacterCandidateMount .takySummary',{timeout:8000});
  const sel=await page.evaluate(()=>ReadyIdentityV1.get().characterMoodDirections.selections.map(x=>x.tileKey));
  assert.deepEqual(sel.slice(0,2),['FEEL_BRIGHT','LOOK_ACTIVE']);assert.equal(sel.length,3);assert.match(sel[2],/^AUTO_/);
  assert.equal(await page.locator('[data-taky-choice]').count(),0);
  for(const width of [320,390,430]){await page.setViewportSize({width,height:844});const measurements=await page.locator('#readyCharacterCandidateMount').evaluate(el=>({overflow:document.documentElement.scrollWidth>innerWidth,small:[...el.querySelectorAll('button')].some(b=>{const r=b.getBoundingClientRect();return r.width<44||r.height<44})}));assert.equal(measurements.overflow,false);assert.equal(measurements.small,false);}
  assert.equal(apiCalls,0);
  if(scenario==='quota')await page.evaluate(()=>{Storage.prototype.setItem=originalSetItem;window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}))});
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('readyset_identity_v1')).onboardingStep),'CHARACTER');
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('readyset_identity_v1')).sourcePhoto),photo);
  await page.addInitScript(()=>{
   const saved=localStorage.getItem('readyset_identity_v1');
   if(saved){const clear=Storage.prototype.clear,set=Storage.prototype.setItem;Storage.prototype.clear=function(){};
    Storage.prototype.setItem=function(k,v){if(k!=='readyset_identity_v1')set.call(this,k,v)};
    document.addEventListener('DOMContentLoaded',()=>{Storage.prototype.clear=clear;Storage.prototype.setItem=set},{once:true});}
  });
  await page.reload({waitUntil:'load'});
  await page.waitForSelector('#readyCharacterCandidateMount .takyConsult',{timeout:12000});
  await page.locator('#readyFirstRun #back').tap();
  assert.ok((await page.locator('.photoPreview').getAttribute('style')).includes(photo));
  await page.locator('#readyFirstRun #next').click();
  await page.waitForSelector('#readyCharacterCandidateMount .takyConsult');
  assert.equal(apiCalls,0);
  assert.deepEqual(errors,[]);
  console.log(`PASS ${scenario}: upload, tap ownership, CHARACTER render, staged mood consultation, zero-cost lock, reload, PHOTO preview`);
  await context.close();
 }
} finally {
 await browser?.close();
 await new Promise(resolve=>server.close(resolve));
}
