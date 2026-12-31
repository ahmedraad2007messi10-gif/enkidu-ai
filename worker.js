const MODELS=['gemini-3.5-flash-lite','gemini-2.5-flash-lite','gemini-3.6-flash','gemini-3.8-flash'];
const BASE='https://generativelanguage.googleapis.com/v1beta/models/';

const DAILY_LIMIT=10;
const SESSION_DAYS=30;
const COOKIE='enkidu_session';
const PBKDF2_ITERATIONS=100000; // الحد الأقصى المسموح في Cloudflare Workers
const XP_PER_MESSAGE=10;
const AVATAR_SIZE=256;
const AVATAR_MAX=100*1024;
const FRIEND_REQUESTS_PER_DAY=20;
const MAX_FRIENDS=500;

function json(obj,status,headers){
return new Response(JSON.stringify(obj),{status,headers:{'content-type':'application/json','cache-control':'no-store',...headers}});
}

function fail(status,message,code,headers){
return json({error:{message,code}},status,headers);
}

/* ---------- قاعدة البيانات ----------
الأعمدة المستخدمة:
users: id (رقم تلقائي), username, pass_hash, salt, created_at (بالميلي ثانية)
usage: user_id, day, count  مع مفتاح فريد على (user_id, day)
profiles: التفاصيل في migrations/0001_profiles.sql */

const PROFILE_COLUMNS='public_id,display_name,bio,avatar IS NOT NULL AS has_avatar,avatar_version,level,xp,rank';

const db={
// يرجع null إذا كان الاسم محجوزاً
createUser:(env,username,hash,salt)=>env.DB.prepare('INSERT INTO users (username,pass_hash,salt,created_at) SELECT ?1,?2,?3,?4 WHERE NOT EXISTS (SELECT 1 FROM users WHERE username=?1) RETURNING id,username').bind(username,hash,salt,Date.now()).first(),
userByName:(env,username)=>env.DB.prepare('SELECT id,username,pass_hash,salt FROM users WHERE username=?1').bind(username).first(),
userById:(env,id)=>env.DB.prepare('SELECT id,username FROM users WHERE id=?1').bind(id).first(),
usedOn:async(env,id,day)=>{
const r=await env.DB.prepare('SELECT count FROM usage WHERE user_id=?1 AND day=?2').bind(id,day).first();
return r?r.count:0;
},
// يحجز رسالة بعملية واحدة، ويرجع null إذا خلص الحد اليومي
takeMessage:(env,id,day)=>env.DB.prepare('INSERT INTO usage (user_id,day,count) VALUES (?1,?2,1) ON CONFLICT (user_id,day) DO UPDATE SET count=count+1 WHERE count<?3 RETURNING count').bind(id,day,DAILY_LIMIT).first(),
returnMessage:(env,id,day)=>env.DB.prepare('UPDATE usage SET count=count-1 WHERE user_id=?1 AND day=?2 AND count>0').bind(id,day).run(),
// ينشئ البروفايل إذا ما كان موجوداً، ينفّذ التعديل (إن وجد)، ويرجع البروفايل
profile:async(env,id,change)=>{
const steps=[env.DB.prepare('INSERT INTO profiles (user_id) VALUES (?1) ON CONFLICT (user_id) DO NOTHING').bind(id)];
if(change)steps.push(change);
steps.push(env.DB.prepare('SELECT '+PROFILE_COLUMNS+' FROM profiles WHERE user_id=?1').bind(id));
return (await env.DB.batch(steps)).pop().results[0];
},
saveProfile:(env,id,name,bio)=>db.profile(env,id,env.DB.prepare('UPDATE profiles SET display_name=?2,bio=?3 WHERE user_id=?1').bind(id,name,bio)),
saveAvatar:(env,id,bytes)=>db.profile(env,id,env.DB.prepare('UPDATE profiles SET avatar=?2,avatar_version=avatar_version+1 WHERE user_id=?1').bind(id,bytes)),
addXp:(env,id)=>db.profile(env,id,env.DB.prepare('UPDATE profiles SET xp=xp+?2 WHERE user_id=?1').bind(id,XP_PER_MESSAGE)),
raiseLevel:(env,id,level)=>env.DB.prepare('UPDATE profiles SET level=?2 WHERE user_id=?1 AND level<?2').bind(id,level).run(),
publicProfile:(env,publicId)=>env.DB.prepare('SELECT '+PROFILE_COLUMNS+' FROM profiles WHERE public_id=?1').bind(publicId).first(),
avatar:(env,publicId)=>env.DB.prepare('SELECT avatar FROM profiles WHERE public_id=?1 AND avatar IS NOT NULL').bind(publicId).first()
};

