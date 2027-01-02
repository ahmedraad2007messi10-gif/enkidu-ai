// النصوص نفسها المستخدمة في الصفحة
importScripts('/i18n.js');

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

/* إشعارات الهاتف: السيرفر يرسل النوع والبيانات، والنص هنا بلغة الجهاز */

const NOTES={
message:d=>({body:d.text,url:'#chat/'+d.who,tag:'chat-'+d.who}),
comment:d=>({body:t('notices.comment',{title:d.title})+'\n'+d.text,url:'#post/'+d.target,tag:'post-'+d.target}),
request:d=>({body:t('notices.request'),url:'#friends',tag:'request-'+d.who}),
invite:d=>({body:t('notices.invite',{title:d.title}),url:'#servers',tag:'invite-'+d.who}),
hello:()=>({title:'Enkidu AI',body:t('push.hello'),url:'#notices',tag:'hello'})
};

async function showNote(d){
i18n.set(d.lang);
const make=Object.hasOwn(NOTES,d.kind)?NOTES[d.kind]:()=>({body:t('notices.new'),url:'#notices',tag:'new'});
const n=make(d);
const pages=await self.clients.matchAll({type:'window',includeUncontrolled:true});
pages.forEach(p=>p.postMessage({kind:'news'}));
// الصفحة أمام المستخدم تكفي. أجهزة آبل توقف الإشعارات إذا لم نعرض كل واحد منها
if(d.kind!=='hello'&&pages.some(p=>p.visibilityState==='visible')){
const device=await self.registration.pushManager.getSubscription();
if(!device||!new URL(device.endpoint).hostname.endsWith('.apple.com'))return;
}
await self.registration.showNotification(n.title||d.name||t('common.noName'),{
body:n.body,tag:n.tag,renotify:true,icon:d.kind!=='hello'&&d.icon||'/icon-192.png',
lang:i18n.lang,dir:i18n.rtl?'rtl':'ltr',data:{url:n.url}
});
}

self.addEventListener('push',e=>{
let d={};
try{d=e.data.json();}catch(err){}
e.waitUntil(showNote(d));
});

self.addEventListener('notificationclick',e=>{
e.notification.close();
const url=e.notification.data.url;
e.waitUntil((async()=>{
const page=(await self.clients.matchAll({type:'window',includeUncontrolled:true}))[0];
if(!page)return self.clients.openWindow('/'+url);
page.postMessage({kind:'open',url});
return page.focus();
})());
});
