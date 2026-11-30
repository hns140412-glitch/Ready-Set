import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

// Test the existing Ready session/Planner runtime, not a mock handoff URL
// builder. Production data, Google identity and public sites are untouched.
const today='2026-11-24';
const data=new Map([['readyset_planner_v1',JSON.stringify({
  version:1,days:{[today]:{tasks:[{
    id:'planner-english-test',subject:'영어',title:'영어 12개 단어',
    volume:'1–12번',selected:true,status:'PLANNED'
  }]}}
})]]);
const listeners=new Map(),elements=new Map();
const on=(name,fn)=>{
 if(!listeners.has(name))listeners.set(name,[]);
 listeners.get(name).push(fn);
};
const elt=id=>{
 if(!elements.has(id))elements.set(id,{
  dataset:{},classList:{toggle(){},contains(){return false}},
  hidden:false,textContent:'',style:{},
  addEventListener:on,before(){},appendChild(){},querySelector(){return null}
 });
 return elements.get(id);
};
const doc={
 readyState:'loading',documentElement:{dataset:{}},
 head:{appendChild(){}},body:{appendChild(){}},
 getElementById:elt,querySelector:s=>s.includes('.controlPanel')?null:elt(s),
 querySelectorAll:()=>[],createElement:()=>elt(Math.random().toString(36)),
 addEventListener:on
};
const context={
 URL,URLSearchParams,Date,Math,JSON,console,structuredClone,
 document:doc,
 localStorage:{
  getItem:k=>data.get(k)||null,
  setItem:(k,v)=>data.set(k,String(v))
 },
 sessionStorage:{getItem:()=>null,removeItem(){}},
 location:{
  search:'',origin:'https://profound-ganache-902032.netlify.app',
  pathname:'/',href:'https://profound-ganache-902032.netlify.app/',
  assign(url){context.lastNavigation=url}
 },
 Event:class{constructor(type){this.type=type}},
 CustomEvent:class{constructor(type,init){this.type=type;this.detail=init?.detail}},
 addEventListener:on,dispatchEvent(){},scrollTo(){},
 setTimeout:()=>1,clearTimeout(){},setInterval:()=>1,clearInterval(){}
};
context.window=context;context.globalThis=context;
vm.createContext(context);
for(const file of ['ready-base-runtime-v1.js','ready-runtime-v07.js'])
 vm.runInContext(fs.readFileSync(file,'utf8'),context,{filename:file});
for(const fn of listeners.get('DOMContentLoaded')||[])fn();
context.ReadyIdentityV1={get:()=>({memberId:'CHILD_TEST_ONLY',schoolStage:'E5'})};
context.ReadyBaseRuntimeV1.start();
assert.ok(context.state.activeSession?.plannerTaskId);
let syncCount=0;
context.ReadyFamilyPlannerSyncV1={
  sync:async()=>{syncCount++;return {state:'LOCAL_OWNERSHIP_REVIEW_REQUIRED'}},
  status:()=>({state:'LOCAL_OWNERSHIP_REVIEW_REQUIRED'})
};
context.lastNavigation=null;
context.ReadySetRev07.launchSpecialist('hide-seek');
await new Promise(resolve=>setImmediate(resolve));
assert.equal(context.lastNavigation,null,'Local ownership review cannot be silently bypassed');
assert.equal(syncCount,1);

context.ReadyFamilyPlannerSyncV1.sync=async()=>{
  syncCount++;return {state:'SYNCED'};
};
context.ReadySetRev07.launchSpecialist('hide-seek');
await new Promise(resolve=>setImmediate(resolve));
assert.equal(syncCount,2);
const url=new URL(context.lastNavigation);
assert.equal(url.origin,'https://dainty-froyo-a6e427.netlify.app');
assert.equal(url.searchParams.get('ready_planner_id'),'planner-english-test');
assert.equal(url.searchParams.get('ready_planner_date'),today);
assert.equal(url.searchParams.get('ready_input_contract'),'PLANNER_SNAPSHOT_V1');
assert.equal(url.searchParams.get('child_id'),'CHILD_TEST_ONLY');
assert.equal(url.searchParams.get('school_stage'),'E5');
assert.equal(url.searchParams.get('session_id'),context.state.activeSession.rev07.session_id);
for(const forbidden of ['task_title','user_name','word_pairs','image_base64'])
 assert.equal(url.searchParams.has(forbidden),false);

context.lastNavigation=null;
context.ReadySetRev07.launchSpecialist('snap-pop');
assert.equal(syncCount,2,'Ready→Snap flow must not depend on Hide planner bridge');
assert.ok(context.lastNavigation);
assert.equal(new URL(context.lastNavigation).searchParams.has('ready_planner_id'),false);
console.log('READY_HIDE_PLANNER_SELECTED_INPUT_HANDOFF_PASS',
 JSON.stringify({parent_review_not_bypassed:true,
  source_planner_id_transport:true,planner_day_transport:true,
  child_grade_scope_preserved:true,no_private_input_in_url:true,
  snap_existing_route_preserved:true,real_production_data:false}));
