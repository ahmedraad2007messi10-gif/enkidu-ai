const MODELS=['gemini-3.5-flash-lite','gemini-2.5-flash-lite','gemini-3.6-flash','gemini-3.8-flash'];
const BASE='https://generativelanguage.googleapis.com/v1beta/models/';

const FREE_DAILY_LIMIT=50; // عدد الرسائل اليومية للحساب المجاني
const SESSION_DAYS=30;
const COOKIE='enkidu_session';
const PBKDF2_ITERATIONS=100000; // الحد الأقصى المسموح في Cloudflare Workers
const XP_PER_MESSAGE=10;
const AVATAR_SIZE=256;
const AVATAR_MAX=100*1024;
const COVER_WIDTH=960;
const COVER_HEIGHT=400;
const COVER_MAX=200*1024;
const FRIEND_REQUESTS_PER_DAY=20;
const MAX_FRIENDS=500;
const MESSAGES_PER_DAY=500;
const MESSAGE_MAX=1000;
const MESSAGES_PAGE=50;
const WORKS_KEPT=50;
const WORKS_PER_DAY=200; // حماية من إغراق القاعدة، أعلى بكثير من حد رسائل المحادثة
const STORIES_PER_DAY=10;
const STORY_LIFE=24*3600*1000;
const STORY_DRAFT_LIFE=15*60*1000; // مهلة إكمال رفع الصورة أو الفيديو
const PART_MAX=1000000; // حروف base64 بالقطعة الواحدة، لأن صف D1 لا يتجاوز 2MB
const MEDIA_PARTS={'image/jpeg':1,'video/mp4':9,'video/webm':9}; // أقصى عدد قطع لكل نوع
const MEDIA_TOTAL=200; // مجموع قطع كل القصص الحية (200MB)، حتى لا تمتلئ قاعدة التطبيق
const POSTS_PER_DAY=10;
const POST_MAX=200*1024;
const PAGE_SIZE=20;
const COMMENTS_SHOWN=100;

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
profiles: التفاصيل في migrations/0001_profiles.sql
posts, likes, comments, reports: التفاصيل في migrations/0002_posts.sql
covers: التفاصيل في migrations/0003_covers.sql */

const PROFILE_COLUMNS='public_id,display_name,bio,avatar IS NOT NULL AS has_avatar,avatar_version,level,xp,rank';

// من يحق له رؤية المنشور p؟ ?1 هو رقم المشاهد (أو null للزائر). كل استعلامات المنشورات تمر من هنا.
// علامة + تمنع SQLite من استخدام فهرس لهذه الشروط، حتى تمشي التغذية على فهرس الوقت posts_recent وتقرأ صفحة واحدة فقط
function visible(p){
return `(+${p}.visibility='public' OR +${p}.user_id=?1 OR (+${p}.visibility='friends' AND EXISTS(SELECT 1 FROM friendships f WHERE f.status='accepted'
AND ((f.requester_id=?1 AND f.addressee_id=${p}.user_id) OR (f.requester_id=${p}.user_id AND f.addressee_id=?1)))))`;
}
const VISIBLE=visible('p');
const POST_COLUMNS=`p.id,p.type,p.title,p.description,p.visibility,p.created_at,p.user_id=?1 AS mine,
a.public_id,a.display_name,a.avatar IS NOT NULL AS has_avatar,a.avatar_version,a.xp,
(SELECT COUNT(*) FROM likes WHERE post_id=p.id) AS likes,
(SELECT COUNT(*) FROM comments WHERE post_id=p.id) AS comments,
EXISTS(SELECT 1 FROM likes WHERE post_id=p.id AND user_id=?1) AS liked`;
const POST_TABLES=' FROM posts p LEFT JOIN profiles a ON a.user_id=p.user_id ';