// اليوم حسب توقيت بغداد (UTC+3)
function today(){
return new Date(Date.now()+3*3600*1000).toISOString().slice(0,10);
}

/* ---------- التشفير والجلسة ---------- */

const enc=new TextEncoder();

function b64(bytes){
return btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
}

function unb64(s){
return Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
}

async function hashPassword(password,salt){
const key=await crypto.subtle.importKey('raw',enc.encode(password),'PBKDF2',false,['deriveBits']);
return b64(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:unb64(salt),iterations:PBKDF2_ITERATIONS},key,256));
}

function sameText(a,b){
if(a.length!==b.length)return false;
let d=0;
for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);
return d===0;
}

function hmacKey(env){
return crypto.subtle.importKey('raw',enc.encode(env.SESSION_SECRET),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);
}

function cookie(value,maxAge){
return {'set-cookie':COOKIE+'='+value+'; Path=/api; HttpOnly; Secure; SameSite=Strict; Max-Age='+maxAge};
}

async function sessionCookie(env,userId){
const age=SESSION_DAYS*86400;
const payload=b64(enc.encode(JSON.stringify({id:userId,exp:Date.now()+age*1000})));
const sig=b64(await crypto.subtle.sign('HMAC',await hmacKey(env),enc.encode(payload)));
return cookie(payload+'.'+sig,age);
}

async function sessionUser(request,env){
const m=(request.headers.get('cookie')||'').match(new RegExp('(?:^|;\\s*)'+COOKIE+'=([\\w-]+)\\.([\\w-]+)'));
if(!m)return null;
let data;
try{
if(!await crypto.subtle.verify('HMAC',await hmacKey(env),unb64(m[2]),enc.encode(m[1])))return null;
data=JSON.parse(new TextDecoder().decode(unb64(m[1])));
}catch(e){return null;}
if(!(data.exp>Date.now()))return null;
return db.userById(env,data.id);
}

/* ---------- الحسابات ---------- */

async function readCredentials(request){
const text=await request.text();
if(text.length>2000)return null;
try{
const d=JSON.parse(text);
if(typeof d.username!=='string'||typeof d.password!=='string')return null;
return {username:d.username.normalize('NFKC').trim().toLowerCase(),password:d.password};
}catch(e){return null;}
}

async function account(env,user,headers){
const used=await db.usedOn(env,user.id,today());
let profile=null;
try{
profile=ownProfile(await db.profile(env,user.id));
}catch(e){console.error(e);} // خلل البروفايل ما يمنع الدخول
return json({username:user.username,remaining:Math.max(0,DAILY_LIMIT-used),limit:DAILY_LIMIT,profile},200,headers);
}

async function register(request,env){
const c=await readCredentials(request);
if(!c)return fail(400,'البيانات غير صحيحة');
if(!/^[\p{L}\p{N}_.-]{3,20}$/u.test(c.username))return fail(400,'اسم المستخدم لازم يكون من 3 إلى 20 حرفاً أو رقماً، بدون فراغات');
if(c.password.length<8||c.password.length>128)return fail(400,'كلمة السر لازم تكون 8 أحرف على الأقل (وبحد أقصى 128)');
const salt=b64(crypto.getRandomValues(new Uint8Array(16)));
const user=await db.createUser(env,c.username,await hashPassword(c.password,salt),salt);
if(!user)return fail(409,'اسم المستخدم محجوز، اختر اسماً آخر');
return account(env,user,await sessionCookie(env,user.id));
}

async function login(request,env){
const c=await readCredentials(request);
if(!c)return fail(400,'البيانات غير صحيحة');
const user=c.password.length<=128?await db.userByName(env,c.username):null;
if(!user||!sameText(await hashPassword(c.password,user.salt),user.pass_hash))return fail(401,'اسم المستخدم أو كلمة السر غلط');
return account(env,user,await sessionCookie(env,user.id));
}

/* ---------- البروفايل ---------- */

// مجموع XP المطلوب للوصول إلى مستوى: 2←100، 3←300، 4←600، 5←1000 ...
function xpForLevel(level){return 50*level*(level-1);}

