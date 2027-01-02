import {waitUntil} from 'cloudflare:workers';

const MODELS=['gemini-3.5-flash-lite','gemini-2.5-flash-lite','gemini-3.6-flash','gemini-3.8-flash'];
const BASE='https://generativelanguage.googleapis.com/v1beta/models/';

// القيم الافتراضية للباقات والقواعد. ما يحفظه المدير في جدول settings يأتي بدلها
const DEFAULT_PLANS={free:{name:'المجانية',daily:50}}; // daily = عدد رسائل المساعد في اليوم
const DEFAULT_RULES={
auto_ban:false, // مغلق: تنبيهات فقط
login_fails:10, // محاولات دخول خاطئة من نفس الشبكة خلال 15 دقيقة
messages_per_minute:30,
repeat_message:5, // نفس الرسالة متتالية خلال 10 دقائق
accounts_per_ip:5, // حسابات جديدة من نفس الشبكة في اليوم
banned_words:[]
}; // الرقم 0 يوقف القاعدة
const MINUTE=60*1000;
const ADMIN_HOURS=12;
const ADMIN_LOGIN_FAILS=5;
const ADMIN_LOGIN_BLOCK=15*MINUTE;
const USERS_SHOWN=500;
const PREVIEW_MAX=300;
const NOTICES_SHOWN=30;
const NOTICES_NEW=7*24*60*MINUTE; // من لم يفتح الإشعارات أبداً: ما قبل هذه المدة لا يُعدّ جديداً
const DEFAULT_RANK='عضو';
const SESSION_DAYS=30;
const DAY=24*60*MINUTE;
const NAME_DAYS=7; // المدة بين كل تغيير لاسم العرض والذي بعده
const USERNAME_DAYS=15;
const PASSWORD_TRIES=5; // محاولات كلمة السر الحالية خلال 15 دقيقة
const RECOVERY_TRIES=10; // محاولات رمز الاسترجاع من نفس الشبكة خلال 15 دقيقة
const CODE_LETTERS='0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // 32 رمزاً، بدون I وL وO وU لأنها تتشابه
const CODE_LENGTH=20; // 100 بت، فلا يمكن تخمينه
const COOKIE='enkidu_session';
const ACCOUNTS_MAX=5; // الحسابات المحفوظة على الجهاز الواحد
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
const STORY_HIDE_REPORTS=3;
const STORY_LIFE=24*3600*1000;
const STORY_DRAFT_LIFE=15*60*1000; // مهلة إكمال رفع الصورة أو الفيديو
const PART_MAX=1000000; // حروف base64 بالقطعة الواحدة، لأن صف D1 لا يتجاوز 2MB
const MEDIA_PARTS={'image/jpeg':1,'video/mp4':9,'video/webm':9}; // أقصى عدد قطع لكل نوع
const MEDIA_TOTAL=200; // مجموع قطع كل القصص الحية (200MB)، حتى لا تمتلئ قاعدة التطبيق
const MB=1024*1024;
const UPLOADS_PER_DAY=30;
const UPLOAD_GAP=5; // ثوانٍ بين كل رفع والذي بعده
const MEDIA_QUOTA=200*MB; // مساحة كل حساب
const MEDIA_SPACE=900*MB; // مساحة كل التطبيق. الخطة المجانية في KV حدها 1GB
const MEDIA_MAX={image:5*MB,video:25*MB,file:10*MB}; // KV لا يقبل أكثر من 25MB للملف
const UPLOAD_LIFE=60*MINUTE; // رفع لم يكتمل خلالها يُحذف
const TEXT_SNIFF=64*1024; // ما يُفحص من ملف txt
const POSTS_PER_DAY=10;
const POST_MAX=200*1024;
const PAGE_SIZE=20;
const COMMENTS_SHOWN=100;
const SERVERS_OWNED=5;
const SERVERS_JOINED=20; // يشمل السيرفرات التي أنشأها
const SERVERS_PER_DAY=3;
const CHANNELS_MAX=20;
const SECTIONS_MAX=10;
const FIRST_SECTION='القنوات النصية';
const FIRST_CHANNELS=['عام','الأعمال']; // تُنشأ مع كل سيرفر، ويمكن تغيير اسمها
const CHANNEL_MESSAGES_PER_MINUTE=30;
const SHARES_PER_HOUR=10;
const PUBLIC_SHOWN=30;
const MEMBERS_SHOWN=500;

function json(obj,status,headers){
return new Response(JSON.stringify(obj),{status,headers:{'content-type':'application/json','cache-control':'no-store',...headers}});
}

// key مفتاح الرسالة في i18n.js (أول كلمة بعد error.)، والواجهة تعرضها بلغة المستخدم. لا تكتب نص الرسالة هنا
function fail(status,key,params,code,headers){
return json({error:{key:'error.'+key,params,code}},status,headers);
}

/* ---------- قاعدة البيانات ----------
الأعمدة المستخدمة:
users: id (رقم تلقائي), username, pass_hash, salt, plan, role, created_at (بالميلي ثانية)، وأعمدة الإدارة في migrations/0010_admin.sql
usage: user_id, day, count  مع مفتاح فريد على (user_id, day)
profiles: التفاصيل في migrations/0001_profiles.sql
posts, likes, comments: التفاصيل في migrations/0002_posts.sql
content_reports (كل البلاغات), alerts, settings, admin_log, rate_limits: التفاصيل في migrations/0010_admin.sql
covers: التفاصيل في migrations/0003_covers.sql
account_changes (آخر تغيير للاسم وكلمة السر): التفاصيل في migrations/0011_account_changes.sql
recovery_codes (بصمة رمز الاسترجاع، لا الرمز نفسه): التفاصيل في migrations/0012_recovery_codes.sql */

const verifiedOf=alias=>'(SELECT u.verified FROM users u WHERE u.id='+alias+'.user_id) AS verified';
// جدول profiles يجب أن يحمل الاسم p في كل استعلام يستخدمها
const PROFILE_COLUMNS='public_id,display_name,bio,avatar IS NOT NULL AS has_avatar,avatar_version,level,xp,rank,'+verifiedOf('p');
const USER_COLUMNS='id,username,plan,bonus,banned,ban_reason,pending_warning';

