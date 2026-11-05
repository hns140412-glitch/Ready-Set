import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {createServer} from './visual-qa/server.mjs';

const __pw=await import(pathToFileURL(process.argv[2]||'D:/Git PWA/Play Camp/node_modules/playwright-core/index.js').href);const chromium=__pw.chromium||__pw.default.chromium;
const server=createServer();
await new Promise(resolve=>server.listen(4177,'127.0.0.1',resolve));
let browser;
try{
  browser=await chromium.launch({headless:true,timeout:15000,...(process.argv[3]?{executablePath:process.argv[3]}:{})});
  const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true,serviceWorkers:'block'});
  let apiCalls=0;
  await context.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.pathname.startsWith('/api/'))apiCalls++;
    if(url.origin!=='http://127.0.0.1:4177'||url.pathname.startsWith('/api/'))return route.abort();
    return route.continue();
  });
  const page=await context.newPage();
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',dialog=>dialog.dismiss());

  await page.goto('http://127.0.0.1:4177/__visual/?state=onboarding-photo',{waitUntil:'load',timeout:15000});
  // During first-run onboarding the core loader is deliberately held until identity is READY.
  await page.waitForFunction(()=>window.ReadyIdentityV1&&(document.documentElement.dataset.readyBootState==='ONBOARDING'||document.documentElement.dataset.readyStageLoader));
  await page.locator('#gal').setInputFiles({name:'fixture.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64')});
  await page.waitForFunction(()=>!document.querySelector('#readyFirstRun #next')?.disabled);
  await page.locator('#readyFirstRun #next').tap();
  await page.waitForSelector('#readyCharacterCandidateMount .takyConsult',{timeout:12000});
  assert.equal(await page.evaluate(()=>ReadyIdentityV1.get().onboardingStep),'CHARACTER');

  // Canonical contract (READY_WHOLE_IMPLEMENTATION_CONTRACT §19): the child makes exactly TWO direct choices
  // (1 of 3 cards each, with an explicit confirm); the third contrast direction is derived by the system.
  for(const key of ['FEEL_BRIGHT','LOOK_ACTIVE']){
    await page.locator('[data-taky-choice="'+key+'"]').tap();
    await page.locator('[data-taky-confirm]').tap();
  }
  await page.waitForSelector('#readyCharacterCandidateMount .takySummary',{timeout:8000});
  const moodSel=await page.evaluate(()=>ReadyIdentityV1.get().characterMoodDirections.selections.map(x=>x.tileKey));
  assert.deepEqual(moodSel.slice(0,2),['FEEL_BRIGHT','LOOK_ACTIVE']);
  assert.equal(moodSel.length,3);
  assert.match(moodSel[2],/^AUTO_/);
  assert.equal(await page.locator('[data-taky-choice]').count(),0,'auto contrast must not be offered as a third child choice');

  await page.waitForSelector('#rofCharacterDefer',{timeout:8000});
  await page.locator('#rofCharacterDefer').tap();
  // Current 12-scene journey: deferring the character continues at PACK_BAG (the legacy EXPLORER/THEME screens are no longer on this path).
  const waitStep=step=>page.waitForFunction(s=>window.ReadyIdentityV1?.get?.().onboardingStep===s,step,{timeout:12000});
  await waitStep('PACK_BAG');
  await page.locator('[data-rfj-gear="map"]').tap();await page.locator('[data-rfj-gear="compass"]').tap();await page.locator('#rfjNext').tap();
  await waitStep('DEPARTURE');await page.locator('[data-rfj-route="SAIL"]').tap();await page.locator('#rfjNext').tap();
  await waitStep('ISLAND_FIRST_SIGHT');await page.locator('#rfjNext').tap();
  await waitStep('ISLAND_NAME');await page.locator('#rfjIslandName').fill('테스트별빛섬');await page.locator('#rfjNext').tap();
  await waitStep('BASECAMP_DISCOVERY');await page.locator('#rfjNext').tap();
  await waitStep('BASECAMP_NAME');await page.locator('#rfjBasecampName').fill('테스트캠프');await page.locator('#rfjNext').tap();
  await waitStep('BASECAMP_ARRIVAL');
  // The onboarding-photo fixture starts after the crew/first-companion scenes, so seed the facts that MAIN_INTRO_CHOICE normally records.
  await page.evaluate(()=>ReadyIdentityV1.patch({explorerId:'lumi',explorerName:'루미',journeyTheme:'TODAYS_ISLAND'}));

  // The finish action intentionally reloads to the derived parent role. Keep completed
  // identity and local-first state instead of letting the disposable PHOTO fixture reseed.
  await page.addInitScript(()=>{
    const clear=Storage.prototype.clear,set=Storage.prototype.setItem;
    Storage.prototype.clear=function(){};
    Storage.prototype.setItem=function(k,v){if(k!=='readyset_identity_v1')return set.call(this,k,v)};
    document.addEventListener('DOMContentLoaded',()=>{Storage.prototype.clear=clear;Storage.prototype.setItem=set},{once:true});
  });
  await page.locator('#rfjNext').tap();
  await page.waitForLoadState('load',{timeout:12000});
  await page.waitForFunction(()=>window.ReadyIdentityV1?.isReady?.()===true,{timeout:12000});
  await page.waitForSelector('#readyParentSetupHub',{timeout:12000});

  const outcome=await page.evaluate(()=>({
    identity:ReadyIdentityV1.get(),
    role:window.ReadyRoleContextV1?.current?.(),
    hub:!!document.querySelector('#readyParentSetupHub'),
    schedule:!!document.querySelector('#readyParentSetupHub [data-rps-schedule]'),
    homework:!!document.querySelector('#readyParentSetupHub [data-rps-homework]')
  }));
  assert.equal(outcome.identity.status,'READY');
  assert.equal(outcome.identity.characterSetupState,'DEFERRED_NO_COST');
  assert.equal(outcome.identity.explorerId,'lumi');
  assert.equal(outcome.identity.journeyTheme,'TODAYS_ISLAND');
  assert.equal(outcome.role,'parent');
  assert.equal(outcome.hub,true);
  assert.equal(outcome.schedule,true);
  assert.equal(outcome.homework,true);

  // Parent home → timetable → explicit STUDY_OPPORTUNITY through the actual editor UI.
  await page.locator('#readyParentSetupHub [data-rps-schedule]').tap();
  await page.waitForSelector('#rpsScheduleActions [data-edit-schedule]',{timeout:8000});
  await page.locator('#rpsScheduleActions [data-edit-schedule]').tap();
  await page.waitForSelector('#rpsScheduleDialog[open]',{timeout:8000});
  const calendar=await page.evaluate(()=>({
    today:new Date().toLocaleDateString('sv-SE'),
    weekday:new Date(`${new Date().toLocaleDateString('sv-SE')}T12:00:00`).getDay()
  }));
  const scheduleDialog=page.locator('#rpsScheduleDialog');
  await scheduleDialog.locator('input[name="title"]').fill('오늘 학습 가능');
  await scheduleDialog.locator('input[name="subject"]').fill('수학');
  await scheduleDialog.locator('input[name="date"]').fill(calendar.today);
  await scheduleDialog.locator('select[name="weekday"]').selectOption(String(calendar.weekday));
  await scheduleDialog.locator('input[name="start"]').fill('13:00');
  await scheduleDialog.locator('input[name="end"]').fill('14:00');
  await scheduleDialog.locator('select[name="kind"]').selectOption('STUDY_OPPORTUNITY');
  await scheduleDialog.locator('button.save').tap();
  await page.waitForFunction(()=>window.ReadyFoundationControlV1?.load?.().profiles?.some(p=>p.state==='ACTIVE'&&(p.events||[]).some(e=>e.kind==='STUDY_OPPORTUNITY')),{timeout:8000});

  // Parent home homework entry remains first-class: navigate through the actual homework action.
  await page.evaluate(()=>window.ReadyBaseRuntimeV1?.nav?.('home'));
  await page.waitForSelector('#readyParentSetupHub [data-rps-homework]',{timeout:8000});
  await page.locator('#readyParentSetupHub [data-rps-homework]').tap();
  await page.waitForFunction(()=>!!(document.querySelector('#rscCaptureRoot')||document.querySelector('#rsfParent')||document.querySelector('#assignmentIntakeRoot')),{timeout:10000});

  // Use the product's reviewed manual FACT commit contract; no AI/API call is allowed here.
  const factResult=await page.evaluate(()=>{
    const today=new Date().toLocaleDateString('sv-SE');
    const fact={id:`e2e_fact_${Date.now()}`,title:'수학 숙제',subject:'수학',volume:'10~15쪽',deadline:today,source:'MANUAL'};
    const C=window.ReadyFoundationControlV1;
    C.capture('ADD',{id:fact.id,path:'MANUAL',fact});
    C.capture('ANALYZE');
    C.capture('RESULT',{retakeIds:[]});
    C.capture('COMMIT',{reviewed:true,facts:[fact]});
    return {id:fact.id,today};
  });
  await page.waitForFunction(({id,today})=>{
    const C=window.ReadyFoundationControlV1;
    const state=C?.load?.();
    const committed=(state?.assignments||[]).some(a=>a.id===id);
    const planner=JSON.parse(localStorage.getItem('readyset_planner_v1')||'{"days":{}}');
    const todayTasks=planner.days?.[today]?.tasks||[];
    return committed&&todayTasks.some(t=>t.authority==='PLANNER/MAIN'&&t.projection==='TODAY_TASK'&&t.sourceAssignmentId===id);
  },factResult,{timeout:12000});

  const parentRoundtrip=await page.evaluate(({id,today})=>{
    const state=ReadyFoundationControlV1.load();
    const planner=JSON.parse(localStorage.getItem('readyset_planner_v1')||'{"days":{}}');
    const tasks=planner.days?.[today]?.tasks||[];
    return {
      studyOpportunity:state.profiles.some(p=>(p.events||[]).some(e=>e.kind==='STUDY_OPPORTUNITY')),
      factCommitted:(state.assignments||[]).some(a=>a.id===id),
      plannerCandidate:(state.plans.at(-1)?.candidates||[]).some(t=>t.sourceAssignmentId===id),
      todayTask:tasks.some(t=>t.authority==='PLANNER/MAIN'&&t.projection==='TODAY_TASK'&&t.sourceAssignmentId===id)
    };
  },factResult);
  assert.deepEqual(parentRoundtrip,{studyOpportunity:true,factCommitted:true,plannerCandidate:true,todayTask:true});

  // Parent → child role reload. The world island is intentionally on HOLD.
  // Select the governed task through the actual native child home instead;
  // never turn on an unapproved world scene just to make a test pass.
  await page.evaluate(()=>window.ReadyRoleContextV1.switchRole('child',{reload:true}));
  await page.waitForLoadState('load',{timeout:12000});
  await page.waitForFunction(()=>window.ReadyRoleContextV1?.current?.()==='child'&&window.ReadyBaseNativeV2&&window.ReadyHomeHomeworkMVPV1,{timeout:12000});
  await page.waitForFunction(()=>window.ReadyHomeHomeworkMVPV1.tasks().length>0,{timeout:10000});
  // Loader replaces the initial native task tile with a real homework start
  // control. Wait for the settled user-facing state, not transient boot HTML.
  await page.waitForFunction(()=>document.documentElement.dataset.readyBootState==='READY'&&!!window.ReadyHomeHomeworkUIV1,{timeout:12000});
  await page.waitForSelector('#homeTodayTodoList button[data-quick-start]',{timeout:10000});
  const childOutcome=await page.evaluate(({id})=>({
    role:ReadyRoleContextV1.current(),
    parentHub:!!document.querySelector('#readyParentSetupHub'),
    taskCount:ReadyHomeHomeworkMVPV1.tasks().length,
    sourceTask:ReadyHomeHomeworkMVPV1.tasks().some(t=>String(t.task_id||'').includes(id)||t.title==='수학 숙제'||t.subject==='수학'),
    actionableTasks:document.querySelectorAll('#homeTodayTodoList button[data-quick-start]').length,
    actionableText:document.querySelector('#homeTodayTodoList')?.textContent||'',
    worldImplementation:document.documentElement.dataset.readyWorldImplementation,
    worldPresent:!!document.getElementById('worldStage')
  }),factResult);
  assert.equal(childOutcome.role,'child');
  assert.equal(childOutcome.parentHub,false);
  assert.ok(childOutcome.taskCount>0);
  assert.equal(childOutcome.sourceTask,true);
  assert.ok(childOutcome.actionableTasks>0);
  assert.match(childOutcome.actionableText,/수학|10~15/);
  assert.equal(childOutcome.worldImplementation,'HOLD');
  assert.equal(childOutcome.worldPresent,false);

  // Tap the settled homework CTA. This starts the canonical Ready session,
  // preserving the approved world implementation HOLD.
  await page.locator('#homeTodayTodoList button[data-quick-start]').first().tap();
  await page.waitForFunction(({id,today})=>{
    const planner=JSON.parse(localStorage.getItem('readyset_planner_v1')||'{"days":{}}');
    const selected=(planner.days?.[today]?.tasks||[]).find(t=>t.selected===true);
    const session=window.ReadyHomeHomeworkMVPV1?.activeSession?.();
    return !!selected&&selected.sourceAssignmentId===id&&!!session?.session_id;
  },factResult,{timeout:12000});
  const started=await page.evaluate(()=>({
    session:ReadyHomeHomeworkMVPV1.activeSession(),
    focusActive:document.querySelector('#focusView')?.classList.contains('active')||false,
    startState:document.documentElement.dataset.readyHomeworkStart,
    worldImplementation:document.documentElement.dataset.readyWorldImplementation,
    worldPresent:!!document.getElementById('worldStage')
  }));
  assert.ok(started.session?.session_id);
  assert.equal(started.startState,'ACTIVE');
  assert.equal(started.focusActive,true);
  assert.equal(started.worldImplementation,'HOLD');
  assert.equal(started.worldPresent,false);
  assert.equal(apiCalls,0);
  assert.deepEqual(errors,[]);
  console.log('PASS: First Journey → parent timetable/homework FACT → Planner TODAY_TASK → child homework CTA → canonical focus session; held world respected; API calls 0');
  await context.close();
} finally {
  await browser?.close();
  await new Promise(resolve=>server.close(resolve));
}