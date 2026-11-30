// Existing Ready & Set approved-content consumer's browser persistence adapter.
// Candidate only; not injected into the live PWA. IndexedDB survives refresh
// and preserves earlier validated package until an atomic pointer activation.
// No Drive tokens or learning evidence are stored here.
export const VERSION='TAKY_READY_APPROVED_CONTENT_IDB_STORE_V1';
const DB_VERSION=1;
const STORE_PACKAGES='packages',STORE_METADATA='metadata';
const ID=/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/;
const abort=(tx,e)=>{try{tx.abort();}catch{}return e};
function done(tx){return new Promise((resolve,reject)=>{
  tx.oncomplete=()=>resolve();
  tx.onabort=()=>reject(tx.__reason||tx.error||new Error('TRANSACTION_ABORTED'));
  tx.onerror=()=>{}; // onabort handles final resolution
});}
const packageKey=next=>{
  if(!next||!ID.test(next.packageId)||!ID.test(next.version)||
     !Number.isSafeInteger(next.generation)||next.generation<1)
    throw Error('PACKAGE_KEY_INVALID');
  return [next.packageId,next.version,next.generation].join('|');
};
export function createReadyContentStore({indexedDB=globalThis.indexedDB,dbName='TAKY_READY_APPROVED_CONTENT_V1'}={}){
  if(!indexedDB||typeof indexedDB.open!=='function'||typeof dbName!=='string'||!dbName)
    throw Error('INDEXEDDB_REQUIRED');
  let openPromise=null;
  function open(){
    if(openPromise)return openPromise;
    openPromise=new Promise((resolve,reject)=>{
      const req=indexedDB.open(dbName,DB_VERSION);
      req.onupgradeneeded=()=>{
        const db=req.result;
        if(!db.objectStoreNames.contains(STORE_PACKAGES))
          db.createObjectStore(STORE_PACKAGES,{keyPath:'key'});
        if(!db.objectStoreNames.contains(STORE_METADATA))
          db.createObjectStore(STORE_METADATA,{keyPath:'id'});
      };
      req.onsuccess=()=>resolve(req.result);
      req.onerror=()=>reject(req.error||Error('INDEXEDDB_OPEN_FAILED'));
      req.onblocked=()=>reject(Error('INDEXEDDB_UPGRADE_BLOCKED'));
    }).catch(e=>{openPromise=null;throw e});
    return openPromise;
  }
  function assertFiles(next,files){
    if(!(files instanceof Map)||!ID.test(next.contentId)||
       !Array.isArray(next.assets)||next.assets.length<2||next.assets.length>20)
      throw Error('CONTENT_STAGE_INVALID');
    const expected=new Set([next.contentId,...next.assets.map(x=>x.id)]);
    if(expected.size!==next.assets.length+1||expected.size!==files.size)
      throw Error('CONTENT_STAGE_INCOMPLETE');
    const out=[];
    for(const [id,source] of files){
      if(!expected.has(id)||!(source instanceof Uint8Array)||source.byteLength<1||
         source.byteLength>4*1024*1024)
        throw Error('CONTENT_STAGE_BYTES_INVALID');
      out.push({id,bytes:source.slice()});
    }
    return out;
  }
  return Object.freeze({
    version:VERSION,
    async stage(next,files){
      const key=packageKey(next);
      const serialized=assertFiles(next,files);
      const db=await open();
      const tx=db.transaction([STORE_PACKAGES,STORE_METADATA],'readwrite');
      const end=done(tx);
      tx.objectStore(STORE_PACKAGES).put({key,next,files:serialized,validatedAt:Date.now()});
      tx.objectStore(STORE_METADATA).put({id:'staged',key});
      await end;
    },
    async getActive(){
      const db=await open();
      return new Promise((resolve,reject)=>{
        const tx=db.transaction([STORE_METADATA,STORE_PACKAGES],'readonly');
        let next=null;
        tx.oncomplete=()=>resolve(next);
        tx.onabort=()=>reject(tx.error||Error('CONTENT_READ_ABORTED'));
        tx.objectStore(STORE_METADATA).get('active').onsuccess=e=>{
          const pointer=e.target.result;
          if(!pointer)return;
          tx.objectStore(STORE_PACKAGES).get(pointer.key).onsuccess=b=>{
            const item=b.target.result;
            if(item&&item.key===pointer.key)next=item.next;
          };
        };
      });
    },
    async getActiveContent(){
      const db=await open();
      return new Promise((resolve,reject)=>{
        const tx=db.transaction([STORE_METADATA,STORE_PACKAGES],'readonly');
        let result=null;
        tx.oncomplete=()=>resolve(result);
        tx.onabort=()=>reject(tx.error||Error('CONTENT_READ_ABORTED'));
        tx.objectStore(STORE_METADATA).get('active').onsuccess=e=>{
          const pointer=e.target.result;
          if(!pointer)return;
          tx.objectStore(STORE_PACKAGES).get(pointer.key).onsuccess=b=>{
            const item=b.target.result;
            if(item&&item.key===pointer.key){
              result={...item.next,files:new Map(item.files.map(v=>[v.id,new Uint8Array(v.bytes)]))};
            }
          };
        };
      });
    },
    async getPolicy(){
      const db=await open();
      return new Promise((resolve,reject)=>{
        const tx=db.transaction([STORE_METADATA],'readonly');
        let policy={highestGeneration:0,revokedIds:[]};
        tx.oncomplete=()=>resolve(policy);
        tx.onabort=()=>reject(tx.error||Error('POLICY_READ_ABORTED'));
        tx.objectStore(STORE_METADATA).get('policy').onsuccess=e=>{
          const row=e.target.result;
          if(row)policy={highestGeneration:row.highestGeneration,revokedIds:row.revokedIds};
        };
      });
    },
    async activate({prior,next}){
      const key=packageKey(next),db=await open();
      const tx=db.transaction([STORE_METADATA,STORE_PACKAGES],'readwrite');
      const end=done(tx),meta=tx.objectStore(STORE_METADATA);
      const fail=reason=>{tx.__reason=Error(reason);abort(tx,tx.__reason)};
      meta.get('active').onsuccess=e=>{
        const current=e.target.result;
        if((current?.key||null)!==(prior?packageKey(prior):null))
          return fail('ACTIVE_POINTER_CONFLICT');
        meta.get('policy').onsuccess=p=>{
          const policy=p.target.result||{highestGeneration:0,revokedIds:[]};
          if((policy.revokedIds||[]).includes(next.packageId))
            return fail('PACKAGE_REVOKED');
          if(next.generation<=(policy.highestGeneration||0))
            return fail('GENERATION_REPLAY');
          meta.get('staged').onsuccess=s=>{
            if(s.target.result?.key!==key)return fail('STAGED_POINTER_MISMATCH');
            tx.objectStore(STORE_PACKAGES).get(key).onsuccess=b=>{
              const record=b.target.result;
              if(!record||record.key!==key)return fail('STAGED_PACKAGE_NOT_FOUND');
              if(current)meta.put({id:'previous',key:current.key});
              meta.put({id:'active',key});
              meta.put({id:'policy',highestGeneration:next.generation,
                revokedIds:policy.revokedIds||[]});
              meta.delete('staged');
            };
          };
        };
      };
      await end;
    },
    async revoke(packageIds){
      if(!Array.isArray(packageIds)||packageIds.some(x=>!ID.test(x)))
        throw Error('REVOCATION_LIST_INVALID');
      const ids=new Set(packageIds),db=await open();
      const tx=db.transaction([STORE_PACKAGES,STORE_METADATA],'readwrite');
      const end=done(tx),meta=tx.objectStore(STORE_METADATA);
      meta.get('policy').onsuccess=e=>{
        const p=e.target.result||{highestGeneration:0,revokedIds:[]};
        meta.put({id:'policy',highestGeneration:p.highestGeneration||0,
          revokedIds:[...new Set([...(p.revokedIds||[]),...packageIds])].slice(-2000)});
      };
      for(const slot of ['active','previous','staged']){
        meta.get(slot).onsuccess=e=>{
          const pointer=e.target.result;
          if(!pointer)return;
          tx.objectStore(STORE_PACKAGES).get(pointer.key).onsuccess=b=>{
            if(ids.has(b.target.result?.next?.packageId))meta.delete(slot);
          };
        };
      }
      tx.objectStore(STORE_PACKAGES).openCursor().onsuccess=e=>{
        const cursor=e.target.result;
        if(!cursor)return;
        if(ids.has(cursor.value?.next?.packageId))cursor.delete();
        cursor.continue();
      };
      await end;
    }
  });
}
