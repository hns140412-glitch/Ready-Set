/* TAKY Ready Basecamp opt-in visual projection. Not a second session or planner owner. */
(function(){
'use strict';
var query=new URLSearchParams(location.search);
if(query.get('taky_world_preview')!=='1'||query.get('role')==='parent'||window.ReadyIslandBasecampPreviewV2)return;
var VERSION='2026-11-13-ready-island-basecamp-preview-v2';
var get=s=>document.querySelector(s);
var esc=v=>String(v==null?'':v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
var safe=(x,def)=>String(x==null?'':x).trim()||def;
var read=k=>{try{return JSON.parse(localStorage.getItem(k)||'null')||{}}catch{return {}}};
var today=()=>new Date().toLocaleDateString('sv-SE');
var baseNames=['dubi','lori','ink','nova','take','zero'];
var labels={COMPLETED:'완료',PARTIAL:'부분 완료',DEFERRED:'다음에',BLOCKED:'보류',WAITING_FOR_PARENT:'도움 필요',IN_PROGRESS:'진행 중',PLANNED:'탐험 준비'};
var root=null,bound=false;
var ready=()=>!!window.ReadyIdentityV1?.isReady?.();
var session=()=>read('readyset_state').activeSession;
function tasks(){
 var n=window.ReadyBaseNativeV2?.todayTasks?.();
 if(Array.isArray(n))return n;
 var p=read('readyset_planner_v1');
 return Array.isArray(p.days?.[today()]?.tasks)?p.days[today()].tasks:[];
}
function avatar(id){
 var n=Number(String(id||'').replace(/\D/g,''));
 if(!Number.isInteger(n)||n<1||n>24)return '';
 return './assets/crew-preview-v2/'+String(n).padStart(2,'0')+'.webp';
}
function placeType(t){
 var s=[t.subject,t.category,t.title].filter(Boolean).join(' ');
 if(/영어|단어|어휘/.test(s))return '단어 찾기';
 if(/독서|글쓰기|표현|일기|생각/.test(s))return '생각 표현';
 return '오늘의 활동';
}
function refresh(){
 var home=get('#homeView');
 if(!ready()||session()||!home){document.documentElement.classList.remove('readyIslandEnabled');if(root)root.hidden=true;return false}
 var main=home.querySelector('.homeMain');if(!main)return false;
 if(!root){root=document.createElement('section');root.id='readyIslandStage';root.setAttribute('aria-label','오늘의 탐험 섬');main.appendChild(root)}
 var identity=window.ReadyIdentityV1.get(),list=tasks();
 var name=safe(identity.explorerName,'탐험대원');
 var island=safe(identity.islandName||identity.worldPlaceName,'오늘의 섬');
 var camp=safe(identity.basecampName,'베이스캠프');
 var src=avatar(identity.explorerId||'');
 var count=list.filter(t=>t.status==='COMPLETED').length;
 var pins=list.filter(t=>t.status!=='COMPLETED').slice(0,4).map(t=>{
  var title=safe(t.title||t.subject,'오늘의 할 일'),st=labels[t.status]||'선택하기';
  var cl=t.status==='WAITING_FOR_PARENT'||t.status==='BLOCKED'?'isHelp':'';
  return '<button type="button" class="rwiTask '+cl+'" data-ready-island-task="'+esc(String(t.id??t.task_id??''))+'" aria-label="'+esc(title+' · '+st)+'"><span><i>◇</i> '+esc(title)+'</span><small>'+esc(placeType(t)+' · '+st)+'</small></button>';
 }).join('');
 var hero=src?'<img src="'+src+'" alt="'+esc(name)+'">':'<div class="rwiFallback">'+esc(name)+'</div>';
 var mini=src?'<img src="'+src+'" alt="">':'';
 var header='<div class="rwiTop"><div class="rwiBrand">TAKY <small>READY & SET · BASE CAMP</small></div><button type="button" class="rwiGuide" data-ready-island-action="choose-guide" aria-label="동행 탐험대원 선택">'+mini+'<span>'+esc(name)+'</span></button></div>';
 var heading='<div class="rwiTitle"><small>하나의 섬, 이어지는 배움</small><h1>'+esc(island)+'으로<br>탐험을 떠나볼까요?</h1><p>오늘 할 일을 발견하고 하나씩 시작해요.</p><div class="rwiPlace">⌖ '+esc(camp)+' · 준비와 출발</div></div>';
 var map='<div class="rwiMap" aria-label="오늘 학습 장소">'+(pins||'<div class="rwiEmpty">오늘 정해진 학습 과제가 없어요.<br>새 과제는 Planner에서 확인해요.</div>')+'</div>';
 var end='<div class="rwiBottom"><div class="rwiCompanion">'+hero+'<div class="rwiSpeech">'+(list.length?'오늘의 탐험 '+list.length+'개! 어디부터 시작할까요?':'오늘의 계획부터 살펴볼까요?')+'</div></div><div class="rwiActions"><button type="button" class="rwiPrimary" data-ready-island-action="mission">'+(list.length?'오늘의 탐험 시작하기':'오늘의 계획 확인하기')+' ›</button><button type="button" class="rwiSecondary" data-ready-island-action="history">탐험 기록</button></div><div class="rwiInfo"><span>'+esc(name)+'와 함께 · '+esc(camp)+'</span><span>'+count+'/'+list.length+' 완료</span></div></div>';
 root.innerHTML=header+heading+map+end;
 root.hidden=false;
 document.documentElement.classList.add('readyIslandEnabled');
 return true;
}
function nav(dest){window.ReadyBaseRuntimeV1?.nav?.(dest)}
function choose(id){
 var t=tasks().find(x=>String(x.id??x.task_id??'')===id);
 if(!t||['WAITING_FOR_PARENT','BLOCKED','COMPLETED'].includes(t.status)){nav('mission');return}
 if(window.ReadyBaseNativeV2?.chooseTask)window.ReadyBaseNativeV2.chooseTask(id);
 else nav('mission');
}
function init(){
 if(!refresh()||bound||!root)return;
 bound=true;
 root.addEventListener('click',e=>{
  var p=e.target.closest('[data-ready-island-task]');
  if(p){choose(p.getAttribute('data-ready-island-task'));return}
  var b=e.target.closest('[data-ready-island-action]');
  if(b){if(b.dataset.readyIslandAction==='choose-guide'){var launcher=document.getElementById('takyCrewSelectionLauncher');if(launcher)launcher.click();else nav('settings');return}nav(b.dataset.readyIslandAction);}
 });
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
window.addEventListener('pageshow',()=>{if(ready())refresh()});
window.addEventListener('ready-planner-local-change',()=>{if(ready())refresh()});
window.addEventListener('storage',e=>{if(['readyset_planner_v1','readyset_identity_v1','readyset_state'].includes(e.key))refresh()});
window.ReadyIslandBasecampPreviewV2={version:VERSION,refresh:refresh,validate:()=>({version:VERSION,enabled:document.documentElement.classList.contains('readyIslandEnabled'),source:'PLANNER_READ_ONLY',worldId:'TAKY_SHARED_ISLAND',sessionOwner:'ReadyBaseRuntimeV1',taskOwner:'ReadyBaseNativeV2',visualIdOwner:'ReadyIdentityV1',taskCount:tasks().length})};
})();