function levelFor(xp){return Math.floor((1+Math.sqrt(1+xp/12.5))/2);}

// ما يراه أي شخص عنده الرابط. لا تضف هنا اسم المستخدم (يُستخدم للدخول) ولا رقمه
function publicView(p){
return {
display_name:p.display_name,
bio:p.bio,
avatar:p.has_avatar?'/api/avatar?id='+p.public_id+'&v='+p.avatar_version:null,
level:levelFor(p.xp),
rank:p.rank
};
}

function ownProfile(p){
const view=publicView(p);
const start=xpForLevel(view.level);
return {...view,public_id:p.public_id,xp:p.xp,level_xp:p.xp-start,level_need:xpForLevel(view.level+1)-start};
}

// يرجع المستوى الجديد، أو null إذا فشل (ما نوقف رد المساعد بسببه)
async function awardXp(env,userId){
try{
const p=await db.addXp(env,userId);
const level=levelFor(p.xp);
if(level>p.level)await db.raiseLevel(env,userId,level);
return level;
}catch(e){
console.error(e);
return null;
}
}

// يحذف رموز التحكم والرموز المخفية التي تقلب اتجاه النص
function cleanText(s){
return s.normalize('NFC').replace(/\r\n?/g,'\n').replace(/[^\P{Cc}\n]|[\u061C\u200B\u200E\u200F\u2028-\u202E\u2060-\u2069\uFEFF]/gu,'');
}

async function getProfile(request,env){
const user=await sessionUser(request,env);
if(!user)return fail(401,'سجّل دخولك أولاً');
return json(ownProfile(await db.profile(env,user.id)),200);
}

async function updateProfile(request,env){
const user=await sessionUser(request,env);
if(!user)return fail(401,'سجّل دخولك أولاً');
const text=await request.text();
let d=null;
try{if(text.length<=5000)d=JSON.parse(text);}catch(e){}
if(!d||typeof d.display_name!=='string'||typeof d.bio!=='string')return fail(400,'البيانات غير صحيحة');
const name=cleanText(d.display_name).replace(/\s+/g,' ').trim();
const bio=cleanText(d.bio).replace(/\n{3,}/g,'\n\n').trim();
const nameLength=[...name].length;
if(nameLength<2||nameLength>30||!/[\p{L}\p{N}]/u.test(name))return fail(400,'اسم العرض لازم يكون من 2 إلى 30 حرفاً');
if([...bio].length>160)return fail(400,'النبذة لازم ما تتجاوز 160 حرفاً');
return json(ownProfile(await db.saveProfile(env,user.id,name,bio)),200);
}

// يقرأ أبعاد JPEG من محتوى الملف نفسه، ويرجع null إذا الملف مو JPEG
function jpegSize(b){
if(b.length<4||b[0]!==0xFF||b[1]!==0xD8||b[b.length-2]!==0xFF||b[b.length-1]!==0xD9)return null;
let i=2;
while(i+8<b.length&&b[i]===0xFF){
const marker=b[i+1];
if(marker>=0xC0&&marker<=0xCF&&![0xC4,0xC8,0xCC].includes(marker))return {height:b[i+5]*256+b[i+6],width:b[i+7]*256+b[i+8]};
if(marker===0xDA)return null;
i+=2+b[i+2]*256+b[i+3];
}
return null;
}

async function uploadAvatar(request,env){
const user=await sessionUser(request,env);
if(!user)return fail(401,'سجّل دخولك أولاً');
if(request.headers.get('content-type')!=='image/jpeg')return fail(415,'الصورة لازم تكون JPEG');
if(Number(request.headers.get('content-length'))>AVATAR_MAX)return fail(413,'حجم الصورة أكبر من 100KB');
const bytes=new Uint8Array(await request.arrayBuffer());
if(bytes.length>AVATAR_MAX)return fail(413,'حجم الصورة أكبر من 100KB');
const size=jpegSize(bytes);
if(!size)return fail(415,'الملف مو صورة JPEG صحيحة');
if(size.width!==AVATAR_SIZE||size.height!==AVATAR_SIZE)return fail(400,'أبعاد الصورة لازم تكون 256×256');
return json(ownProfile(await db.saveAvatar(env,user.id,bytes)),200);
}

