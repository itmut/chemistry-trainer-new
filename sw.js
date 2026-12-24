const prefix='polka:'+self.registration.scope+':',name=prefix+'qr-742593f2b31e'
const paths=['./','./index.html','./manifest.webmanifest','./pair-v2.js','./icon180.png','./icon192.png','./icon512.png'].map(p=>new URL(p,self.registration.scope).href)
self.addEventListener('install',e=>e.waitUntil((async()=>{const c=await caches.open(name);for(const u of paths.slice(1))await c.add(new Request(u,{cache:'reload'}));await self.skipWaiting()})()))
self.addEventListener('activate',e=>e.waitUntil((async()=>{for(const v of await caches.keys())if(v.startsWith(prefix)&&v!==name)await caches.delete(v);await self.clients.claim()})()))
self.addEventListener('fetch',e=>{const url=new URL(e.request.url);url.search='';const i=paths.indexOf(url.href);if(i<0||e.request.method!=='GET')return;e.respondWith((async()=>{const cache=await caches.open(name),hit=await cache.match(paths[i||1]);return hit||fetch(e.request)})())})