// كل منشور عُدّل من منشور آخر ينتمي لنفس السلالة. هذا يصعد من p إلى أصلها عبر ما يحق للمشاهد رؤيته
const ROOT=`,(WITH RECURSIVE up(id,parent,n) AS (SELECT p.id,p.remix_of,0 UNION ALL
SELECT q.id,q.remix_of,up.n+1 FROM up JOIN posts q ON q.id=up.parent WHERE ${visible('q')} AND up.n<50)
SELECT id FROM up ORDER BY n DESC LIMIT 1) AS root,
EXISTS(SELECT 1 FROM posts q WHERE q.remix_of=p.id AND ${visible('q')}) AS grown`;
const FAMILY_MAX=40;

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
takeMessage:(env,id,day,limit=FREE_DAILY_LIMIT)=>env.DB.prepare('INSERT INTO usage (user_id,day,count) VALUES (?1,?2,1) ON CONFLICT (user_id,day) DO UPDATE SET count=count+1 WHERE count<?3 RETURNING count').bind(id,day,limit).first(),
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
avatar:(env,publicId)=>env.DB.prepare('SELECT avatar FROM profiles WHERE public_id=?1 AND avatar IS NOT NULL').bind(publicId).first(),
cover:(env,publicId)=>env.DB.prepare('SELECT c.image FROM covers c JOIN profiles p ON p.user_id=c.user_id WHERE p.public_id=?1').bind(publicId).first(),
coverTime:(env,publicId)=>env.DB.prepare('SELECT c.updated_at FROM covers c JOIN profiles p ON p.user_id=c.user_id WHERE p.public_id=?1').bind(publicId).first(),
saveCover:(env,id,bytes)=>env.DB.prepare('INSERT INTO covers (user_id,image,updated_at) VALUES (?1,?2,?3) ON CONFLICT (user_id) DO UPDATE SET image=excluded.image,updated_at=excluded.updated_at').bind(id,bytes,Date.now()).run(),
deleteCover:(env,id)=>env.DB.prepare('DELETE FROM covers WHERE user_id=?1').bind(id).run(),
// التغذية (العام ومنشورات الأصدقاء)، أو أعمال مستخدم واحد إذا انطلب author
posts:async(env,viewer,author,before)=>(await env.DB.prepare('SELECT '+POST_COLUMNS+(author?'':ROOT)+POST_TABLES+'WHERE '+
(author?VISIBLE+' AND p.user_id=(SELECT user_id FROM profiles WHERE public_id=?5)':"p.visibility<>'private' AND "+VISIBLE+' AND ?5 IS NULL')+
' AND (p.created_at,p.id)<(?2,?3) ORDER BY p.created_at DESC,p.id DESC LIMIT ?4').bind(viewer,before.time,before.id,PAGE_SIZE+1,author).all()).results,
post:(env,viewer,id)=>env.DB.prepare('SELECT '+POST_COLUMNS+',p.content,r.id AS remix_id,r.title AS remix_title'+POST_TABLES+
"LEFT JOIN posts r ON r.id=p.remix_of AND "+visible('r')+' WHERE p.id=?2 AND '+VISIBLE).bind(viewer,id).first(),
// سلالة المنشور: يصعد إلى الأصل ثم ينزل لكل ما تفرّع منه، والمخفي عن المشاهد لا يظهر ولا يُعبر منه
family:async(env,viewer,id)=>(await env.DB.prepare(`WITH RECURSIVE up(id,parent,n) AS (
SELECT p.id,p.remix_of,0 FROM posts p WHERE p.id=?2 AND ${VISIBLE} UNION ALL
SELECT p.id,p.remix_of,up.n+1 FROM up JOIN posts p ON p.id=up.parent WHERE ${VISIBLE} AND up.n<50),
tree(id,root,n) AS (SELECT * FROM (SELECT id,id,0 FROM up ORDER BY n DESC LIMIT 1) UNION ALL
SELECT p.id,tree.root,tree.n+1 FROM tree JOIN posts p ON p.remix_of=tree.id WHERE ${VISIBLE} AND tree.n<50 LIMIT 300)
SELECT ${POST_COLUMNS},tree.root${POST_TABLES}JOIN tree ON tree.id=p.id ORDER BY p.id=tree.root DESC,p.created_at DESC,p.id DESC LIMIT ?3`).bind(viewer,id,FAMILY_MAX).all()).results,
// محتوى العمل وحده، لمعاينته في القوائم بدون تحميل التعليقات
work:(env,viewer,id)=>env.DB.prepare('SELECT p.type,p.content FROM posts p WHERE p.id=?2 AND '+VISIBLE).bind(viewer,id).first(),
stats:(env,viewer,author)=>env.DB.prepare('SELECT COUNT(*) AS posts,COALESCE(SUM((SELECT COUNT(*) FROM likes WHERE post_id=p.id)),0) AS likes FROM posts p WHERE p.user_id=(SELECT user_id FROM profiles WHERE public_id=?2) AND '+VISIBLE).bind(viewer,author).first(),
canSee:(env,viewer,id)=>env.DB.prepare('SELECT p.id FROM posts p WHERE p.id=?2 AND '+VISIBLE).bind(viewer,id).first(),
createPost:(env,id,p)=>env.DB.prepare('INSERT INTO posts (user_id,type,title,description,content,visibility,created_at,remix_of) VALUES (?1,?2,?3,?4,?5,?6,?7,?8) RETURNING id').bind(id,p.type,p.title,p.description,p.content,p.visibility,Date.now(),p.remix_of).first(),
deletePost:(env,userId,id)=>env.DB.prepare('DELETE FROM posts WHERE id=?1 AND user_id=?2 RETURNING id').bind(id,userId).first(),
like:(env,userId,id)=>env.DB.prepare('INSERT INTO likes (post_id,user_id,created_at) VALUES (?1,?2,?3) ON CONFLICT (post_id,user_id) DO NOTHING').bind(id,userId,Date.now()).run(),
unlike:(env,userId,id)=>env.DB.prepare('DELETE FROM likes WHERE post_id=?1 AND user_id=?2').bind(id,userId).run(),
likeCount:async(env,id)=>(await env.DB.prepare('SELECT COUNT(*) AS n FROM likes WHERE post_id=?1').bind(id).first()).n,
comments:async(env,id)=>(await env.DB.prepare('SELECT c.text,c.created_at,a.public_id,a.display_name,a.avatar IS NOT NULL AS has_avatar,a.avatar_version,a.xp FROM comments c LEFT JOIN profiles a ON a.user_id=c.user_id WHERE c.post_id=?1 ORDER BY c.id DESC LIMIT ?2').bind(id,COMMENTS_SHOWN).all()).results,
addComment:(env,userId,id,text)=>env.DB.prepare('INSERT INTO comments (post_id,user_id,text,created_at) VALUES (?1,?2,?3,?4)').bind(id,userId,text,Date.now()).run(),
// بلاغ واحد لكل مستخدم على المنشور، والبلاغ الجديد يحدّث السبب
report:(env,userId,id,reason)=>env.DB.prepare('INSERT INTO reports (post_id,user_id,reason,created_at) VALUES (?1,?2,?3,?4) ON CONFLICT (post_id,user_id) DO UPDATE SET reason=excluded.reason,created_at=excluded.created_at').bind(id,userId,reason,Date.now()).run()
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
profile=await ownProfile(env,await db.profile(env,user.id));
}catch(e){console.error(e);} // خلل البروفايل ما يمنع الدخول
return json({username:user.username,news:await newsCount(env,user.id),remaining:Math.max(0,FREE_DAILY_LIMIT-used),limit:FREE_DAILY_LIMIT,profile},200,headers);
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

function avatarUrl(p){return p.has_avatar?'/api/avatar?id='+p.public_id+'&v='+p.avatar_version:null;}

// ما يراه أي شخص عنده الرابط. لا تضف هنا اسم المستخدم (يُستخدم للدخول) ولا رقمه
function publicView(p){
return {
display_name:p.display_name,
bio:p.bio,
avatar:avatarUrl(p),
level:levelFor(p.xp),
rank:p.rank
};
}

// خلل الغلاف (أو عدم إنشاء جدوله بعد) ما يمنع عرض البروفايل
async function coverUrl(env,publicId){
try{
const c=await db.coverTime(env,publicId);
return c?'/api/cover?id='+publicId+'&v='+c.updated_at:null;
}catch(e){
console.error(e);
return null;
}
}