async function deleteAvatar(request,env){
const user=await sessionUser(request,env);
if(!user)return fail(401,'سجّل دخولك أولاً');
return json(ownProfile(await db.saveAvatar(env,user.id,null)),200);
}

function publicIdFrom(request){
const id=new URL(request.url).searchParams.get('id')||'';
return /^[0-9a-f]{16}$/.test(id)?id:null;
}

async function getPublicProfile(request,env){
const id=publicIdFrom(request);
const p=id&&await db.publicProfile(env,id);
return p?json(publicView(p),200):fail(404,'هذا الملف غير موجود');
}

async function getAvatar(request,env){
const id=publicIdFrom(request);
const row=id&&await db.avatar(env,id);
if(!row)return fail(404,'لا توجد صورة');
return new Response(new Uint8Array(row.avatar),{headers:{
'content-type':'image/jpeg',
'x-content-type-options':'nosniff',
'content-security-policy':"default-src 'none'",
'cache-control':'private, max-age=86400'
}});
}

/* ---------- الأصدقاء ----------
جدول friendships: التفاصيل في migrations/0002_friendships.sql
عداد الطلبات اليومي محفوظ في usage بمفتاح day='friends:التاريخ'، منفصل عن عداد الرسائل،
حتى ما يرجع الرصيد إذا أُلغي الطلب أو رُفض */

const PAIR='min(requester_id,addressee_id)=min(?1,?2) AND max(requester_id,addressee_id)=max(?1,?2)';

function friendCount(param){
return "(SELECT COUNT(*) FROM friendships WHERE status='accepted' AND (requester_id="+param+' OR addressee_id='+param+'))';
}

// توحيد الحروف المتشابهة حتى البحث عن "احمد" يلقى "أحمد"
function foldSql(value){
return [['أ','ا'],['إ','ا'],['آ','ا'],['ة','ه'],['ى','ي']].reduce((sql,[from,to])=>"replace("+sql+",'"+from+"','"+to+"')",'lower('+value+')');
}

// في كل العمليات: ?1 = صاحب الطلب الحالي، ?2 = الطرف الآخر
const friendsDb={
userId:async(env,publicId)=>{
const r=await env.DB.prepare('SELECT user_id FROM profiles WHERE public_id=?1').bind(publicId).first();
return r?r.user_id:null;
},
// ينفّذ التعديلات (إن وجدت) ويرجع العلاقة بعدها، كلها بعملية واحدة
relation:async(env,me,other,changes=[])=>{
const row=(await env.DB.batch([
...changes,
env.DB.prepare('SELECT (SELECT status FROM friendships WHERE '+PAIR+') AS status,(SELECT requester_id FROM friendships WHERE '+PAIR+') AS requester_id,'+friendCount('?1')+' AS my_friends').bind(me,other)
])).pop().results[0];
let state='none';
if(me===other)state='self';
else if(row.status==='accepted')state='friends';
else if(row.status)state=row.requester_id===me?'outgoing':'incoming';
return {state,full:row.my_friends>=MAX_FRIENDS};
},
// كل الشروط داخل الإضافة نفسها حتى ما تتجاوزها الطلبات المتزامنة
add:(env,me,other)=>{
const id=crypto.randomUUID();
const day='friends:'+today();
return friendsDb.relation(env,me,other,[
env.DB.prepare('INSERT INTO profiles (user_id) VALUES (?1) ON CONFLICT (user_id) DO NOTHING').bind(me),
env.DB.prepare("INSERT INTO friendships (id,requester_id,addressee_id,status,created_at) SELECT ?3,?1,?2,'pending',?4 WHERE ?1<>?2 AND NOT EXISTS (SELECT 1 FROM friendships WHERE "+PAIR+') AND '+friendCount('?1')+'<?5 AND COALESCE((SELECT count FROM usage WHERE user_id=?1 AND day=?6),0)<?7').bind(me,other,id,Date.now(),MAX_FRIENDS,day,FRIEND_REQUESTS_PER_DAY),
env.DB.prepare('INSERT INTO usage (user_id,day,count) SELECT ?1,?2,1 WHERE EXISTS (SELECT 1 FROM friendships WHERE id=?3) ON CONFLICT (user_id,day) DO UPDATE SET count=count+1').bind(me,day,id)
]);
},
accept:(env,me,other)=>friendsDb.relation(env,me,other,[
env.DB.prepare("UPDATE friendships SET status='accepted' WHERE requester_id=?2 AND addressee_id=?1 AND status='pending' AND "+friendCount('?1')+'<?3 AND '+friendCount('?2')+'<?3').bind(me,other,MAX_FRIENDS)
]),
reject:(env,me,other)=>friendsDb.relation(env,me,other,[
env.DB.prepare("DELETE FROM friendships WHERE requester_id=?2 AND addressee_id=?1 AND status='pending'").bind(me,other)
]),
cancel:(env,me,other)=>friendsDb.relation(env,me,other,[
env.DB.prepare("DELETE FROM friendships WHERE requester_id=?1 AND addressee_id=?2 AND status='pending'").bind(me,other)
]),
remove:(env,me,other)=>friendsDb.relation(env,me,other,[
env.DB.prepare('DELETE FROM friendships WHERE '+PAIR+" AND status='accepted'").bind(me,other)
]),
lists:async(env,me)=>{
const list=(join,where,order)=>env.DB.prepare('SELECT '+PROFILE_COLUMNS+' FROM friendships f JOIN profiles p ON p.user_id='+join+' WHERE '+where+' ORDER BY '+order+' LIMIT 500').bind(me);
const r=await env.DB.batch([
list('CASE WHEN f.requester_id=?1 THEN f.addressee_id ELSE f.requester_id END',"f.status='accepted' AND (f.requester_id=?1 OR f.addressee_id=?1)",'p.display_name IS NULL,p.display_name'),
list('f.requester_id',"f.status='pending' AND f.addressee_id=?1",'f.created_at DESC'),
list('f.addressee_id',"f.status='pending' AND f.requester_id=?1",'f.created_at DESC')
]);
return r.map(x=>x.results);
},
search:async(env,me,text)=>(await env.DB.prepare('SELECT '+PROFILE_COLUMNS+' FROM profiles WHERE user_id<>?1 AND (public_id=lower(?2) OR instr('+foldSql('display_name')+','+foldSql('?2')+')>0) ORDER BY public_id=lower(?2) DESC,length(display_name),display_name LIMIT 20').bind(me,text).all()).results
};

