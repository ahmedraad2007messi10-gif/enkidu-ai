const MODELS=['gemini-3.5-flash-lite','gemini-2.5-flash-lite','gemini-3.6-flash','gemini-3.8-flash'];
const BASE='https://generativelanguage.googleapis.com/v1beta/models/';

const DAILY_LIMIT=10;
const SESSION_DAYS=30;
const COOKIE='enkidu_session';
const HOUR=3600*1000;
const SIGNUPS_PER_IP=1; // كل ساعة
const SIGNUPS_PER_DAY=50; // لكل الموقع
const LOGIN_FAILS=5;
const LOGIN_BLOCK=15*60*1000;
const PBKDF2_ITERATIONS=100000; // الحد الأقصى المسموح في Cloudflare Workers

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
rate_limits: bucket, count, expires_at (بالميلي ثانية). أمر إنشائه:
CREATE TABLE IF NOT EXISTS rate_limits (bucket TEXT PRIMARY KEY, count INTEGER NOT NULL, expires_at INTEGER NOT NULL); */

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
// يحذف العدادات المنتهية ثم يحجز محاولة بعملية واحدة، ويرجع false إذا وصل العداد للحد
takeLimit:async(env,bucket,limit,duration)=>{
const now=Date.now();
const r=await env.DB.batch([
env.DB.prepare('DELETE FROM rate_limits WHERE expires_at<=?1').bind(now),
env.DB.prepare('INSERT INTO rate_limits (bucket,count,expires_at) VALUES (?1,1,?2) ON CONFLICT (bucket) DO UPDATE SET count=count+1,expires_at=excluded.expires_at WHERE count<?3 RETURNING count').bind(bucket,now+duration,limit)
]);
return r[1].results.length>0;
},
returnLimit:(env,bucket)=>env.DB.prepare('UPDATE rate_limits SET count=count-1 WHERE bucket=?1 AND count>0').bind(bucket).run(),
clearLimit:(env,bucket)=>env.DB.prepare('DELETE FROM rate_limits WHERE bucket=?1').bind(bucket).run(),
limitEnds:async(env,bucket)=>{
const r=await env.DB.prepare('SELECT expires_at FROM rate_limits WHERE bucket=?1').bind(bucket).first();
return r?r.expires_at:0;
}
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

/* ---------- حدود الحماية ---------- */

// عنوان الزائر من Cloudflare. في IPv6 نستخدم أول 64 بت لأن المشترك الواحد يملكها كلها
function clientIp(request){
const ip=request.headers.get('cf-connecting-ip')||'unknown';
if(!ip.includes(':'))return ip;
const [head,tail]=ip.toLowerCase().split('::');
const groups=head?head.split(':'):[];
if(tail!==undefined){
const end=tail?tail.split(':'):[];
while(groups.length+end.length<8)groups.push('0');
groups.push(...end);
}
return groups.slice(0,4).map(g=>g.replace(/^0+(?=.)/,'')).join(':')+'::/64';
}

function minutesText(n){
if(n===1)return 'دقيقة واحدة';
if(n===2)return 'دقيقتين';
return n+(n<=10?' دقائق':' دقيقة');
}

async function blocked(env,bucket,message,code){
const seconds=Math.max(1,Math.ceil((await db.limitEnds(env,bucket)-Date.now())/1000));
return fail(429,message+minutesText(Math.ceil(seconds/60))+'.',code,{'retry-after':String(seconds)});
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
return json({username:user.username,remaining:Math.max(0,DAILY_LIMIT-used),limit:DAILY_LIMIT},200,headers);
}