// من يحق له رؤية المنشور p؟ ?1 هو رقم المشاهد (أو null للزائر). كل استعلامات المنشورات تمر من هنا.
// علامة + تمنع SQLite من استخدام فهرس لهذه الشروط، حتى تمشي التغذية على فهرس الوقت posts_recent وتقرأ صفحة واحدة فقط
function visible(p){
return `(+${p}.visibility='public' OR +${p}.user_id=?1 OR (+${p}.visibility='friends' AND EXISTS(SELECT 1 FROM friendships f WHERE f.status='accepted'
AND ((f.requester_id=?1 AND f.addressee_id=${p}.user_id) OR (f.requester_id=${p}.user_id AND f.addressee_id=?1)))))`;
}
const VISIBLE=visible('p');
const POST_COLUMNS=`p.id,p.type,p.title,p.description,p.visibility,p.created_at,p.user_id=?1 AS mine,
a.public_id,a.display_name,a.avatar IS NOT NULL AS has_avatar,a.avatar_version,a.xp,a.rank,${verifiedOf('a')},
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

const REPORT_AGAIN="ON CONFLICT (type,target_id,reporter_id) DO UPDATE SET reason=excluded.reason,created_at=excluded.created_at,status='open'";

const noTable=(e,name)=>String(e).includes('no such table: '+name);

const db={
// يرجع null إذا كان الاسم محجوزاً
createUser:(env,username,hash,salt)=>env.DB.prepare('INSERT INTO users (username,pass_hash,salt,created_at) SELECT ?1,?2,?3,?4 WHERE NOT EXISTS (SELECT 1 FROM users WHERE username=?1) RETURNING '+USER_COLUMNS).bind(username,hash,salt,Date.now()).first(),
userByName:(env,username)=>env.DB.prepare('SELECT pass_hash,salt,'+USER_COLUMNS+' FROM users WHERE username=?1').bind(username).first(),
userById:(env,id)=>env.DB.prepare('SELECT '+USER_COLUMNS+' FROM users WHERE id=?1').bind(id).first(),
passwordOf:(env,id)=>env.DB.prepare('SELECT pass_hash,salt FROM users WHERE id=?1').bind(id).first(),
// صاحب الجلسة، أو null إذا تغيّرت كلمة السر بعد إنشائها
userOfSession:async(env,s)=>{
let user;
try{
user=await env.DB.prepare('SELECT '+USER_COLUMNS+',(SELECT password_at FROM account_changes WHERE user_id=users.id) AS password_at FROM users WHERE id=?1').bind(s.id).first();
}catch(e){
// قبل إنشاء الجدول لا توجد كلمة سر متغيّرة، فلا نوقف الدخول
if(!noTable(e,'account_changes'))throw e;
return db.userById(env,s.id);
}
return user&&s.issued>=(user.password_at||0)?user:null;
},
changes:async(env,id)=>await env.DB.prepare('SELECT name_at,username_at FROM account_changes WHERE user_id=?1').bind(id).first()||{},
// التغييران التاليان يحجزان الموعد ويغيّران الاسم معاً، ويرجعان false إذا لم تنته المدة (أو كان اسم المستخدم محجوزاً)
// الاسم أولاً ثم الموعد، فالطلب المتزامن الثاني يجد الموعد محجوزاً حتى لو وصل في نفس الميلي ثانية
rename:async(env,id,name,bio)=>{
const now=Date.now();
const r=await env.DB.batch([
env.DB.prepare('UPDATE profiles SET display_name=?2,bio=?3 WHERE user_id=?1 AND NOT EXISTS (SELECT 1 FROM account_changes WHERE user_id=?1 AND name_at>?4)').bind(id,name,bio,now-NAME_DAYS*DAY),
env.DB.prepare(`INSERT INTO account_changes (user_id,name_at) VALUES (?1,?2) ON CONFLICT (user_id) DO UPDATE SET name_at=excluded.name_at
WHERE account_changes.name_at IS NULL OR account_changes.name_at<=?3`).bind(id,now,now-NAME_DAYS*DAY)
]);
return r[0].meta.changes>0;
},
changeUsername:async(env,id,username)=>{
const now=Date.now();
const r=await env.DB.batch([
env.DB.prepare(`UPDATE users SET username=?2 WHERE id=?1 AND NOT EXISTS (SELECT 1 FROM users WHERE username=?2)
AND NOT EXISTS (SELECT 1 FROM account_changes WHERE user_id=?1 AND username_at>?3)`).bind(id,username,now-USERNAME_DAYS*DAY),
env.DB.prepare(`INSERT INTO account_changes (user_id,username_at) SELECT id,?3 FROM users WHERE id=?1 AND username=?2 ON CONFLICT (user_id) DO UPDATE SET username_at=excluded.username_at
WHERE account_changes.username_at IS NULL OR account_changes.username_at<=?4`).bind(id,username,now,now-USERNAME_DAYS*DAY)
]);
return r[0].meta.changes>0;
},
passwordSteps:(env,id,hash,salt)=>[
env.DB.prepare('UPDATE users SET pass_hash=?2,salt=?3 WHERE id=?1').bind(id,hash,salt),
env.DB.prepare('INSERT INTO account_changes (user_id,password_at) VALUES (?1,?2) ON CONFLICT (user_id) DO UPDATE SET password_at=excluded.password_at').bind(id,Date.now())
],
saveCode:(env,id,hash)=>env.DB.prepare('INSERT INTO recovery_codes (user_id,code_hash,created_at) VALUES (?1,?2,?3) ON CONFLICT (user_id) DO UPDATE SET code_hash=excluded.code_hash,created_at=excluded.created_at').bind(id,hash,Date.now()),
// الرمز الأول فقط: يرجع false إذا كان للحساب رمز، حتى مع الطلبات المتزامنة
saveFirstCode:async(env,id,hash)=>(await env.DB.prepare('INSERT INTO recovery_codes (user_id,code_hash,created_at) VALUES (?1,?2,?3) ON CONFLICT (user_id) DO NOTHING').bind(id,hash,Date.now()).run()).meta.changes>0,
hasCode:async(env,id)=>!!await env.DB.prepare('SELECT 1 FROM recovery_codes WHERE user_id=?1').bind(id).first(),
userByCode:(env,username,hash)=>env.DB.prepare('SELECT '+USER_COLUMNS+' FROM users WHERE username=?1 AND id=(SELECT user_id FROM recovery_codes WHERE code_hash=?2 AND user_id=users.id)').bind(username,hash).first(),
// يستبدل الرمز ويغيّر كلمة السر معاً، ويرجع false إذا سبق استخدام الرمز
recover:async(env,id,oldCode,newCode,hash,salt)=>{
const swapped='EXISTS (SELECT 1 FROM recovery_codes WHERE user_id=?1 AND code_hash=?3)';
const now=Date.now();
const r=await env.DB.batch([
env.DB.prepare('UPDATE recovery_codes SET code_hash=?3,created_at=?4 WHERE user_id=?1 AND code_hash=?2').bind(id,oldCode,newCode,now),
env.DB.prepare('UPDATE users SET pass_hash=?2,salt=?4 WHERE id=?1 AND '+swapped).bind(id,hash,newCode,salt),
env.DB.prepare('INSERT INTO account_changes (user_id,password_at) SELECT ?1,?2 WHERE '+swapped+' ON CONFLICT (user_id) DO UPDATE SET password_at=excluded.password_at').bind(id,now,newCode)
]);
return r[0].meta.changes>0;
},
usedOn:async(env,id,day)=>{
const r=await env.DB.prepare('SELECT count FROM usage WHERE user_id=?1 AND day=?2').bind(id,day).first();
return r?r.count:0;
},
// يحجز رسالة بعملية واحدة، ويرجع null إذا خلص الحد اليومي
takeMessage:(env,id,day,limit)=>env.DB.prepare('INSERT INTO usage (user_id,day,count) VALUES (?1,?2,1) ON CONFLICT (user_id,day) DO UPDATE SET count=count+1 WHERE count<?3 RETURNING count').bind(id,day,limit).first(),
returnMessage:(env,id,day)=>env.DB.prepare('UPDATE usage SET count=count-1 WHERE user_id=?1 AND day=?2 AND count>0').bind(id,day).run(),
// ينشئ البروفايل إذا ما كان موجوداً، ينفّذ التعديل (إن وجد)، ويرجع البروفايل
profile:async(env,id,change)=>{
const steps=[env.DB.prepare('INSERT INTO profiles (user_id) VALUES (?1) ON CONFLICT (user_id) DO NOTHING').bind(id)];
if(change)steps.push(change);
steps.push(env.DB.prepare('SELECT '+PROFILE_COLUMNS+' FROM profiles p WHERE user_id=?1').bind(id));
return (await env.DB.batch(steps)).pop().results[0];
},
saveProfile:(env,id,name,bio)=>db.profile(env,id,env.DB.prepare('UPDATE profiles SET display_name=?2,bio=?3 WHERE user_id=?1').bind(id,name,bio)),
saveAvatar:(env,id,bytes)=>db.profile(env,id,env.DB.prepare('UPDATE profiles SET avatar=?2,avatar_version=avatar_version+1 WHERE user_id=?1').bind(id,bytes)),
addXp:(env,id)=>db.profile(env,id,env.DB.prepare('UPDATE profiles SET xp=xp+?2 WHERE user_id=?1').bind(id,XP_PER_MESSAGE)),
raiseLevel:(env,id,level)=>env.DB.prepare('UPDATE profiles SET level=?2 WHERE user_id=?1 AND level<?2').bind(id,level).run(),
publicProfile:(env,publicId)=>env.DB.prepare('SELECT '+PROFILE_COLUMNS+' FROM profiles p WHERE public_id=?1').bind(publicId).first(),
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
comments:async(env,id)=>(await env.DB.prepare('SELECT c.text,c.created_at,a.public_id,a.display_name,a.avatar IS NOT NULL AS has_avatar,a.avatar_version,a.xp,a.rank,'+verifiedOf('a')+' FROM comments c LEFT JOIN profiles a ON a.user_id=c.user_id WHERE c.post_id=?1 ORDER BY c.id DESC LIMIT ?2').bind(id,COMMENTS_SHOWN).all()).results,
addComment:(env,userId,id,text)=>env.DB.prepare('INSERT INTO comments (post_id,user_id,text,created_at) VALUES (?1,?2,?3,?4)').bind(id,userId,text,Date.now()).run(),
// بلاغ واحد لكل مستخدم على المنشور، والبلاغ الجديد يحدّث السبب ويفتحه من جديد. preview نسخة تبقى بعد حذف المحتوى
report:(env,userId,id,reason)=>env.DB.prepare(`INSERT INTO content_reports (type,target_id,target_user_id,reason,reporter_id,preview,created_at)
SELECT 'post',p.id,p.user_id,?3,?2,substr(p.title||' '||p.description,1,?5),?4 FROM posts p WHERE p.id=?1 ${REPORT_AGAIN}`).bind(id,userId,reason,Date.now(),PREVIEW_MAX).run()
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

function hmacKey(env){return signingKey(enc.encode(env.SESSION_SECRET));}

function signingKey(secret){
return crypto.subtle.importKey('raw',secret,{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);
}

function cookie(value,maxAge){
return {'set-cookie':COOKIE+'='+value+'; Path=/api; HttpOnly; Secure; SameSite=Strict; Max-Age='+maxAge};
}

// الكوكي يحمل جلسة لكل حساب محفوظ على الجهاز، مفصولة بعلامة ~ والأولى هي الحساب المفتوح
async function readSessions(request,env){
const m=(request.headers.get('cookie')||'').match(new RegExp('(?:^|;\\s*)'+COOKIE+'=([\\w.~-]+)'));
if(!m)return [];
const key=await hmacKey(env);
return Promise.all(m[1].split('~').slice(0,ACCOUNTS_MAX).map(async token=>{
try{
const [payload,sig]=token.split('.');
if(!await crypto.subtle.verify('HMAC',key,unb64(sig),enc.encode(payload)))return null;
const data=JSON.parse(new TextDecoder().decode(unb64(payload)));
return data.exp>Date.now()?{token,id:data.id,issued:data.iat||data.exp-SESSION_DAYS*DAY}:null;
}catch(e){return null;}
}));
}

function sessionsCookie(list){
return list.length?cookie(list.map(s=>s.token).join('~'),SESSION_DAYS*86400):cookie('',0);
}

// يفتح الحساب ويُبقي الحسابات الأخرى المحفوظة. إذا زادت عن الحد يخرج الأقدم
async function sessionCookie(request,env,userId){
const now=Date.now();
const payload=b64(enc.encode(JSON.stringify({id:userId,iat:now,exp:now+SESSION_DAYS*DAY})));
const sig=b64(await crypto.subtle.sign('HMAC',await hmacKey(env),enc.encode(payload)));
const others=(await readSessions(request,env)).filter(s=>s&&s.id!==userId);
return sessionsCookie([{token:payload+'.'+sig},...others].slice(0,ACCOUNTS_MAX));
}

async function sessionUser(request,env){
const [open]=await readSessions(request,env);
if(!open)return null;
const user=await db.userOfSession(env,open);
// كل مسار يحتاج دخولاً يمر من هنا، فالمحظور يتوقف في كل التطبيق. الرد يلتقطه fetch في آخر الملف
if(user&&user.banned)throw bannedFail(user.ban_reason);
return user;
}

function bannedFail(reason){
return reason?fail(403,'accountBanned',{reason},'BANNED'):fail(403,'accountBannedPlain',{},'BANNED');
}

/* ---------- الإعدادات والحماية التلقائية ----------
الجداول settings وrate_limits وalerts: التفاصيل في migrations/0010_admin.sql */

// خلل الإعدادات لا يوقف التطبيق، بل يرجع للقيم الافتراضية
async function loadSettings(env){
const saved={};
try{
for(const r of (await env.DB.prepare("SELECT key,value FROM settings WHERE key IN ('rules','plans')").all()).results)saved[r.key]=JSON.parse(r.value);
}catch(e){console.error(e);}
return {rules:{...DEFAULT_RULES,...saved.rules},plans:{...DEFAULT_PLANS,...saved.plans}};
}

function dailyLimit(plans,user){
return (Object.hasOwn(plans,user.plan||'')?plans[user.plan]:plans.free).daily+(user.bonus||0);
}

// عنوان الزائر من Cloudflare. في IPv6 نستخدم أول 64 بت لأن المشترك الواحد يملكها كلها
function clientIp(request){
const ip=(request.headers.get('cf-connecting-ip')||'unknown').toLowerCase();
if(!ip.includes(':'))return ip;
const [head,tail]=ip.split('::');
const groups=head?head.split(':'):[];
if(tail!==undefined){
const end=tail?tail.split(':'):[];
while(groups.length+end.length<8)groups.push('0');
groups.push(...end);
}
return groups.slice(0,4).map(g=>g.replace(/^0+(?=.)/,'')).join(':')+'::/64';
}

const limitsDb={
// يحجز محاولة بعملية واحدة ويرجع العدد، أو null إذا وصل الحد. كل محاولة محجوزة تجدد المدة
take:async(env,bucket,duration,limit=Number.MAX_SAFE_INTEGER)=>{
const now=Date.now();
const r=await env.DB.prepare(`INSERT INTO rate_limits (bucket,count,expires_at) VALUES (?1,1,?2) ON CONFLICT (bucket) DO UPDATE SET
count=CASE WHEN expires_at<=?3 THEN 1 ELSE count+1 END,expires_at=excluded.expires_at WHERE expires_at<=?3 OR count<?4 RETURNING count`).bind(bucket,now+duration,now,limit).first();
return r?r.count:null;
},
count:async(env,bucket)=>{
const r=await env.DB.prepare('SELECT count FROM rate_limits WHERE bucket=?1 AND expires_at>?2').bind(bucket,Date.now()).first();
return r?r.count:0;
},
// رسالة مختلفة تبدأ العد من جديد
clearOthers:(env,prefix,bucket)=>env.DB.prepare('DELETE FROM rate_limits WHERE bucket>?1 AND bucket<?2 AND bucket<>?3').bind(prefix+':',prefix+';',bucket).run()
};

async function purgeLimits(env){
try{await env.DB.prepare('DELETE FROM rate_limits WHERE expires_at<=?1').bind(Date.now()).run();}catch(e){console.error(e);}
}

// نفس السبب لنفس المستخدم يزيد عدد التنبيه المفتوح بدل تنبيه جديد. userId قد يكون null
async function addAlert(env,userId,severity,reason){
const old=await env.DB.prepare("UPDATE alerts SET count=count+1 WHERE id=(SELECT id FROM alerts WHERE status='open' AND user_id IS ?1 AND reason=?2 LIMIT 1) RETURNING id").bind(userId,reason).first();
if(!old)await env.DB.prepare('INSERT INTO alerts (user_id,reason,severity,created_at) VALUES (?1,?2,?3,?4)').bind(userId,reason,severity,Date.now()).run();
}

function adminLog(env,action,target,details=''){
return env.DB.prepare('INSERT INTO admin_log (action,target,details,created_at) VALUES (?1,?2,?3,?4)').bind(action,String(target),String(details).slice(0,2000),Date.now());
}

const banUser=(env,id,reason)=>env.DB.prepare('UPDATE users SET banned=1,ban_reason=?2 WHERE id=?1').bind(id,reason||null);

// كلمات مفصولة بفراغ واحد، بلا تشكيل ومع توحيد الحروف المتشابهة
function foldWords(text){
return ' '+text.normalize('NFKC').toLowerCase().replace(/[\p{M}\u0640]/gu,'').replace(/[أإآ]/g,'ا').replace(/ة/g,'ه').replace(/ى/g,'ي').replace(/[^\p{L}\p{N}]+/gu,' ').trim()+' ';
}

// يفحص النص حسب القواعد ويسجل التنبيهات. لا يمنع شيئاً إلا إذا كان auto_ban مفعّلاً: عندها يحظر ويرمي رد الحظر
// isMessage: الرسائل تُفحص أيضاً للسرعة والتكرار
async function protect(env,rules,userId,text,isMessage){
const found=[];
try{
const folded=foldWords(text);
const word=rules.banned_words.find(w=>folded.includes(foldWords(w)));
if(word)found.push(['high','كلمة ممنوعة: '+word]);
if(isMessage&&rules.messages_per_minute){
const n=await limitsDb.take(env,'rate:'+userId+':'+Math.floor(Date.now()/MINUTE),2*MINUTE);
if(n>rules.messages_per_minute)found.push(['medium','رسائل كثيرة في دقيقة واحدة']);
}
if(isMessage&&rules.repeat_message){
const prefix='same:'+userId;
const bucket=prefix+':'+b64(await crypto.subtle.digest('SHA-256',enc.encode(text))).slice(0,22);
await limitsDb.clearOthers(env,prefix,bucket);
if(await limitsDb.take(env,bucket,10*MINUTE)>=rules.repeat_message)found.push(['medium','تكرار نفس الرسالة']);
}
for(const [severity,reason] of found)await addAlert(env,userId,severity,reason);
}catch(e){console.error(e);} // خلل الحماية لا يمنع الرسالة
if(!found.length||!rules.auto_ban)return;
const reason='حظر تلقائي: '+found[0][1];
await env.DB.batch([banUser(env,userId,reason),adminLog(env,'auto_ban',userId,reason)]);
throw bannedFail(reason);
}

/* ---------- الحسابات ---------- */

function cleanUsername(s){return s.normalize('NFKC').trim().toLowerCase();}

const USERNAME=/^[\p{L}\p{N}_.-]{3,20}$/u;

const goodPassword=p=>p.length>=8&&p.length<=128;

async function readCredentials(request){
const text=await request.text();
if(text.length>2000)return null;
try{
const d=JSON.parse(text);
if(typeof d.username!=='string'||typeof d.password!=='string')return null;
return {username:cleanUsername(d.username),password:d.password};
}catch(e){return null;}
}

async function account(env,user,headers,more){
const limit=dailyLimit((await loadSettings(env)).plans,user);
const used=await db.usedOn(env,user.id,today());
let profile=null;
try{
profile=await ownProfile(env,await db.profile(env,user.id));
}catch(e){console.error(e);} // خلل البروفايل ما يمنع الدخول
return json({username:user.username,news:await newsCount(env,user.id),invites:await inviteNews(env,user.id),notices:await noticeCount(env,user.id),remaining:Math.max(0,limit-used),limit,warning:user.pending_warning||null,profile,has_code:await codeState(env,user.id),...more},200,headers);
}

async function register(request,env){
const c=await readCredentials(request);
if(!c)return fail(400,'badData');
if(!USERNAME.test(c.username))return fail(400,'username');
if(!goodPassword(c.password))return fail(400,'password');
const {rules}=await loadSettings(env);
const bucket='signup:'+clientIp(request)+':'+today();
const crowd='حسابات جديدة كثيرة من نفس الشبكة';
if(rules.auto_ban&&rules.accounts_per_ip&&await limitsDb.count(env,bucket)>=rules.accounts_per_ip){
await addAlert(env,null,'medium',crowd);
return fail(429,'signupLimit',{},'SIGNUP_LIMIT');
}
const salt=b64(crypto.getRandomValues(new Uint8Array(16)));
const user=await db.createUser(env,c.username,await hashPassword(c.password,salt),salt);
if(!user)return fail(409,'usernameTaken');
if(rules.accounts_per_ip)try{
if(await limitsDb.take(env,bucket,24*60*MINUTE)>rules.accounts_per_ip)await addAlert(env,user.id,'medium',crowd);
}catch(e){console.error(e);}
let recovery_code=null;
try{
recovery_code=await withNewCode(env,user.id,[]);
}catch(e){console.error(e);} // الحساب أُنشئ، ويمكن إنشاء الرمز لاحقاً من الإعدادات
return account(env,user,await sessionCookie(request,env,user.id),{recovery_code});
}

async function login(request,env){
const c=await readCredentials(request);
if(!c)return fail(400,'badData');
const {rules}=await loadSettings(env);
const bucket='login:'+clientIp(request);
if(rules.auto_ban&&rules.login_fails&&await limitsDb.count(env,bucket)>=rules.login_fails)return fail(429,'loginBlocked',{},'LOGIN_BLOCKED');
const user=c.password.length<=128?await db.userByName(env,c.username):null;
if(!user||!sameText(await hashPassword(c.password,user.salt),user.pass_hash)){
// صاحب الحساب لا يُحظر أبداً بسبب محاولات غيره، بل تتوقف الشبكة مؤقتاً إذا كان auto_ban مفعّلاً
if(rules.login_fails)try{
if(await limitsDb.take(env,bucket,15*MINUTE)>=rules.login_fails)await addAlert(env,user?user.id:null,'high','محاولات دخول خاطئة كثيرة');
}catch(e){console.error(e);}
return fail(401,'login');
}
if(user.banned)return bannedFail(user.ban_reason);
return account(env,user,await sessionCookie(request,env,user.id));
}

// يخرج من الحساب المفتوح فقط، وينتقل إلى الحساب المحفوظ التالي إن وجد
async function logout(request,env){
const rest=(await readSessions(request,env)).slice(1).filter(Boolean);
let next=null;
while(rest.length){
next=await db.userOfSession(env,rest[0]);
if(next&&!next.banned)break;
next=null;
rest.shift();
}
return json({ok:true,username:next&&next.username},200,sessionsCookie(rest));
}

/* رمز الاسترجاع: يظهر للمستخدم مرة واحدة، والقاعدة تحفظ بصمته فقط. SHA-256 تكفي لأن الرمز عشوائي وطويل */

function newCode(){
return [...crypto.getRandomValues(new Uint8Array(CODE_LENGTH))].map(n=>CODE_LETTERS[n%32]).join('');
}

const showCode=code=>code.match(/.{5}/g).join('-');

// يقبل الرمز كما يكتبه الناس: بأحرف صغيرة أو فراغات أو أرقام عربية أو بأحرف متشابهة
function cleanCode(s){
return s.replace(/[٠-٩]/g,d=>d.charCodeAt(0)-0x660).toUpperCase().replace(/[^A-Z0-9]/g,'').replace(/[IL]/g,'1').replace(/O/g,'0');
}

async function codeHash(code){return b64(await crypto.subtle.digest('SHA-256',enc.encode('recovery:'+code)));}

// ينفّذ الخطوات مع رمز جديد بعملية واحدة ويرجع الرمز، أو null إذا لم يُنشأ جدول الرموز بعد
async function withNewCode(env,userId,steps){
const code=newCode();
try{
await env.DB.batch([...steps,db.saveCode(env,userId,await codeHash(code))]);
return showCode(code);
}catch(e){
if(!noTable(e,'recovery_codes'))throw e;
if(steps.length)await env.DB.batch(steps);
return null;
}
}

// هل لدى الحساب رمز؟ null إذا تعذّرت المعرفة، فلا ننبه المستخدم بالخطأ
async function codeState(env,userId){
try{
return await db.hasCode(env,userId);
}catch(e){
console.error(e);
return null;
}
}

/* رمز جديد من الإعدادات، والقديم يتوقف. تبديل الرمز يحتاج كلمة السر.
الرمز الأول لا يحتاجها، حتى لا يفقد الحسابَ من نسيها وهو ما زال داخله */
async function renewCode(request,env){
const user=await sessionUser(request,env);
if(!user)return fail(401,'signInFirst');
const d=await readJson(request,2000);
if(!d)return fail(400,'badData');
if(d.password===undefined){
const code=newCode();
return await db.saveFirstCode(env,user.id,await codeHash(code))?json({recovery_code:showCode(code)},200):fail(409,'hasCode');
}
if(typeof d.password!=='string')return fail(400,'badData');
const wrong=await checkPassword(env,user.id,d.password);
if(wrong)return wrong;
const recovery_code=await withNewCode(env,user.id,[]);
return recovery_code?json({recovery_code},200):fail(500,'server');
}

// كلمة سر جديدة بدون القديمة. الرد نفسه للاسم الخاطئ والرمز الخاطئ، حتى لا يكشف أسماء المستخدمين
async function recover(request,env){
const d=await readJson(request,2000);
if(!d||typeof d.username!=='string'||typeof d.code!=='string'||typeof d.next!=='string')return fail(400,'badData');
if(!goodPassword(d.next))return fail(400,'password');
if(!await limitsDb.take(env,'recover:'+clientIp(request),15*MINUTE,RECOVERY_TRIES))return fail(429,'passwordBlocked');
const old=await codeHash(cleanCode(d.code));
const user=await db.userByCode(env,cleanUsername(d.username),old);
if(!user)return fail(400,'recovery');
if(user.banned)return bannedFail(user.ban_reason);
const code=newCode();
const salt=b64(crypto.getRandomValues(new Uint8Array(16)));
if(!await db.recover(env,user.id,old,await codeHash(code),await hashPassword(d.next,salt),salt))return fail(400,'recovery');
return account(env,user,await sessionCookie(request,env,user.id),{recovery_code:showCode(code)});
}

/* تغيير اسم المستخدم، وكلمة السر التي تطلب كلمة السر الحالية حتى لا يكفي هاتف مفتوح لسرقة الحساب */

// الأيام الباقية حتى يُسمح بالتغيير، و 0 إذا كان مسموحاً الآن
function daysLeft(last,days){
return last?Math.max(0,Math.ceil((last+days*DAY-Date.now())/DAY)):0;
}

async function accountInfo(request,env){
const user=await sessionUser(request,env);
if(!user)return fail(401,'signInFirst');
const c=await db.changes(env,user.id);
return json({username:user.username,has_code:await codeState(env,user.id),name_days:daysLeft(c.name_at,NAME_DAYS),username_days:daysLeft(c.username_at,USERNAME_DAYS)},200);
}

// يرجع رد الخطأ، أو null إذا كانت كلمة السر صحيحة. الخطأ 400 وليس 401 لأن الجلسة نفسها سليمة
async function checkPassword(env,userId,password){
const bucket='password:'+userId;
if(!await limitsDb.take(env,bucket,15*MINUTE,PASSWORD_TRIES))return fail(429,'passwordBlocked');
const saved=await db.passwordOf(env,userId);
if(password.length>128||!sameText(await hashPassword(password,saved.salt),saved.pass_hash))return fail(400,'wrongPassword');
await env.DB.prepare('DELETE FROM rate_limits WHERE bucket=?1').bind(bucket).run();
return null;
}

async function changeUsername(request,env){
const user=await sessionUser(request,env);
if(!user)return fail(401,'signInFirst');
const d=await readJson(request,2000);
if(!d||typeof d.username!=='string')return fail(400,'badData');
const username=cleanUsername(d.username);
if(!USERNAME.test(username))return fail(400,'username');
if(username===user.username)return fail(400,'sameUsername');
const wait=async()=>daysLeft((await db.changes(env,user.id)).username_at,USERNAME_DAYS);
const days=await wait();
if(days)return fail(429,'usernameWait',{n:days});
if(!await db.changeUsername(env,user.id,username)){
const now=await wait();
return now?fail(429,'usernameWait',{n:now}):fail(409,'usernameTaken');
}
return account(env,{...user,username});
}

// يُخرج الحساب من كل الأجهزة الأخرى، ويبقى مفتوحاً على هذا الجهاز
// ويستبدل رمز الاسترجاع، لأن من عرف كلمة السر القديمة قد يكون أنشأ لنفسه رمزاً
async function changePassword(request,env){
const user=await sessionUser(request,env);
if(!user)return fail(401,'signInFirst');
const d=await readJson(request,2000);
if(!d||typeof d.password!=='string'||typeof d.next!=='string')return fail(400,'badData');
if(!goodPassword(d.next))return fail(400,'password');
if(d.next===d.password)return fail(400,'samePassword');
const wrong=await checkPassword(env,user.id,d.password);
if(wrong)return wrong;
const salt=b64(crypto.getRandomValues(new Uint8Array(16)));
const recovery_code=await withNewCode(env,user.id,db.passwordSteps(env,user.id,await hashPassword(d.next,salt),salt));
return json({ok:true,recovery_code},200,await sessionCookie(request,env,user.id));
}

/* تبديل الحسابات: لا يعمل إلا مع حساب سبق الدخول إليه بكلمة سره من نفس الجهاز */

async function savedAccounts(request,env){
const list=await Promise.all((await readSessions(request,env)).map(async s=>{
const user=s&&await db.userOfSession(env,s);
return user&&{...s,user,profile:await db.profile(env,user.id)};
}));
return list[0]?list.filter(Boolean):null;
}

async function listAccounts(request,env){
const list=await savedAccounts(request,env);
if(!list)return fail(401,'signInFirst');
return json({max:ACCOUNTS_MAX,accounts:list.map((a,i)=>({...personView(a.profile),username:a.user.username,current:i===0}))},200);
}

// POST يفتح الحساب، و DELETE يزيله من الجهاز
async function changeAccount(request,env){
const list=await savedAccounts(request,env);
if(!list)return fail(401,'signInFirst');
const id=publicIdFrom(request);
const chosen=list.find(a=>a.profile.public_id===id);
if(!chosen)return fail(404,'noAccount');
const others=list.filter(a=>a!==chosen);
// بدون رمز BANNED، لأن الحساب المفتوح نفسه ليس محظوراً ويبقى مفتوحاً
if(request.method==='POST'&&chosen.user.banned)return chosen.user.ban_reason?fail(403,'accountBanned',{reason:chosen.user.ban_reason}):fail(403,'accountBannedPlain');
if(request.method==='POST')return json({username:chosen.user.username},200,sessionsCookie([chosen,...others]));
if(chosen===list[0])return fail(400,'badData'); // الحساب المفتوح يخرج من /api/logout
return json({ok:true},200,sessionsCookie(others));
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
rank:p.rank,
verified:!!p.verified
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
if(!user)return fail(401,'signInFirst');
return json(await ownProfile(env,await db.profile(env,user.id)),200);
}

async function updateProfile(request,env){
const user=await sessionUser(request,env);
if(!user)return fail(401,'signInFirst');
const text=await request.text();
let d=null;
try{if(text.length<=5000)d=JSON.parse(text);}catch(e){}
if(!d||typeof d.display_name!=='string'||typeof d.bio!=='string')return fail(400,'badData');
const name=cleanText(d.display_name).replace(/\s+/g,' ').trim();
const bio=cleanText(d.bio).replace(/\n{3,}/g,'\n\n').trim();
const nameLength=[...name].length;
if(nameLength<2||nameLength>30||!/[\p{L}\p{N}]/u.test(name))return fail(400,'displayName');
if([...bio].length>160)return fail(400,'bio');
const old=(await db.profile(env,user.id)).display_name;
// اختيار الاسم أول مرة، أو تعديل النبذة وحدها، لا يبدأ مدة الانتظار
if(!old||old===name)return json(await ownProfile(env,await db.saveProfile(env,user.id,name,bio)),200);
if(!await db.rename(env,user.id,name,bio))return fail(429,'displayNameWait',{n:daysLeft((await db.changes(env,user.id)).name_at,NAME_DAYS)});
return json(await ownProfile(env,await db.profile(env,user.id)),200);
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
const big=()=>fail(413,'imageTooBig',{max:max/1024});
if(request.headers.get('content-type')!=='image/jpeg')return fail(415,'imageType');
if(Number(request.headers.get('content-length'))>max)return big();
const bytes=new Uint8Array(await request.arrayBuffer());
if(bytes.length>max)return big();
const size=jpegSize(bytes);
if(!size)return fail(415,'imageInvalid');
if(size.width!==width||size.height!==height)return fail(400,'imageSize',{width,height});
return bytes;
}

async function uploadAvatar(request,env){
const user=await sessionUser(request,env);
if(!user)return fail(401,'signInFirst');
const bytes=await readJpeg(request,AVATAR_SIZE,AVATAR_SIZE,AVATAR_MAX);
if(bytes instanceof Response)return bytes;
return json(await ownProfile(env,await db.saveAvatar(env,user.id,bytes)),200);
}

async function uploadCover(request,env){
const user=await sessionUser(request,env);
if(!user)return fail(401,'signInFirst');
const bytes=await readJpeg(request,COVER_WIDTH,COVER_HEIGHT,COVER_MAX);
if(bytes instanceof Response)return bytes;
await db.saveCover(env,user.id,bytes);
return json(await ownProfile(env,await db.profile(env,user.id)),200);
}

async function deleteCover(request,env){
const user=await sessionUser(request,env);
if(!user)return fail(401,'signInFirst');
await db.deleteCover(env,user.id);
return json(await ownProfile(env,await db.profile(env,user.id)),200);
}

async function deleteAvatar(request,env){
const user=await sessionUser(request,env);
if(!user)return fail(401,'signInFirst');
return json(await ownProfile(env,await db.saveAvatar(env,user.id,null)),200);
}

function publicIdFrom(request){
const id=new URL(request.url).searchParams.get('id')||'';
return /^[0-9a-f]{16}$/.test(id)?id:null;
}

async function getPublicProfile(request,env){
const id=publicIdFrom(request);
const p=id&&await db.publicProfile(env,id);
return p?json({...publicView(p),cover:await coverUrl(env,id)},200):fail(404,'noProfile');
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
return row?jpegResponse(row.avatar):fail(404,'noImage');
}

async function getCover(request,env){
const id=publicIdFrom(request);
const row=id&&await db.cover(env,id);
return row?jpegResponse(row.image):fail(404,'noImage');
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
return {public_id:r.public_id,display_name:r.display_name,avatar:avatarUrl(r),level:levelFor(r.xp||0),rank:r.rank||DEFAULT_RANK,verified:!!r.verified};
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
if(author!==null&&!/^[0-9a-f]{16}$/.test(author))return fail(404,'noProfile');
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
if(!rows.length)return fail(404,'noPost');
const [root,...rest]=rows.map(postView);
return json({posts:[root,...rest.reverse()]},200);
}

async function getWork(request,env){
const id=publicIdFrom(request);
const w=id&&await db.work(env,await viewerId(request,env),id);
return w?json(w,200):fail(404,'noPost');
}

async function getPost(request,env){
const id=publicIdFrom(request);
const r=id&&await db.post(env,await viewerId(request,env),id);
if(!r)return fail(404,'noPost');
return json({
...postView(r),
content:r.content,
remix_of:r.remix_id?{id:r.remix_id,title:r.remix_title}:null,
comment_list:await commentsView(env,id)
},200);
}

async function createPost(request,env){
const user=await sessionUser(request,env);
if(!user)return fail(401,'signInFirst');
// النص داخل JSON يكبر بسبب رموز الهروب، والحد الفعلي يُفحص على المحتوى نفسه
const d=await readJson(request,POST_MAX*3);
if(!d)return fail(400,'badOrBigData');
if(['type','title','description','content','visibility'].some(k=>typeof d[k]!=='string'))return fail(400,'badData');
const title=oneLine(d.title);
const description=plainText(d.description).replace(/\n{3,}/g,'\n\n');
const content=d.content.trim();
const titleLength=[...title].length;
if(titleLength<3||titleLength>60)return fail(400,'postTitle');
if([...description].length>200)return fail(400,'postDesc');
if(!['public','friends','private'].includes(d.visibility))return fail(400,'postVisibility');
if(enc.encode(content).length>POST_MAX)return fail(413,'workTooBig');
if(!validWork(d.type,content))return fail(415,'workType');
let remix=null;
if(typeof d.remix_of==='string'&&await db.canSee(env,user.id,d.remix_of))remix=d.remix_of;
await protect(env,(await loadSettings(env)).rules,user.id,title+'\n'+description,false);
// العدّاد بنفس جدول usage وبمفتاح منفصل عن الرسائل، حتى لا يفيد حذف المنشور بتجاوز الحد
const day='posts:'+today();
if(!await db.takeMessage(env,user.id,day,POSTS_PER_DAY))return fail(429,'postLimit',{limit:POSTS_PER_DAY},'POST_LIMIT');
try{
return json(await db.createPost(env,user.id,{type:d.type,title,description,content,visibility:d.visibility,remix_of:remix}),201);
}catch(e){
await db.returnMessage(env,user.id,day);
throw e;
}
}

async function deletePost(request,env){
const user=await sessionUser(request,env);
if(!user)return fail(401,'signInFirst');
const id=publicIdFrom(request);
return id&&await db.deletePost(env,user.id,id)?json({ok:true},200):fail(404,'notYourPost');
}

// للعمليات التي تحتاج دخولاً ومنشوراً يحق للمستخدم رؤيته
function onPost(work){
return async(request,env)=>{
const user=await sessionUser(request,env);
if(!user)return fail(401,'signInFirst');
const id=publicIdFrom(request);
if(!id||!await db.canSee(env,user.id,id))return fail(404,'noPost');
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
if(!d||typeof d.text!=='string')return fail(400,'badData');
const text=plainText(d.text).replace(/\n{3,}/g,'\n\n');
if(!text||[...text].length>500)return fail(400,'comment');
await protect(env,(await loadSettings(env)).rules,user.id,text,false);
await db.addComment(env,user.id,id,text);
waitUntil(pushComment(request,env,user.id,id,text));
return json({comment_list:await commentsView(env,id)},201);
});

const reportPost=onPost(async(request,env,user,id)=>{
const d=await readJson(request,10000);
if(!d||typeof d.reason!=='string')return fail(400,'badData');
const reason=oneLine(d.reason);
const length=[...reason].length;
if(length<3||length>300)return fail(400,'report');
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
return user?json({works:await worksDb.list(env,user.id)},200):fail(401,'signInFirst');
}

async function saveWork(request,env){
const user=await sessionUser(request,env);
if(!user)return fail(401,'signInFirst');
const d=await readJson(request,POST_MAX*3);
if(!d||['type','title','content'].some(k=>typeof d[k]!=='string'))return fail(400,'badOrBigData');
const content=d.content.trim();
if(enc.encode(content).length>POST_MAX)return fail(413,'workTooBig');
if(!validWork(d.type,content))return fail(415,'workType');
const title=[...oneLine(d.title)].slice(0,60).join('').trim()||'—';
if(!await db.takeMessage(env,user.id,'works:'+today(),WORKS_PER_DAY))return fail(429,'workLimit',{},'WORK_LIMIT');
await worksDb.save(env,user.id,{type:d.type,title,content});
return json({ok:true},201);
}

async function getWorkOfMine(request,env){
const user=await sessionUser(request,env);
if(!user)return fail(401,'signInFirst');
const id=workIdFrom(request);
const work=id&&await worksDb.one(env,user.id,id);
return work?json(work,200):fail(404,'noWork');
}

async function deleteWork(request,env){
const user=await sessionUser(request,env);
if(!user)return fail(401,'signInFirst');
const id=workIdFrom(request);
return id&&await worksDb.remove(env,user.id,id)?json({ok:true},200):fail(404,'noWork');
}

/* ---------- القصص ----------
الجداول stories وstory_parts وstory_views وstory_likes: التفاصيل في migrations/0006_works_stories.sql
القصة إما نسخة من عمل بمكتبة صاحبها، أو صورة/فيديو من جهازه مقسّم قطعاً نصية (base64) في story_parts.
الصورة والفيديو تبقى ready=0 ولا يراها أحد حتى تصل كل القطع.
كل قراءة تشترط expires_at، فالمنتهي لا يظهر أبداً حتى قبل أن يُحذف */

// البلاغات في migrations/0009_story_reports.sql: القصة تختفي فوراً عمن أبلغ عنها، وعن الجميع (ما عدا صاحبها) بعد بلاغات STORY_HIDE_REPORTS أشخاص
const STORY_ALLOWED=`(s.user_id=?1 OR (NOT EXISTS(SELECT 1 FROM story_reports r WHERE r.story_id=s.id AND r.reporter_id=?1)
AND (SELECT COUNT(*) FROM story_reports r WHERE r.story_id=s.id)<${STORY_HIDE_REPORTS}))`;
const STORY_VISIBLE=visible('s')+' AND '+STORY_ALLOWED+' AND s.ready=1 AND s.expires_at>?2'; // ?1 = المشاهد، ?2 = الآن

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
LEFT JOIN stories s ON s.user_id=p.user_id AND s.ready=1 AND s.expires_at>?2 AND ${STORY_ALLOWED}
WHERE f.status='accepted' AND (f.requester_id=?1 OR f.addressee_id=?1) ORDER BY s.created_at,s.id`).bind(me,Date.now()).all()).results,
one:(env,viewer,id)=>env.DB.prepare('SELECT s.id,s.type,s.content,s.mime,s.parts FROM stories s WHERE s.id=?3 AND '+STORY_VISIBLE).bind(viewer,Date.now(),id).first(),
// مشاهدة صاحب القصة لا تُحسب، وكل شخص يُحسب مرة واحدة بوقت أول مشاهدة
view:(env,viewer,id)=>env.DB.prepare('INSERT INTO story_views (story_id,user_id,viewed_at) SELECT s.id,?1,?2 FROM stories s WHERE s.id=?3 AND s.user_id<>?1 AND '+STORY_VISIBLE+' ON CONFLICT (story_id,user_id) DO NOTHING').bind(viewer,Date.now(),id),
// الإعجاب يعني أيضاً أنه شاهد
like:(env,viewer,id)=>env.DB.batch([storiesDb.view(env,viewer,id),
env.DB.prepare('INSERT INTO story_likes (story_id,user_id,created_at) SELECT s.id,?1,?2 FROM stories s WHERE s.id=?3 AND s.user_id<>?1 AND '+STORY_VISIBLE+' ON CONFLICT (story_id,user_id) DO NOTHING').bind(viewer,Date.now(),id)]),
unlike:(env,viewer,id)=>env.DB.prepare('DELETE FROM story_likes WHERE story_id=?1 AND user_id=?2').bind(id,viewer).run(),
// سجل البلاغ يبقى بعد اختفاء القصة، حتى يُعرف من تتكرر عليه البلاغات
// نسخة الإدارة تُكتب أولاً، لأن القصة تختفي عن المبلِّغ بعد تسجيل بلاغه في story_reports
report:async(env,viewer,id,reason)=>(await env.DB.batch([
env.DB.prepare(`INSERT INTO content_reports (type,target_id,target_user_id,reason,reporter_id,preview,created_at)
SELECT CASE WHEN s.type IN ('image','video') THEN 'media' ELSE 'story' END,s.id,s.user_id,?4,?1,CASE s.type WHEN 'image' THEN 'صورة' WHEN 'video' THEN 'فيديو' ELSE substr(s.content,1,?5) END,?2
FROM stories s WHERE s.id=?3 AND s.user_id<>?1 AND ${STORY_VISIBLE} ${REPORT_AGAIN}`).bind(viewer,Date.now(),id,reason,PREVIEW_MAX),
env.DB.prepare('INSERT INTO story_reports (story_id,story_type,reporter_id,reported_id,reason,created_at) SELECT s.id,s.type,?1,s.user_id,?4,?2 FROM stories s WHERE s.id=?3 AND s.user_id<>?1 AND '+STORY_VISIBLE+' ON CONFLICT (story_id,reporter_id) DO NOTHING RETURNING id').bind(viewer,Date.now(),id,reason)
]))[1].results.length>0,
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
if(!author)return fail(404,'noProfile');
return json({stories:(await storiesDb.of(env,viewer,author)).map(storyView)},200);
}
if(!viewer)return fail(401,'signInFirst');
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
if(!user)return fail(401,'signInFirst');
const d=await readJson(request,1000);
if(!d)return fail(400,'badData');
const media=d.mime!==undefined;
if(media?!Object.hasOwn(MEDIA_PARTS,d.mime)||!Number.isSafeInteger(d.parts)||d.parts<1:!Number.isSafeInteger(d.work_id))return fail(400,'badData');
if(media&&d.parts>MEDIA_PARTS[d.mime])return fail(413,'fileTooBig');
if(!['public','friends'].includes(d.visibility))return fail(400,'storyVisibility');
const day='stories:'+today();
if(!await db.takeMessage(env,user.id,day,STORIES_PER_DAY))return fail(429,'storyLimit',{limit:STORIES_PER_DAY},'STORY_LIMIT');
let made=null;
try{
made=await (media?storiesDb.createMedia(env,user.id,d,d.visibility):storiesDb.create(env,user.id,d.work_id,d.visibility));
}finally{
if(!made)await db.returnMessage(env,user.id,day);
}
if(made)return json(made,201);
return media?fail(507,'storyFull',{},'STORY_FULL'):fail(404,'noWork');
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
if(!user)return fail(401,'signInFirst');
const id=publicIdFrom(request),n=partFrom(request);
if(Number(request.headers.get('content-length'))>PART_MAX)return fail(413,'fileTooBig');
const draft=id&&n!==null&&await storiesDb.draft(env,user.id,id);
if(!draft||n>=draft.parts)return fail(404,'uploadExpired');
const data=await request.text();
if(data.length>PART_MAX)return fail(413,'fileTooBig');
if(data.length<16||data.length%4||!/^[A-Za-z0-9+/]+={0,2}$/.test(data)||(n===0&&!validMedia(draft.mime,data)))return fail(415,'fileInvalid');
return json({ready:await storiesDb.addPart(env,user.id,id,n,data)},200);
});

