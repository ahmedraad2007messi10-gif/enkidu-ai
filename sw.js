const CACHE='enkidu-v2';
const SHELL=['/','/style.css','/i18n.js','/theme.js','/app.js','/icon.svg','/manifest.json'];

self.addEventListener('install',e=>{
e.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting()));
});

self.addEventListener('activate',e=>{
e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()));
});

self.addEventListener('fetch',e=>{
const r=e.request;
if(r.method!=='GET')return;
const u=new URL(r.url);
if(u.origin!==location.origin||u.pathname.startsWith('/api/'))return;
e.respondWith(
fetch(r).then(res=>{
if(res.ok){const copy=res.clone();caches.open(CACHE).then(c=>c.put(r,copy));}
return res;
}).catch(()=>caches.match(r).then(m=>m||caches.match('/')))
);
});
