'use strict';
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {spawn,execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),profile=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'taky-ready-idb-cdp-'));
const chrome='C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const server=http.createServer((req,res)=>{
 const p=new URL(req.url,'http://127.0.0.1').pathname;
 if(!['/test.html','/ready-content-durable-store-v1.mjs'].includes(p)){
  res.writeHead(404);res.end();return;
 }
 try{
  const file=p==='/test.html'?path.join(__dirname,'ready-content-durable-store-v1.browser.html'):
   path.join(root,'ready-content-durable-store-v1.mjs');
  const b=fs.readFileSync(file);
  res.writeHead(200,{'Content-Type':p.endsWith('.mjs')?'application/javascript':'text/html; charset=utf-8',
   'Cache-Control':'no-store'});res.end(b);
 }catch{res.writeHead(503);res.end();}
});
let seq=0;
async function phase(mode,base){
 // Chrome leaves a stale CDP port file after a clean shutdown.
 // A new browser process must wait for its OWN newly generated port.
 try{fs.rmSync(path.join(profile,'DevToolsActivePort'),{force:true});}catch{}
 const child=spawn(chrome,['--headless=new','--disable-gpu','--no-first-run',
  '--no-default-browser-check','--disable-extensions','--disable-background-networking',
  '--remote-allow-origins=*','--remote-debugging-port=0',
  '--user-data-dir='+profile,base+'/test.html?mode='+mode],
  {stdio:'ignore',windowsHide:true});
 let socket=null,port=null;
 try{
  for(let i=0;i<120;i++){
   if(child.exitCode!==null)throw Error('CHROME_EARLY_EXIT');
   try{port=Number(fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split(/\r?\n/)[0]);
    if(Number.isInteger(port)&&port>0)break;}catch{}
   await sleep(100);
  }
  if(!port)throw Error('CDP_PORT_MISSING');
  let page;
  for(let i=0;i<70;i++){
   try{
    const pages=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
    page=pages.find(x=>x.type==='page'&&x.url.includes('test.html?mode='+mode));
    if(page)break;
   }catch{}await sleep(100);
  }
  if(!page)throw Error('CDP_PAGE_MISSING');
  socket=new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{
   const t=setTimeout(()=>reject(Error('CDP_CONNECT_TIMEOUT')),8000);
   socket.addEventListener('open',()=>{clearTimeout(t);resolve()},{once:true});
   socket.addEventListener('error',()=>{clearTimeout(t);reject(Error('CDP_ERROR'))},{once:true});
  });
  const pending=new Map();
  socket.addEventListener('message',e=>{
   const x=JSON.parse(String(e.data));
   if(x.id&&pending.has(x.id)){
    const {resolve,reject}=pending.get(x.id);pending.delete(x.id);
    x.error?reject(Error(JSON.stringify(x.error))):resolve(x.result);
   }
  });
  const rpc=(method,params={})=>new Promise((resolve,reject)=>{
   const n=++seq;pending.set(n,{resolve,reject});
   socket.send(JSON.stringify({id:n,method,params}));
  });
  await rpc('Runtime.enable');
  let result=null;
  for(let i=0;i<100;i++){
   const x=await rpc('Runtime.evaluate',{
    expression:'({text:document.querySelector("#result")?.textContent,status:document.body?.dataset.state})',
    returnByValue:true});
   result=x?.result?.value;
   if(result?.status==='PASS'||result?.status==='FAIL')break;
   await sleep(100);
  }
  if(result?.status!=='PASS'||result.text!=='PASS_'+mode.toUpperCase())
   throw Error('BROWSER_PHASE_FAILED '+mode+' '+JSON.stringify(result));
  console.log('CHROME_RESTART_'+mode.toUpperCase()+'='+result.text);
  try{await rpc('Browser.close');}catch{}
 }finally{
  try{socket?.close()}catch{}
  for(let i=0;i<30&&child.exitCode===null;i++)await sleep(100);
  if(child.exitCode===null){
   try{execFileSync('taskkill',['/T','/F','/PID',String(child.pid)],{stdio:'ignore'})}catch{}
  }
 }
}
(async()=>{
 if(!fs.existsSync(chrome))throw Error('CHROME_MISSING');
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{
  const base='http://127.0.0.1:'+server.address().port;
  for(const m of ['first','second','third'])await phase(m,base);
  console.log('TAKY_IDB_REAL_CHROME_3_RESTART_PASSES');
 }finally{await new Promise(resolve=>server.close(resolve));fs.rmSync(profile,{recursive:true,force:true})}
})().catch(e=>{console.error(e);process.exitCode=1;server.close()});