// يرجع نصاً فقط، فلا يمكن فتح الرابط كصفحة
const getStoryPart=story(async(request,env)=>{
const id=publicIdFrom(request),n=partFrom(request);
const data=id&&n!==null&&await storiesDb.part(env,await viewerId(request,env),id,n);
return data?json({data},200):fail(404,'noStory');
});

const getStory=story(async(request,env)=>{
const id=publicIdFrom(request);
const s=id&&await storiesDb.one(env,await viewerId(request,env),id);
return s?json(s,200):fail(404,'noStory');
});

const viewStory=story(async(request,env)=>{
const user=await sessionUser(request,env);
if(!user)return fail(401,'signInFirst');
const id=publicIdFrom(request);
if(id)await storiesDb.view(env,user.id,id).run();
return json({ok:true},200);
});

const reportStory=story(async(request,env)=>{
const user=await sessionUser(request,env);
if(!user)return fail(401,'signInFirst');
const d=await readJson(request,10000);
if(!d||typeof d.reason!=='string')return fail(400,'badData');
const reason=oneLine(d.reason);
const length=[...reason].length;
if(length<3||length>300)return fail(400,'report');
const id=publicIdFrom(request);
return id&&await storiesDb.report(env,user.id,id,reason)?json({ok:true},201):fail(404,'noStory');
});

const likeStory=story(async(request,env)=>{
const user=await sessionUser(request,env);
if(!user)return fail(401,'signInFirst');
const id=publicIdFrom(request);
const s=id&&await storiesDb.one(env,user.id,id);
if(!s)return fail(404,'noStory');
const on=request.method==='POST';
await (on?storiesDb.like:storiesDb.unlike)(env,user.id,id);
return json({liked:on},200);
});

// لصاحب القصة فقط، وغيره يشوف "غير موجود"
const storyViewers=story(async(request,env)=>{
const user=await sessionUser(request,env);
if(!user)return fail(401,'signInFirst');
const id=publicIdFrom(request);
if(!id||!await storiesDb.mine(env,user.id,id))return fail(404,'notYourStory');
return json({viewers:(await storiesDb.viewers(env,id)).map(v=>({...personView(v),viewed_at:v.viewed_at,liked:!!v.liked}))},200);
});

