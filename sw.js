/* Ready & Set service worker — approved-design rebuild shell.
   Cache identity comes from the one release authority (ready-release-v01.js): 'ready-set:<release_id>'.
   A new worker installs and then WAITS. It activates only when the page posts APPLY_UPDATE, which
   ready-pwa-update-v01.js sends at a persisted idle safe point (never during a live session).
   Network-first for pages; cache-first for versioned (?v=) static assets. */
importScripts('./ready-release-v01.js');
const RELEASE=globalThis.ReadySetReleaseDescriptor;
const CACHE='ready-set:'+RELEASE.release_id;
const ASSET_TAG='20261107h'; // static asset cache-busting tag shared with index.html and art URLs
const CORE=[
  './', './index.html', './manifest.webmanifest', './assets/icon-192.png', './rs/home-hero.webp',
  './vendor/taky/release-contract.js', './vendor/taky/pwa-update-state.js',
  './ready-release-v01.js', './ready-pwa-update-v01.js',
  './rs/rs.css?v='+ASSET_TAG, './rs/crew.js?v='+ASSET_TAG, './rs/rs-taky-character-sync.js?v='+ASSET_TAG,
  './rs/rs-app.js?v='+ASSET_TAG, './rs/rs-taky-family.mjs?v='+ASSET_TAG, './rs/taky-family-signin.mjs?v='+ASSET_TAG
];
const OWNED_CACHE=key=>key.startsWith('ready-set:')||key.startsWith('ready-set-');

self.addEventListener('install',event=>{
  // No skipWaiting here: a waiting update must not take over a live child session.
  event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(CORE)));
});

self.addEventListener('message',event=>{
  // The page posts its loaded release_id (RELEASE.release_id from ready-release-v01.js); require a real id.
  if(event.data?.type==='APPLY_UPDATE'&&typeof event.data.release_id==='string'&&event.data.release_id){
    event.waitUntil(self.skipWaiting());
  }
});

self.addEventListener('activate',event=>{
  event.waitUntil(
    caches.keys()
      .then(keys=>Promise.all(keys.filter(key=>OWNED_CACHE(key)&&key!==CACHE).map(key=>caches.delete(key))))
      .then(()=>self.clients.claim())
  );
});

self.addEventListener('fetch',event=>{
  const request=event.request;
  if(request.method!=='GET') return;
  const url=new URL(request.url);
  if(url.origin!==location.origin) return;
  if(url.pathname.startsWith('/api/')) return;
  if(request.mode==='navigate'){
    event.respondWith(
      fetch(request)
        .then(response=>{ if(response.ok){ const copy=response.clone(); caches.open(CACHE).then(cache=>cache.put('./index.html',copy)); } return response; })
        .catch(()=>caches.match('./index.html'))
    );
    return;
  }
  event.respondWith(
    caches.match(request).then(hit=>hit||fetch(request).then(response=>{
      if(response.ok&&/\/(rs|assets|vendor)\//.test(url.pathname)){ const copy=response.clone(); caches.open(CACHE).then(cache=>cache.put(request,copy)); }
      return response;
    }))
  );
});