async function ownProfile(env,p){
const view=publicView(p);
const start=xpForLevel(view.level);
return {...view,cover:await coverUrl(env,p.public_id),public_id:p.public_id,xp:p.xp,level_xp:p.xp-start,level_need:xpForLevel(view.level+1)-start};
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
return json(await ownProfile(env,await db.profile(env,user.id)),200);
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
return json(await ownProfile(env,await db.saveProfile(env,user.id,name,bio)),200);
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

// يرجع محتوى الصورة، أو رد الخطأ إذا كانت مخالفة
async function readJpeg(request,width,height,max){
const big=()=>fail(413,'حجم الصورة أكبر من '+max/1024+'KB');
if(request.headers.get('content-type')!=='image/jpeg')return fail(415,'الصورة لازم تكون JPEG');
if(Number(request.headers.get('content-length'))>max)return big();
const bytes=new Uint8Array(await request.arrayBuffer());
if(bytes.length>max)return big();
const size=jpegSize(bytes);
if(!size)return fail(415,'الملف مو صورة JPEG صحيحة');
if(size.width!==width||size.height!==height)return fail(400,'أبعاد الصورة لازم تكون '+width+'×'+height);
return bytes;
}

async function uploadAvatar(request,env){
const user=await sessionUser(request,env);
if(!user)return fail(401,'سجّل دخولك أولاً');
const bytes=await readJpeg(request,AVATAR_SIZE,AVATAR_SIZE,AVATAR_MAX);
if(bytes instanceof Response)return bytes;
return json(await ownProfile(env,await db.saveAvatar(env,user.id,bytes)),200);
}

async function uploadCover(request,env){
const user=await sessionUser(request,env);
if(!user)return fail(401,'سجّل دخولك أولاً');
const bytes=await readJpeg(request,COVER_WIDTH,COVER_HEIGHT,COVER_MAX);
if(bytes instanceof Response)return bytes;
await db.saveCover(env,user.id,bytes);
return json(await ownProfile(env,await db.profile(env,user.id)),200);
}

async function deleteCover(request,env){
const user=await sessionUser(request,env);
if(!user)return fail(401,'سجّل دخولك أولاً');
await db.deleteCover(env,user.id);
return json(await ownProfile(env,await db.profile(env,user.id)),200);
}

async function deleteAvatar(request,env){
const user=await sessionUser(request,env);
if(!user)return fail(401,'سجّل دخولك أولاً');
return json(await ownProfile(env,await db.saveAvatar(env,user.id,null)),200);
}

function publicIdFrom(request){
const id=new URL(request.url).searchParams.get('id')||'';
return /^[0-9a-f]{16}$/.test(id)?id:null;
}

async function getPublicProfile(request,env){
const id=publicIdFrom(request);
const p=id&&await db.publicProfile(env,id);
return p?json({...publicView(p),cover:await coverUrl(env,id)},200):fail(404,'هذا الملف غير موجود');
}

function jpegResponse(bytes){
return new Response(new Uint8Array(bytes),{headers:{
'content-type':'image/jpeg',
'x-content-type-options':'nosniff',
'content-security-policy':"default-src 'none'",
'cache-control':'private, max-age=86400'
}});
}

async function getAvatar(request,env){
const id=publicIdFrom(request);
const row=id&&await db.avatar(env,id);
return row?jpegResponse(row.avatar):fail(404,'لا توجد صورة');
}

async function getCover(request,env){
const id=publicIdFrom(request);
const row=id&&await db.cover(env,id);
return row?jpegResponse(row.image):fail(404,'لا توجد صورة');
}

/* ---------- المنشورات ---------- */

// نص عادي بدون أي وسوم HTML. الواجهة أيضاً تعرضه كنص فقط
function plainText(s){
let text=cleanText(s),old;
do{old=text;text=text.replace(/<!--[\s\S]*?-->|<\/?[a-z!][^<>]*>/gi,'');}while(text!==old);
// وسم غير مغلق: فراغ بعد < يبطله بدون حذف كلام المستخدم
return text.replace(/<(?=[a-z!\/?])/gi,'< ').trim();
}

function oneLine(s){return plainText(s).replace(/\s+/g,' ');}

function validWork(type,content){
if(content.includes('\0'))return false;
if(type==='html')return /^(?:<!--[^>]*-->\s*)?(?:<!doctype html[^>]*>|<html[\s>])/i.test(content)&&/<\/html>$/i.test(content);
if(type==='svg')return /^(?:<\?xml[^>]*>\s*)?<svg[\s>]/i.test(content)&&/<\/svg>$/i.test(content);
return type==='markdown'&&content.length>0;
}

async function readJson(request,max){
if(Number(request.headers.get('content-length'))>max)return null;
const text=await request.text();
if(text.length>max)return null;
try{
const d=JSON.parse(text);
return d&&typeof d==='object'?d:null;
}catch(e){return null;}
}

function authorView(r){
return {public_id:r.public_id,display_name:r.display_name,avatar:avatarUrl(r),level:levelFor(r.xp||0)};
}

function postView(r){
return {
id:r.id,type:r.type,title:r.title,description:r.description,visibility:r.visibility,created_at:r.created_at,
author:authorView(r),root:r.root,grown:r.grown===undefined?undefined:!!r.grown,likes:r.likes,comments:r.comments,liked:!!r.liked,mine:!!r.mine
};
}

async function commentsView(env,id){
return (await db.comments(env,id)).map(c=>({text:c.text,created_at:c.created_at,author:authorView(c)}));
}

async function viewerId(request,env){
const user=await sessionUser(request,env);
return user?user.id:null;
}

async function listPosts(request,env){
const q=new URL(request.url).searchParams;
const author=q.get('author');
if(author!==null&&!/^[0-9a-f]{16}$/.test(author))return fail(404,'هذا الملف غير موجود');
const m=(q.get('before')||'').match(/^(\d{1,15})\.([0-9a-f]{16})$/);
const before=m?{time:Number(m[1]),id:m[2]}:{time:Number.MAX_SAFE_INTEGER,id:''};
const viewer=await viewerId(request,env);
const rows=await db.posts(env,viewer,author,before);
const posts=rows.slice(0,PAGE_SIZE).map(postView);
const last=posts[posts.length-1];
return json({posts,next:rows.length>PAGE_SIZE?last.created_at+'.'+last.id:null,stats:author&&!m?await db.stats(env,viewer,author):undefined},200);
}

// من الأصل إلى أحدث تطوّر
async function getFamily(request,env){
const id=publicIdFrom(request);
const rows=id?await db.family(env,await viewerId(request,env),id):[];
if(!rows.length)return fail(404,'هذا المنشور غير موجود أو غير متاح لك');
const [root,...rest]=rows.map(postView);
return json({posts:[root,...rest.reverse()]},200);
}

async function getWork(request,env){
const id=publicIdFrom(request);
const w=id&&await db.work(env,await viewerId(request,env),id);
return w?json(w,200):fail(404,'هذا المنشور غير موجود أو غير متاح لك');
}

async function getPost(request,env){
const id=publicIdFrom(request);
const r=id&&await db.post(env,await viewerId(request,env),id);
if(!r)return fail(404,'هذا المنشور غير موجود أو غير متاح لك');
return json({
...postView(r),
content:r.content,
remix_of:r.remix_id?{id:r.remix_id,title:r.remix_title}:null,
comment_list:await commentsView(env,id)
},200);
}

async function createPost(request,env){
const user=await sessionUser(request,env);
if(!user)return fail(401,'سجّل دخولك أولاً');
// النص داخل JSON يكبر بسبب رموز الهروب، والحد الفعلي يُفحص على المحتوى نفسه
const d=await readJson(request,POST_MAX*3);
if(!d)return fail(400,'البيانات غير صحيحة أو أكبر من المسموح');
if(['type','title','description','content','visibility'].some(k=>typeof d[k]!=='string'))return fail(400,'البيانات غير صحيحة');
const title=oneLine(d.title);
const description=plainText(d.description).replace(/\n{3,}/g,'\n\n');
const content=d.content.trim();
const titleLength=[...title].length;
if(titleLength<3||titleLength>60)return fail(400,'العنوان لازم يكون من 3 إلى 60 حرفاً');
if([...description].length>200)return fail(400,'الوصف لازم ما يتجاوز 200 حرف');
if(!['public','friends','private'].includes(d.visibility))return fail(400,'اختر من يقدر يشوف المنشور');
if(enc.encode(content).length>POST_MAX)return fail(413,'حجم العمل أكبر من 200KB');
if(!validWork(d.type,content))return fail(415,'نوع العمل غير مدعوم أو الملف غير مكتمل');
let remix=null;
if(typeof d.remix_of==='string'&&await db.canSee(env,user.id,d.remix_of))remix=d.remix_of;
// العدّاد بنفس جدول usage وبمفتاح منفصل عن الرسائل، حتى لا يفيد حذف المنشور بتجاوز الحد
const day='posts:'+today();
if(!await db.takeMessage(env,user.id,day,POSTS_PER_DAY))return fail(429,'وصلت حد النشر اليومي ('+POSTS_PER_DAY+' منشورات). ارجع باچر.','POST_LIMIT');
try{
return json(await db.createPost(env,user.id,{type:d.type,title,description,content,visibility:d.visibility,remix_of:remix}),201);
}catch(e){
await db.returnMessage(env,user.id,day);
throw e;
}
}

async function deletePost(request,env){
const user=await sessionUser(request,env);
if(!user)return fail(401,'سجّل دخولك أولاً');
const id=publicIdFrom(request);
return id&&await db.deletePost(env,user.id,id)?json({ok:true},200):fail(404,'هذا المنشور غير موجود أو مو إلك');
}

// للعمليات التي تحتاج دخولاً ومنشوراً يحق للمستخدم رؤيته
function onPost(work){
return async(request,env)=>{
const user=await sessionUser(request,env);
if(!user)return fail(401,'سجّل دخولك أولاً');
const id=publicIdFrom(request);
if(!id||!await db.canSee(env,user.id,id))return fail(404,'هذا المنشور غير موجود أو غير متاح لك');
return work(request,env,user,id);
};
}

const likePost=onPost(async(request,env,user,id)=>{
await db.like(env,user.id,id);
return json({liked:true,likes:await db.likeCount(env,id)},200);
});

const unlikePost=onPost(async(request,env,user,id)=>{
await db.unlike(env,user.id,id);
return json({liked:false,likes:await db.likeCount(env,id)},200);
});

const commentPost=onPost(async(request,env,user,id)=>{
const d=await readJson(request,10000);
if(!d||typeof d.text!=='string')return fail(400,'البيانات غير صحيحة');
const text=plainText(d.text).replace(/\n{3,}/g,'\n\n');
if(!text||[...text].length>500)return fail(400,'التعليق لازم يكون من 1 إلى 500 حرف');
await db.addComment(env,user.id,id,text);
return json({comment_list:await commentsView(env,id)},201);
});

const reportPost=onPost(async(request,env,user,id)=>{
const d=await readJson(request,10000);
if(!d||typeof d.reason!=='string')return fail(400,'البيانات غير صحيحة');
const reason=oneLine(d.reason);
const length=[...reason].length;
if(length<3||length>300)return fail(400,'سبب البلاغ لازم يكون من 3 إلى 300 حرف');
await db.report(env,user.id,id,reason);
return json({ok:true},201);
});

/* ---------- مكتبة أعمالي ----------
جدول works: التفاصيل في migrations/0006_works_stories.sql
خاصة بصاحبها: كل استعلام يشترط user_id */

const worksDb={
// يحفظ العمل ويحذف الأقدم من آخر 50، بعملية واحدة
save:(env,userId,d)=>env.DB.batch([
env.DB.prepare('INSERT INTO works (user_id,title,type,content,created_at) VALUES (?1,?2,?3,?4,?5)').bind(userId,d.title,d.type,d.content,Date.now()),
env.DB.prepare('DELETE FROM works WHERE user_id=?1 AND id<=(SELECT id FROM works WHERE user_id=?1 ORDER BY id DESC LIMIT 1 OFFSET ?2)').bind(userId,WORKS_KEPT)
]),
list:async(env,userId)=>(await env.DB.prepare('SELECT id,title,type,created_at FROM works WHERE user_id=?1 ORDER BY id DESC').bind(userId).all()).results,
one:(env,userId,id)=>env.DB.prepare('SELECT id,title,type,content FROM works WHERE id=?1 AND user_id=?2').bind(id,userId).first(),
remove:(env,userId,id)=>env.DB.prepare('DELETE FROM works WHERE id=?1 AND user_id=?2 RETURNING id').bind(id,userId).first()
};

function workIdFrom(request){
const id=new URL(request.url).searchParams.get('id')||'';
return /^\d{1,15}$/.test(id)?Number(id):null;
}

async function listWorks(request,env){
const user=await sessionUser(request,env);
return user?json({works:await worksDb.list(env,user.id)},200):fail(401,'سجّل دخولك أولاً');
}

async function saveWork(request,env){
const user=await sessionUser(request,env);
if(!user)return fail(401,'سجّل دخولك أولاً');
const d=await readJson(request,POST_MAX*3);
if(!d||['type','title','content'].some(k=>typeof d[k]!=='string'))return fail(400,'البيانات غير صحيحة أو أكبر من المسموح');
const content=d.content.trim();
if(enc.encode(content).length>POST_MAX)return fail(413,'حجم العمل أكبر من 200KB');
if(!validWork(d.type,content))return fail(415,'نوع العمل غير مدعوم أو الملف غير مكتمل');
const title=[...oneLine(d.title)].slice(0,60).join('').trim()||'عمل بدون عنوان';
if(!await db.takeMessage(env,user.id,'works:'+today(),WORKS_PER_DAY))return fail(429,'وصلت حد الحفظ اليومي بالمكتبة','WORK_LIMIT');
await worksDb.save(env,user.id,{type:d.type,title,content});
return json({ok:true},201);
}

async function getWorkOfMine(request,env){
const user=await sessionUser(request,env);
if(!user)return fail(401,'سجّل دخولك أولاً');
const id=workIdFrom(request);
const work=id&&await worksDb.one(env,user.id,id);
return work?json(work,200):fail(404,'هذا العمل غير موجود بمكتبتك');
}

async function deleteWork(request,env){
const user=await sessionUser(request,env);
if(!user)return fail(401,'سجّل دخولك أولاً');
const id=workIdFrom(request);
return id&&await worksDb.remove(env,user.id,id)?json({ok:true},200):fail(404,'هذا العمل غير موجود بمكتبتك');
}

/* ---------- القصص ----------
الجداول stories وstory_parts وstory_views وstory_likes: التفاصيل في migrations/0006_works_stories.sql
القصة إما نسخة من عمل بمكتبة صاحبها، أو صورة/فيديو من جهازه مقسّم قطعاً نصية (base64) في story_parts.
الصورة والفيديو تبقى ready=0 ولا يراها أحد حتى تصل كل القطع.
كل قراءة تشترط expires_at، فالمنتهي لا يظهر أبداً حتى قبل أن يُحذف */

const STORY_VISIBLE=visible('s')+' AND s.ready=1 AND s.expires_at>?2'; // ?1 = المشاهد، ?2 = الآن

const storiesDb={
purge:env=>env.DB.prepare('DELETE FROM stories WHERE expires_at<=?1').bind(Date.now()).run(),
create:(env,userId,workId,visibility)=>env.DB.prepare('INSERT INTO stories (user_id,type,content,visibility,created_at,expires_at) SELECT user_id,type,content,?3,?4,?5 FROM works WHERE id=?2 AND user_id=?1 RETURNING id').bind(userId,workId,visibility,Date.now(),Date.now()+STORY_LIFE).first(),
// فحص المساحة والإضافة بأمر واحد، فلا يتجاوزها طلبان متزامنان
createMedia:(env,userId,m,visibility)=>env.DB.prepare(`INSERT INTO stories (user_id,type,content,mime,parts,ready,visibility,created_at,expires_at)
SELECT ?1,?2,'',?3,?4,0,?5,?6,?7 WHERE (SELECT COALESCE(SUM(parts),0) FROM stories)+?4<=?8 RETURNING id`).bind(userId,m.mime.split('/')[0],m.mime,m.parts,visibility,Date.now(),Date.now()+STORY_DRAFT_LIFE,MEDIA_TOTAL).first(),
draft:(env,userId,id)=>env.DB.prepare('SELECT mime,parts FROM stories WHERE id=?1 AND user_id=?2 AND ready=0 AND expires_at>?3').bind(id,userId,Date.now()).first(),
// يحفظ قطعة، وإذا اكتملت كل القطع تظهر القصة ويبدأ حساب 24 ساعة
addPart:async(env,userId,id,n,data)=>(await env.DB.batch([
env.DB.prepare('INSERT INTO story_parts (story_id,n,data) SELECT id,?3,?4 FROM stories WHERE id=?1 AND user_id=?2 AND ready=0 AND ?3<parts ON CONFLICT (story_id,n) DO UPDATE SET data=excluded.data').bind(id,userId,n,data),
env.DB.prepare('UPDATE stories SET ready=1,created_at=?3,expires_at=?4 WHERE id=?1 AND user_id=?2 AND ready=0 AND parts=(SELECT COUNT(*) FROM story_parts WHERE story_id=?1) RETURNING id').bind(id,userId,Date.now(),Date.now()+STORY_LIFE)
]))[1].results.length>0,
part:(env,viewer,id,n)=>env.DB.prepare('SELECT x.data FROM stories s JOIN story_parts x ON x.story_id=s.id WHERE s.id=?3 AND x.n=?4 AND '+STORY_VISIBLE).bind(viewer,Date.now(),id,n).first('data'),
remove:(env,userId,id)=>env.DB.prepare('DELETE FROM stories WHERE id=?1 AND user_id=?2 RETURNING ready').bind(id,userId).first(),
// قصص شخص واحد. عدد المشاهدات والإعجابات يرجع لصاحبها فقط
of:async(env,viewer,author)=>(await env.DB.prepare(`SELECT s.id,s.type,s.visibility,s.created_at,s.user_id=?1 AS mine,
EXISTS(SELECT 1 FROM story_views v WHERE v.story_id=s.id AND v.user_id=?1) AS seen,
EXISTS(SELECT 1 FROM story_likes l WHERE l.story_id=s.id AND l.user_id=?1) AS liked,
CASE WHEN s.user_id=?1 THEN (SELECT COUNT(*) FROM story_views v WHERE v.story_id=s.id) END AS views,
CASE WHEN s.user_id=?1 THEN (SELECT COUNT(*) FROM story_likes l WHERE l.story_id=s.id) END AS likes
FROM stories s WHERE s.user_id=?3 AND ${STORY_VISIBLE} ORDER BY s.created_at,s.id`).bind(viewer,Date.now(),author).all()).results,
// كل الأصدقاء مع قصصهم، صف لكل قصة
friends:async(env,me)=>(await env.DB.prepare(`SELECT ${PROFILE_COLUMNS},s.id AS story_id,s.type,s.created_at AS story_at,
EXISTS(SELECT 1 FROM story_views v WHERE v.story_id=s.id AND v.user_id=?1) AS seen,
EXISTS(SELECT 1 FROM story_likes l WHERE l.story_id=s.id AND l.user_id=?1) AS liked
FROM friendships f JOIN profiles p ON p.user_id=CASE WHEN f.requester_id=?1 THEN f.addressee_id ELSE f.requester_id END
LEFT JOIN stories s ON s.user_id=p.user_id AND s.ready=1 AND s.expires_at>?2
WHERE f.status='accepted' AND (f.requester_id=?1 OR f.addressee_id=?1) ORDER BY s.created_at,s.id`).bind(me,Date.now()).all()).results,
one:(env,viewer,id)=>env.DB.prepare('SELECT s.id,s.type,s.content,s.mime,s.parts FROM stories s WHERE s.id=?3 AND '+STORY_VISIBLE).bind(viewer,Date.now(),id).first(),
// مشاهدة صاحب القصة لا تُحسب، وكل شخص يُحسب مرة واحدة بوقت أول مشاهدة
view:(env,viewer,id)=>env.DB.prepare('INSERT INTO story_views (story_id,user_id,viewed_at) SELECT s.id,?1,?2 FROM stories s WHERE s.id=?3 AND s.user_id<>?1 AND '+STORY_VISIBLE+' ON CONFLICT (story_id,user_id) DO NOTHING').bind(viewer,Date.now(),id),
// الإعجاب يعني أيضاً أنه شاهد
like:(env,viewer,id)=>env.DB.batch([storiesDb.view(env,viewer,id),
env.DB.prepare('INSERT INTO story_likes (story_id,user_id,created_at) SELECT s.id,?1,?2 FROM stories s WHERE s.id=?3 AND s.user_id<>?1 AND '+STORY_VISIBLE+' ON CONFLICT (story_id,user_id) DO NOTHING').bind(viewer,Date.now(),id)]),
unlike:(env,viewer,id)=>env.DB.prepare('DELETE FROM story_likes WHERE story_id=?1 AND user_id=?2').bind(id,viewer).run(),
mine:(env,userId,id)=>env.DB.prepare('SELECT s.id FROM stories s WHERE s.id=?1 AND s.user_id=?2 AND s.ready=1 AND s.expires_at>?3').bind(id,userId,Date.now()).first(),
viewers:async(env,id)=>(await env.DB.prepare(`SELECT ${PROFILE_COLUMNS},v.viewed_at,EXISTS(SELECT 1 FROM story_likes l WHERE l.story_id=v.story_id AND l.user_id=v.user_id) AS liked
FROM story_views v JOIN profiles p ON p.user_id=v.user_id WHERE v.story_id=?1 ORDER BY v.viewed_at DESC LIMIT 500`).bind(id).all()).results
};

let lastPurge=0;

async function purgeStories(env){
lastPurge=Date.now();
try{await storiesDb.purge(env);}catch(e){console.error(e);}
}

// طلبات القصص تحذف المنتهي قبل أي شيء
function story(work){
return async(request,env)=>{
await purgeStories(env);
return work(request,env);
};
}

const listStories=story(async(request,env)=>{
const q=new URL(request.url).searchParams.get('author');
const viewer=await viewerId(request,env);
if(q!==null){
const author=/^[0-9a-f]{16}$/.test(q)?await friendsDb.userId(env,q):null;
if(!author)return fail(404,'هذا الملف غير موجود');
return json({stories:(await storiesDb.of(env,viewer,author)).map(storyView)},200);
}
if(!viewer)return fail(401,'سجّل دخولك أولاً');
const people=new Map();
for(const r of await storiesDb.friends(env,viewer)){
if(!people.has(r.public_id))people.set(r.public_id,{...personView(r),stories:[]});
if(r.story_id)people.get(r.public_id).stories.push({id:r.story_id,type:r.type,created_at:r.story_at,seen:!!r.seen,liked:!!r.liked});
}
// غير المشاهَد أولاً، ثم المشاهَد، ثم من ليس عنده قصة
const order=p=>p.stories.some(s=>!s.seen)?0:p.stories.length?1:2;
const friends=[...people.values()].sort((a,b)=>order(a)-order(b)||(b.stories.length&&b.stories[b.stories.length-1].created_at)-(a.stories.length&&a.stories[a.stories.length-1].created_at));
return json({mine:(await storiesDb.of(env,viewer,viewer)).map(storyView),friends:friends.slice(0,100)},200);
});

function storyView(s){
return {id:s.id,type:s.type,visibility:s.visibility,created_at:s.created_at,mine:!!s.mine,seen:!!s.seen,liked:!!s.liked,...(s.mine?{views:s.views,likes:s.likes}:{})};
}

const createStory=story(async(request,env)=>{
const user=await sessionUser(request,env);
if(!user)return fail(401,'سجّل دخولك أولاً');
const d=await readJson(request,1000);
if(!d)return fail(400,'البيانات غير صحيحة');
const media=d.mime!==undefined;
if(media?!Object.hasOwn(MEDIA_PARTS,d.mime)||!Number.isSafeInteger(d.parts)||d.parts<1:!Number.isSafeInteger(d.work_id))return fail(400,'البيانات غير صحيحة');
if(media&&d.parts>MEDIA_PARTS[d.mime])return fail(413,'الملف أكبر من المسموح');
if(!['public','friends'].includes(d.visibility))return fail(400,'اختر من يقدر يشوف القصة');
const day='stories:'+today();
if(!await db.takeMessage(env,user.id,day,STORIES_PER_DAY))return fail(429,'وصلت حد القصص اليومي ('+STORIES_PER_DAY+'). ارجع باچر.','STORY_LIMIT');
let made=null;
try{
made=await (media?storiesDb.createMedia(env,user.id,d,d.visibility):storiesDb.create(env,user.id,d.work_id,d.visibility));
}finally{
if(!made)await db.returnMessage(env,user.id,day);
}
if(made)return json(made,201);
return media?fail(507,'مساحة الصور والفيديو ممتلئة الآن. جرّب بعد قليل، أو انشر عملاً من مكتبتك.','STORY_FULL'):fail(404,'هذا العمل غير موجود بمكتبتك');
});

function partFrom(request){
const n=new URL(request.url).searchParams.get('n')||'';
return /^\d$/.test(n)?Number(n):null;
}

// أول بايتات الملف تثبت نوعه الحقيقي
function validMedia(mime,data){
const head=atob(data.slice(0,16));
if(mime==='image/jpeg')return head.startsWith('\xff\xd8\xff');
if(mime==='video/webm')return head.startsWith('\x1a\x45\xdf\xa3');
return head.slice(4,8)==='ftyp';
}

const addStoryPart=story(async(request,env)=>{
const user=await sessionUser(request,env);
if(!user)return fail(401,'سجّل دخولك أولاً');
const id=publicIdFrom(request),n=partFrom(request);
if(Number(request.headers.get('content-length'))>PART_MAX)return fail(413,'الملف أكبر من المسموح');
const draft=id&&n!==null&&await storiesDb.draft(env,user.id,id);
if(!draft||n>=draft.parts)return fail(404,'انتهت مهلة الرفع. حاول مرة ثانية.');
const data=await request.text();
if(data.length>PART_MAX)return fail(413,'الملف أكبر من المسموح');
if(data.length<16||data.length%4||!/^[A-Za-z0-9+/]+={0,2}$/.test(data)||(n===0&&!validMedia(draft.mime,data)))return fail(415,'الملف غير صالح');
return json({ready:await storiesDb.addPart(env,user.id,id,n,data)},200);
});

// يرجع نصاً فقط، فلا يمكن فتح الرابط كصفحة
const getStoryPart=story(async(request,env)=>{
const id=publicIdFrom(request),n=partFrom(request);
const data=id&&n!==null&&await storiesDb.part(env,await viewerId(request,env),id,n);
return data?json({data},200):fail(404,'انتهت هذه القصة أو غير متاحة لك');
});

const getStory=story(async(request,env)=>{
const id=publicIdFrom(request);
const s=id&&await storiesDb.one(env,await viewerId(request,env),id);
return s?json(s,200):fail(404,'انتهت هذه القصة أو غير متاحة لك');
});

const viewStory=story(async(request,env)=>{
const user=await sessionUser(request,env);
if(!user)return fail(401,'سجّل دخولك أولاً');
const id=publicIdFrom(request);
if(id)await storiesDb.view(env,user.id,id).run();
return json({ok:true},200);
});

const likeStory=story(async(request,env)=>{
const user=await sessionUser(request,env);
if(!user)return fail(401,'سجّل دخولك أولاً');
const id=publicIdFrom(request);
const s=id&&await storiesDb.one(env,user.id,id);
if(!s)return fail(404,'انتهت هذه القصة أو غير متاحة لك');
const on=request.method==='POST';
await (on?storiesDb.like:storiesDb.unlike)(env,user.id,id);
return json({liked:on},200);
});

// لصاحب القصة فقط، وغيره يشوف "غير موجود"
const storyViewers=story(async(request,env)=>{
const user=await sessionUser(request,env);
if(!user)return fail(401,'سجّل دخولك أولاً');
const id=publicIdFrom(request);
if(!id||!await storiesDb.mine(env,user.id,id))return fail(404,'هذه القصة غير موجودة أو مو إلك');
return json({viewers:(await storiesDb.viewers(env,id)).map(v=>({...personView(v),viewed_at:v.viewed_at,liked:!!v.liked}))},200);
});

const deleteStory=story(async(request,env)=>{
const user=await sessionUser(request,env);
if(!user)return fail(401,'سجّل دخولك أولاً');
const id=publicIdFrom(request);
const gone=id&&await storiesDb.remove(env,user.id,id);
if(!gone)return fail(404,'هذه القصة غير موجودة أو مو إلك');
if(!gone.ready)await db.returnMessage(env,user.id,'stories:'+today()); // رفع لم يكتمل: لا يُحسب من الحد
return json({ok:true},200);
});

/* ---------- الأصدقاء ----------
جدول friendships: التفاصيل في migrations/0004_friendships.sql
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
incoming:async(env,me)=>(await env.DB.prepare("SELECT COUNT(*) AS n FROM friendships WHERE addressee_id=?1 AND status='pending'").bind(me).first()).n,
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
const threads=new Map();
try{
for(const t of await messagesDb.threads(env,user.id))threads.set(t.public_id,{text:t.text,created_at:t.created_at,mine:!!t.mine,unread:t.unread});
}catch(e){console.error(e);}
return json({friends:friends.map(p=>({...personView(p),last:threads.get(p.public_id)||null})),incoming:incoming.map(personView),outgoing:outgoing.map(personView)},200);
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

/* ---------- الرسائل بين الأصدقاء ----------
جدول messages: التفاصيل في migrations/0005_messages.sql
القراءة والإرسال للأصدقاء المقبولين فقط. إلغاء الصداقة يخفي المحادثة عن الطرفين */

// ?1 = المستخدم الحالي، ?2 = الطرف الآخر
const TALK='min(m.sender_id,m.receiver_id)=min(?1,?2) AND max(m.sender_id,m.receiver_id)=max(?1,?2)';

const messagesDb={
threads:async(env,me)=>(await env.DB.prepare(`SELECT p.public_id,m.text,m.created_at,m.sender_id=?1 AS mine,
(SELECT COUNT(*) FROM messages u WHERE u.receiver_id=?1 AND u.sender_id=p.user_id AND u.read_at IS NULL) AS unread
FROM friendships f JOIN profiles p ON p.user_id=CASE WHEN f.requester_id=?1 THEN f.addressee_id ELSE f.requester_id END
JOIN messages m ON m.id=(SELECT x.id FROM messages x WHERE min(x.sender_id,x.receiver_id)=min(?1,p.user_id) AND max(x.sender_id,x.receiver_id)=max(?1,p.user_id) ORDER BY x.id DESC LIMIT 1)
WHERE f.status='accepted' AND (f.requester_id=?1 OR f.addressee_id=?1)`).bind(me).all()).results,
// عدد الأصدقاء الذين عندهم رسائل غير مقروءة
unread:async(env,me)=>(await env.DB.prepare(`SELECT COUNT(DISTINCT m.sender_id) AS n FROM messages m WHERE m.receiver_id=?1 AND m.read_at IS NULL AND EXISTS(
SELECT 1 FROM friendships f WHERE f.status='accepted' AND ((f.requester_id=?1 AND f.addressee_id=m.sender_id) OR (f.requester_id=m.sender_id AND f.addressee_id=?1)))`).bind(me).first()).n,
after:async(env,me,other,id)=>(await env.DB.prepare('SELECT m.id,m.text,m.created_at,m.sender_id=?1 AS mine FROM messages m WHERE '+TALK+' AND m.id>?3 ORDER BY m.id LIMIT ?4').bind(me,other,id,MESSAGES_PAGE).all()).results,
before:async(env,me,other,id)=>(await env.DB.prepare('SELECT m.id,m.text,m.created_at,m.sender_id=?1 AS mine FROM messages m WHERE '+TALK+' AND m.id<?3 ORDER BY m.id DESC LIMIT ?4').bind(me,other,id,MESSAGES_PAGE+1).all()).results,
read:(env,me,other,upTo)=>env.DB.prepare('UPDATE messages SET read_at=?4 WHERE receiver_id=?1 AND sender_id=?2 AND read_at IS NULL AND id<=?3').bind(me,other,upTo,Date.now()).run(),
// رقم آخر رسالة مني شافها الطرف الآخر
seen:async(env,me,other)=>{
const r=await env.DB.prepare('SELECT m.id FROM messages m WHERE '+TALK+' AND m.sender_id=?1 AND m.read_at IS NOT NULL ORDER BY m.id DESC LIMIT 1').bind(me,other).first();
return r?r.id:0;
},
send:(env,me,other,text)=>env.DB.prepare('INSERT INTO messages (sender_id,receiver_id,text,created_at) VALUES (?1,?2,?3,?4)').bind(me,other,text,Date.now()).run()
};

// رقم الشارة على خانة الأصدقاء: طلبات الصداقة + المحادثات غير المقروءة
async function newsCount(env,userId){
let n=0;
for(const count of [friendsDb.incoming,messagesDb.unread]){
try{n+=await count(env,userId);}catch(e){console.error(e);}
}
return n;
}

async function getNews(request,env){
const user=await sessionUser(request,env);
if(!user)return fail(401,'سجّل دخولك أولاً');
return json({news:await newsCount(env,user.id)},200);
}

// لكل عمليات الرسائل: دخول + صداقة مقبولة
function withFriend(work){
return async(request,env)=>{
const user=await sessionUser(request,env);
if(!user)return fail(401,'سجّل دخولك أولاً');
const id=publicIdFrom(request);
const other=id&&await friendsDb.userId(env,id);
if(!other||(await friendsDb.relation(env,user.id,other)).state!=='friends')return fail(403,'الرسائل متاحة بين الأصدقاء فقط','NOT_FRIENDS');
return work(request,env,user.id,other);
};
}

const getMessages=withFriend(async(request,env,me,other)=>{
const q=new URL(request.url).searchParams;
const number=name=>/^\d{1,15}$/.test(q.get(name)||'')?Number(q.get(name)):null;
const after=number('after');
let rows,more=false;
if(after!==null)rows=await messagesDb.after(env,me,other,after);
else{
const found=await messagesDb.before(env,me,other,number('before')||Number.MAX_SAFE_INTEGER);
more=found.length>MESSAGES_PAGE;
rows=found.slice(0,MESSAGES_PAGE).reverse();
}
if(rows.some(m=>!m.mine))await messagesDb.read(env,me,other,rows[rows.length-1].id);
return json({messages:rows.map(m=>({...m,mine:!!m.mine})),more,seen:await messagesDb.seen(env,me,other)},200);
});

const sendMessageTo=withFriend(async(request,env,me,other)=>{
const d=await readJson(request,10000);
if(!d||typeof d.text!=='string')return fail(400,'البيانات غير صحيحة');
const text=cleanText(d.text).replace(/\n{4,}/g,'\n\n\n').trim();
if(!text||[...text].length>MESSAGE_MAX)return fail(400,'الرسالة لازم تكون من 1 إلى '+MESSAGE_MAX+' حرف');
const day='messages:'+today();
if(!await db.takeMessage(env,me,day,MESSAGES_PER_DAY))return fail(429,'وصلت حد الرسائل لليوم ('+MESSAGES_PER_DAY+'). ارجع باچر.','MESSAGE_LIMIT');
try{
await messagesDb.send(env,me,other,text);
}catch(e){
await db.returnMessage(env,me,day);
throw e;
}
return json({ok:true},201);
});

/* ---------- المحادثة ---------- */

async function chat(request,env){
if(!env.GEMINI_API_KEY)return fail(500,'Server not configured');
const user=await sessionUser(request,env);
if(!user)return fail(401,'سجّل دخولك أولاً');
const body=await request.text();
if(body.length>200000)return fail(413,'Request too large');

const day=today();
const usage=await db.takeMessage(env,user.id,day);
if(!usage)return fail(429,'خلصت رسائلك المجانية لليوم ('+FREE_DAILY_LIMIT+' رسالة). ارجع باچر وتتجدد.','DAILY_LIMIT',{'x-remaining':'0'});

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
res.headers.set('x-remaining',String(Math.max(0,FREE_DAILY_LIMIT-usage.count)));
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
'/api/profile/cover':{POST:uploadCover,DELETE:deleteCover},
'/api/public-profile':{GET:getPublicProfile},
'/api/avatar':{GET:getAvatar},
'/api/cover':{GET:getCover},
'/api/friends':{GET:getFriends,POST:changeFriend},
'/api/friends/news':{GET:getNews},
'/api/messages':{GET:getMessages,POST:sendMessageTo},
'/api/friends/status':{GET:friendStatus},
'/api/users/search':{GET:searchUsers},
'/api/stories':{GET:listStories,POST:createStory},
'/api/story':{GET:getStory,DELETE:deleteStory},
'/api/story/part':{GET:getStoryPart,POST:addStoryPart},
'/api/story/view':{POST:viewStory},
'/api/story/like':{POST:likeStory,DELETE:likeStory},
'/api/story/viewers':{GET:storyViewers},
'/api/works':{GET:listWorks,POST:saveWork},
'/api/work':{GET:getWorkOfMine,DELETE:deleteWork},
'/api/posts':{GET:listPosts,POST:createPost},
'/api/post':{GET:getPost,DELETE:deletePost},
'/api/post/family':{GET:getFamily},
'/api/post/work':{GET:getWork},
'/api/post/like':{POST:likePost,DELETE:unlikePost},
'/api/post/comments':{POST:commentPost},
'/api/post/report':{POST:reportPost}
};

export default {
async fetch(request,env,ctx){
const url=new URL(request.url);
if(!Object.hasOwn(ROUTES,url.pathname))return env.ASSETS.fetch(request);
const route=ROUTES[url.pathname];
if(!Object.hasOwn(route,request.method))return fail(405,'Method not allowed');
if(request.method!=='GET'&&request.headers.get('origin')!==url.origin)return fail(403,'Forbidden');
const missing=['DB','SESSION_SECRET'].filter(name=>!env[name]);
if(missing.length)return fail(500,'إعداد الخادم غير مكتمل. الناقص: '+missing.join(' و '));
// أي طلب للسيرفر يحذف القصص المنتهية، مرة بالدقيقة على الأكثر وبدون تأخير الرد
if(Date.now()-lastPurge>60000)ctx.waitUntil(purgeStories(env));
try{
return await route[request.method](request,env);
}catch(e){
console.error(e);
return fail(500,'صار خطأ في الخادم، حاول مرة ثانية');
}
}
};