const deleteStory=story(async(request,env)=>{
const user=await sessionUser(request,env);
if(!user)return fail(401,'signInFirst');
const id=publicIdFrom(request);
const gone=id&&await storiesDb.remove(env,user.id,id);
if(!gone)return fail(404,'notYourStory');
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
search:async(env,me,text)=>(await env.DB.prepare('SELECT '+PROFILE_COLUMNS+' FROM profiles p WHERE user_id<>?1 AND (public_id=lower(?2) OR instr('+foldSql('display_name')+','+foldSql('?2')+')>0) ORDER BY public_id=lower(?2) DESC,length(display_name),display_name LIMIT 20').bind(me,text).all()).results
};

// نفس معلومات الصفحة العامة مع المعرّف العام، بدون اسم المستخدم ولا رقمه
function personView(p){
return {...publicView(p),public_id:p.public_id};
}

async function getFriends(request,env){
const user=await sessionUser(request,env);
if(!user)return fail(401,'signInFirst');
const [friends,incoming,outgoing]=await friendsDb.lists(env,user.id);
const threads=new Map();
try{
for(const t of await messagesDb.threads(env,user.id))threads.set(t.public_id,{text:t.text,created_at:t.created_at,mine:!!t.mine,unread:t.unread});
}catch(e){console.error(e);}
return json({friends:friends.map(p=>({...personView(p),last:threads.get(p.public_id)||null})),incoming:incoming.map(personView),outgoing:outgoing.map(personView)},200);
}

async function friendStatus(request,env){
const user=await sessionUser(request,env);
if(!user)return fail(401,'signInFirst');
const id=publicIdFrom(request);
const other=id&&await friendsDb.userId(env,id);
if(!other)return fail(404,'noUser');
return json({state:(await friendsDb.relation(env,user.id,other)).state},200);
}

async function searchUsers(request,env){
const user=await sessionUser(request,env);
if(!user)return fail(401,'signInFirst');
const q=cleanText(new URL(request.url).searchParams.get('q')||'').replace(/\s+/g,' ').trim();
const length=[...q].length;
if(length<2||length>30)return fail(400,'search');
return json({users:(await friendsDb.search(env,user.id,q)).map(personView)},200);
}

// الحالة المتوقعة بعد نجاح كل عملية
const FRIEND_ACTIONS={add:'outgoing',accept:'friends',reject:'none',cancel:'none',remove:'none'};

async function changeFriend(request,env){
const user=await sessionUser(request,env);
if(!user)return fail(401,'signInFirst');
const text=await request.text();
let d=null;
try{if(text.length<=500)d=JSON.parse(text);}catch(e){}
if(!d||typeof d.id!=='string'||!/^[0-9a-f]{16}$/.test(d.id)||typeof d.action!=='string'||!Object.hasOwn(FRIEND_ACTIONS,d.action))return fail(400,'badData');
const other=await friendsDb.userId(env,d.id);
if(!other)return fail(404,'noUser');
if(other===user.id)return fail(400,'addSelf');

const {state,full}=await friendsDb[d.action](env,user.id,other);
if(state===FRIEND_ACTIONS[d.action]){
if(d.action==='add')waitUntil(push(request,env,user.id,other,'request',{}));
return json({state},200);
}
if(d.action==='add'&&state==='none'){
if(full)return fail(409,'friendsFull',{max:MAX_FRIENDS},'FRIENDS_FULL');
return fail(429,'requestLimit',{limit:FRIEND_REQUESTS_PER_DAY},'FRIEND_REQUEST_LIMIT');
}
if(d.action==='add'&&state==='incoming')return fail(409,'hasRequest');
if(d.action==='accept'&&state==='incoming')return fail(409,full?'friendsFull':'otherFull',{max:MAX_FRIENDS},'FRIENDS_FULL');
return fail(409,'friendChanged');
}

/* ---------- الرسائل بين الأصدقاء ----------
جدول messages: التفاصيل في migrations/0005_messages.sql
القراءة والإرسال للأصدقاء المقبولين فقط. إلغاء الصداقة يخفي المحادثة عن الطرفين */

// ?1 = المستخدم الحالي، ?2 = الطرف الآخر
const TALK='min(m.sender_id,m.receiver_id)=min(?1,?2) AND max(m.sender_id,m.receiver_id)=max(?1,?2)';
const ARE_FRIENDS="EXISTS(SELECT 1 FROM friendships f WHERE f.status='accepted' AND min(f.requester_id,f.addressee_id)=min(?1,?2) AND max(f.requester_id,f.addressee_id)=max(?1,?2))";
// آخر رسالة أرسلتها في الوقت ?4، لربطها بمرفقها داخل العملية نفسها
const LAST_MESSAGE=`(SELECT m.id FROM messages m WHERE ${TALK} AND m.sender_id=?1 AND m.created_at=?4 ORDER BY m.id DESC LIMIT 1)`;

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
send:(env,me,other,text)=>env.DB.prepare('INSERT INTO messages (sender_id,receiver_id,text,created_at) VALUES (?1,?2,?3,?4)').bind(me,other,text,Date.now()).run(),
// نسخة من عمل بمكتبتي. الرسالة والنسخة بعملية واحدة
shareWork:async(env,me,other,work)=>{
const now=Date.now();
const r=await env.DB.batch([
env.DB.prepare(`INSERT INTO messages (sender_id,receiver_id,text,created_at) SELECT ?1,?2,?5||w.title,?4 FROM works w WHERE w.id=?3 AND w.user_id=?1 AND ${ARE_FRIENDS} RETURNING text`).bind(me,other,work,now,WORK_MARK),
env.DB.prepare(`INSERT INTO message_works (message_id,type,title,content) SELECT m.id,w.type,w.title,w.content FROM messages m JOIN works w ON w.id=?3 AND w.user_id=?1
WHERE m.id=${LAST_MESSAGE} ON CONFLICT DO NOTHING`).bind(me,other,work,now)
]);
return r[0].results[0]||null;
},
work:(env,me,other,id)=>env.DB.prepare('SELECT x.type,x.content FROM messages m JOIN message_works x ON x.message_id=m.id WHERE m.id=?3 AND '+TALK).bind(me,other,id).first(),
// العدّاد يخبر الجهاز الآخر أن رسالة حُذفت، مثل removals في القنوات
removals:async(env,me,other)=>{
try{
return await env.DB.prepare('SELECT count FROM message_removals WHERE low_id=min(?1,?2) AND high_id=max(?1,?2)').bind(me,other).first('count')||0;
}catch(e){
if(!noTable(e,'message_removals'))throw e;
return 0;
}
},
// كل شخص يحذف رسائله فقط
remove:async(env,me,other,id)=>(await env.DB.batch([
env.DB.prepare(COUNT_REMOVAL+'m.id=?1 AND m.sender_id=?2 AND m.receiver_id=?3'+COUNT_MORE).bind(id,me,other),
env.DB.prepare('DELETE FROM messages WHERE id=?1 AND sender_id=?2 AND receiver_id=?3 RETURNING id').bind(id,me,other)
]))[1].results.length>0,
// dm- يميز رسائل الأصدقاء عن رسائل القنوات في جدول البلاغات. يُبلَّغ عن رسالة وصلتني فقط
report:(env,me,other,id,reason,media)=>env.DB.prepare(`INSERT INTO content_reports (type,target_id,target_user_id,reason,reporter_id,preview,created_at)
SELECT ?5,COALESCE(?6,'dm-'||m.id),m.sender_id,?4,?1,substr(COALESCE(?7,m.text),1,?9),?8 FROM messages m WHERE m.id=?3 AND m.receiver_id=?1 AND m.sender_id=?2
${REPORT_AGAIN} RETURNING id`).bind(me,other,id,reason,...reportTarget(media),Date.now(),PREVIEW_MAX).first()
};

const COUNT_REMOVAL='INSERT INTO message_removals (low_id,high_id,count) SELECT min(m.sender_id,m.receiver_id),max(m.sender_id,m.receiver_id),1 FROM messages m WHERE ';
const COUNT_MORE=' ON CONFLICT (low_id,high_id) DO UPDATE SET count=count+1';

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
if(!user)return fail(401,'signInFirst');
return json({news:await newsCount(env,user.id),invites:await inviteNews(env,user.id),notices:await noticeCount(env,user.id)},200);
}

/* ---------- الإشعارات ----------
لا نحفظ الإشعارات، بل نقرأها من الجداول الأصلية، فما حُذف أو أُخفي يختفي من هنا وحده.
notice_reads يحفظ آخر مرة فتح فيها المستخدم الصفحة: التفاصيل في migrations/0013_notices.sql */

const NOTICE_PERSON='a.public_id,a.display_name,a.avatar IS NOT NULL AS has_avatar,a.avatar_version,a.xp,a.rank,'+verifiedOf('a');

// ?1 = المستخدم، ?2 = الأحدث من هذا الوقت فقط. كل استعلام يرجع user_id صاحب الفعل والوقت time
const NOTICES={
comment:`SELECT c.user_id,c.created_at AS time,p.id AS target,p.title,substr(c.text,1,100) AS text,1 AS n FROM posts p JOIN comments c ON c.post_id=p.id
WHERE p.user_id=?1 AND c.user_id<>?1 AND c.created_at>?2`,
// إعجابات المنشور الواحد إشعار واحد. SQLite يأخذ user_id من صف MAX نفسه
like:`SELECT l.user_id,MAX(l.created_at) AS time,p.id AS target,p.title,NULL AS text,COUNT(*) AS n FROM posts p JOIN likes l ON l.post_id=p.id
WHERE p.user_id=?1 AND l.user_id<>?1 AND l.created_at>?2 GROUP BY p.id`,
remix:`SELECT q.user_id,q.created_at AS time,q.id AS target,q.title,NULL AS text,1 AS n FROM posts p JOIN posts q ON q.remix_of=p.id
WHERE p.user_id=?1 AND q.user_id<>?1 AND q.created_at>?2 AND ${visible('q')}`,
request:"SELECT f.requester_id AS user_id,f.created_at AS time,NULL AS target,NULL AS title,NULL AS text,1 AS n FROM friendships f WHERE f.addressee_id=?1 AND f.status='pending' AND f.created_at>?2",
message:`SELECT m.sender_id AS user_id,MAX(m.created_at) AS time,NULL AS target,NULL AS title,substr(m.text,1,100) AS text,COUNT(*) AS n FROM messages m
WHERE m.receiver_id=?1 AND m.read_at IS NULL AND m.created_at>?2 AND EXISTS(SELECT 1 FROM friendships f WHERE f.status='accepted'
AND ((f.requester_id=?1 AND f.addressee_id=m.sender_id) OR (f.requester_id=m.sender_id AND f.addressee_id=?1))) GROUP BY m.sender_id`,
invite:'SELECT i.created_by AS user_id,i.created_at AS time,NULL AS target,s.name AS title,NULL AS text,1 AS n FROM invites i JOIN servers s ON s.id=i.server_id WHERE i.user_id=?1 AND i.created_at>?2'
};

const noticesDb={
// خلل نوع واحد لا يخفي بقية الأنواع
list:async(env,userId,since)=>(await Promise.all(Object.entries(NOTICES).map(async([kind,query])=>{
try{
const rows=(await env.DB.prepare(`SELECT x.*,${NOTICE_PERSON} FROM (${query} ORDER BY time DESC LIMIT ?3) x LEFT JOIN profiles a ON a.user_id=x.user_id`).bind(userId,since,NOTICES_SHOWN).all()).results;
return rows.map(r=>({...r,kind}));
}catch(e){
console.error(e);
return [];
}
}))).flat().sort((a,b)=>b.time-a.time),
seenAt:async(env,userId)=>{
const r=await env.DB.prepare('SELECT seen_at FROM notice_reads WHERE user_id=?1').bind(userId).first();
return r?r.seen_at:Date.now()-NOTICES_NEW;
},
see:(env,userId,time)=>env.DB.prepare('INSERT INTO notice_reads (user_id,seen_at) VALUES (?1,?2) ON CONFLICT (user_id) DO UPDATE SET seen_at=max(seen_at,excluded.seen_at)').bind(userId,time).run()
};

// 0 إذا تعذّرت المعرفة (أو لم يُنشأ الجدول بعد)، فلا تتعطل بقية الصفحة
async function noticeCount(env,userId){
try{
return (await noticesDb.list(env,userId,await noticesDb.seenAt(env,userId))).length;
}catch(e){
console.error(e);
return 0;
}
}

async function getNotices(request,env){
const user=await sessionUser(request,env);
if(!user)return fail(401,'signInFirst');
const now=Date.now();
let seen=now;
try{seen=await noticesDb.seenAt(env,user.id);}catch(e){console.error(e);}
const list=(await noticesDb.list(env,user.id,0)).slice(0,NOTICES_SHOWN);
return json({now,notices:list.map(r=>({kind:r.kind,time:r.time,fresh:r.time>seen,target:r.target,title:r.title,text:r.text,n:r.n,who:authorView(r)}))},200);
}

// until هو وقت القائمة التي رآها المستخدم، فما وصل بعدها يبقى جديداً
async function seeNotices(request,env){
const user=await sessionUser(request,env);
if(!user)return fail(401,'signInFirst');
const d=await readJson(request,200);
if(!d||!Number.isSafeInteger(d.until)||d.until<0)return fail(400,'badData');
await noticesDb.see(env,user.id,Math.min(d.until,Date.now()));
return json({ok:true},200);
}

/* ---------- إشعارات الهاتف (Web Push) ----------
الجدولان push_keys وpush_devices: التفاصيل في migrations/0014_push.sql
المحتوى مشفّر للجهاز نفسه (RFC 8291)، فخدمة المتصفح التي توصله لا تقرأه.
مفتاح السيرفر يُنشأ مرة واحدة وحده. حذفه يوقف كل الأجهزة حتى تُفعّل من جديد */

const DEVICES_MAX=10;
// خدمات المتصفحات المعروفة فقط، حتى لا يُستخدم السيرفر لإرسال طلبات إلى مواقع أخرى
const PUSH_HOSTS=/^(fcm\.googleapis\.com|([a-z0-9-]+\.)+(push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com))$/;
// لكل مرسل ومستقبل: [العدد، المدة]، حتى لا يُزعج أحد هاتف غيره بالتكرار
const PUSH_LIMITS={message:[30,10*MINUTE],comment:[10,10*MINUTE],request:[1,24*60*MINUTE],invite:[3,24*60*MINUTE],hello:[5,10*MINUTE]};

const pushDb={
key:env=>env.DB.prepare('SELECT public_key,private_key FROM push_keys WHERE id=1').first(),
addKey:(env,open,secret)=>env.DB.prepare('INSERT INTO push_keys (id,public_key,private_key) VALUES (1,?1,?2) ON CONFLICT (id) DO NOTHING').bind(open,secret).run(),
// الجهاز لحساب واحد: الحساب المفتوح فيه الآن
add:(env,userId,d)=>env.DB.batch([
env.DB.prepare('INSERT INTO push_devices (endpoint,user_id,p256dh,auth,lang,created_at) VALUES (?1,?2,?3,?4,?5,?6) ON CONFLICT (endpoint) DO UPDATE SET user_id=excluded.user_id,p256dh=excluded.p256dh,auth=excluded.auth,lang=excluded.lang,created_at=excluded.created_at').bind(d.endpoint,userId,d.p256dh,d.auth,d.lang,Date.now()),
env.DB.prepare('DELETE FROM push_devices WHERE user_id=?1 AND endpoint NOT IN (SELECT endpoint FROM push_devices WHERE user_id=?1 ORDER BY created_at DESC LIMIT ?2)').bind(userId,DEVICES_MAX)
]),
remove:(env,userId,endpoint)=>env.DB.prepare('DELETE FROM push_devices WHERE endpoint=?1 AND user_id=?2').bind(endpoint,userId).run(),
// تغيير كلمة السر يُخرج الأجهزة الأخرى، فيتوقف الإرسال إليها أيضاً
of:async(env,userId)=>(await env.DB.prepare(`SELECT d.* FROM push_devices d JOIN users u ON u.id=d.user_id WHERE d.user_id=?1 AND u.banned=0
AND d.created_at>=COALESCE((SELECT password_at FROM account_changes WHERE user_id=?1),0)`).bind(userId).all()).results
};

async function serverKey(env){
let key=await pushDb.key(env);
if(key)return key;
const pair=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
await pushDb.addKey(env,b64(await crypto.subtle.exportKey('raw',pair.publicKey)),JSON.stringify(await crypto.subtle.exportKey('jwk',pair.privateKey)));
return pushDb.key(env); // قد يكون طلب آخر سبقنا وحفظ مفتاحه
}

async function hkdf(salt,secret,info,length){
const key=await crypto.subtle.importKey('raw',secret,'HKDF',false,['deriveBits']);
return crypto.subtle.deriveBits({name:'HKDF',hash:'SHA-256',salt,info},key,length*8);
}

function joinBytes(...parts){
return new Uint8Array(parts.flatMap(p=>[...new Uint8Array(p)]));
}

const P256={name:'ECDH',namedCurve:'P-256'};

async function pushBody(device,text){
const theirs=unb64(device.p256dh);
const pair=await crypto.subtle.generateKey(P256,true,['deriveBits']);
const mine=await crypto.subtle.exportKey('raw',pair.publicKey);
const shared=await crypto.subtle.deriveBits({name:'ECDH',public:await crypto.subtle.importKey('raw',theirs,P256,false,[])},pair.privateKey,256);
const secret=await hkdf(unb64(device.auth),shared,joinBytes(enc.encode('WebPush: info\0'),theirs,mine),32);
const salt=crypto.getRandomValues(new Uint8Array(16));
const key=await crypto.subtle.importKey('raw',await hkdf(salt,secret,enc.encode('Content-Encoding: aes128gcm\0'),16),'AES-GCM',false,['encrypt']);
const iv=await hkdf(salt,secret,enc.encode('Content-Encoding: nonce\0'),12);
// بعد الملح: حجم السجل 4096، ثم طول المفتاح 65. والرقم 2 يعني آخر سجل
return joinBytes(salt,[0,0,16,0,65],mine,await crypto.subtle.encrypt({name:'AES-GCM',iv},key,joinBytes(enc.encode(text),[2])));
}

async function pushToken(key,site,endpoint){
const part=o=>b64(enc.encode(JSON.stringify(o)));
const text=part({typ:'JWT',alg:'ES256'})+'.'+part({aud:new URL(endpoint).origin,exp:Math.floor(Date.now()/1000)+12*3600,sub:site});
const secret=await crypto.subtle.importKey('jwk',JSON.parse(key.private_key),{name:'ECDSA',namedCurve:'P-256'},false,['sign']);
return text+'.'+b64(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},secret,enc.encode(text)));
}

async function pushDevice(env,key,site,device,note){
const r=await fetch(device.endpoint,{
method:'POST',
redirect:'manual',
signal:AbortSignal.timeout(10000),
headers:{
'Authorization':`vapid t=${await pushToken(key,site,device.endpoint)},k=${key.public_key}`,
'Content-Encoding':'aes128gcm',
'Content-Type':'application/octet-stream',
'TTL':'86400',
'Urgency':'high'
},
body:await pushBody(device,JSON.stringify({...note,lang:device.lang}))
});
if(r.status===404||r.status===410)await pushDb.remove(env,device.user_id,device.endpoint); // أُلغي من الجهاز
else if(!r.ok)console.error('push',r.status);
}

// تعمل بعد الرد على صاحب الطلب، ولا يفشل طلبه بسببها أبداً. النص يكتبه sw.js بلغة الجهاز
async function push(request,env,from,to,kind,{title='',text='',target=null}){
try{
const devices=await pushDb.of(env,to);
if(!devices.length)return;
const [limit,duration]=PUSH_LIMITS[kind];
if(!await limitsDb.take(env,`push:${kind}:${from}:${to}`,duration,limit))return;
const a=await env.DB.prepare('SELECT public_id,display_name,avatar IS NOT NULL AS has_avatar,avatar_version FROM profiles WHERE user_id=?1').bind(from).first();
if(!a)return;
const key=await serverKey(env);
const note={kind,name:a.display_name,icon:avatarUrl(a),who:a.public_id,target,title,text:[...text].slice(0,200).join('')};
const site=new URL(request.url).origin;
await Promise.all(devices.map(d=>pushDevice(env,key,site,d,note).catch(e=>console.error('push',e.name))));
}catch(e){
if(!noTable(e,'push_devices'))console.error(e);
}
}

async function pushComment(request,env,from,postId,text){
const p=await env.DB.prepare('SELECT user_id,title FROM posts WHERE id=?1').bind(postId).first().catch(()=>null);
if(p&&p.user_id!==from)await push(request,env,from,p.user_id,'comment',{title:p.title,text,target:postId});
}

// يلف عمليات الأجهزة: إذا لم يُنشأ الجدول بعد نقول ذلك بدل خطأ عام
const onDevices=work=>async(request,env)=>{
const user=await sessionUser(request,env);
if(!user)return fail(401,'signInFirst');
try{
return await work(request,env,user);
}catch(e){
if(noTable(e,'push_keys')||noTable(e,'push_devices'))return fail(503,'pushOff');
throw e;
}
};

const pushKey=onDevices(async(request,env)=>json({key:(await serverKey(env)).public_key},200));

function pushEndpoint(value){
if(typeof value!=='string'||value.length>1000)return null;
try{
const u=new URL(value);
return u.protocol==='https:'&&!u.port&&!u.username&&PUSH_HOSTS.test(u.hostname)?u.href:null;
}catch(e){return null;}
}

const addDevice=onDevices(async(request,env,user)=>{
const d=await readJson(request,3000);
if(!d||typeof d.p256dh!=='string'||typeof d.auth!=='string'||typeof d.lang!=='string'||!/^[a-z]{2}$/.test(d.lang))return fail(400,'badData');
const endpoint=pushEndpoint(d.endpoint);
if(!endpoint)return fail(400,'pushBrowser');
try{
if(unb64(d.auth).length!==16)throw new Error();
await crypto.subtle.importKey('raw',unb64(d.p256dh),P256,false,[]);
}catch(e){return fail(400,'badData');}
await pushDb.add(env,user.id,{endpoint,p256dh:d.p256dh,auth:d.auth,lang:d.lang});
if(d.hello===true)waitUntil(push(request,env,user.id,user.id,'hello',{}));
return json({ok:true},200);
});

const removeDevice=onDevices(async(request,env,user)=>{
const d=await readJson(request,3000);
if(!d||typeof d.endpoint!=='string')return fail(400,'badData');
await pushDb.remove(env,user.id,d.endpoint);
return json({ok:true},200);
});

// لكل عمليات الرسائل: دخول + صداقة مقبولة
function withFriend(work){
return async(request,env)=>{
const user=await sessionUser(request,env);
if(!user)return fail(401,'signInFirst');
const id=publicIdFrom(request);
const other=id&&await friendsDb.userId(env,id);
if(!other||(await friendsDb.relation(env,user.id,other)).state!=='friends')return fail(403,'notFriends',{},'NOT_FRIENDS');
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
const messages=await withWorks(env,await withMedia(env,'message_id',rows.map(m=>({...m,mine:!!m.mine}))));
return json({messages,more,seen:await messagesDb.seen(env,me,other),removals:await messagesDb.removals(env,me,other)},200);
});

