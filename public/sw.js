const CACHE='mohamed-elsayed-v10';
self.addEventListener('install',e=>{self.skipWaiting();});
self.addEventListener('activate',e=>{e.waitUntil((async()=>{
  for(const k of await caches.keys())if(k!==CACHE)await caches.delete(k);
  await self.clients.claim();})());});
self.addEventListener('fetch',e=>{
  if(e.request.method!=='GET')return;
  e.respondWith(fetch(e.request).then(r=>{
    if(r.ok&&new URL(e.request.url).pathname==='/'){const c=r.clone();
      caches.open(CACHE).then(cache=>cache.put('/',c));}
    return r;
  }).catch(()=>caches.match('/')));
});