// نفس معلومات الصفحة العامة مع المعرّف العام، بدون اسم المستخدم ولا رقمه
function personView(p){
return {...publicView(p),public_id:p.public_id};
}

async function getFriends(request,env){
const user=await sessionUser(request,env);
if(!user)return fail(401,'سجّل دخولك أولاً');
const [friends,incoming,outgoing]=await friendsDb.lists(env,user.id);
return json({friends:friends.map(personView),incoming:incoming.map(personView),outgoing:outgoing.map(personView)},200);
}

async function friendStatus(request,env){
const user=await sessionUser(request,env);
if(!user)return fail(401,'سجّل دخولك أولاً');
const id=publicIdFrom(request);
const other=id&&await friendsDb.userId(env,id);
if(!other)return fail(404,'هذا المستخدم غير موجود');
return json({state:(await friendsDb.relation(env,user.id,other)).state},200);
}

async function searchUsers(request,env){
const user=await sessionUser(request,env);
if(!user)return fail(401,'سجّل دخولك أولاً');
const q=cleanText(new URL(request.url).searchParams.get('q')||'').replace(/\s+/g,' ').trim();
const length=[...q].length;
if(length<2||length>30)return fail(400,'اكتب من 2 إلى 30 حرفاً للبحث');
return json({users:(await friendsDb.search(env,user.id,q)).map(personView)},200);
}

// الحالة المتوقعة بعد نجاح كل عملية
const FRIEND_ACTIONS={add:'outgoing',accept:'friends',reject:'none',cancel:'none',remove:'none'};