const sendMessageTo=withFriend(async(request,env,me,other)=>{
const d=await readJson(request,10000);
if(!d||typeof d.text!=='string')return fail(400,'badData');
const text=cleanText(d.text).replace(/\n{4,}/g,'\n\n\n').trim();
if(!text||[...text].length>MESSAGE_MAX)return fail(400,'message',{max:MESSAGE_MAX});
await protect(env,(await loadSettings(env)).rules,me,text,true);
const day='messages:'+today();
if(!await db.takeMessage(env,me,day,MESSAGES_PER_DAY))return fail(429,'messageLimit',{limit:MESSAGES_PER_DAY},'MESSAGE_LIMIT');
try{
await messagesDb.send(env,me,other,text);
}catch(e){
await db.returnMessage(env,me,day);
throw e;
}
waitUntil(push(request,env,me,other,'message',{text}));
return json({ok:true},201);
});

const sendMediaTo=withFriend((request,env,me,other)=>upload(request,env,me,{
post:async(id,text)=>{
const sent=await mediaDb.sendToFriend(env,me,other,id,text);
if(sent)waitUntil(push(request,env,me,other,'message',{text}));
return sent;
},
refused:()=>fail(403,'notFriends',{},'NOT_FRIENDS')
}));

const sendWorkTo=withFriend(async(request,env,me,other)=>{
const d=await readJson(request,500);
if(!d||!Number.isSafeInteger(d.work_id))return fail(400,'badData');
const made=await shareOnce(env,me,()=>messagesDb.shareWork(env,me,other,d.work_id));
if(made instanceof Response)return made;
if(!made)return fail(404,'noWork');
waitUntil(push(request,env,me,other,'message',{text:made.text}));
return json({ok:true},201);
});

const getMessageWork=withFriend(async(request,env,me,other)=>{
const id=numberFrom(request,'message');
const work=id!==null&&await messagesDb.work(env,me,other,id);
return work?json(work,200):fail(404,'workGone');
});

const deleteMessage=withFriend(async(request,env,me,other)=>{
const id=numberFrom(request,'message');
if(id===null||!await messagesDb.remove(env,me,other,id))return fail(404,'noMessage');
waitUntil(sweepMedia(env));
return json({ok:true},200);
});

const reportMessage=withFriend(async(request,env,me,other)=>{
const id=numberFrom(request,'message');
const reason=await readReason(request);
if(reason instanceof Response)return reason;
return id!==null&&await messagesDb.report(env,me,other,id,reason,await mediaDb.of(env,'message_id',id))?json({ok:true},201):fail(404,'noMessage');
});

async function readReason(request){
const d=await readJson(request,10000);
if(!d||typeof d.reason!=='string')return fail(400,'badData');
const reason=oneLine(d.reason),length=[...reason].length;
return length<3||length>300?fail(400,'report'):reason;
}

/* ---------- وسائط الرسائل ----------
الملف نفسه في Cloudflare KV (الربط MEDIA)، وبياناته فقط في جدول media: التفاصيل في migrations/0015_media.sql
المسار: يُحجز الصف (ready=0) ← يُرفع الملف ← تُضاف الرسالة ويُربط بها الصف بعملية واحدة.
حذف الرسالة بأي طريقة (أو القناة أو السيرفر أو الحساب) يفك الربط، ثم تحذف sweepMedia الملف من KV.
لا يوجد رابط عام: كل تحميل يمر من getMedia التي تتحقق من العضوية */

const MEDIA_TYPES={
'image/jpeg':{kind:'image',ext:['jpg','jpeg']},
'image/png':{kind:'image',ext:['png']},
'image/webp':{kind:'image',ext:['webp']},
'image/gif':{kind:'image',ext:['gif']},
'video/mp4':{kind:'video',ext:['mp4']},
'video/webm':{kind:'video',ext:['webm']},
'application/pdf':{kind:'file',ext:['pdf']},
'text/plain':{kind:'file',ext:['txt']}
};
const MP4_BRANDS=/^(isom|iso\d|mp4\d|avc1|M4V |M4VP|MSNV|NDSC|NDSH|mmp4|dash|cmfc|f4v |3g[p2]\w)$/;
// النص المحفوظ مع الرسالة، ويظهر في قائمة المحادثات والإشعارات بكل اللغات
const MEDIA_MARK={image:'📷 ',video:'🎬 ',file:'📎 '};
const WORK_MARK='🎮 ';
const MEDIA_LABEL={image:'صورة',video:'فيديو',file:'ملف'}; // للإدارة

// [النوع، الرقم، المعاينة] للبلاغ. null تعني بيانات الرسالة نفسها
function reportTarget(media){
return media?['media',media.id,MEDIA_LABEL[media.kind]+': '+media.name]:['message',null,null];
}

// ?1 = المرسل، ?5 = الملف. يُكتب داخل إضافة الرسالة، فلا يُرسل ملف لحساب حُظر أثناء الرفع
const MAY_POST='EXISTS(SELECT 1 FROM media d JOIN users u ON u.id=d.owner_id WHERE d.id=?5 AND d.owner_id=?1 AND d.ready=0 AND u.banned=0)';

const mediaDb={
// فحص المساحة والحجز بأمر واحد، فلا يتجاوزها طلبان متزامنان
reserve:async(env,owner,m)=>await env.DB.prepare(`INSERT INTO media (id,owner_id,object_key,kind,mime,name,size,created_at) SELECT ?1,?2,?3,?4,?5,?6,?7,?8
WHERE (SELECT COALESCE(SUM(size),0) FROM media WHERE owner_id=?2)+?7<=?9 AND (SELECT COALESCE(SUM(size),0) FROM media)+?7<=?10 RETURNING id`).bind(m.id,owner,m.key,m.kind,m.mime,m.name,m.size,Date.now(),MEDIA_QUOTA,MEDIA_SPACE).first()!==null,
used:(env,owner)=>env.DB.prepare('SELECT COALESCE(SUM(size),0) AS n FROM media WHERE owner_id=?1').bind(owner).first('n'),
sendToChannel:async(env,me,channel,id,text)=>{
const now=Date.now();
const r=await env.DB.batch([
env.DB.prepare(`INSERT INTO channel_messages (channel_id,user_id,text,created_at) SELECT ?2,?1,?3,?4 WHERE ${IN_CHANNEL} AND ${MAY_POST} RETURNING id`).bind(me,channel,text,now,id),
env.DB.prepare(`UPDATE media SET ready=1,channel_message_id=(SELECT m.id FROM channel_messages m WHERE m.channel_id=?2 AND m.user_id=?1 AND m.created_at=?4 ORDER BY m.id DESC LIMIT 1) WHERE id=?3 AND owner_id=?1 AND ready=0`).bind(me,channel,id,now)
]);
return r[0].results.length>0;
},
sendToFriend:async(env,me,other,id,text)=>{
const now=Date.now();
const r=await env.DB.batch([
env.DB.prepare(`INSERT INTO messages (sender_id,receiver_id,text,created_at) SELECT ?1,?2,?3,?4 WHERE ${ARE_FRIENDS} AND ${MAY_POST} RETURNING id`).bind(me,other,text,now,id),
env.DB.prepare(`UPDATE media SET ready=1,message_id=${LAST_MESSAGE} WHERE id=?3 AND owner_id=?1 AND ready=0`).bind(me,other,id,now)
]);
return r[0].results.length>0;
},
// من يحق له التحميل؟ عضو السيرفر الذي فيه القناة، أو أحد طرفي محادثة بين صديقين
visible:(env,me,id)=>env.DB.prepare(`SELECT d.object_key,d.kind,d.mime,d.name,d.size FROM media d WHERE d.id=?2 AND d.ready=1 AND (
EXISTS(SELECT 1 FROM channel_messages m JOIN channels c ON c.id=m.channel_id JOIN server_members b ON b.server_id=c.server_id WHERE m.id=d.channel_message_id AND b.user_id=?1)
OR EXISTS(SELECT 1 FROM messages m JOIN friendships f ON f.status='accepted' AND min(f.requester_id,f.addressee_id)=min(m.sender_id,m.receiver_id) AND max(f.requester_id,f.addressee_id)=max(m.sender_id,m.receiver_id)
WHERE m.id=d.message_id AND (m.sender_id=?1 OR m.receiver_id=?1)))`).bind(me,id).first(),
// column اسم ثابت من الكود: channel_message_id أو message_id
of:async(env,column,message)=>{
try{
return await env.DB.prepare(`SELECT id,kind,name FROM media WHERE ${column}=?1 AND ready=1`).bind(message).first();
}catch(e){
if(!noTable(e,'media'))throw e;
return null;
}
},
drop:(env,id)=>env.DB.prepare('DELETE FROM media WHERE id=?1').bind(id).run()
};

// يضيف بيانات المرفق لرسائل القائمة. قبل إنشاء الجدول تبقى الرسائل تعمل بدون مرفقات
async function withMedia(env,column,messages){
if(!messages.length)return messages;
let rows;
try{
rows=(await env.DB.prepare(`SELECT ${column} AS message,id,kind,name,size FROM media WHERE ${column} IN (SELECT value FROM json_each(?1)) AND ready=1`).bind(JSON.stringify(messages.map(m=>m.id))).all()).results;
}catch(e){
if(!noTable(e,'media'))throw e;
return messages;
}
const found=new Map(rows.map(({message,...file})=>[message,file]));
return messages.map(m=>found.has(m.id)?{...m,text:'',media:found.get(m.id)}:m);
}

async function withWorks(env,messages){
if(!messages.length)return messages;
let rows;
try{
rows=(await env.DB.prepare('SELECT message_id,type,title FROM message_works WHERE message_id IN (SELECT value FROM json_each(?1))').bind(JSON.stringify(messages.map(m=>m.id))).all()).results;
}catch(e){
if(!noTable(e,'message_works'))throw e;
return messages;
}
const found=new Map(rows.map(r=>[r.message_id,{type:r.type,title:r.title}]));
return messages.map(m=>found.has(m.id)?{...m,text:'',work:found.get(m.id)}:m);
}

// يحذف من KV كل ملف لم تعد له رسالة، ثم صفه. KV يحذف ملفاً ملفاً، لذلك 100 في كل مرة والباقي بعد دقيقة.
// الملف الذي فشل حذفه يبقى صفه ويُعاد لاحقاً
async function sweepMedia(env){
if(!env.MEDIA)return;
try{
const free='channel_message_id IS NULL AND message_id IS NULL AND (ready=1 OR created_at<?1)',old=Date.now()-UPLOAD_LIFE;
const rows=(await env.DB.prepare(`SELECT id,object_key FROM media WHERE ${free} LIMIT 100`).bind(old).all()).results;
if(!rows.length)return;
const done=await Promise.allSettled(rows.map(r=>env.MEDIA.delete(r.object_key)));
const gone=rows.filter((r,i)=>done[i].status==='fulfilled').map(r=>r.id);
if(gone.length<rows.length)console.error('media delete',done.find(d=>d.status==='rejected').reason);
await env.DB.prepare(`DELETE FROM media WHERE ${free} AND id IN (SELECT value FROM json_each(?2))`).bind(old,JSON.stringify(gone)).run();
}catch(e){
if(!noTable(e,'media'))console.error(e);
}
}