async function register(request,env){
const c=await readCredentials(request);
if(!c)return fail(400,'البيانات غير صحيحة');
if(!/^[a-z0-9_]{3,20}$/.test(c.username))return fail(400,'اسم المستخدم لازم يكون من 3 إلى 20 حرف: حروف إنجليزية وأرقام و _ فقط');
if(c.password.length<8||c.password.length>128)return fail(400,'كلمة السر لازم تكون 8 أحرف على الأقل (وبحد أقصى 128)');
const salt=b64(crypto.getRandomValues(new Uint8Array(16)));
const hash=await hashPassword(c.password,salt);

const ipBucket='signup:ip:'+clientIp(request);
const dayBucket='signup:day:'+today();
if(!await db.takeLimit(env,ipBucket,SIGNUPS_PER_IP,HOUR))return blocked(env,ipBucket,'تم إنشاء حساب جديد من شبكتك قبل قليل. حاول مرة ثانية بعد ','SIGNUP_LIMIT');
if(!await db.takeLimit(env,dayBucket,SIGNUPS_PER_DAY,24*HOUR)){
await db.returnLimit(env,ipBucket);
return fail(429,'وصلنا الحد الأقصى للحسابات الجديدة اليوم. ارجع باچر وحاول مرة ثانية.','SIGNUP_LIMIT');
}
let user=null;
try{
user=await db.createUser(env,c.username,hash,salt);
}finally{
// المحاولة اللي ما أنشأت حساباً ما تنحسب
if(!user){
await db.returnLimit(env,ipBucket);
await db.returnLimit(env,dayBucket);
}
}
if(!user)return fail(409,'اسم المستخدم محجوز، اختر اسماً آخر');
return account(env,user,await sessionCookie(env,user.id));
}

async function login(request,env){
const c=await readCredentials(request);
if(!c)return fail(400,'البيانات غير صحيحة');

// نحجز المحاولة قبل فحص كلمة السر حتى ما تتجاوز الطلبات المتزامنة الحد
const message='محاولات دخول غلط كثيرة. لحماية الحسابات توقف الدخول مؤقتاً، حاول مرة ثانية بعد ';
const ipBucket='login:ip:'+clientIp(request);
const userBucket='login:user:'+c.username.slice(0,40);
if(!await db.takeLimit(env,ipBucket,LOGIN_FAILS,LOGIN_BLOCK))return blocked(env,ipBucket,message,'LOGIN_BLOCKED');
if(!await db.takeLimit(env,userBucket,LOGIN_FAILS,LOGIN_BLOCK)){
await db.returnLimit(env,ipBucket);
return blocked(env,userBucket,message,'LOGIN_BLOCKED');
}

const user=c.password.length<=128?await db.userByName(env,c.username):null;
if(!user||!sameText(await hashPassword(c.password,user.salt),user.pass_hash))return fail(401,'اسم المستخدم أو كلمة السر غلط');
// الدخول الصحيح يصفّر عداد الاسم، أما عداد الـ IP فنرجّع له هذه المحاولة فقط
// حتى ما يقدر أحد يصفّره بالدخول لحسابه الخاص بين محاولات التخمين
await db.clearLimit(env,userBucket);
await db.returnLimit(env,ipBucket);
return account(env,user,await sessionCookie(env,user.id));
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
else res.headers.set('x-remaining',String(Math.max(0,DAILY_LIMIT-usage.count)));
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

const POST={
'/api/register':register,
'/api/login':login,
'/api/logout':()=>json({ok:true},200,cookie('',0)),
'/api/chat':chat
};

export default {
async fetch(request,env){
const url=new URL(request.url);
const isMe=url.pathname==='/api/me';
if(!isMe&&!Object.hasOwn(POST,url.pathname))return env.ASSETS.fetch(request);
if(request.method!==(isMe?'GET':'POST'))return fail(405,'Method not allowed');
if(!isMe&&request.headers.get('origin')!==url.origin)return fail(403,'Forbidden');
const missing=['DB','SESSION_SECRET'].filter(name=>!env[name]);
if(missing.length)return fail(500,'إعداد الخادم غير مكتمل. الناقص: '+missing.join(' و '));
try{
if(!isMe)return await POST[url.pathname](request,env);
const user=await sessionUser(request,env);
return user?await account(env,user):fail(401,'سجّل دخولك أولاً');
}catch(e){
console.error(e);
return fail(500,'صار خطأ في الخادم، حاول مرة ثانية');
}
}
};