async function changeFriend(request,env){
const user=await sessionUser(request,env);
if(!user)return fail(401,'سجّل دخولك أولاً');
const text=await request.text();
let d=null;
try{if(text.length<=500)d=JSON.parse(text);}catch(e){}
if(!d||typeof d.id!=='string'||!/^[0-9a-f]{16}$/.test(d.id)||typeof d.action!=='string'||!Object.hasOwn(FRIEND_ACTIONS,d.action))return fail(400,'البيانات غير صحيحة');
const other=await friendsDb.userId(env,d.id);
if(!other)return fail(404,'هذا المستخدم غير موجود');
if(other===user.id)return fail(400,'ما تقدر تضيف نفسك');

const {state,full}=await friendsDb[d.action](env,user.id,other);
if(state===FRIEND_ACTIONS[d.action])return json({state},200);
if(d.action==='add'&&state==='none'){
if(full)return fail(409,'وصلت الحد الأقصى للأصدقاء ('+MAX_FRIENDS+')','FRIENDS_FULL');
return fail(429,'وصلت حد طلبات الصداقة لليوم ('+FRIEND_REQUESTS_PER_DAY+' طلب). ارجع باچر وحاول مرة ثانية.','FRIEND_REQUEST_LIMIT');
}
if(d.action==='add'&&state==='incoming')return fail(409,'هذا المستخدم أرسل لك طلب صداقة، تقدر تقبله');
if(d.action==='accept'&&state==='incoming')return fail(409,full?'وصلت الحد الأقصى للأصدقاء ('+MAX_FRIENDS+')':'هذا المستخدم وصل الحد الأقصى للأصدقاء','FRIENDS_FULL');
return fail(409,'تغيّرت حالة الصداقة، راجع الحالة الجديدة');
}

/* ---------- المحادثة ---------- */

async function chat(request,env){
if(!env.GEMINI_API_KEY)return fail(500,'Server not configured');
const user=await sessionUser(request,env);
if(!user)return fail(401,'سجّل دخولك أولاً');
const body=await request.text();
if(body.length>200000)return fail(413,'Request too large');

const day=today();
const usage=await db.takeMessage(env,user.id,day);
if(!usage)return fail(429,'خلصت رسائلك المجانية لليوم ('+DAILY_LIMIT+' رسائل). ارجع باچر وتتجدد.','DAILY_LIMIT',{'x-remaining':'0'});

let res;
try{
res=await askGemini(env,body);
}catch(e){
console.error(e);
res=fail(502,'ما كدرت أتصل بالذكاء الاصطناعي، حاول مرة ثانية');
}
// الرسالة الفاشلة ما تنحسب على المستخدم
if(!res.ok)await db.returnMessage(env,user.id,day);
else{
res.headers.set('x-remaining',String(Math.max(0,DAILY_LIMIT-usage.count)));
const level=await awardXp(env,user.id);
if(level)res.headers.set('x-level',String(level));
}
return res;
}

async function askGemini(env,body){
let last;
for(const m of MODELS){
const r=await fetch(BASE+m+':streamGenerateContent?alt=sse',{
method:'POST',
headers:{'content-type':'application/json','x-goog-api-key':env.GEMINI_API_KEY},
body
});
if(r.status===404||r.status===429){last=r;continue;}
return new Response(r.body,{status:r.status,headers:{'content-type':r.headers.get('content-type')||'application/json','cache-control':'no-store'}});
}
return new Response(last.body,{status:last.status,headers:{'content-type':'application/json'}});
}

async function me(request,env){
const user=await sessionUser(request,env);
return user?account(env,user):fail(401,'سجّل دخولك أولاً');
}

const ROUTES={
'/api/me':{GET:me},
'/api/register':{POST:register},
'/api/login':{POST:login},
'/api/logout':{POST:()=>json({ok:true},200,cookie('',0))},
'/api/chat':{POST:chat},
'/api/profile':{GET:getProfile,POST:updateProfile},
'/api/profile/avatar':{POST:uploadAvatar,DELETE:deleteAvatar},
'/api/public-profile':{GET:getPublicProfile},
'/api/avatar':{GET:getAvatar},
'/api/friends':{GET:getFriends,POST:changeFriend},
'/api/friends/status':{GET:friendStatus},
'/api/users/search':{GET:searchUsers}
};

export default {
async fetch(request,env){
const url=new URL(request.url);
if(!Object.hasOwn(ROUTES,url.pathname))return env.ASSETS.fetch(request);
const route=ROUTES[url.pathname];
if(!Object.hasOwn(route,request.method))return fail(405,'Method not allowed');
if(request.method!=='GET'&&request.headers.get('origin')!==url.origin)return fail(403,'Forbidden');
const missing=['DB','SESSION_SECRET'].filter(name=>!env[name]);
if(missing.length)return fail(500,'إعداد الخادم غير مكتمل. الناقص: '+missing.join(' و '));
try{
return await route[request.method](request,env);
}catch(e){
console.error(e);
return fail(500,'صار خطأ في الخادم، حاول مرة ثانية');
}
}
};