// اسم نظيف وامتداد مسموح، أو null
function mediaName(raw){
const m=oneLine(raw).match(/^(.*)\.([a-z0-9]{1,5})$/i);
const ext=m&&m[2].toLowerCase();
if(!ext||!Object.values(MEDIA_TYPES).some(x=>x.ext.includes(ext)))return null;
const base=[...m[1].replace(/[\\/:*?"<>|%]/g,'_')].slice(0,80).join('').trim()||'file';
return {name:base+'.'+ext,ext};
}

// النوع الحقيقي من أول بايتات الملف، أو null. ملف txt بلا بصمة، فنتأكد أنه نص وليس صفحة ولا كوداً تنفيذياً
function realType(b,ext){
const text=String.fromCharCode(...b.subarray(0,1024)); // حرف لكل بايت. لا تستخدم TextDecoder('latin1') لأنه يغيّر بعض البايتات
if(text.startsWith('\xff\xd8\xff'))return 'image/jpeg';
if(text.startsWith('\x89PNG\r\n\x1a\n'))return 'image/png';
if(/^GIF8[79]a/.test(text))return 'image/gif';
if(/^RIFF[^]{4}WEBPVP8[ LX]/.test(text))return 'image/webp';
if(text.slice(4,8)==='ftyp'&&MP4_BRANDS.test(text.slice(8,12)))return 'video/mp4';
if(text.startsWith('\x1aE')&&b[2]===0xDF&&b[3]===0xA3&&text.slice(0,64).includes('webm'))return 'video/webm';
if(text.startsWith('%PDF-'))return 'application/pdf';
if(ext!=='txt'||b.some(c=>c<32&&c!==9&&c!==10&&c!==12&&c!==13))return null;
const start=new TextDecoder().decode(b.subarray(0,1024)).trimStart();
return /^(<(!doctype|!--|html|head|body|script|style|svg|iframe|\?xml|\?php)|#!)/i.test(start)?null:'text/plain';
}

// يقرأ أول الملف فقط، والبقية تمر إلى KV مباشرة دون أن تُجمع في الذاكرة
async function readHead(body){
const reader=body.getReader(),chunks=[];
let length=0,ended=false;
while(length<TEXT_SNIFF){
const {done,value}=await reader.read();
if(done){ended=true;break;}
chunks.push(value);
length+=value.length;
}
reader.releaseLock();
const head=new Uint8Array(length);
let at=0;
for(const c of chunks){head.set(c,at);at+=c.length;}
return {head,ended};
}

// FixedLengthStream يرفض الملف إذا اختلف حجمه عن المعلن، فلا يمكن تجاوز الحصة بحجم كاذب
async function putFile(env,m,body,{head,ended}){
const {readable,writable}=new FixedLengthStream(m.size);
const feed=async()=>{
const writer=writable.getWriter();
try{
await writer.write(head);
if(ended)await writer.close();
}catch(e){
writer.abort(e).catch(()=>{});
throw e;
}
writer.releaseLock();
if(!ended)await body.pipeTo(writable);
};
const put=env.MEDIA.put(m.key,readable);
try{
await Promise.all([put,feed()]);
}catch(e){
await put.catch(()=>{}); // ننتظر نهاية الحفظ، وإلا قد يُكتب الملف بعد أن نحذفه
throw e;
}
}

/* يرفع ملفاً واحداً ويرسله. to.post يضيف الرسالة ويرجع false إذا لم يعد صاحبها عضواً أو صديقاً.
العضوية فُحصت قبل الوصول إلى هنا، وتُفحص مرة ثانية داخل إضافة الرسالة */
async function upload(request,env,me,to){
if(!env.MEDIA)return fail(503,'mediaOff');
const size=Number(request.headers.get('content-length'));
if(!request.body||!Number.isSafeInteger(size)||size<1)return fail(400,'badData');
if(size>MEDIA_MAX.video)return fail(413,'mediaTooBig',{max:MEDIA_MAX.video/MB});
const named=mediaName(new URL(request.url).searchParams.get('name')||'');
if(!named)return fail(415,'mediaType');
if(!await limitsDb.take(env,'upload:'+me,UPLOAD_GAP*1000,1))return fail(429,'mediaWait',{seconds:UPLOAD_GAP},'UPLOAD_WAIT');
const day='media:'+today();
if(!await db.takeMessage(env,me,day,UPLOADS_PER_DAY))return fail(429,'mediaLimit',{limit:UPLOADS_PER_DAY},'UPLOAD_LIMIT');
// waitUntil حتى يكتمل التنظيف إذا ألغى المستخدم الرفع وانقطع الاتصال
const work=store(request,env,me,{...named,size},to).catch(e=>{
if(noTable(e,'media'))return fail(503,'mediaOff');
if(e instanceof Response)return e; // رد الحظر من protect
console.error(e);
return fail(502,'mediaFailed');
}).then(async r=>{
if(!r.ok)await db.returnMessage(env,me,day); // الفاشل لا يُحسب
return r;
});
waitUntil(work);
return work;
}

async function store(request,env,me,{name,ext,size},to){
const start=await readHead(request.body);
const mime=realType(start.head.subarray(0,TEXT_SNIFF),ext);
if(!mime||!MEDIA_TYPES[mime].ext.includes(ext))return fail(415,'mediaType');
const {kind}=MEDIA_TYPES[mime];
if(size>MEDIA_MAX[kind])return fail(413,'mediaTooBig',{max:MEDIA_MAX[kind]/MB});
await protect(env,(await loadSettings(env)).rules,me,name,false);
const id=randomHex(8);
const m={id,key:randomHex(24),kind,mime,name,size};
if(!await mediaDb.reserve(env,me,m))return await mediaDb.used(env,me)+size>MEDIA_QUOTA
?fail(409,'mediaQuota',{max:MEDIA_QUOTA/MB},'MEDIA_QUOTA'):fail(507,'mediaFull',{},'MEDIA_FULL');
let sent=false;
try{
await putFile(env,m,request.body,start);
sent=await to.post(id,MEDIA_MARK[kind]+name);
}finally{
if(!sent){
await env.MEDIA.delete(m.key);
await mediaDb.drop(env,id);
}
}
return sent?json({ok:true},201):to.refused();
}

// bytes=a-b أو bytes=a- أو bytes=-n. يرجع null للملف كاملاً، وfalse إذا كان خارج الملف. مشغّل الفيديو يحتاجه
function rangeOf(request,size){
const m=(request.headers.get('range')||'').match(/^bytes=(\d{0,15})-(\d{0,15})$/);
if(!m||(!m[1]&&!m[2]))return null;
const start=m[1]?Number(m[1]):Math.max(0,size-Number(m[2]));
const end=m[1]&&m[2]?Math.min(Number(m[2]),size-1):size-1;
return start<=end?{start,end}:false;
}

// KV يرجع الملف كاملاً دائماً، فنمرر الجزء المطلوب منه ونتوقف عند نهايته
function cut(file,start,end){
const {readable,writable}=new FixedLengthStream(end-start+1);
const copy=async()=>{
const reader=file.getReader(),writer=writable.getWriter();
try{
for(let at=0;at<=end;){
const {done,value}=await reader.read();
if(done)throw new Error('media: short file');
if(at+value.length>start)await writer.write(value.subarray(Math.max(0,start-at),end+1-at));
at+=value.length;
}
await writer.close();
}catch(e){
await writer.abort(e).catch(()=>{}); // أغلق المستخدم الفيديو قبل نهايته
}
await reader.cancel().catch(()=>{});
};
waitUntil(copy());
return readable;
}

function disposition(m){
const star=encodeURIComponent(m.name).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase());
return `${m.kind==='file'?'attachment':'inline'}; filename="enkidu.${MEDIA_TYPES[m.mime].ext[0]}"; filename*=UTF-8''${star}`;
}

async function getMedia(request,env){
const user=await sessionUser(request,env);
if(!user)return fail(401,'signInFirst');
if(!env.MEDIA)return fail(503,'mediaOff');
const id=publicIdFrom(request);
const m=id&&await mediaDb.visible(env,user.id,id);
if(!m||!Object.hasOwn(MEDIA_TYPES,m.mime))return fail(404,'noMedia');
const headers={
'content-type':m.mime, // من القائمة المسموحة فقط
'content-disposition':disposition(m),
'x-content-type-options':'nosniff',
'content-security-policy':'sandbox',
'cache-control':'private, no-cache', // المتصفح يسأل كل مرة، فمن خرج من السيرفر لا يفتحه من جديد
'etag':'"'+id+'"',
'accept-ranges':'bytes'
};
if(request.headers.get('if-none-match')===headers.etag)return new Response(null,{status:304,headers});
const range=rangeOf(request,m.size);
if(range===false)return new Response(null,{status:416,headers:{...headers,'content-range':'bytes */'+m.size}});
const length=range?range.end-range.start+1:m.size;
const file=await env.MEDIA.get(m.object_key,'stream');
if(!file)return fail(404,'noMedia');
headers['content-length']=String(length);
if(range)headers['content-range']=`bytes ${range.start}-${range.end}/${m.size}`;
return new Response(length===m.size?file.pipeThrough(new FixedLengthStream(m.size)):cut(file,range.start,range.end),{status:range?206:200,headers});
}

/* ---------- السيرفرات والقنوات ----------
الجداول servers وserver_members وchannels وchannel_messages وserver_bans وinvites: التفاصيل في migrations/0007_servers.sql
أقسام القنوات channel_sections: التفاصيل في migrations/0008_channel_sections.sql
(اسم messages محجوز لرسائل الأصدقاء، لذلك رسائل القنوات في channel_messages)
كل عملية داخل سيرفر تمر من inServer أو inChannel، وهما يقرآن دور المستخدم من القاعدة في كل طلب */

const SERVER_RANK={member:1,mod:2,owner:3};

// ?1 = المستخدم، ?2 = القناة. يُكتب داخل الإضافة نفسها، فلا تصل رسالة من شخص طُرد قبل لحظة
const IN_CHANNEL='EXISTS(SELECT 1 FROM channels c JOIN server_members b ON b.server_id=c.server_id WHERE c.id=?2 AND b.user_id=?1)';

// من يحق له رؤية بطاقة السيرفر s والانضمام إليه؟ ?1 = المستخدم، ?3 = رمز الدعوة أو null
const CAN_ENTER=`(s.visibility='public' OR EXISTS(SELECT 1 FROM server_members b WHERE b.server_id=s.id AND b.user_id=?1)
OR EXISTS(SELECT 1 FROM invites i WHERE i.server_id=s.id AND (i.user_id=?1 OR (i.user_id IS NULL AND i.code=?3))))`;
const SERVER_COLUMNS=`s.id,s.name,s.description,s.visibility,s.icon IS NOT NULL AS has_icon,s.icon_version,
(SELECT COUNT(*) FROM server_members b WHERE b.server_id=s.id) AS members`;
const JOINED='(SELECT COUNT(*) FROM server_members WHERE user_id=?1)';

const CHANNEL_MESSAGES=`SELECT m.id,m.text,m.created_at,m.user_id=?1 AS mine,m.work_type,m.work_title,m.work_content IS NOT NULL AS has_copy,
p.id AS post_id,p.visibility AS post_visibility,p.user_id<>m.user_id AS others_work,o.display_name AS maker,
a.public_id,a.display_name,a.avatar IS NOT NULL AS has_avatar,a.avatar_version,a.xp,a.rank,${verifiedOf('a')},b.role
FROM channel_messages m JOIN channels c ON c.id=m.channel_id
LEFT JOIN profiles a ON a.user_id=m.user_id LEFT JOIN server_members b ON b.server_id=c.server_id AND b.user_id=m.user_id
LEFT JOIN posts p ON p.id=m.post_id LEFT JOIN profiles o ON o.user_id=p.user_id WHERE m.channel_id=?2 AND `;

const serversDb={
role:async(env,me,id)=>{
const r=await env.DB.prepare('SELECT role FROM server_members WHERE server_id=?1 AND user_id=?2').bind(id,me).first();
return r?r.role:null;
},
channel:(env,me,id)=>env.DB.prepare(`SELECT c.name,c.server_id,c.removals,s.name AS server_name,b.role FROM channels c
JOIN servers s ON s.id=c.server_id JOIN server_members b ON b.server_id=c.server_id AND b.user_id=?1 WHERE c.id=?2`).bind(me,id).first(),
// شروط العدد داخل الإضافة نفسها حتى لا يتجاوزها طلبان متزامنان
create:async(env,me,d)=>{
const id=randomHex(8),section=randomHex(8),now=Date.now();
const made=(await env.DB.batch([
env.DB.prepare(`INSERT INTO servers (id,owner_id,name,description,visibility,created_at) SELECT ?2,?1,?3,?4,?5,?6
WHERE (SELECT COUNT(*) FROM servers WHERE owner_id=?1)<?7 AND ${JOINED}<?8 RETURNING id`).bind(me,id,d.name,d.description,d.visibility,now,SERVERS_OWNED,SERVERS_JOINED),
env.DB.prepare("INSERT INTO server_members (server_id,user_id,role,joined_at) SELECT id,owner_id,'owner',created_at FROM servers WHERE id=?1").bind(id),
env.DB.prepare('INSERT INTO channel_sections (id,server_id,name,created_at) SELECT ?2,id,?3,created_at FROM servers WHERE id=?1').bind(id,section,FIRST_SECTION),
...FIRST_CHANNELS.map((name,i)=>env.DB.prepare('INSERT INTO channels (server_id,section_id,name,created_at) SELECT id,?4,?2,created_at+?3 FROM servers WHERE id=?1').bind(id,name,i,section)),
env.DB.prepare('INSERT INTO invites (code,server_id,created_by,created_at) SELECT ?2,id,owner_id,created_at FROM servers WHERE id=?1').bind(id,inviteCode())
]))[0].results.length>0;
return made?id:null;
},
owned:async(env,me)=>(await env.DB.prepare('SELECT COUNT(*) AS n FROM servers WHERE owner_id=?1').bind(me).first()).n,
joined:async(env,me)=>(await env.DB.prepare('SELECT '+JOINED+' AS n').bind(me).first()).n,
// سيرفراتي، ثم الدعوات التي وصلتني، ثم أحدث السيرفرات العامة
lists:async(env,me)=>(await env.DB.batch([
env.DB.prepare(`SELECT ${SERVER_COLUMNS},x.role FROM server_members x JOIN servers s ON s.id=x.server_id WHERE x.user_id=?1 ORDER BY x.joined_at`).bind(me),
env.DB.prepare(`SELECT ${SERVER_COLUMNS},a.display_name AS inviter FROM invites x JOIN servers s ON s.id=x.server_id LEFT JOIN profiles a ON a.user_id=x.created_by
WHERE x.user_id=?1 ORDER BY x.created_at DESC LIMIT 50`).bind(me),
env.DB.prepare(`SELECT ${SERVER_COLUMNS} FROM servers s WHERE s.visibility='public' AND NOT EXISTS(SELECT 1 FROM server_members b WHERE b.server_id=s.id AND b.user_id=?1)
AND NOT EXISTS(SELECT 1 FROM server_bans x WHERE x.server_id=s.id AND x.user_id=?1) ORDER BY s.created_at DESC LIMIT ?2`).bind(me,PUBLIC_SHOWN)
])).map(r=>r.results),
// بالرقم أو برمز الدعوة. من لا يحق له الدخول يرجع له null
one:(env,me,id,code)=>env.DB.prepare(`SELECT ${SERVER_COLUMNS},(SELECT b.role FROM server_members b WHERE b.server_id=s.id AND b.user_id=?1) AS role,
EXISTS(SELECT 1 FROM server_bans x WHERE x.server_id=s.id AND x.user_id=?1) AS banned
FROM servers s WHERE s.id=COALESCE(?2,(SELECT server_id FROM invites WHERE code=?3 AND user_id IS NULL)) AND ${CAN_ENTER}`).bind(me,id,code).first(),
icon:(env,me,id,code)=>env.DB.prepare('SELECT s.icon FROM servers s WHERE s.id=?2 AND s.icon IS NOT NULL AND '+CAN_ENTER).bind(me,id,code).first(),
saveIcon:(env,id,bytes)=>env.DB.prepare('UPDATE servers SET icon=?2,icon_version=icon_version+1 WHERE id=?1').bind(id,bytes).run(),
update:(env,id,d)=>env.DB.prepare('UPDATE servers SET name=?2,description=?3,visibility=?4 WHERE id=?1').bind(id,d.name,d.description,d.visibility).run(),
remove:(env,id)=>env.DB.prepare('DELETE FROM servers WHERE id=?1').bind(id).run(),
join:(env,me,id,code)=>env.DB.batch([
env.DB.prepare(`INSERT INTO server_members (server_id,user_id,joined_at) SELECT s.id,?1,?4 FROM servers s WHERE s.id=?2 AND ${CAN_ENTER}
AND NOT EXISTS(SELECT 1 FROM server_bans x WHERE x.server_id=s.id AND x.user_id=?1) AND ${JOINED}<?5 ON CONFLICT (server_id,user_id) DO NOTHING`).bind(me,id,code,Date.now(),SERVERS_JOINED),
env.DB.prepare('DELETE FROM invites WHERE user_id=?1 AND server_id IN (SELECT server_id FROM server_members WHERE user_id=?1)').bind(me)
]),
// المالك لا يخرج ولا يُطرد ولا يُحظر ولا يتغير دوره
leave:async(env,id,user)=>(await env.DB.prepare("DELETE FROM server_members WHERE server_id=?1 AND user_id=?2 AND role<>'owner' RETURNING user_id").bind(id,user).first())!==null,
setRole:async(env,id,user,role)=>(await env.DB.prepare("UPDATE server_members SET role=?3 WHERE server_id=?1 AND user_id=?2 AND role<>'owner' RETURNING user_id").bind(id,user,role).first())!==null,
// يحظر أيضاً من خرج بنفسه قبل الحظر
ban:async(env,id,user,by)=>(await env.DB.batch([
env.DB.prepare(`INSERT INTO server_bans (server_id,user_id,banned_by,created_at) SELECT s.id,?2,?3,?4 FROM servers s WHERE s.id=?1 AND s.owner_id<>?2
ON CONFLICT (server_id,user_id) DO UPDATE SET created_at=excluded.created_at RETURNING user_id`).bind(id,user,by,Date.now()),
env.DB.prepare("DELETE FROM server_members WHERE server_id=?1 AND user_id=?2 AND role<>'owner'").bind(id,user),
env.DB.prepare('DELETE FROM invites WHERE server_id=?1 AND user_id=?2').bind(id,user)
]))[0].results.length>0,
unban:async(env,id,user)=>(await env.DB.prepare('DELETE FROM server_bans WHERE server_id=?1 AND user_id=?2 RETURNING user_id').bind(id,user).first())!==null,
isBanned:async(env,id,user)=>(await env.DB.prepare('SELECT 1 AS x FROM server_bans WHERE server_id=?1 AND user_id=?2').bind(id,user).first())!==null,
members:async(env,id)=>(await env.DB.prepare(`SELECT ${PROFILE_COLUMNS},b.role,b.user_id FROM server_members b JOIN profiles p ON p.user_id=b.user_id
WHERE b.server_id=?1 ORDER BY CASE b.role WHEN 'owner' THEN 0 WHEN 'mod' THEN 1 ELSE 2 END,b.joined_at DESC LIMIT ?2`).bind(id,MEMBERS_SHOWN).all()).results,
bans:async(env,id)=>(await env.DB.prepare(`SELECT ${PROFILE_COLUMNS} FROM server_bans x JOIN profiles p ON p.user_id=x.user_id WHERE x.server_id=?1 ORDER BY x.created_at DESC LIMIT ?2`).bind(id,MEMBERS_SHOWN).all()).results,

link:async(env,id)=>{
const r=await env.DB.prepare('SELECT code FROM invites WHERE server_id=?1 AND user_id IS NULL').bind(id).first();
return r?r.code:null;
},
renewLink:async(env,id,me)=>{
const code=inviteCode();
await env.DB.batch([
env.DB.prepare('DELETE FROM invites WHERE server_id=?1 AND user_id IS NULL').bind(id),
env.DB.prepare('INSERT INTO invites (code,server_id,created_by,created_at) VALUES (?1,?2,?3,?4)').bind(code,id,me,Date.now())
]);
return code;
},
inviteFriend:(env,id,me,friend)=>env.DB.prepare('INSERT INTO invites (code,server_id,user_id,created_by,created_at) VALUES (?1,?2,?3,?4,?5) ON CONFLICT DO NOTHING').bind(inviteCode(),id,friend,me,Date.now()).run(),
declineInvite:(env,me,id)=>env.DB.prepare('DELETE FROM invites WHERE server_id=?1 AND user_id=?2').bind(id,me).run(),
inviteCount:async(env,me)=>(await env.DB.prepare('SELECT COUNT(*) AS n FROM invites WHERE user_id=?1').bind(me).first()).n,

channels:async(env,id)=>(await env.DB.prepare('SELECT id,name,section_id AS section FROM channels WHERE server_id=?1 ORDER BY created_at,id').bind(id).all()).results,
// القسم يُقبل فقط إذا كان من السيرفر نفسه، وإلا تبقى القناة بدون قسم
addChannel:(env,id,name,section)=>env.DB.prepare('INSERT INTO channels (server_id,name,created_at,section_id) SELECT ?1,?2,?3,(SELECT id FROM channel_sections WHERE id=?5 AND server_id=?1) WHERE (SELECT COUNT(*) FROM channels WHERE server_id=?1)<?4 RETURNING id,name').bind(id,name,Date.now(),CHANNELS_MAX,section).first(),
updateChannel:(env,id,name,section)=>env.DB.prepare('UPDATE channels SET name=?2,section_id=(SELECT x.id FROM channel_sections x WHERE x.id=?3 AND x.server_id=channels.server_id) WHERE id=?1').bind(id,name,section).run(),
sections:async(env,id)=>(await env.DB.prepare('SELECT id,name FROM channel_sections WHERE server_id=?1 ORDER BY created_at,id').bind(id).all()).results,
addSection:(env,id,name)=>env.DB.prepare('INSERT INTO channel_sections (server_id,name,created_at) SELECT ?1,?2,?3 WHERE (SELECT COUNT(*) FROM channel_sections WHERE server_id=?1)<?4 RETURNING id,name').bind(id,name,Date.now(),SECTIONS_MAX).first(),
renameSection:(env,server,id,name)=>env.DB.prepare('UPDATE channel_sections SET name=?3 WHERE id=?2 AND server_id=?1 RETURNING id').bind(server,id,name).first(),
// القنوات لا تُحذف مع قسمها، بل تبقى بدون قسم
removeSection:(env,server,id)=>env.DB.prepare('DELETE FROM channel_sections WHERE id=?2 AND server_id=?1 RETURNING id').bind(server,id).first(),
removeChannel:(env,id)=>env.DB.prepare('DELETE FROM channels WHERE id=?1').bind(id).run(),

after:async(env,me,id,from)=>(await env.DB.prepare(CHANNEL_MESSAGES+'m.id>?3 ORDER BY m.id LIMIT ?4').bind(me,id,from,MESSAGES_PAGE).all()).results,
before:async(env,me,id,to)=>(await env.DB.prepare(CHANNEL_MESSAGES+'m.id<?3 ORDER BY m.id DESC LIMIT ?4').bind(me,id,to,MESSAGES_PAGE+1).all()).results,
send:(env,me,id,text)=>env.DB.prepare('INSERT INTO channel_messages (channel_id,user_id,text,created_at) SELECT ?2,?1,?3,?4 WHERE '+IN_CHANNEL+' RETURNING id').bind(me,id,text,Date.now()).first(),
// عمل المكتبة يُنسخ لأن المكتبة تحذف الأقدم. المنشور يُربط ولا يُنسخ: إذا حذفه صاحبه يختفي من القنوات أيضاً
shareWork:(env,me,id,work)=>env.DB.prepare('INSERT INTO channel_messages (channel_id,user_id,work_type,work_title,work_content,created_at) SELECT ?2,?1,w.type,w.title,w.content,?4 FROM works w WHERE w.id=?3 AND w.user_id=?1 AND '+IN_CHANNEL+' RETURNING id').bind(me,id,work,Date.now()).first(),
// منشور غيري يُشارك إذا كان عاماً فقط
sharePost:(env,me,id,post)=>env.DB.prepare("INSERT INTO channel_messages (channel_id,user_id,work_type,work_title,post_id,created_at) SELECT ?2,?1,p.type,p.title,p.id,?4 FROM posts p WHERE p.id=?3 AND (p.user_id=?1 OR p.visibility='public') AND "+IN_CHANNEL+' RETURNING id').bind(me,id,post,Date.now()).first(),
work:(env,id,message)=>env.DB.prepare('SELECT m.work_type AS type,COALESCE(m.work_content,p.content) AS content FROM channel_messages m LEFT JOIN posts p ON p.id=m.post_id WHERE m.id=?2 AND m.channel_id=?1 AND m.work_type IS NOT NULL').bind(id,message).first(),
// صاحب الرسالة، أو أي رسالة إذا كان مشرفاً. العدّاد removals يخبر الأجهزة الأخرى أن رسالة حُذفت
removeMessage:async(env,me,id,message,any)=>{
const gone=await env.DB.prepare('DELETE FROM channel_messages WHERE id=?1 AND channel_id=?2 AND (?4=1 OR user_id=?3) RETURNING id').bind(message,id,me,any?1:0).first();
if(gone)await env.DB.prepare('UPDATE channels SET removals=removals+1 WHERE id=?1').bind(id).run();
return gone;
},
// نسخة من النص تبقى مع البلاغ حتى لو حُذفت الرسالة
report:(env,me,id,message,reason,media)=>env.DB.prepare(`INSERT INTO content_reports (type,target_id,target_user_id,reason,reporter_id,preview,created_at)
SELECT ?7,COALESCE(?8,m.id),m.user_id,?4,?1,substr(COALESCE(?9,CASE WHEN m.work_type IS NULL THEN m.text ELSE m.work_title END),1,?6),?5 FROM channel_messages m WHERE m.id=?3 AND m.channel_id=?2 AND m.user_id<>?1
${REPORT_AGAIN} RETURNING id`).bind(me,id,message,reason,Date.now(),PREVIEW_MAX,...reportTarget(media)).first()
};

function randomHex(bytes){
return [...crypto.getRandomValues(new Uint8Array(bytes))].map(b=>b.toString(16).padStart(2,'0')).join('');
}

// 192 بت عشوائية، فلا يمكن تخمين الرابط
function inviteCode(){return b64(crypto.getRandomValues(new Uint8Array(24)));}

// حد لكل دقيقة أو ساعة بنفس جدول usage. يحذف عدّاد الفترات السابقة حتى لا تتراكم الصفوف.
// يرجع مفتاح العدّاد، أو null إذا وصل الحد
async function takeWindow(env,userId,name,size,limit){
const key=name+':'+Math.floor(Date.now()/size);
await env.DB.prepare('DELETE FROM usage WHERE user_id=?1 AND day>?2 AND day<?3 AND day<>?4').bind(userId,name+':',name+';',key).run();
return await db.takeMessage(env,userId,key,limit)?key:null;
}

function inServer(need,work){
return async(request,env)=>{
const user=await sessionUser(request,env);
if(!user)return fail(401,'signInFirst');
const id=publicIdFrom(request);
const role=id&&await serversDb.role(env,user.id,id);
if(!role)return fail(403,'notMember',{},'NOT_MEMBER');
if(SERVER_RANK[role]<SERVER_RANK[need])return fail(403,'noPermission');
return work(request,env,{me:user.id,role,id});
};
}

function inChannel(need,work){
return async(request,env)=>{
const user=await sessionUser(request,env);
if(!user)return fail(401,'signInFirst');
const id=publicIdFrom(request);
const channel=id&&await serversDb.channel(env,user.id,id);
if(!channel)return fail(403,'notMember',{},'NOT_MEMBER');
if(SERVER_RANK[channel.role]<SERVER_RANK[need])return fail(403,'noPermission');
return work(request,env,{me:user.id,role:channel.role,id,channel});
};
}

function numberFrom(request,name){
const n=new URL(request.url).searchParams.get(name)||'';
return /^\d{1,15}$/.test(n)?Number(n):null;
}

function codeFrom(value){return typeof value==='string'&&/^[\w-]{32}$/.test(value)?value:null;}

// السيرفر العام يدعو إليه أي عضو. الخاص يدعو إليه المالك والمشرفون فقط
function canInvite(role,visibility){return !!role&&(visibility==='public'||SERVER_RANK[role]>=SERVER_RANK.mod);}

function serverView(s,code){
return {
id:s.id,name:s.name,description:s.description,visibility:s.visibility,members:s.members,role:s.role||null,can_invite:canInvite(s.role,s.visibility),
icon:s.has_icon?'/api/server/icon?id='+s.id+'&v='+s.icon_version+(code?'&code='+code:''):null
};
}

async function listServers(request,env){
const user=await sessionUser(request,env);
if(!user)return fail(401,'signInFirst');
const [mine,invites,open]=await serversDb.lists(env,user.id);
return json({servers:mine.map(s=>serverView(s)),invites:invites.map(s=>({...serverView(s),inviter:s.inviter})),open:open.map(s=>serverView(s))},200);
}

// يرجع بيانات السيرفر بعد تنظيفها، أو رد الخطأ
async function readServer(request){
const d=await readJson(request,5000);
if(!d||['name','description','visibility'].some(k=>typeof d[k]!=='string'))return fail(400,'badData');
const name=oneLine(d.name),description=plainText(d.description).replace(/\n{3,}/g,'\n\n');
const length=[...name].length;
if(length<3||length>30||!/[\p{L}\p{N}]/u.test(name))return fail(400,'serverName');
if([...description].length>200)return fail(400,'serverDesc');
if(!['public','private'].includes(d.visibility))return fail(400,'serverVisibility');
return {name,description,visibility:d.visibility};
}

async function createServer(request,env){
const user=await sessionUser(request,env);
if(!user)return fail(401,'signInFirst');
const d=await readServer(request);
if(d instanceof Response)return d;
const day='servers:'+today();
if(!await db.takeMessage(env,user.id,day,SERVERS_PER_DAY))return fail(429,'serverDayLimit',{limit:SERVERS_PER_DAY},'SERVER_LIMIT');
let id=null;
try{
id=await serversDb.create(env,user.id,d);
}finally{
if(!id)await db.returnMessage(env,user.id,day);
}
if(id)return json({id},201);
if(await serversDb.owned(env,user.id)>=SERVERS_OWNED)return fail(409,'serversOwned',{max:SERVERS_OWNED});
return fail(409,'serversJoined',{max:SERVERS_JOINED});
}

// للعضو: السيرفر وقنواته. لغير العضو: بطاقة التعريف فقط، إذا كان عاماً أو معه دعوة
async function getServer(request,env){
const user=await sessionUser(request,env);
if(!user)return fail(401,'signInFirst');
const code=codeFrom(new URL(request.url).searchParams.get('code'));
const id=publicIdFrom(request);
const s=(id||code)&&await serversDb.one(env,user.id,id,code);
if(!s)return fail(404,code?'noInvite':'noServer');
if(s.banned)return fail(403,'banned');
const view=serverView(s,s.role?null:code);
if(!s.role)return json(view,200);
return json({...view,sections:await serversDb.sections(env,s.id),channels:await serversDb.channels(env,s.id),invite:view.can_invite?await serversDb.link(env,s.id):null},200);
}

const updateServer=inServer('owner',async(request,env,{id})=>{
const d=await readServer(request);
if(d instanceof Response)return d;
await serversDb.update(env,id,d);
return json({ok:true},200);
});

const deleteServer=inServer('owner',async(request,env,{id})=>{
await serversDb.remove(env,id);
waitUntil(sweepMedia(env));
return json({ok:true},200);
});

async function getServerIcon(request,env){
const id=publicIdFrom(request);
const code=codeFrom(new URL(request.url).searchParams.get('code'));
const row=id&&await serversDb.icon(env,await viewerId(request,env),id,code);
return row?jpegResponse(row.icon):fail(404,'noImage');
}

const uploadServerIcon=inServer('owner',async(request,env,{id})=>{
const bytes=await readJpeg(request,AVATAR_SIZE,AVATAR_SIZE,AVATAR_MAX);
if(bytes instanceof Response)return bytes;
await serversDb.saveIcon(env,id,bytes);
return json({ok:true},200);
});

const deleteServerIcon=inServer('owner',async(request,env,{id})=>{
await serversDb.saveIcon(env,id,null);
return json({ok:true},200);
});

async function joinServer(request,env){
const user=await sessionUser(request,env);
if(!user)return fail(401,'signInFirst');
const d=await readJson(request,500);
if(!d||typeof d.id!=='string'||!/^[0-9a-f]{16}$/.test(d.id))return fail(400,'badData');
const code=codeFrom(d.code);
await serversDb.join(env,user.id,d.id,code);
if(await serversDb.role(env,user.id,d.id))return json({ok:true},200);
if(await serversDb.isBanned(env,d.id,user.id))return fail(403,'banned');
if(await serversDb.joined(env,user.id)>=SERVERS_JOINED)return fail(409,'serversJoined',{max:SERVERS_JOINED});
return fail(404,'noInvite');
}

const leaveServer=inServer('member',async(request,env,{me,id})=>
await serversDb.leave(env,id,me)?json({ok:true},200):fail(403,'ownerStays'));

const getMembers=inServer('member',async(request,env,{me,role,id})=>{
const members=(await serversDb.members(env,id)).map(p=>({...personView(p),role:p.role,me:p.user_id===me}));
const bans=SERVER_RANK[role]>=SERVER_RANK.mod?(await serversDb.bans(env,id)).map(personView):[];
return json({role,members,bans},200);
});

// كل عملية ومن يقدر عليها
const MEMBER_ACTIONS={
promote:{need:'owner',run:(env,id,user)=>serversDb.setRole(env,id,user,'mod')},
demote:{need:'owner',run:(env,id,user)=>serversDb.setRole(env,id,user,'member')},
kick:{need:'mod',run:(env,id,user)=>serversDb.leave(env,id,user)},
ban:{need:'mod',run:(env,id,user,me)=>serversDb.ban(env,id,user,me)},
unban:{need:'mod',run:(env,id,user)=>serversDb.unban(env,id,user)}
};

// يقرأ الشخص المقصود من {user: معرّفه العام}
async function targetUser(env,d){
return d&&typeof d.user==='string'&&/^[0-9a-f]{16}$/.test(d.user)?friendsDb.userId(env,d.user):null;
}

const changeMember=inServer('mod',async(request,env,{me,role,id})=>{
const d=await readJson(request,500);
if(!d||typeof d.action!=='string'||!Object.hasOwn(MEMBER_ACTIONS,d.action))return fail(400,'badData');
const action=MEMBER_ACTIONS[d.action];
if(SERVER_RANK[role]<SERVER_RANK[action.need])return fail(403,'noPermission');
const user=await targetUser(env,d);
if(!user)return fail(404,'noUser');
if(user===me||await serversDb.role(env,user,id)==='owner')return fail(403,'noPermission');
return await action.run(env,id,user,me)?json({ok:true},200):fail(404,'notInServer');
});

const renewInvite=inServer('owner',async(request,env,{me,id})=>json({invite:await serversDb.renewLink(env,id,me)},200));

const inviteFriend=inServer('member',async(request,env,{me,role,id})=>{
const s=await serversDb.one(env,me,id,null);
if(!s||!canInvite(role,s.visibility))return fail(403,'noPermission');
const friend=await targetUser(env,await readJson(request,500));
if(!friend||(await friendsDb.relation(env,me,friend)).state!=='friends')return fail(403,'inviteFriendsOnly');
if(await serversDb.role(env,friend,id))return fail(409,'alreadyMember');
if(await serversDb.isBanned(env,id,friend))return fail(403,'friendBanned');
await serversDb.inviteFriend(env,id,me,friend);
waitUntil(push(request,env,me,friend,'invite',{title:s.name}));
return json({ok:true},201);
});

// رفض دعوة وصلتني. لا يحتاج عضوية، ويحذف دعوة صاحب الطلب فقط
async function declineInvite(request,env){
const user=await sessionUser(request,env);
if(!user)return fail(401,'signInFirst');
const id=publicIdFrom(request);
if(id)await serversDb.declineInvite(env,user.id,id);
return json({ok:true},200);
}

function hexId(value){return typeof value==='string'&&/^[0-9a-f]{16}$/.test(value)?value:null;}

// اسم قناة أو قسم، ومع القناة رقم قسمها (أو null). يرجع null إذا الاسم مخالف
async function readChannel(request){
const d=await readJson(request,1000);
if(!d||typeof d.name!=='string')return null;
const name=oneLine(d.name),length=[...name].length;
return length>=2&&length<=30&&/[\p{L}\p{N}]/u.test(name)?{name,section:hexId(d.section)}:null;
}

const createChannel=inServer('mod',async(request,env,{id})=>{
const d=await readChannel(request);
if(!d)return fail(400,'channelName');
const made=await serversDb.addChannel(env,id,d.name,d.section);
return made?json(made,201):fail(409,'channelsFull',{max:CHANNELS_MAX});
});

const renameChannel=inChannel('mod',async(request,env,{id})=>{
const d=await readChannel(request);
if(!d)return fail(400,'channelName');
await serversDb.updateChannel(env,id,d.name,d.section);
return json({ok:true},200);
});

const deleteChannel=inChannel('mod',async(request,env,{id})=>{
await serversDb.removeChannel(env,id);
waitUntil(sweepMedia(env));
return json({ok:true},200);
});

const createSection=inServer('mod',async(request,env,{id})=>{
const d=await readChannel(request);
if(!d)return fail(400,'sectionName');
const made=await serversDb.addSection(env,id,d.name);
return made?json(made,201):fail(409,'sectionsFull',{max:SECTIONS_MAX});
});

// ?id=السيرفر&section=القسم
const renameSection=inServer('mod',async(request,env,{id})=>{
const d=await readChannel(request);
if(!d)return fail(400,'sectionName');
const section=hexId(new URL(request.url).searchParams.get('section'));
return section&&await serversDb.renameSection(env,id,section,d.name)?json({ok:true},200):fail(404,'noSection');
});

const deleteSection=inServer('mod',async(request,env,{id})=>{
const section=hexId(new URL(request.url).searchParams.get('section'));
return section&&await serversDb.removeSection(env,id,section)?json({ok:true},200):fail(404,'noSection');
});

// محتوى العمل لا يُرسل مع القائمة، بل يطلبه الجهاز وحده من /api/channel/work عند ظهور البطاقة
function channelMessageView(m){
return {
id:m.id,text:m.text,created_at:m.created_at,mine:!!m.mine,author:authorView(m),role:m.role,
work:m.work_type?{type:m.work_type,title:m.work_title,gone:!m.has_copy&&!m.post_id,post:m.post_visibility==='public'?m.post_id:null,maker:m.others_work?{display_name:m.maker}:null}:null
};
}

const getChannelMessages=inChannel('member',async(request,env,{me,id,channel})=>{
const after=numberFrom(request,'after');
if(after!==null)return json({messages:await withMedia(env,'channel_message_id',(await serversDb.after(env,me,id,after)).map(channelMessageView)),removals:channel.removals},200);
const found=await serversDb.before(env,me,id,numberFrom(request,'before')||Number.MAX_SAFE_INTEGER);
return json({
messages:await withMedia(env,'channel_message_id',found.slice(0,MESSAGES_PAGE).reverse().map(channelMessageView)),
more:found.length>MESSAGES_PAGE,
removals:channel.removals,
channel:{name:channel.name,server_id:channel.server_id,server_name:channel.server_name,role:channel.role}
},200);
});

const sendChannelMessage=inChannel('member',async(request,env,{me,id})=>{
const d=await readJson(request,10000);
if(!d||typeof d.text!=='string')return fail(400,'badData');
const text=cleanText(d.text).replace(/\n{4,}/g,'\n\n\n').trim();
if(!text||[...text].length>MESSAGE_MAX)return fail(400,'message',{max:MESSAGE_MAX});
await protect(env,(await loadSettings(env)).rules,me,text,true);
if(!await takeWindow(env,me,'channel',60000,CHANNEL_MESSAGES_PER_MINUTE))return fail(429,'channelLimit',{limit:CHANNEL_MESSAGES_PER_MINUTE},'CHANNEL_LIMIT');
return await serversDb.send(env,me,id,text)?json({ok:true},201):fail(403,'notMember',{},'NOT_MEMBER');
});

// حد المشاركة في الساعة للقنوات والأصدقاء معاً. المشاركة الفاشلة لا تُحسب
async function shareOnce(env,me,share){
const key=await takeWindow(env,me,'share',3600000,SHARES_PER_HOUR);
if(!key)return fail(429,'shareLimit',{limit:SHARES_PER_HOUR},'SHARE_LIMIT');
let made=null;
try{
made=await share();
}finally{
if(!made)await db.returnMessage(env,me,key);
}
return made;
}

const sendChannelMedia=inChannel('member',(request,env,{me,id})=>upload(request,env,me,{
post:(media,text)=>mediaDb.sendToChannel(env,me,id,media,text),
refused:()=>fail(403,'notMember',{},'NOT_MEMBER')
}));

const shareToChannel=inChannel('member',async(request,env,{me,id})=>{
const d=await readJson(request,500);
const fromPost=!!d&&typeof d.post_id==='string'&&/^[0-9a-f]{16}$/.test(d.post_id);
if(!d||(!fromPost&&!Number.isSafeInteger(d.work_id)))return fail(400,'badData');
const made=await shareOnce(env,me,()=>fromPost?serversDb.sharePost(env,me,id,d.post_id):serversDb.shareWork(env,me,id,d.work_id));
if(made instanceof Response)return made;
return made?json({ok:true},201):fail(404,fromPost?'cannotShare':'noWork');
});

const getChannelWork=inChannel('member',async(request,env,{id})=>{
const message=numberFrom(request,'message');
const w=message!==null&&await serversDb.work(env,id,message);
return w&&w.content!==null?json(w,200):fail(404,'workGone');
});

const deleteChannelMessage=inChannel('member',async(request,env,{me,role,id})=>{
const message=numberFrom(request,'message');
const gone=message!==null&&await serversDb.removeMessage(env,me,id,message,SERVER_RANK[role]>=SERVER_RANK.mod);
if(!gone)return fail(404,'noMessage');
waitUntil(sweepMedia(env));
return json({ok:true},200);
});

const reportChannelMessage=inChannel('member',async(request,env,{me,id})=>{
const message=numberFrom(request,'message');
if(message===null)return fail(400,'badData');
const reason=await readReason(request);
if(reason instanceof Response)return reason;
return await serversDb.report(env,me,id,message,reason,await mediaDb.of(env,'channel_message_id',message))?json({ok:true},201):fail(404,'noMessage');
});

// دعوات السيرفرات التي تنتظر ردي، لشارة التبويب
async function inviteNews(env,userId){
try{return await serversDb.inviteCount(env,userId);}catch(e){
console.error(e);
return 0;
}
}

/* ---------- المحادثة ---------- */

async function chat(request,env){
if(!env.GEMINI_API_KEY)return fail(500,'aiSetup');
const user=await sessionUser(request,env);
if(!user)return fail(401,'signInFirst');
const body=await request.text();
if(body.length>200000)return fail(413,'chatTooBig');

const day=today();
const {rules,plans}=await loadSettings(env);
const limit=dailyLimit(plans,user);
await protect(env,rules,user.id,lastQuestion(body),true);
const usage=await db.takeMessage(env,user.id,day,limit);
if(!usage)return fail(429,'dailyLimit',{limit},'DAILY_LIMIT',{'x-remaining':'0'});

let res;
try{
res=await askGemini(env,body);
}catch(e){
console.error(e);
res=fail(502,'aiOffline');
}
// الرسالة الفاشلة ما تنحسب على المستخدم
if(!res.ok)await db.returnMessage(env,user.id,day);
else{
res.headers.set('x-remaining',String(Math.max(0,limit-usage.count)));
const level=await awardXp(env,user.id);
if(level)res.headers.set('x-level',String(level));
}
return res;
}

// آخر ما كتبه المستخدم، بدون ما تضيفه الواجهة: سطر التاريخ والعمل المرفق
function lastQuestion(body){
try{
return JSON.parse(body).contents.at(-1).parts.map(p=>p.text||'').join('\n').replace(/^\[تاريخ اليوم الآن: [^\n]*\]\n/,'').replace(/\n\nالعمل \([^\n]*\):\n````[\s\S]*````$/,'');
}catch(e){return '';}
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
return user?account(env,user):fail(401,'signInFirst');
}

// الواجهة تؤكد أنها عرضت التحذير. المقارنة بالنص حتى لا يضيع تحذير جديد وصل بين الطلبين
async function warningSeen(request,env){
const user=await sessionUser(request,env);
if(!user)return fail(401,'signInFirst');
const d=await readJson(request,20000);
if(!d||typeof d.text!=='string')return fail(400,'badData');
await env.DB.prepare('UPDATE users SET pending_warning=NULL WHERE id=?1 AND pending_warning=?2').bind(user.id,d.text).run();
return json({ok:true},200);
}

/* ---------- الإدارة ----------
واجهة برمجية فقط. تطبيق الإدارة ملف خارجي يرسل التوكن برأس Authorization، ولا كوكي هنا أبداً، لذلك CORS مفتوح لهذه المسارات وحدها.
نصوص الأخطاء هنا بالعربية مباشرة لأن i18n.js يخص التطبيق.
الجداول: التفاصيل في migrations/0010_admin.sql */

const ADMIN_CORS={
'access-control-allow-origin':'*',
'access-control-allow-headers':'Authorization, Content-Type',
'access-control-allow-methods':'GET, POST, OPTIONS',
'access-control-max-age':'86400'
};

function adminFail(status,code,message){return json({error:{code,message}},status);}

const badAdminData=message=>adminFail(400,'BAD_DATA',message);
const noUser=()=>adminFail(404,'NO_USER','المستخدم غير موجود');

// مفتاح منفصل عن جلسات التطبيق. الاسم وكلمة السر جزء منه، فتغيير أي منهما يلغي كل توكنات الإدارة السابقة
async function adminKey(env){
const secret=await crypto.subtle.sign('HMAC',await hmacKey(env),enc.encode(JSON.stringify(['admin',env.ADMIN_USER,env.ADMIN_PASS])));
return signingKey(secret);
}

const adminSign=async(key,text)=>b64(await crypto.subtle.sign('HMAC',key,enc.encode(text)));

async function isAdmin(request,env){
const m=(request.headers.get('authorization')||'').match(/^Bearer ([\w-]+)\.([\w-]+)$/i);
if(!m)return false;
try{
if(!await crypto.subtle.verify('HMAC',await adminKey(env),unb64(m[2]),enc.encode(m[1])))return false;
const data=JSON.parse(new TextDecoder().decode(unb64(m[1])));
return data.role==='admin'&&data.exp>Date.now();
}catch(e){return false;}
}

async function adminLogin(request,env){
const d=await readJson(request,2000);
if(!d||typeof d.username!=='string'||typeof d.password!=='string')return badAdminData('أرسل username و password');
// المحاولة تُحجز قبل الفحص حتى لا تتجاوز الطلبات المتزامنة الحد
const bucket='admin:'+clientIp(request);
if(!await limitsDb.take(env,bucket,ADMIN_LOGIN_BLOCK,ADMIN_LOGIN_FAILS))return adminFail(429,'LOGIN_BLOCKED','محاولات خاطئة كثيرة. حاول بعد 15 دقيقة.');
const key=await adminKey(env);
// نقارن البصمات لا النصوص، فالوقت ثابت ولا يكشف الطول ولا أيهما الخطأ
const [name,realName,pass,realPass]=await Promise.all([d.username,env.ADMIN_USER,d.password,env.ADMIN_PASS].map(x=>adminSign(key,'login:'+x)));
const nameOk=sameText(name,realName),passOk=sameText(pass,realPass);
if(!nameOk||!passOk)return adminFail(401,'BAD_LOGIN','الاسم أو كلمة السر غير صحيحة');
await env.DB.batch([env.DB.prepare('DELETE FROM rate_limits WHERE bucket=?1').bind(bucket),adminLog(env,'login','admin')]);
const expires=Date.now()+ADMIN_HOURS*3600*1000;
const payload=b64(enc.encode(JSON.stringify({role:'admin',exp:expires})));
return json({token:payload+'.'+await adminSign(key,payload),expires_at:expires},200);
}

async function adminSummary(request,env){
const day=today();
const r=await env.DB.prepare(`SELECT (SELECT COUNT(*) FROM users) AS users,
(SELECT COUNT(DISTINCT user_id) FROM usage WHERE day IN (?1,'posts:'||?1,'messages:'||?1,'stories:'||?1,'works:'||?1,'friends:'||?1,'servers:'||?1)) AS active_today,
(SELECT COUNT(*) FROM users WHERE banned=1) AS banned,
(SELECT COUNT(*) FROM users WHERE watch=1) AS watch,
(SELECT COUNT(*) FROM users WHERE verified=1) AS verified,
(SELECT COUNT(*) FROM content_reports WHERE status='open') AS reports,
(SELECT COALESCE(SUM(count),0) FROM usage WHERE day=?1) AS messages_today,
(SELECT COUNT(*) FROM alerts WHERE status='open') AS alerts`).bind(day).first();
return json({...r,engine:MODELS[0],key:!!env.GEMINI_API_KEY},200); // key: هل المفتاح مضبوط، وليس قيمته
}

const USER_FILTERS={
all:'1',
banned:'u.banned=1',
watch:'u.watch=1',
paid:"COALESCE(u.plan,'free')<>'free'",
admin:"u.role='admin'",
verified:'u.verified=1'
};

async function adminUsers(request,env){
const q=new URL(request.url).searchParams;
const filter=q.get('filter')||'all';
if(!Object.hasOwn(USER_FILTERS,filter))return badAdminData('filter غير معروف');
const text=(q.get('q')||'').normalize('NFKC').trim().toLowerCase();
const rows=(await env.DB.prepare(`SELECT u.id,u.username,COALESCE(u.plan,'free') AS plan,u.role,COALESCE(p.rank,?4) AS rank,u.verified,u.banned,u.ban_reason,u.watch,u.warns,u.bonus,
COALESCE((SELECT g.count FROM usage g WHERE g.user_id=u.id AND g.day=?1),0) AS today,u.created_at
FROM users u LEFT JOIN profiles p ON p.user_id=u.id
WHERE (?2='' OR CAST(u.id AS TEXT)=?2 OR instr(lower(u.username),?2)>0 OR instr(lower(p.display_name),?2)>0) AND ${USER_FILTERS[filter]}
ORDER BY u.id DESC LIMIT ?3`).bind(today(),text,USERS_SHOWN+1,DEFAULT_RANK).all()).results;
return json({users:rows.slice(0,USERS_SHOWN).map(u=>({...u,verified:!!u.verified,banned:!!u.banned,watch:!!u.watch})),more:rows.length>USERS_SHOWN},200);
}

async function adminAlerts(request,env){
return json({alerts:(await env.DB.prepare(`SELECT a.id,a.user_id,u.username,a.reason,a.severity,a.count,a.status,a.created_at FROM alerts a LEFT JOIN users u ON u.id=a.user_id
WHERE a.status='open' ORDER BY a.id DESC LIMIT 500`).all()).results},200);
}

async function adminReports(request,env){
const status=new URL(request.url).searchParams.get('status')||'open';
if(!['open','done','all'].includes(status))return badAdminData('status غير معروف');
return json({reports:(await env.DB.prepare(`SELECT r.id,r.type,r.reason,r.status,w.username AS reporter,r.target_user_id,u.username AS target_username,r.preview,r.created_at
FROM content_reports r LEFT JOIN users w ON w.id=r.reporter_id LEFT JOIN users u ON u.id=r.target_user_id
WHERE ?1='all' OR r.status=?1 ORDER BY r.created_at DESC,r.id DESC LIMIT 500`).bind(status).all()).results},200);
}

const numberId=value=>/^[1-9]\d{0,14}$/.test(String(value))?Number(value):null;
// نص اختياري: غير الموجود يصبح ''، والمخالف يرجع null
function adminText(value,max){
if(value===undefined||value===null)return '';
if(typeof value!=='string')return null;
const text=plainText(value);
return [...text].length<=max?text:null;
}

const addWarning=(env,id,message)=>env.DB.prepare(`UPDATE users SET warns=warns+1,
pending_warning=CASE WHEN pending_warning IS NULL THEN ?2 ELSE substr(pending_warning||char(10)||char(10)||?2,1,4000) END WHERE id=?1`).bind(id,message);

// عملية على مستخدم واحد: plan يرجع [الأمر، تفاصيل السجل]، أو رد الخطأ. التنفيذ والسجل بعملية واحدة
function onUser(action,plan){
return async(request,env,d)=>{
const id=numberId(d.id);
if(!id)return badAdminData('id غير صحيح');
const step=await plan(env,id,d);
if(step instanceof Response)return step;
if(!await db.userById(env,id))return noUser();
await env.DB.batch([step[0],adminLog(env,action,id,step[1])]);
return json({ok:true},200);
};
}

// مفتاح تشغيل وإيقاف. column اسم ثابت من الكود
const onSwitch=(action,column)=>onUser(action,(env,id,d)=>typeof d.on==='boolean'
?[env.DB.prepare(`UPDATE users SET ${column}=?2 WHERE id=?1`).bind(id,d.on?1:0),d.on?'on':'off']
:badAdminData('on يجب أن يكون true أو false'));

const banById=onUser('ban',(env,id,d)=>{
const reason=adminText(d.reason,300);
return reason===null?badAdminData('السبب حتى 300 حرف'):[banUser(env,id,reason),reason];
});

async function banByName(request,env,d){
if(typeof d.username!=='string')return badAdminData('أرسل username');
const user=await db.userByName(env,cleanUsername(d.username));
return user?banById(request,env,{id:user.id,reason:d.reason}):noUser();
}

function saveSetting(env,key,value){
const text=JSON.stringify(value);
return env.DB.batch([
env.DB.prepare('INSERT INTO settings (key,value) VALUES (?1,?2) ON CONFLICT (key) DO UPDATE SET value=excluded.value').bind(key,text),
adminLog(env,key,'settings',text)
]);
}

// القواعد الناقصة تبقى كما هي، وغير المعروفة تُرفض حتى لا يظن المدير أنها حُفظت
async function saveRules(request,env,d){
const unknown=Object.keys(d).filter(k=>!Object.hasOwn(DEFAULT_RULES,k));
if(unknown.length)return badAdminData('قواعد غير معروفة: '+unknown.join(', ')+'. المتاح: '+Object.keys(DEFAULT_RULES).join(', '));
const rules={...(await loadSettings(env)).rules,...d};
if(typeof rules.auto_ban!=='boolean')return badAdminData('auto_ban يجب أن يكون true أو false');
for(const k of Object.keys(DEFAULT_RULES))if(typeof DEFAULT_RULES[k]==='number'&&!(Number.isSafeInteger(rules[k])&&rules[k]>=0&&rules[k]<=100000))return badAdminData(k+' يجب أن يكون عدداً صحيحاً (0 يوقف القاعدة)');
const words=rules.banned_words;
if(!Array.isArray(words)||words.length>500||words.some(w=>typeof w!=='string'||w.length>50))return badAdminData('banned_words قائمة كلمات، حتى 500 كلمة');
rules.banned_words=[...new Set(words.map(w=>w.trim()))].filter(w=>foldWords(w).trim());
await saveSetting(env,'rules',rules);
return json({ok:true,rules},200);
}

async function savePlans(request,env,d){
const plans=d.plans;
if(!plans||typeof plans!=='object'||Array.isArray(plans)||!Object.hasOwn(plans,'free'))return badAdminData('plans يجب أن يكون مثل {"free":{"name":"المجانية","daily":50}} وفيه free');
for(const [key,p] of Object.entries(plans)){
if(!/^[a-z0-9_-]{1,30}$/.test(key))return badAdminData('رمز الباقة حروف إنجليزية صغيرة وأرقام فقط: '+key);
if(!p||!Number.isSafeInteger(p.daily)||p.daily<1||p.daily>1000000)return badAdminData('الباقة '+key+' تحتاج daily (رسائل اليوم) من 1 فأكثر');
}
await saveSetting(env,'plans',plans);
return json({ok:true,plans},200);
}

// حذف المحتوى المبلَّغ عنه. الإعجابات والتعليقات وقطع صور وفيديو القصص تُحذف معه تلقائياً (ON DELETE CASCADE)
const DELETE_STORY=['DELETE FROM stories WHERE id=?1'];
const DELETE_TARGET={
post:['DELETE FROM posts WHERE id=?1'],
comment:['DELETE FROM comments WHERE id=?1'],
// العدّاد removals يخبر الأجهزة المفتوحة أن رسالة حُذفت
message:['UPDATE channels SET removals=removals+1 WHERE id=(SELECT channel_id FROM channel_messages WHERE id=?1)','DELETE FROM channel_messages WHERE id=?1'],
// رقم الهدف 'dm-5' لرسائل الأصدقاء
dm:[COUNT_REMOVAL+"m.id=CAST(substr(?1,4) AS INTEGER)"+COUNT_MORE,'DELETE FROM messages WHERE id=CAST(substr(?1,4) AS INTEGER)'],
story:DELETE_STORY,
// قصة، أو ملف في رسالة: تُحذف الرسالة كلها ثم تحذف sweepMedia الملف
media:[...DELETE_STORY,
'UPDATE channels SET removals=removals+1 WHERE id=(SELECT m.channel_id FROM channel_messages m JOIN media d ON d.channel_message_id=m.id WHERE d.id=?1)',
COUNT_REMOVAL+'m.id=(SELECT message_id FROM media WHERE id=?1)'+COUNT_MORE,
'DELETE FROM channel_messages WHERE id=(SELECT channel_message_id FROM media WHERE id=?1)',
'DELETE FROM messages WHERE id=(SELECT message_id FROM media WHERE id=?1)']
};

async function reportAction(request,env,d){
const id=numberId(d.report_id);
if(!id)return badAdminData('report_id غير صحيح');
if(!['delete','ban','warn','dismiss'].includes(d.action))return badAdminData('action غير معروف');
const reason=adminText(d.reason,300),message=adminText(d.message,500);
if(reason===null||message===null)return badAdminData('السبب حتى 300 حرف والرسالة حتى 500');
const report=await env.DB.prepare('SELECT type,target_id,target_user_id,reason FROM content_reports WHERE id=?1').bind(id).first();
if(!report)return adminFail(404,'NO_REPORT','البلاغ غير موجود');
const steps=[];
if(d.action==='delete'){
if(!Object.hasOwn(DELETE_TARGET,report.type))return badAdminData('البلاغ على مستخدم وليس على محتوى. استخدم ban أو warn');
steps.push(...DELETE_TARGET[report.type==='message'&&report.target_id.startsWith('dm-')?'dm':report.type].map(sql=>env.DB.prepare(sql).bind(report.target_id)));
}else if(d.action!=='dismiss'){
if(!report.target_user_id)return noUser();
steps.push(d.action==='ban'?banUser(env,report.target_user_id,reason||report.reason):addWarning(env,report.target_user_id,message||reason||'خالف محتواك قواعد التطبيق. تكرار المخالفة قد يؤدي إلى حظر حسابك.'));
}
// كل البلاغات المفتوحة على نفس المحتوى تُغلق معاً
steps.push(env.DB.prepare("UPDATE content_reports SET status='done' WHERE id=?1 OR (type=?2 AND target_id=?3)").bind(id,report.type,report.target_id),
adminLog(env,'report_'+d.action,'report '+id,JSON.stringify({type:report.type,target_id:report.target_id,user:report.target_user_id,reason,message})));
await env.DB.batch(steps);
if(d.action==='delete')waitUntil(sweepMedia(env));
return json({ok:true},200);
}

const ADMIN_ROUTES={
GET:{
summary:adminSummary,
users:adminUsers,
alerts:adminAlerts,
rules:async(request,env)=>json((await loadSettings(env)).rules,200),
plans:async(request,env)=>json({plans:(await loadSettings(env)).plans},200),
reports:adminReports
},
POST:{
ban:banById,
ban_name:banByName,
unban:onUser('unban',(env,id)=>[env.DB.prepare('UPDATE users SET banned=0,ban_reason=NULL WHERE id=?1').bind(id)]),
warn:onUser('warn',(env,id,d)=>{
const message=adminText(d.message,500);
return message?[addWarning(env,id,message),message]:badAdminData('اكتب نص التحذير، حتى 500 حرف');
}),
watch:onSwitch('watch','watch'),
verify:onSwitch('verify','verified'),
plan:onUser('plan',async(env,id,d)=>typeof d.plan==='string'&&Object.hasOwn((await loadSettings(env)).plans,d.plan)
?[env.DB.prepare('UPDATE users SET plan=?2 WHERE id=?1').bind(id,d.plan),d.plan]
:badAdminData('الباقة غير موجودة. أضفها أولاً من plans')),
bonus:onUser('bonus',(env,id,d)=>Number.isSafeInteger(d.count)&&d.count>=0&&d.count<=1000000
?[env.DB.prepare('UPDATE users SET bonus=?2 WHERE id=?1').bind(id,d.count),d.count]
:badAdminData('count عدد صحيح من 0 فأكثر')),
rank:onUser('rank',(env,id,d)=>{
const rank=typeof d.rank==='string'?oneLine(d.rank):'';
return rank&&[...rank].length<=30
?[env.DB.prepare('INSERT INTO profiles (user_id,rank) VALUES (?1,?2) ON CONFLICT (user_id) DO UPDATE SET rank=excluded.rank').bind(id,rank),rank]
:badAdminData('الرتبة من 1 إلى 30 حرفاً');
}),
dismiss:async(request,env,d)=>{
const id=numberId(d.alert_id);
if(!id||!await env.DB.prepare("UPDATE alerts SET status='dismissed' WHERE id=?1 RETURNING id").bind(id).first())return adminFail(404,'NO_ALERT','التنبيه غير موجود');
await adminLog(env,'dismiss','alert '+id).run();
return json({ok:true},200);
},
rules:saveRules,
plans:savePlans,
report_action:reportAction
}
};

async function adminFetch(request,env,url){
const res=request.method==='OPTIONS'?new Response(null,{status:204}):await adminAnswer(request,env,url.pathname.slice('/api/admin/'.length));
for(const [name,value] of Object.entries(ADMIN_CORS))res.headers.set(name,value);
return res;
}

async function adminAnswer(request,env,name){
if(!env.DB||!env.SESSION_SECRET||!env.ADMIN_USER||!env.ADMIN_PASS)return adminFail(503,'ADMIN_OFF','الإدارة غير مفعّلة على السيرفر');
try{
if(name==='login'&&request.method==='POST')return await adminLogin(request,env);
if(!await isAdmin(request,env))return adminFail(401,'UNAUTHORIZED','سجّل دخول الإدارة أولاً');
const routes=Object.hasOwn(ADMIN_ROUTES,request.method)?ADMIN_ROUTES[request.method]:{};
if(!Object.hasOwn(routes,name))return adminFail(404,'NO_ROUTE','المسار غير موجود');
if(request.method==='GET')return await routes[name](request,env);
const d=await readJson(request,100000);
return d&&!Array.isArray(d)?await routes[name](request,env,d):badAdminData('البيانات غير صحيحة');
}catch(e){
console.error(e);
return adminFail(500,'SERVER','حدث خلل في السيرفر');
}
}

const ROUTES={
'/api/me':{GET:me},
'/api/warning':{POST:warningSeen},
'/api/register':{POST:register},
'/api/login':{POST:login},
'/api/logout':{POST:logout},
'/api/account':{GET:accountInfo},
'/api/account/username':{POST:changeUsername},
'/api/account/password':{POST:changePassword},
'/api/account/recovery':{POST:renewCode},
'/api/recover':{POST:recover},
'/api/accounts':{GET:listAccounts,POST:changeAccount,DELETE:changeAccount},
'/api/chat':{POST:chat},
'/api/profile':{GET:getProfile,POST:updateProfile},
'/api/profile/avatar':{POST:uploadAvatar,DELETE:deleteAvatar},
'/api/profile/cover':{POST:uploadCover,DELETE:deleteCover},
'/api/public-profile':{GET:getPublicProfile},
'/api/avatar':{GET:getAvatar},
'/api/cover':{GET:getCover},
'/api/friends':{GET:getFriends,POST:changeFriend},
'/api/friends/news':{GET:getNews},
'/api/notices':{GET:getNotices,POST:seeNotices},
'/api/push':{GET:pushKey,POST:addDevice,DELETE:removeDevice},
'/api/messages':{GET:getMessages,POST:sendMessageTo},
'/api/messages/media':{POST:sendMediaTo},
'/api/messages/works':{POST:sendWorkTo},
'/api/messages/work':{GET:getMessageWork},
'/api/message':{DELETE:deleteMessage},
'/api/message/report':{POST:reportMessage},
'/api/media':{GET:getMedia},
'/api/friends/status':{GET:friendStatus},
'/api/users/search':{GET:searchUsers},
'/api/stories':{GET:listStories,POST:createStory},
'/api/story':{GET:getStory,DELETE:deleteStory},
'/api/story/part':{GET:getStoryPart,POST:addStoryPart},
'/api/story/view':{POST:viewStory},
'/api/story/report':{POST:reportStory},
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
'/api/post/report':{POST:reportPost},
'/api/servers':{GET:listServers,POST:createServer},
'/api/server':{GET:getServer,POST:updateServer,DELETE:deleteServer},
'/api/server/icon':{GET:getServerIcon,POST:uploadServerIcon,DELETE:deleteServerIcon},
'/api/server/join':{POST:joinServer},
'/api/server/leave':{POST:leaveServer},
'/api/server/members':{GET:getMembers,POST:changeMember},
'/api/server/invite':{POST:renewInvite},
'/api/server/invite/friend':{POST:inviteFriend,DELETE:declineInvite},
'/api/server/channels':{POST:createChannel},
'/api/server/sections':{POST:createSection},
'/api/server/section':{POST:renameSection,DELETE:deleteSection},
'/api/channel':{POST:renameChannel,DELETE:deleteChannel},
'/api/channel/messages':{GET:getChannelMessages,POST:sendChannelMessage},
'/api/channel/media':{POST:sendChannelMedia},
'/api/channel/message':{DELETE:deleteChannelMessage},
'/api/channel/report':{POST:reportChannelMessage},
'/api/channel/works':{POST:shareToChannel},
'/api/channel/work':{GET:getChannelWork}
};

export default {
async fetch(request,env,ctx){
const url=new URL(request.url);
if(url.pathname.startsWith('/api/admin/'))return adminFetch(request,env,url);
if(!Object.hasOwn(ROUTES,url.pathname))return env.ASSETS.fetch(request);
const route=ROUTES[url.pathname];
if(!Object.hasOwn(route,request.method))return fail(405,'method');
if(request.method!=='GET'&&request.headers.get('origin')!==url.origin)return fail(403,'forbidden');
const missing=['DB','SESSION_SECRET'].filter(name=>!env[name]);
if(missing.length)return fail(500,'serverSetup',{names:missing.join(', ')});
// أي طلب للسيرفر يحذف القصص المنتهية، مرة بالدقيقة على الأكثر وبدون تأخير الرد
if(Date.now()-lastPurge>60000)ctx.waitUntil(Promise.all([purgeStories(env),purgeLimits(env),sweepMedia(env)]));
try{
return await route[request.method](request,env);
}catch(e){
if(e instanceof Response)return e; // رد الحظر من sessionUser أو protect
console.error(e);
return fail(500,'server');
}
}
};
