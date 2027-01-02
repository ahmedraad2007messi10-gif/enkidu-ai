// تعليمات المساعد تُرسل إلى Gemini ولا تظهر في الواجهة، لذلك ليست في i18n.js
const SYSTEM='أنت Enkidu AI، مساعد ذكي ودود. أجب دائماً بلغة عربية فصحى مبسطة وواضحة، حتى لو كتب المستخدم بالعامية، إلا إذا طلب لغة أخرى. اجعل ردودك مختصرة ومباشرة إلا إذا طلب المستخدم التفصيل. '+
'إذا طلب المستخدم لعبة أو صفحة أو تطبيقاً، فاكتب ملف HTML واحداً كاملاً داخل كتلة ```html تبدأ بـ <!DOCTYPE html> وتنتهي بـ </html>، وفيه كل CSS وJavaScript، بدون أي مكتبات أو صور أو خطوط أو روابط خارجية، وبدون localStorage أو cookies أو alert أو prompt أو confirm، ويعمل باللمس وبلوحة المفاتيح وعلى شاشة الهاتف. '+
'إذا طلب رسماً أو شعاراً أو أيقونة، فاكتب SVG واحداً كاملاً داخل كتلة ```svg يبدأ بـ <svg وفيه xmlns وviewBox وينتهي بـ </svg>. '+
'اجعل الكود مضغوطاً وقصيراً قدر الإمكان حتى يكتمل في رد واحد، ولا تترك أي جزء ناقص، واجعل الشرح خارج الكتلة جملة أو جملتين. وعند تعديل عمل سابق اكتب الملف كاملاً من جديد.';
const USER_KEY='enkidu-user';

const input=document.getElementById('input');
const messages=document.getElementById('messages');
const welcome=document.getElementById('welcome');
const sendBtn=document.getElementById('send');
const drawer=document.getElementById('drawer');
const overlay=document.getElementById('overlay');
const chatList=document.getElementById('chatList');

let busy=false;
let chatError=null; // [مفتاح الرسالة، قيمها] حتى تتبع لغة الواجهة
let user=localStorage.getItem(USER_KEY)||'';
let authMode='in'; // in = دخول، up = حساب جديد، code = كلمة سر جديدة برمز الاسترجاع
let adding=false; // شاشة الدخول مفتوحة لإضافة حساب، والحساب الحالي ما زال مفتوحاً

/* ---------- الحساب ---------- */

const $=id=>document.getElementById(id);

const AUTH={
in:{url:'/api/login',title:'auth.signInTitle',submit:'auth.signIn',other:'auth.toSignUp',next:'up'},
up:{url:'/api/register',title:'auth.signUpTitle',submit:'auth.signUp',other:'auth.toSignIn',next:'in'},
code:{url:'/api/recover',title:'recovery.useTitle',submit:'recovery.use',other:'recovery.toSignIn',next:'in'}
};

function setMode(mode){
authMode=mode;
const m=AUTH[mode];
const byCode=mode==='code';
$('authTitle').textContent=t(m.title);
$('authSubmit').textContent=t(m.submit);
$('authSwitch').textContent=t(m.other);
$('authForgot').hidden=mode!=='in';
$('authCode').hidden=!byCode;
$('authCode').required=byCode;
const pass=$('authPass');
pass.value='';
pass.placeholder=t(byCode?'security.newPassword':'auth.password');
pass.setAttribute('aria-label',pass.placeholder);
pass.autocomplete=mode==='in'?'current-password':'new-password';
$('authMsg').textContent='';
}

// يعرض رمز الاسترجاع الجديد وينتظر حتى يؤكد المستخدم أنه حفظه. لا يمكن عرضه مرة ثانية
function saveCode(code){
if(!code)return Promise.resolve();
$('codeValue').textContent=code;
$('codePage').showModal();
return new Promise(done=>{
$('codeDone').onclick=()=>{
$('codePage').close();
$('codeValue').textContent='';
done();
};
});
}

$('codePage').addEventListener('cancel',e=>e.preventDefault());
$('codeCopy').onclick=e=>copyText($('codeValue').textContent,e.target);

function showAuth(msg){
$('usernamePage').close(); // النافذة تظهر فوق شاشة الدخول
setMode('in');
adding=false;
$('authCancel').hidden=true;
$('authMsg').textContent=msg||'';
$('auth').hidden=false;
if(location.hash==='#profile')closeProfile();
clearFriends();
clearServers();
toggleDrawer(false);
}

// يعرض شاشة الدخول فوق الصفحة المفتوحة، وبعد الدخول نرجع لنفس الصفحة
function askLogin(msg){
showAuth(msg);
closePublish();
closeStoryNew();
closeStory();
closeServerForm();
hideServerPages();
$('notices').hidden=$('library').hidden=$('settings').hidden=$('profile').hidden=$('posts').hidden=$('friends').hidden=$('dm').hidden=true;
}

function setQuota(remaining,limit){
const q=$('quota');
if(limit)q.dataset.limit=limit;
q.dataset.left=remaining;
drawQuota();
q.classList.toggle('empty',remaining===0);
q.hidden=!q.dataset.limit;
}

function drawQuota(){
const q=$('quota');
q.textContent=t('chat.quota',{left:q.dataset.left,limit:q.dataset.limit});
q.title=t('chat.quotaHint');
}

// خطأ يعرف مفتاح رسالته، ونصه بلغة الواجهة
function fault(key,params,more){return Object.assign(new Error(t(key,params)),{key,params},more);}

// السيرفر يرسل مفتاح الرسالة وقيمها، والنص يأتي من i18n.js
function serverFault(d,status){
const e=d&&d.error;
return e&&typeof e.key==='string'&&i18n.has(e.key)?fault(e.key,e.params,{status}):fault('error.unknown',{status},{status});
}

// تغيّر اسم المستخدم (هنا أو من جهاز آخر): المحادثات محفوظة على الجهاز باسم الحساب، فننقلها إلى الاسم الجديد
function followRename(account){
const id=account.profile&&account.profile.public_id;
if(!id)return false;
const key='enkidu-name:'+id;
const old=localStorage.getItem(key);
if(old===account.username)return false;
try{localStorage.setItem(key,account.username);}catch(e){return false;}
if(!old)return false;
let moved=false;
for(const prefix of ['enkidu-chats:','enkidu-last-server:']){
const value=localStorage.getItem(prefix+old);
if(value===null||localStorage.getItem(prefix+account.username)!==null)continue;
localStorage.removeItem(prefix+old); // أولاً، حتى تتسع الذاكرة للنسخة الجديدة
try{
localStorage.setItem(prefix+account.username,value);
moved=true;
}catch(e){
localStorage.setItem(prefix+old,value);
}
}
return moved;
}

function enter(account){
if(followRename(account)||account.username!==user){
user=account.username;
localStorage.setItem(USER_KEY,user);
input.value='';
chatError=null;
state=loadState();
save();
render();
}
setProfile(account.profile);
setNews(account.news);
setInvites(account.invites);
setNotices(account.notices);
syncPush();
setQuota(account.remaining,account.limit);
$('auth').hidden=true;
if(account.warning)showWarning(account.warning);
drawNotice(account.has_code);
}

/* تنبيه لمن ليس عنده رمز استرجاع. "لاحقاً" يخفيه 3 أيام على هذا الجهاز */

const NOTICE_REST=3*24*3600*1000;

function noticeKey(){return 'enkidu-notice:'+(profile?profile.public_id:user);}

function drawNotice(has){
$('codeNotice').hidden=has!==false||Date.now()-Number(localStorage.getItem(noticeKey()))<NOTICE_REST;
}

$('noticeLater').onclick=()=>{
$('codeNotice').hidden=true;
try{localStorage.setItem(noticeKey(),Date.now());}catch(e){}
};

// البطاقة تظهر لمن ليس لديه رمز فقط، فيظهر الرمز الأول مباشرة بدون كلمة السر
$('noticeCreate').onclick=async()=>{
const button=$('noticeCreate');
if(button.disabled)return;
button.disabled=true;
try{
const d=await profileApi('/api/account/recovery',sendJson({}));
drawCodeState(true);
await saveCode(d.recovery_code);
}catch(e){
toast(e.message);
}
button.disabled=false;
};

// تحذير الإدارة يظهر مرة واحدة، ثم نخبر السيرفر حتى يمسحه
function showWarning(text){
$('warningText').textContent=text;
if(!$('warning').open)$('warning').showModal();
fetch('/api/warning',sendJson({text})).catch(()=>{});
}

$('warningOk').onclick=()=>$('warning').close();

// يرجع رسالة الحظر إذا كان الحساب محظوراً من التطبيق
function banMessage(d,status){return d&&d.error&&d.error.code==='BANNED'?serverFault(d,status).message:'';}

$('authSwitch').onclick=()=>setMode(AUTH[authMode].next);
$('authForgot').onclick=()=>setMode('code');

$('authForm').addEventListener('submit',async e=>{
e.preventDefault();
const btn=$('authSubmit');
const msg=$('authMsg');
if(btn.disabled)return;
btn.disabled=$('authSwitch').disabled=$('authForgot').disabled=true;
msg.textContent='';
try{
const byCode=authMode==='code';
const r=await fetch(AUTH[authMode].url,{
method:'POST',
headers:{'content-type':'application/json'},
body:JSON.stringify(byCode?{username:$('authUser').value,code:$('authCode').value,next:$('authPass').value}:{username:$('authUser').value,password:$('authPass').value})
});
const d=await r.json().catch(()=>({}));
if(r.ok){
$('authForm').reset();
await saveCode(d.recovery_code);
if(adding){openAccount(d.username);return;}
enter(d);
openFromLink();
}else{
msg.textContent=serverFault(d,r.status).message;
}
}catch(err){
msg.textContent=t('error.offline');
}
btn.disabled=$('authSwitch').disabled=$('authForgot').disabled=false;
});

async function logout(){
if(busy)return;
await leavePush();
try{
const r=await fetch('/api/logout',{method:'POST'});
if(!r.ok)throw new Error();
const next=(await r.json()).username;
if(next){openAccount(next);return;}
}catch(e){
alert(t('auth.logoutFailed'));
return;
}
localStorage.removeItem(USER_KEY);
user='';
setProfile(null);
input.value='';
chatError=null;
state=emptyState();
render();
$('quota').hidden=true;
showAuth();
}

/* تبديل الحسابات: السيرفر يحفظ الجلسات، وهنا القائمة فقط */

// إعادة تحميل الصفحة تضمن ألا يبقى أي شيء من الحساب السابق
function openAccount(name){
localStorage.setItem(USER_KEY,name);
history.replaceState(null,'','#profile');
location.reload();
}

// تبدّل الحساب من نافذة أخرى، فلا نكمل هنا باسم الحساب القديم
window.addEventListener('storage',e=>{
if(e.key===USER_KEY&&(e.newValue||'')!==user)location.reload();
});

async function loadAccounts(ticket){
const msg=$('accountsMsg');
$('accounts').hidden=!user;
$('addAccount').hidden=true;
$('accountList').replaceChildren();
if(!user)return;
msg.textContent=t('common.loading');
try{
const d=await profileApi('/api/accounts');
if(ticket!==profileRequest)return;
msg.textContent='';
$('accountList').replaceChildren(...d.accounts.map(a=>accountRow(a,msg)));
$('addAccount').hidden=d.accounts.length>=d.max;
}catch(e){
if(ticket===profileRequest)msg.textContent=e.message;
}
}

function accountRow(a,msg){
const row=el('div','accountrow');
const open=el('button','author');
open.type='button';
const pic=el('span','avatar');
drawAvatar(pic,a);
const who=el('span','who');
const name=el('b','',a.display_name||a.username);
const handle=el('small','',a.username);
name.dir=handle.dir='auto';
who.append(name,handle);
open.append(pic,who);
row.append(open);
if(a.current){
open.disabled=true;
row.setAttribute('aria-current','true');
row.append(el('small','',t('accounts.current')),icon('check'));
return row;
}
const change=async(method,done)=>{
if(busy){msg.textContent=t('accounts.busy');return;}
const buttons=$('accounts').querySelectorAll('button:not(:disabled)');
buttons.forEach(b=>{b.disabled=true;});
msg.textContent='';
try{
done(await profileApi('/api/accounts?id='+a.public_id,{method}));
}catch(e){
msg.textContent=e.message;
buttons.forEach(b=>{b.disabled=false;});
}
};
open.onclick=()=>change('POST',d=>openAccount(d.username));
row.append(iconButton('x',t('accounts.remove',{name:a.username}),()=>{
if(confirm(t('accounts.confirmRemove',{name:a.username})))change('DELETE',()=>loadAccounts(profileRequest));
}));
return row;
}

/* تغيير اسم المستخدم وكلمة السر */

/* صفحة اسم المستخدم: تُفتح من تعديل الملف فوقه، فلا يضيع ما كتبه المستخدم في بقية الحقول */

let usernameDays=0;

function setUsernameDays(days){
usernameDays=days;
$('usernameHint').textContent=days?t('error.usernameWait',{n:days}):t('security.usernameHint');
$('newUsername').readOnly=$('usernameSave').disabled=days>0;
}

$('openUsername').onclick=()=>{
$('newUsername').value=user;
$('usernameMsg').textContent='';
setUsernameDays(usernameDays);
$('usernamePage').showModal();
if(!usernameDays)$('newUsername').focus();
};

$('usernameClose').onclick=()=>$('usernamePage').close();

$('usernameForm').addEventListener('submit',async e=>{
e.preventDefault();
const msg=$('usernameMsg');
if($('usernameSave').disabled)return;
if($('newUsername').value.trim().toLowerCase()===user){$('usernamePage').close();return;}
if(busy){msg.textContent=t('accounts.busy');return;}
$('usernameSave').disabled=true;
msg.textContent='';
try{
const d=await profileApi('/api/account/username',sendJson({username:$('newUsername').value}));
enter(d);
$('eUsername').textContent=user;
setUsernameDays(15);
$('usernamePage').close();
toast(t('security.usernameSaved'));
}catch(err){
$('usernameSave').disabled=false;
msg.textContent=err.message;
}
});

function securityForm(form,send){
form.addEventListener('submit',async e=>{
e.preventDefault();
const msg=form.querySelector('.pagemsg');
const button=form.querySelector('button');
if(button.disabled)return;
button.disabled=true;
msg.textContent=t('common.saving');
try{
const [d,text]=await send();
form.reset();
msg.textContent=text;
if(d.recovery_code)drawCodeState(true);
syncPush(); // كلمة سر جديدة توقف الأجهزة القديمة، وهذا الجهاز باقٍ
await saveCode(d.recovery_code);
}catch(err){
msg.textContent=err.message;
}
button.disabled=false;
});
}

securityForm($('passwordForm'),async()=>{
if($('newPass').value!==$('newPass2').value)throw fault('security.mismatch');
return [await profileApi('/api/account/password',sendJson({password:$('oldPass').value,next:$('newPass').value})),t('security.passwordSaved')];
});

securityForm($('recoveryForm'),async()=>[await profileApi('/api/account/recovery',sendJson({password:firstCode?undefined:$('recoveryPass').value})),t('recovery.created')]);

let firstCode=false; // الحساب بلا رمز، فينشئ الأول بدون كلمة السر

// من نسي كلمة السر وهو داخل حسابه: ينشئ رمزاً أولاً، ثم يدخل به
$('passwordForgot').onclick=()=>{
if(firstCode){
$('passwordBox').open=false;
$('recoveryBox').open=true;
$('recoveryForm').querySelector('button').focus();
return;
}
const name=user;
if(!startAdding())return;
setMode('code');
$('authUser').value=name;
$('authCode').focus();
};

function drawCodeState(has){
firstCode=has===false;
$('recoveryLabel').hidden=$('recoveryWhy').hidden=$('recoveryPass').hidden=firstCode;
$('recoveryPass').required=!firstCode;
$('recoveryState').textContent=has===null?'':t(has?'recovery.has':'recovery.none');
drawNotice(has);
}

async function loadSecurity(ticket){
for(const form of [$('passwordForm'),$('recoveryForm')]){
form.reset();
form.querySelector('.pagemsg').textContent='';
}
$('passwordUser').value=user;
$('recoveryState').textContent='';
if(!user)return;
try{
const d=await profileApi('/api/account');
if(ticket===profileRequest)drawCodeState(d.has_code);
}catch(e){} // الحالة للتوضيح فقط
}

function startAdding(){
if(busy){$('accountsMsg').textContent=t('accounts.busy');return false;}
askLogin();
adding=true;
$('authCancel').hidden=false;
$('authUser').focus();
return true;
}

$('addAccount').onclick=startAdding;

// التراجع عن إضافة حساب: نرجع للحساب المفتوح
function stopAdding(){
adding=false;
$('authForm').reset();
$('authCancel').hidden=$('auth').hidden=true;
checkSession();
}

$('authCancel').onclick=()=>openFromLink();

async function checkSession(){
if(!user){showAuth();return;}
try{
const r=await fetch('/api/me');
if(r.ok)enter(await r.json());
else if(r.status===401)showAuth();
else{
const banned=banMessage(await r.json().catch(()=>({})),r.status);
if(banned)askLogin(banned);
}
}catch(e){}
}

/* ---------- البروفايل ---------- */

const nameOf=p=>p.display_name||t('common.noName');
const RANKS={'عضو':'rank.member'}; // الرتبة كما هي محفوظة في القاعدة ← مفتاحها

function tick(){
const s=icon('verified');
s.setAttribute('class','tick');
s.removeAttribute('aria-hidden');
s.setAttribute('role','img');
s.setAttribute('aria-label',t('common.verified'));
return s;
}

// الاسم ومعه العلامة الزرقاء والرتبة. الرتبة الافتراضية "عضو" تظهر في الملف الشخصي فقط
function nameTag(p){
const b=el('b','named');
b.append(autoText('span','',nameOf(p)));
if(p.verified)b.append(tick());
if(p.rank&&!Object.hasOwn(RANKS,p.rank))b.append(autoText('span','rank',p.rank));
return b;
}
let profile=null;
let profileRequest=0;

/* الختم: مثل الختم الأسطواني في سومر، توقيع بصري ثابت لكل مستخدم يُشتق من معرّفه العام.
الحجر والرموز لا تتغير أبداً، والمستوى يزيد النقوش فقط. */
const STONES=[['#d08a5b','#341a0c'],['#3f5fd0','#eef1ff'],['#b8432f','#ffe9df'],['#e4d9c1','#42382a'],['#2c8468','#e2fff2'],['#59607a','#f1f2f8'],['#d9a93a','#3d2a05']];
const GLYPHS=[
'M12 2v20M2 12h20M5 5l14 14M19 5L5 19', // نجمة
'M17 4a9 9 0 1 0 3 12A8 8 0 0 1 17 4z', // هلال
'M12 22V9M12 9C9 4 5 5 3 8M12 9c3-5 7-4 9-1M12 9c-4 0-6 3-6 6M12 9c4 0 6 3 6 6', // نخلة
'M2 7q5-5 10 0t10 0M2 13q5-5 10 0t10 0M2 19q5-5 10 0t10 0', // نهر
'M2 21L9 7l4 8 3-5 6 11z', // جبل
'M2 12q10-11 20 0q-10 11-20 0zM12 9v6M9 12h6', // عين
'M3 4q0 9 9 9t9-9M12 13v8M8 21h8', // قرنا ثور
'M3 12q7-8 14 0q-7 8-14 0zM17 12l5-5v10z', // سمكة
'M3 21h18M5 21v-5h14v5M8 16v-5h8v5M10.5 11V6h3v5', // زقورة
'M12 3v18M7 7v14M17 7v14M5 13h14' // قصب
];

function sealOf(id){
let h=2166136261;
for(const c of id||'')h=Math.imul(h^c.charCodeAt(0),16777619)>>>0;
const stone=STONES[h%STONES.length];
const pool=GLYPHS.slice();
const glyphs=[];
while(pool.length){h^=h<<13;h^=h>>>17;h^=h<<5;h>>>=0;glyphs.push(pool.splice(h%pool.length,1)[0]);}
// سطر من خمس علامات مسمارية يفرّق بين ختمين لهما نفس الرمز
let marks='';
for(let i=0;i<5;i++){
h^=h<<13;h^=h>>>17;h^=h<<5;h>>>=0;
const x=8+i*6;
marks+=['M'+x+' 29v5','M'+(x-2)+' 29l2 5 2-5','M'+(x-2)+' 34l2-5 2 5','M'+x+' 31.5h.01'][h%4];
}
return {stone,glyphs,marks};
}

function drawing(box,stone){
const s=document.createElementNS('http://www.w3.org/2000/svg','svg');
s.setAttribute('viewBox',box);
s.setAttribute('aria-hidden','true');
s.setAttribute('class','seal');
s.style.background=stone[0];
s.style.color=stone[1];
s.add=(d,transform,width=2)=>{
const p=document.createElementNS('http://www.w3.org/2000/svg','path');
p.setAttribute('d',d);
if(transform)p.setAttribute('transform',transform);
p.setAttribute('stroke-width',width);
s.appendChild(p);
};
return s;
}

function seal(id,level){
const {stone,glyphs,marks}=sealOf(id);
const s=drawing('0 0 40 40',stone);
s.add(glyphs[0],'translate(9.5 4) scale(.875)',2.6);
s.add(marks,null,1.9);
if(level>=3)s.add('M3.5 11v18M36.5 11v18',null,1.4);
if(level>=6)s.add('M12 37.5h16',null,1.4);
return s;
}

// الغلاف الافتراضي: طبعة الختم وهو يتدحرج على الطين. رمزان بالبداية، ورمز إضافي مع كل مستوى
function frieze(id,level){
const {stone,glyphs}=sealOf(id);
const used=glyphs.slice(0,Math.min(1+level,glyphs.length));
const s=drawing('0 0 360 150',stone);
s.setAttribute('preserveAspectRatio','xMidYMid slice');
for(let row=0;row<3;row++)for(let i=-1;i<9;i++)s.add(used[(i+1+row)%used.length],'translate('+(8+i*40+row%2*20)+' '+(23+row*40)+')');
let edge='';
for(let x=0;x<360;x+=12)edge+='M'+x+' 5l6 6 6-6M'+x+' 145l6-6 6 6';
s.add(edge,null,1.4);
return s;
}

function drawCover(el,p){
if(!p.cover){el.replaceChildren(frieze(p.public_id,p.level));return;}
const img=document.createElement('img');
img.src=p.cover;
img.alt='';
el.replaceChildren(img);
}

function drawAvatar(el,p){
el.textContent='';
const name=(p&&p.display_name)||'';
if(p&&p.avatar){
const img=document.createElement('img');
img.src=p.avatar;
img.alt='';
el.appendChild(img);
}else{
if(p&&p.public_id)el.appendChild(seal(p.public_id,p.level));
else el.textContent=name?[...name][0]:t('common.noPhoto');
}
}

function setLevel(level){
$('accountLevel').dataset.level=level||'';
$('accountLevel').textContent=t('common.level',{level});
$('accountLevel').hidden=!level;
}

function setProfile(p){
const changed=(profile&&profile.public_id)!==(p&&p.public_id);
profile=p||null;
// الشريط يحتاج الملف، وقد تفتح صفحة المنشورات قبل وصوله
if(p&&changed&&location.hash==='#posts')loadStories(profileRequest);
$('accountName').textContent=(p&&p.display_name)||user;
drawAvatar($('accountAvatar'),p);
drawUserBar();
setLevel(p&&p.level);
}

function drawStats(works,likes){
$('pCount').textContent=works;
$('pCountLabel').textContent=t('profile.works',{n:works});
$('pLikes').textContent=likes;
$('pLikesLabel').textContent=t('profile.likes',{n:likes});
}

function showProfile(p,own){
$('profileMsg').textContent='';
$('profileForm').hidden=true;
drawAvatar($('pAvatar'),p);
drawCover($('pCover'),p);
$('shareProfile').hidden=false;
$('shareProfile').onclick=()=>shareLink('#u/'+p.public_id,nameOf(p));
$('pName').textContent=nameOf(p);
if(p.verified)$('pName').append(' ',tick());
$('pLevel').textContent=p.level;
drawStats('–','–');
$('pRank').textContent=Object.hasOwn(RANKS,p.rank)?t(RANKS[p.rank]):p.rank;
$('pBio').textContent=p.bio||(own?t('profile.noBio'):'');
$('pOwn').hidden=!own;
$('pFriend').hidden=true;
$('pStory').hidden=true;
$('pRing').classList.remove('live','fresh');
// الحلقة حول الصورة = التقدم للمستوى التالي
$('pRing').style.setProperty('--p',own?p.level_xp/p.level_need*100+'%':'0%');
if(own){
$('pXp').textContent=t('profile.xpLeft',{xp:p.level_need-p.level_xp,level:p.level+1});
}
$('profileView').hidden=false;
}

function editProfile(on){
if(!on){openFromLink();return;}
$('profileMsg').textContent='';
$('shareProfile').hidden=true;
drawCover($('eCover'),profile);
$('removeCover').hidden=!profile.cover;
drawAvatar($('eAvatar'),profile);
$('removeAvatar').hidden=!profile.avatar;
$('eName').value=profile.display_name||'';
$('eBio').value=profile.bio;
$('profileView').hidden=true;
$('profileForm').hidden=false;
$('eUsername').textContent=user;
loadWaits(profileRequest);
}

// يقفل اسم العرض أو اسم المستخدم إذا لم تنته مدة انتظاره، وتبقى النبذة والصور قابلة للتعديل
async function loadWaits(ticket){
const draw=days=>{
$('eName').readOnly=days>0;
$('eNameHint').textContent=days?t('error.displayNameWait',{n:days}):t('profile.nameHint');
};
draw(0);
setUsernameDays(0);
try{
const d=await profileApi('/api/account');
if(ticket!==profileRequest)return;
setUsernameDays(d.username_days);
if(!d.name_days)return;
$('eName').value=profile.display_name||'';
draw(d.name_days);
}catch(e){} // السيرفر يفحص المدة عند الحفظ أيضاً
}

function closeProfile(){
history.replaceState(null,'',location.pathname);
openFromLink();
}

// #profile = ملفي، و #settings = الإعدادات، و #library = مكتبة أعمالي، و #friends = الأصدقاء ومحادثاتهم، و #chat/xxxx = محادثة صديق، و #u/xxxx = الصفحة العامة لأي مستخدم، و #posts = المنشورات، و #post/xxxx = منشور واحد، و #servers و #server/xxxx و #members/xxxx و #channel/xxxx و #invite/رمز = السيرفرات
async function openFromLink(){
if(adding)stopAdding();
const ticket=++profileRequest;
$('usernamePage').close();
const other=location.hash.match(/^#u\/([0-9a-f]{16})$/);
const own=location.hash==='#profile';
closePlayer();
closePublish();
closeStoryNew();
closeStory();
closeServerForm();
openPosts(ticket);
const inServers=openServers(ticket);
const friends=location.hash==='#friends';
const dm=location.hash.match(/^#chat\/([0-9a-f]{16})$/);
const settings=location.hash==='#settings';
const tab=own||settings||location.hash==='#library'?'profile':friends||dm?'friends':inServers?'servers':other||/^#post/.test(location.hash)?'posts':'chat';
document.querySelectorAll('#tabs a').forEach(a=>{
if(a.dataset.tab===tab)a.setAttribute('aria-current','page');
else a.removeAttribute('aria-current');
});
$('profileBack').hidden=own;
$('friends').hidden=!friends;
$('settings').hidden=!settings;
const notices=location.hash==='#notices';
$('notices').hidden=!notices;
if(notices){
if(!user){$('notices').hidden=true;showAuth();return;}
toggleDrawer(false);
drawPush();
loadNotices(ticket);
}
const library=location.hash==='#library';
$('library').hidden=!library;
if(library){
if(!user){$('library').hidden=true;showAuth();return;}
toggleDrawer(false);
loadLibrary(ticket);
}
if(settings){
toggleDrawer(false);
$('settingsList').querySelectorAll('details').forEach(d=>{d.open=false;});
loadAccounts(ticket);
loadSecurity(ticket);
drawPush();
}
$('dm').hidden=!dm;
if(friends||dm){
if(!user){$('friends').hidden=$('dm').hidden=true;showAuth();return;}
toggleDrawer(false);
if(dm)openDm(dm[1],ticket);
else loadFriends();
}
$('profile').hidden=!own&&!other;
if(!own&&!other)return;
if(own&&!user){showAuth();return;}
toggleDrawer(false);
$('profileTitle').textContent=t(own?'profile.mine':'profile.other');
$('profileView').hidden=$('profileForm').hidden=$('shareProfile').hidden=true;
$('profileMsg').textContent=t('common.loading');
try{
const p=await profileApi(own?'/api/profile':'/api/public-profile?id='+other[1]);
if(ticket!==profileRequest)return;
if(own)setProfile(p);
if(other)p.public_id=other[1];
showProfile(p,own);
listPosts($('pPosts'),own?p.public_id:other[1],ticket,t(own?'profile.noWorksMine':'profile.noWorks'),own);
if(other){
loadProfileStory(p,ticket);
await loadFriendButton(p,ticket);
}
}catch(e){
if(ticket===profileRequest)$('profileMsg').textContent=e.message;
}
}

$('themeForm').elements.theme.value=theme.get();
$('themeForm').onchange=e=>{
if(e.target.name==='lang')changeLanguage(e.target.value);
else theme.set(e.target.value);
};
$('themeForm').onsubmit=e=>e.preventDefault();

// خيارات اللغة تأتي من i18n.js، فأي لغة جديدة تظهر هنا وحدها
$('langList').append(...Object.entries(LANGUAGES).map(([code,{name,dir}])=>{
const label=el('label','choice');
const radio=el('input');
radio.type='radio';
radio.name='lang';
radio.value=code;
radio.checked=code===i18n.lang;
const text=el('b','',name);
text.lang=code;
text.dir=dir;
label.append(radio,icon('globe'),text);
return label;
}));

// يعيد كتابة كل ما هو معروض الآن. بقية الصفحات تُرسم باللغة الجديدة عند فتحها
function changeLanguage(code){
i18n.set(code);
setMode(authMode);
if(!$('quota').hidden)drawQuota();
setLevel($('accountLevel').dataset.level);
$('searchResults').replaceChildren();
$('friendLists').replaceChildren();
$('friendsMsg').textContent='';
if(!$('settings').hidden){
loadAccounts(profileRequest);
loadSecurity(profileRequest);
}
drawPush();
syncPush();
// الرد الذي يُكتب الآن ليس محفوظاً بعد، فنعيده كما هو
const live=busy&&messages.lastChild;
render();
if(live)messages.appendChild(live);
}

async function profileApi(url,options){
let r;
try{
r=await fetch(url,options);
}catch(e){
throw fault('error.offline');
}
return readReply(await r.json().catch(()=>({})),r.status);
}

function readReply(d,status){
if(status===401)askLogin(t(user?'auth.expired':'error.signInFirst'));
const banned=banMessage(d,status);
if(banned)askLogin(banned);
if(status<200||status>299)throw serverFault(d,status);
return d;
}

// يقفل أزرار التعديل أثناء الإرسال ويعرض الخطأ إن وجد
async function changeProfile(work,done){
const buttons=[...$('profileForm').querySelectorAll('button')];
const ticket=profileRequest;
const msg=$('profileMsg');
buttons.forEach(b=>{b.disabled=true;});
msg.textContent=t('common.saving');
try{
const p=await work();
setProfile(p);
if(ticket===profileRequest){msg.textContent='';done();}
}catch(e){
if(ticket===profileRequest)msg.textContent=e.message;
}
buttons.forEach(b=>{b.disabled=false;});
}

// يقص الصورة من الوسط بالأبعاد المطلوبة، ويضغطها JPEG تحت الحد
async function shrinkImage(file,width,height,max){
const url=URL.createObjectURL(file);
try{
const img=new Image();
img.src=url;
await img.decode();
const scale=Math.min(img.naturalWidth/width,img.naturalHeight/height);
const w=width*scale,h=height*scale;
const canvas=document.createElement('canvas');
canvas.width=width;
canvas.height=height;
const g=canvas.getContext('2d');
g.fillStyle='#202635';
g.fillRect(0,0,width,height);
g.imageSmoothingQuality='high';
g.drawImage(img,(img.naturalWidth-w)/2,(img.naturalHeight-h)/2,w,h,0,0,width,height);
for(const quality of [.85,.7,.5,.3]){
const blob=await new Promise(ok=>canvas.toBlob(ok,'image/jpeg',quality));
if(blob&&blob.size<=max)return blob;
}
}catch(e){
}finally{
URL.revokeObjectURL(url);
}
throw fault('profile.badImage');
}

function avatarChanged(){
drawAvatar($('eAvatar'),profile);
$('removeAvatar').hidden=!profile.avatar;
$('profileMsg').textContent=t('profile.photoSaved');
}

$('pickAvatar').onclick=()=>$('avatarFile').click();

$('avatarFile').onchange=e=>{
const file=e.target.files[0];
e.target.value='';
if(file)changeProfile(async()=>profileApi('/api/profile/avatar',{
method:'POST',
headers:{'content-type':'image/jpeg'},
body:await shrinkImage(file,256,256,100*1024)
}),avatarChanged);
};

$('removeAvatar').onclick=()=>{
if(confirm(t('profile.confirmPhoto')))changeProfile(()=>profileApi('/api/profile/avatar',{method:'DELETE'}),avatarChanged);
};

function coverChanged(){
drawCover($('eCover'),profile);
$('removeCover').hidden=!profile.cover;
$('profileMsg').textContent=t('profile.coverSaved');
}

$('pickCover').onclick=()=>$('coverFile').click();

$('coverFile').onchange=e=>{
const file=e.target.files[0];
e.target.value='';
if(file)changeProfile(async()=>profileApi('/api/profile/cover',{
method:'POST',
headers:{'content-type':'image/jpeg'},
body:await shrinkImage(file,960,400,200*1024)
}),coverChanged);
};

$('removeCover').onclick=()=>{
if(confirm(t('profile.confirmCover')))changeProfile(()=>profileApi('/api/profile/cover',{method:'DELETE'}),coverChanged);
};

$('profileForm').addEventListener('submit',e=>{
e.preventDefault();
if($('saveProfile').disabled)return;
changeProfile(()=>profileApi('/api/profile',{
method:'POST',
headers:{'content-type':'application/json'},
body:JSON.stringify({display_name:$('eName').value,bio:$('eBio').value})
}),openFromLink);
});

$('profileBack').onclick=()=>{if(history.length>1)history.back();else location.hash='#posts';};
// مشاركة الجهاز نفسها إن وجدت، وإلا ينسخ الرابط
async function shareLink(hash,title){
const url=location.origin+'/'+hash;
if(navigator.share){
try{
await navigator.share({title,url});
return;
}catch(e){
if(e.name==='AbortError')return;
}
}
await copyText(url,{});
toast(t('common.linkCopied'));
}

function toast(text){
const t=$('toast');
t.textContent=text;
t.hidden=false;
clearTimeout(t.timer);
t.timer=setTimeout(()=>{t.hidden=true;},2600);
}

window.addEventListener('hashchange',openFromLink);

/* ---------- الأصدقاء ---------- */

let friendsRequest=0;
let searchRequest=0;

// طلبات الصداقة + المحادثات غير المقروءة
function setNews(n){
$('friendBadge').textContent=n>99?'99+':n||'';
$('friendBadge').hidden=!n;
}

/* إشعارات الهاتف: تصل والتطبيق مغلق. الاشتراك يتبع الجهاز، ويرتبط بالحساب المفتوح فيه */

const pushReady='serviceWorker' in navigator&&'PushManager' in window&&'Notification' in window;
let pushWork=false;

// داخل تطبيق أندرويد (APK): المتصفح المدمج لا يدعم ما سبق، فيفحص التطبيق نفسه الإشعارات كل ربع ساعة (NoticesWorker.java)
const inApp=!!window.Capacitor&&Capacitor.isNativePlatform();
const appNotices=inApp&&Capacitor.isPluginAvailable('Notices')?Capacitor.Plugins.Notices:null; // النسخ القديمة بدونها

// نصوص إشعارات التطبيق بلغته الحالية. {title} يملؤه التطبيق
function noticeWords(){
const title='{title}';
return {channel:t('notices.title'),noName:t('common.noName'),hello:t('push.hello'),comment:t('notices.comment',{title}),request:t('notices.request'),invite:t('notices.invite',{title})};
}

// يفتح مكان الإشعار الذي ضُغط عليه في التطبيق
async function openNotice(){
try{
goTo((await appNotices.opened()).link);
}catch(e){}
}

function goTo(link){
if(/^#[a-z]+(\/[0-9a-f]+)?$/.test(link))location.hash=link;
}

if(appNotices){
openNotice();
document.addEventListener('visibilitychange',()=>{if(!document.hidden)openNotice();});
}

async function pushDevice(){
// وليس ready، لأنها تنتظر إلى الأبد إذا فشل تسجيل sw.js
const reg=pushReady&&await navigator.serviceWorker.getRegistration();
return reg?reg.pushManager.getSubscription():null;
}

function deviceData(device,hello){
const {endpoint,keys}=device.toJSON();
return {endpoint,p256dh:keys.p256dh,auth:keys.auth,lang:i18n.lang,hello};
}

async function pushIsOn(){
try{
return inApp?!!appNotices&&(await appNotices.state()).on:!!await pushDevice()&&Notification.permission==='granted';
}catch(e){return false;}
}

async function drawPush(message=''){
const ready=inApp?!!appNotices:pushReady;
const on=await pushIsOn();
const blocked=!inApp&&pushReady&&Notification.permission==='denied';
document.querySelectorAll('.pushBox').forEach(box=>{
box.querySelector('.pushText').textContent=t(!ready?inApp?'push.oldApp':'push.unsupported':blocked?'push.blocked':on?'push.on':inApp?'push.offApp':'push.off');
box.querySelector('.pagemsg').textContent=message;
const b=box.querySelector('.pushSwitch');
b.textContent=t(on?'push.stop':'push.start');
b.className='pushSwitch '+(on?'secondary':'primary');
b.hidden=!ready||blocked;
b.disabled=pushWork;
// في صفحة الإشعارات ندعو لتفعيلها فقط، والإيقاف من الإعدادات
box.hidden=box.id==='noticePush'&&!message&&(on||!ready&&!inApp);
});
}

async function startPush(){
if(inApp){
const {now}=await profileApi('/api/notices');
return t((await appNotices.start({now,words:noticeWords()})).on?'push.startedApp':'push.blockedApp');
}
// طلب الإذن أولاً وبدون انتظار قبله، لأن المتصفح يشترط أن يكون من ضغطة المستخدم
if(await Notification.requestPermission()!=='granted')return '';
const {key}=await profileApi('/api/push');
const reg=await navigator.serviceWorker.ready;
const old=await reg.pushManager.getSubscription();
if(old)await old.unsubscribe();
let device;
try{
device=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});
}catch(e){throw fault('push.failed');}
try{
await profileApi('/api/push',sendJson(deviceData(device,true)));
}catch(e){
await device.unsubscribe().catch(()=>{});
throw e;
}
return t('push.started');
}

async function stopPush(){
if(inApp){await appNotices.stop();return;}
const device=await pushDevice();
if(!device)return;
const data=sendJson({endpoint:device.endpoint});
await device.unsubscribe();
fetch('/api/push',{...data,method:'DELETE'}).catch(()=>{});
}

document.querySelectorAll('.pushSwitch').forEach(b=>{b.onclick=async()=>{
if(pushWork)return;
pushWork=true;
document.querySelectorAll('.pushSwitch').forEach(x=>{x.disabled=true;});
let message='';
try{
message=await pushIsOn()?await stopPush():await startPush();
}catch(e){message=e.message;}
pushWork=false;
drawPush(message);
};});

// الجهاز المفعّل يتبع الحساب المفتوح واللغة الحالية
async function syncPush(){
try{
if(appNotices){await appNotices.words({words:noticeWords()});return;}
const device=await pushDevice();
if(device&&user)await fetch('/api/push',sendJson(deviceData(device,false)));
}catch(e){}
}

// قبل الخروج: لا تصل إشعارات حساب لم يعد مفتوحاً
async function leavePush(){
try{
const device=await pushDevice();
if(device)await fetch('/api/push',{...sendJson({endpoint:device.endpoint}),method:'DELETE'});
}catch(e){}
}

if('serviceWorker' in navigator)navigator.serviceWorker.addEventListener('message',e=>{
if(e.data.kind==='news')refreshNews();
if(e.data.kind==='open')goTo(e.data.url);
});

/* الإشعارات: الجرس في المحادثة والمنشورات، والصفحة #notices */

let noticesLeft=0;

function setNotices(n){
noticesLeft=n||0;
document.querySelectorAll('.bell').forEach(b=>{b.hidden=!user;});
document.querySelectorAll('.bellBadge').forEach(b=>{
b.textContent=n>99?'99+':n||'';
b.hidden=!n;
});
}

const NOTICE_KINDS={
comment:{icon:'chat',link:x=>'#post/'+x.target},
like:{icon:'heart',link:x=>'#post/'+x.target},
remix:{icon:'edit',link:x=>'#post/'+x.target},
request:{icon:'invite',link:()=>'#friends'},
message:{icon:'chat',link:x=>'#chat/'+x.who.public_id},
invite:{icon:'servers',link:()=>'#servers'}
};

function noticeRow(x){
const kind=NOTICE_KINDS[x.kind];
const row=el('a','notice'+(x.fresh?' fresh':''));
row.href=kind.link(x);
const pic=el('span','avatar');
drawAvatar(pic,x.who);
const who=el('div','who');
const many=x.kind==='like'&&x.n>1;
// الرمزان حول العنوان يعزلان اتجاهه عن اتجاه الجملة
who.append(nameTag(x.who),el('p','',t(many?'notices.likes':'notices.'+x.kind,{title:'\u2068'+x.title+'\u2069',n:many?x.n-1:x.n})));
if(x.text)who.append(autoText('p','quote',x.text));
who.append(el('small','',since(x.time)));
row.append(pic,who,icon(kind.icon));
return row;
}

async function loadNotices(ticket){
const msg=$('noticesMsg');
$('noticeList').replaceChildren();
msg.textContent=t('common.loading');
try{
const d=await profileApi('/api/notices');
if(ticket!==profileRequest)return;
msg.textContent=d.notices.length?'':t('notices.none');
$('noticeList').replaceChildren(...d.notices.map(noticeRow));
setNotices(0);
fetch('/api/notices',sendJson({until:d.now})).catch(()=>{});
}catch(e){
if(ticket===profileRequest)msg.textContent=e.message;
}
}

$('noticesBack').onclick=()=>{if(history.length>1)history.back();else closeProfile();};

// يمسح بيانات الحساب السابق من الصفحة
function clearFriends(){
friendsRequest++;
searchRequest++;
setNews(0);
setNotices(0);
$('noticeList').replaceChildren();
clearDm();
$('searchForm').reset();
$('searchSubmit').disabled=false;
$('searchResults').replaceChildren();
$('friendLists').replaceChildren();
$('friendsMsg').textContent='';
}

function sendFriendAction(id,action){
return profileApi('/api/friends',sendJson({id,action}));
}

function personLink(p,cls){
const a=el('a',cls);
a.href='#u/'+p.public_id;
const pic=el('span','avatar');
drawAvatar(pic,p);
const who=el('span','who');
who.append(nameTag(p),el('small','level',t('common.level',{level:p.level})));
a.append(pic,who);
return a;
}

function personRow(p,actions){
const row=el('div','person');
row.appendChild(personLink(p,'author'));
actions.forEach(([text,action,cls])=>{
const b=el('button',cls||'',text);
b.type='button';
b.onclick=()=>changeFromList(p.public_id,action);
row.appendChild(b);
});
return row;
}

function friendSection(title,people,draw,cls){
const box=el('section');
const list=el('div',cls||'');
list.append(...people.map(draw));
box.append(el('h2','',title+' ('+people.length+')'),list);
return box;
}

// الصديق ومحادثته في سطر واحد
function threadRow(p){
const a=el('a','thread');
a.href='#chat/'+p.public_id;
const pic=el('span','avatar');
drawAvatar(pic,p);
const who=el('span','who');
const text=el('span','lastline',p.last?(p.last.mine?t('dm.mine',{text:p.last.text}):p.last.text):t('dm.start'));
who.append(nameTag(p),text);
const side=el('span','side');
if(p.last)side.appendChild(el('small','',since(p.last.created_at)));
if(p.last&&p.last.unread){
a.classList.add('unread');
const n=el('span','count',p.last.unread>99?'99+':p.last.unread);
n.setAttribute('aria-label',t('dm.unread',{n:p.last.unread}));
side.appendChild(n);
}
a.append(pic,who,side);
return a;
}

async function loadFriends(message){
const ticket=++friendsRequest;
const box=$('friendLists');
if(!box.firstChild)box.replaceChildren(el('p','pagemsg',t('common.loading')));
$('friendsMsg').textContent=message||'';
try{
const d=await profileApi('/api/friends');
if(ticket!==friendsRequest)return;
setNews(d.incoming.length+d.friends.filter(p=>p.last&&p.last.unread).length);
// صاحب أحدث رسالة أولاً
d.friends.sort((a,b)=>(b.last?b.last.created_at:0)-(a.last?a.last.created_at:0));
const parts=[];
if(d.incoming.length)parts.push(friendSection(t('friends.incoming'),d.incoming,p=>personRow(p,[[t('friends.accept'),'accept','yes'],[t('friends.reject'),'reject']])));
if(d.friends.length)parts.push(friendSection(t('friends.mine'),d.friends,p=>{
const row=el('div','threadrow');
row.append(threadRow(p),iconButton('servers',t('server.inviteFriend',{name:nameOf(p)}),()=>openInviteFriend(p)));
return row;
}));
if(d.outgoing.length)parts.push(friendSection(t('friends.outgoing'),d.outgoing,p=>personRow(p,[[t('friends.cancel'),'cancel']])));
if(!d.friends.length){
const e=el('div','empty');
e.append(icon('friends'),el('p','',t('friends.empty')));
if(profile){
const b=el('button','primary',t('friends.shareMine'));
b.onclick=()=>shareLink('#u/'+profile.public_id,nameOf(profile));
e.appendChild(b);
}
parts.push(e);
}
box.replaceChildren(...parts);
}catch(e){
if(ticket===friendsRequest)box.replaceChildren(el('p','pagemsg',e.message));
}
}

async function changeFromList(id,action){
const ticket=++friendsRequest;
$('friendLists').querySelectorAll('button').forEach(b=>{b.disabled=true;});
let message='';
try{
await sendFriendAction(id,action);
}catch(e){
message=e.message;
}
if(ticket===friendsRequest)await loadFriends(message);
}

$('searchForm').addEventListener('submit',async e=>{
e.preventDefault();
if($('searchSubmit').disabled)return;
const ticket=++searchRequest;
const text=$('searchText').value.trim();
const link=text.match(/#u\/([0-9a-f]{16})$/); // يقبل لصق رابط الحساب كاملاً
const box=$('searchResults');
$('searchSubmit').disabled=true;
box.replaceChildren(el('p','pagemsg',t('friends.searching')));
try{
const d=await profileApi('/api/users/search?q='+encodeURIComponent(link?link[1]:text));
if(ticket!==searchRequest)return;
box.replaceChildren(d.users.length?friendSection(t('friends.results'),d.users,p=>personRow(p,[])):el('p','pagemsg',t('friends.noResults')));
}catch(err){
if(ticket===searchRequest)box.replaceChildren(el('p','pagemsg',err.message));
}
if(ticket===searchRequest)$('searchSubmit').disabled=false;
});

$('searchText').addEventListener('input',e=>{
if(e.target.value)return;
searchRequest++;
$('searchSubmit').disabled=false;
$('searchResults').replaceChildren();
});

// أزرار كل حالة بالبروفايل: [مفتاح النص، العملية]
const FRIEND_BUTTONS={
none:[['friends.add','add']],
outgoing:[null,['friends.cancelRequest','cancel']],
incoming:[['friends.acceptRequest','accept'],['friends.reject','reject']],
friends:[['friends.message','chat'],['friends.remove','remove']]
};

function drawFriendButton(p,state,ticket){
const buttons=FRIEND_BUTTONS[state];
$('pFriend').hidden=!buttons;
if(!buttons)return;
[$('friendMain'),$('friendOther')].forEach((b,i)=>{
b.hidden=!buttons[i];
b.disabled=false;
if(!buttons[i])return;
const [key,action]=buttons[i];
b.textContent=t(key);
b.onclick=()=>changeFromProfile(p,action,ticket);
});
// الصداقة = ختمان متصلان
const bond=$('pBond');
bond.hidden=state!=='friends'||!profile;
if(!bond.hidden)bond.replaceChildren(seal(p.public_id,p.level),seal(profile.public_id,profile.level),el('span','',t('friends.bond')));
}

// الزائر بدون حساب يشوف زر الإضافة، والضغط عليه يطلب تسجيل الدخول
async function loadFriendButton(p,ticket){
let state='none';
if(user)state=(await profileApi('/api/friends/status?id='+p.public_id)).state;
if(ticket===profileRequest)drawFriendButton(p,state,ticket);
}

async function changeFromProfile(p,action,ticket){
if(!user){askLogin(t('auth.toAddFriends'));return;}
if(action==='chat'){location.hash='#chat/'+p.public_id;return;}
if(action==='remove'&&!confirm(t('friends.confirmRemove')))return;
$('friendMain').disabled=$('friendOther').disabled=true;
$('profileMsg').textContent='';
try{
await sendFriendAction(p.public_id,action);
// القبول والإلغاء يغيّران الأعمال الظاهرة لك، فنحدّث الصفحة كلها
if(ticket===profileRequest)openFromLink();
}catch(e){
if(ticket!==profileRequest||e.status===401)return;
$('profileMsg').textContent=e.message;
await loadFriendButton(p,ticket).catch(()=>{$('friendMain').disabled=$('friendOther').disabled=false;});
}
}

/* ---------- الرسائل بين الأصدقاء ---------- */

let dm=null; // المحادثة المفتوحة

function clearDm(){
if(dm)clearTimeout(dm.timer);
leaveTalk(dm);
dm=null;
$('dmList').replaceChildren();
$('dmWho').replaceChildren();
$('dmMsg').textContent='';
$('dmForm').reset();
$('dmForm').hidden=true;
}

async function openDm(id,ticket){
clearDm();
const talk=dm={id,ticket,list:[],more:false,seen:0,removals:0,active:Date.now(),timer:0,loading:null,works:new Map(),lines:new Map(),workUrl:'/api/messages/work'};
$('dmMsg').textContent=t('common.loading');
try{
const [p,d]=await Promise.all([profileApi('/api/public-profile?id='+id),profileApi('/api/messages?id='+id)]);
if(!dmOpen(talk))return;
p.public_id=id;
$('dmWho').replaceChildren(...personLink(p).childNodes);
$('dmWho').href='#u/'+id;
Object.assign(talk,{list:d.messages,more:d.more,seen:d.seen,removals:d.removals});
$('dmMsg').textContent='';
$('dmForm').hidden=false;
drawDm(true);
refreshNews();
pollDm(talk);
}catch(e){
if(dmOpen(talk))$('dmMsg').textContent=e.message;
}
}

function dmOpen(talk){return dm===talk&&talk.ticket===profileRequest;}

function drawDm(bottom){
const box=$('dmList'),page=$('dm');
const fromEnd=page.scrollHeight-page.scrollTop;
const nearEnd=fromEnd-page.clientHeight<120;
const parts=[];
if(dm.more){
const b=el('button','secondary',t('dm.older'));
b.onclick=()=>olderDm(b);
parts.push(b);
}
if(!dm.list.length)parts.push(el('p','pagemsg',t('dm.empty')));
let day='';
dm.list.forEach((m,i)=>{
const d=new Date(m.created_at);
const thisDay=d.toLocaleDateString(i18n.locale,{weekday:'long',day:'numeric',month:'long'});
if(thisDay!==day){day=thisDay;parts.push(el('div','day',day));}
const next=dm.list[i+1];
const b=dmLine(dm,m);
b.className='dmline '+(m.mine?'mine':'theirs')+(m.media||m.work?' rich':'')+(next&&next.mine===m.mine?'':' last');
b.querySelector('.time').textContent=d.toLocaleTimeString(i18n.locale,{hour:'numeric',minute:'2-digit'})+(m.mine&&!dm.list.slice(i+1).some(x=>x.mine)&&m.id<=dm.seen?' · '+t('dm.seen'):'');
parts.push(b);
});
placeNodes(box,parts);
page.scrollTop=bottom||nearEnd?page.scrollHeight:page.scrollHeight-fromEnd;
}

// عنصر الرسالة يُبنى مرة واحدة، فلا يتوقف فيديو ولا تُحمّل صورة من جديد عند وصول رسالة
function dmLine(talk,m){
if(!talk.lines.has(m.id)){
const b=el('div');
if(m.media)b.append(mediaCard(m.media));
else if(m.work)b.append(workCard(talk,m));
else b.append(autoText('p','',m.text));
b.append(el('small','time'),iconButton('more',t('channel.more'),()=>openDmMenu(talk,m)));
talk.lines.set(m.id,b);
}
return talk.lines.get(m.id);
}

// مثل replaceChildren لكن لا يحرّك العناصر الباقية، لأن تحريك الفيديو يوقفه
function placeNodes(box,nodes){
const keep=new Set(nodes);
[...box.childNodes].forEach(n=>{if(!keep.has(n))n.remove();});
nodes.forEach((n,i)=>{if(box.childNodes[i]!==n)box.insertBefore(n,box.childNodes[i]||null);});
}

function openDmMenu(talk,m){
const url=path=>path+'?id='+talk.id+'&message='+m.id;
openPicker(t('channel.more'),m.mine
?pickerRow(t('channel.deleteMessage'),icon('trash'),()=>{
if(confirm(t('channel.confirmMessage')))pickerDo(()=>profileApi(url('/api/message'),{method:'DELETE'}),()=>{if(dmOpen(talk))fetchDm(talk).catch(()=>{});});
},'danger')
:pickerRow(t('channel.report'),icon('flag'),()=>openReport(url('/api/message/report'),t('channel.reportWhy'),()=>toast(t('posts.reported')))));
}

async function olderDm(button){
const talk=dm;
button.disabled=true;
try{
const d=await profileApi('/api/messages?id='+talk.id+'&before='+talk.list[0].id);
if(!dmOpen(talk))return;
const page=$('dm');
const fromEnd=page.scrollHeight-page.scrollTop;
talk.list=[...d.messages,...talk.list];
talk.more=d.more;
drawDm();
page.scrollTop=page.scrollHeight-fromEnd;
}catch(e){
button.disabled=false;
if(dmOpen(talk))button.textContent=t('common.retry',{error:e.message});
}
}

// يجلب الجديد. طلب واحد فقط بنفس الوقت حتى لا تتكرر أو تضيع رسالة
function fetchDm(talk){
if(!talk.loading)talk.loading=(async()=>{
const last=talk.list.length?talk.list[talk.list.length-1].id:0;
const d=await profileApi('/api/messages?id='+talk.id+'&after='+last);
if(!dmOpen(talk))return;
if(d.removals!==talk.removals){ // حُذفت رسالة: نجلب آخر الرسائل من جديد
const now=await profileApi('/api/messages?id='+talk.id);
if(!dmOpen(talk))return;
Object.assign(talk,{list:now.messages,more:now.more,seen:now.seen,removals:now.removals});
drawDm();
return;
}
if(d.messages.length||d.seen!==talk.seen){
if(d.messages.length)talk.active=Date.now();
talk.list.push(...d.messages);
talk.seen=d.seen;
drawDm();
}
})().finally(()=>{talk.loading=null;});
return talk.loading;
}

// كل 4 ثواني، وكل 15 ثانية إذا هدأت المحادثة دقيقتين، ويتوقف إذا التطبيق بالخلفية
function pollDm(talk){
clearTimeout(talk.timer);
talk.timer=setTimeout(async()=>{
if(!dmOpen(talk))return;
if(!document.hidden){
try{
await fetchDm(talk);
if(dmOpen(talk))$('dmMsg').textContent='';
}catch(e){
if(!dmOpen(talk))return;
$('dmMsg').textContent=e.message;
if(e.status===403){$('dmForm').hidden=true;return;}
}
}
if(dmOpen(talk))pollDm(talk);
},Date.now()-talk.active>120000?15000:4000);
}

$('dmForm').addEventListener('submit',async e=>{
e.preventDefault();
const talk=dm,btn=e.target.querySelector('.sendbtn');
const text=$('dmText').value.trim();
if(!talk||!text||btn.disabled)return;
btn.disabled=true;
$('dmMsg').textContent='';
try{
await profileApi('/api/messages?id='+talk.id,sendJson({text}));
if(dmOpen(talk)){
$('dmText').value='';
talk.active=Date.now();
if(talk.loading)await talk.loading.catch(()=>{});
await fetchDm(talk);
if(dmOpen(talk)){$('dm').scrollTop=$('dm').scrollHeight;pollDm(talk);}
}
}catch(err){
if(dmOpen(talk))$('dmMsg').textContent=err.message;
}
btn.disabled=false;
});

$('dmText').addEventListener('keydown',e=>{
if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&matchMedia('(pointer:fine)').matches){
e.preventDefault();
$('dmForm').requestSubmit();
}
});

$('dmBack').onclick=()=>{location.hash='#friends';};

async function refreshNews(){
if(!user||document.hidden||!$('auth').hidden)return;
try{
const r=await fetch('/api/friends/news');
if(!r.ok)return;
const d=await r.json();
setNews(d.news);
setInvites(d.invites);
if(d.notices>noticesLeft&&$('notices').hidden)toast(t('notices.new'));
setNotices(d.notices);
}catch(e){}
}

setInterval(()=>{
refreshNews();
if(!$('friends').hidden&&!document.hidden&&user)loadFriends();
},60000);

document.addEventListener('visibilitychange',()=>{
if(document.hidden)return;
refreshNews();
if(dm&&dmOpen(dm)&&!$('dmForm').hidden){
dm.active=Date.now();
fetchDm(dm).catch(()=>{});
pollDm(dm);
}
});

/* ---------- المنشورات ---------- */

const typeName=type=>t('type.'+type);
const visibilityName=v=>t('visibility.'+v);
const WORK_MAX=200*1024;
let post=null;
let pending=null;
let backTo='#posts';
let justPublished=null;

function el(tag,cls,text){
const e=document.createElement(tag);
if(cls)e.className=cls;
if(text!==undefined)e.textContent=text;
return e;
}

// name اسم ثابت من رموز index.html، وليس نصاً من المستخدم
function icon(name){
const s=document.createElementNS('http://www.w3.org/2000/svg','svg');
s.setAttribute('class','i');
s.setAttribute('aria-hidden','true');
const u=document.createElementNS('http://www.w3.org/2000/svg','use');
u.setAttribute('href','#i-'+name);
s.appendChild(u);
return s;
}

function when(ms){return new Date(ms).toLocaleString(i18n.locale,{dateStyle:'medium',timeStyle:'short'});}

function since(ms){
const s=(Date.now()-ms)/1000;
if(s<60)return t('common.now');
for(const [unit,size,max] of [['minute',60,3600],['hour',3600,86400],['day',86400,604800]])if(s<max)return new Intl.RelativeTimeFormat(i18n.locale,{numeric:'auto'}).format(-Math.floor(s/size),unit);
return new Date(ms).toLocaleDateString(i18n.locale,{dateStyle:'medium'});
}

function fillAuthor(a,p,time){
const pic=el('span','avatar');
drawAvatar(pic,p);
const who=el('span','who');
const line=el('small');
line.append(el('span','level',t('common.level',{level:p.level})),' · '+since(time));
who.append(nameTag(p),line);
a.replaceChildren(pic,who);
if(p.public_id)a.href='#u/'+p.public_id;
else a.removeAttribute('href');
return a;
}

/* ---------- معاينة الأعمال ----------
صورة ثابتة للعمل في القوائم. sandbox فارغ، يعني حتى السكربت ممنوع،
فلا يقدر عمل ثقيل أو مؤذٍ يجمّد الصفحة قبل أن يضغط المستخدم "تشغيل". */

const PREVIEW_WIDTH=360;
const COVERS=[['#f2b84b','#4a2c0a'],['#e8684a','#ffe9dc'],['#2f8f83','#d8fff4'],['#3767d6','#dce8ff'],['#d9d2f7','#41318a'],['#c94f7c','#ffe3ee']];
const loaders=new WeakMap();
const works=new Map();

const previews=new IntersectionObserver(items=>items.forEach(async x=>{
const box=x.target;
box.seen=x.isIntersecting;
if(!box.seen){box.replaceChildren();return;}
try{
const work=await loaders.get(box)();
if(box.seen&&!box.firstChild)drawPreview(box,work);
}catch(e){}
}),{rootMargin:'300px'});

function preview(load){
const box=el('div','preview');
box.inert=true;
loaders.set(box,load);
previews.observe(box);
return box;
}

function postWork(id){
if(!works.has(id)){
if(works.size>60)works.delete(works.keys().next().value);
const w=profileApi('/api/post/work?id='+id);
w.catch(()=>works.delete(id));
works.set(id,w);
}
return works.get(id);
}

function drawPreview(box,work){
let inner;
if(work.type==='markdown'&&!work.framed){
inner=el('div','paper msg');
inner.dir='auto';
inner.innerHTML=md(work.content.slice(0,1500));
}else if(work.type==='html'&&needsScript(work.content)){
box.replaceChildren(pixelCover(work.content));
return;
}else{
inner=document.createElement('iframe');
inner.setAttribute('sandbox','');
inner.srcdoc=(work.type==='markdown'?textDoc(work.content.slice(0,1500),PAPER):frameDoc(work))+(work.type==='svg'?'<style>svg{transform:scale(1.01)}</style>':''); // يخفي خط التقريب عند الحافة
}
const scale=box.clientWidth/PREVIEW_WIDTH;
inner.style.width=PREVIEW_WIDTH+'px';
inner.style.height=box.clientHeight/scale+'px';
inner.style.transform='scale('+scale+')';
box.replaceChildren(inner);
}

// الألعاب التي ترسم بالسكربت تظهر فارغة في المعاينة الثابتة، فنعطيها غلافاً
function needsScript(html){
const d=new DOMParser().parseFromString(html,'text/html');
if(d.querySelector('canvas'))return true;
d.querySelectorAll('script,style,template').forEach(x=>x.remove());
return !d.querySelector('svg,img')&&d.body.textContent.trim().length<25;
}

// شخصية بكسل متناظرة، مختلفة لكل عمل
function pixelCover(text){
let h=2166136261;
for(let i=0;i<text.length;i++)h=Math.imul(h^text.charCodeAt(i),16777619)>>>0;
const [bg,fg]=COVERS[h%COVERS.length];
const next=()=>{h^=h<<13;h^=h>>>17;h^=h<<5;return h>>>0;};
let d='';
for(let y=0;y<8;y++)for(let x=0;x<4;x++){
const body=x>0&&y>0&&y<7;
const eye=y===3&&x===2;
if(!eye&&next()%100<(body?78:38))d+='M'+x+' '+y+'h1v1h-1zM'+(7-x)+' '+y+'h1v1h-1z';
}
const s=document.createElementNS('http://www.w3.org/2000/svg','svg');
s.setAttribute('viewBox','-4 -6 16 20');
s.setAttribute('preserveAspectRatio','xMidYMid slice');
s.setAttribute('shape-rendering','crispEdges');
s.style.background=bg;
const p=document.createElementNS('http://www.w3.org/2000/svg','path');
p.setAttribute('d',d);
p.setAttribute('fill',fg);
s.appendChild(p);
return s;
}

// صورة العمل وفوقها زر التشغيل
function media(type,title,load,failed=e=>{$('postsMsg').textContent=e.message;$('posts').scrollTop=0;}){
const box=el('div','media');
box.appendChild(preview(load));
const b=el('button','cover');
b.type='button';
b.setAttribute('aria-label',t(type==='markdown'?'posts.readWork':'posts.playWork',{title}));
const pill=el('span','playpill');
pill.append(...type==='markdown'?[icon('markdown'),t('posts.read')]:[icon('play'),t('posts.play')]);
b.appendChild(pill);
b.onclick=async()=>{
try{openPlayer({...await load(),title});}catch(e){failed(e);}
};
box.appendChild(b);
return box;
}

function gridItem(p){
const a=el('a','tile');
a.href='#post/'+p.id;
a.setAttribute('aria-label',p.title+(p.visibility==='public'?'':' ('+visibilityName(p.visibility)+')'));
a.append(preview(()=>postWork(p.id)),icon({public:p.type,friends:'friends',private:'lock'}[p.visibility]));
return a;
}

function drawLike(btn,p){
btn.replaceChildren(icon('heart'),String(p.likes));
btn.setAttribute('aria-label',t('posts.likeCount',{n:p.likes}));
btn.setAttribute('aria-pressed',p.liked);
}

/* ---------- السلالة ----------
البطاقة ليست منشوراً واحداً بل فكرة: تبدأ بالأصل، وكل "عدّل عليه" يضيف لها تطوّراً من شخص آخر.
السحب للأعلى = فكرة ثانية، والسحب للجانب = كيف تطورت نفس الفكرة. */

const seen=new IntersectionObserver(items=>items.forEach(x=>{
if(!x.isIntersecting)return;
seen.unobserve(x.target);
x.target.grow();
}),{rootMargin:'400px'});

function stepName(i){return i?t('posts.step',{step:i}):t('posts.origin');}

function stepOf(list,i){return i?t('posts.stepOf',{step:i,total:list.length-1}):t('posts.origin');}

// سلسلة أختام أصحاب التطوّرات
function chain(list,current,pick){
const box=el('div','chain');
box.append(...list.map((p,i)=>{
const b=el('button','link');
b.type='button';
b.setAttribute('aria-label',t('posts.stepBy',{step:stepName(i),name:nameOf(p.author)}));
b.appendChild(seal(p.author.public_id,p.author.level));
b.onclick=()=>pick(i);
return b;
}));
box.mark=i=>{
[...box.children].forEach((b,k)=>{
if(k===i)b.setAttribute('aria-current','step');
else b.removeAttribute('aria-current');
});
const b=box.children[i];
box.scrollBy({left:b.getBoundingClientRect().left+b.offsetWidth/2-box.getBoundingClientRect().left-box.clientWidth/2,behavior:'smooth'});
};
requestAnimationFrame(()=>box.mark(current));
return box;
}

function stepMedia(p){
const load=()=>postWork(p.id);
if(p.type!=='markdown')return media(p.type,p.title,load);
const view=el('a','media');
view.href='#post/'+p.id;
view.setAttribute('aria-label',t('posts.readWork',{title:p.title}));
const pill=el('span','playpill');
pill.append(icon('markdown'),t('posts.read'));
view.append(preview(load),pill);
return view;
}

function feedCard(first){
const card=el('article','card');
const title=el('a','cardtitle');
const name=el('h2');
name.dir='auto';
const step=el('small');
title.append(name,step);
const reel=el('div','reel');
const line=el('div');
const foot=el('div','cardfoot');
const desc=el('p','desc clamp');
desc.dir='auto';
card.append(title,reel,line,desc,foot);

let list=[first],now=-1;
const show=i=>{
if(i===now)return;
now=i;
const p=list[i];
title.href='#post/'+p.id;
name.textContent=p.title;
step.textContent=[p.visibility==='public'?'':visibilityName(p.visibility),list.length>1?stepOf(list,i):''].filter(Boolean).join(' · ');
desc.textContent=p.description;
desc.hidden=!p.description;
if(line.firstChild)line.firstChild.mark(i);

const like=el('button','act');
drawLike(like,p);
like.onclick=async()=>{
if(like.disabled)return;
like.disabled=true;
try{
Object.assign(p,await profileApi('/api/post/like?id='+p.id,{method:p.liked?'DELETE':'POST'}));
drawLike(like,p);
}catch(e){$('postsMsg').textContent=e.message;}
like.disabled=false;
};
const talk=el('a','act');
talk.href='#post/'+p.id;
talk.setAttribute('aria-label',t('posts.commentCount',{n:p.comments}));
talk.append(icon('chat'),String(p.comments));
const share=el('button','act');
share.setAttribute('aria-label',t('common.share'));
share.appendChild(icon('share'));
share.hidden=p.visibility!=='public'; // رابط العمل المخفي لا يفتح عند الغرباء
share.onclick=()=>shareLink('#post/'+p.id,p.title);
const edit=el('button','act grow');
edit.append(icon('edit'),t('posts.remix'));
edit.onclick=async()=>{
try{remix({...p,...await postWork(p.id)});}catch(e){$('postsMsg').textContent=e.message;$('posts').scrollTop=0;}
};
const capsule=el('div','capsule');
const toChannel=el('button','act');
toChannel.setAttribute('aria-label',t('share.button'));
toChannel.appendChild(icon('servers'));
toChannel.hidden=!canShare(p);
toChannel.onclick=()=>openShare({post_id:p.id});
capsule.append(like,talk,share,toChannel);
const dock=el('div','dock');
dock.append(capsule,edit);
foot.replaceChildren(fillAuthor(el('a','author'),p.author,p.created_at),dock);
};
const go=(i,behavior)=>{
const m=reel.children[i].getBoundingClientRect(),b=reel.getBoundingClientRect();
reel.scrollBy({left:m.left+m.width/2-b.left-b.width/2,behavior});
};
reel.appendChild(stepMedia(first));
show(0);

if(first.grown||first.root!==first.id){
card.grow=async()=>{
let d;
try{d=await profileApi('/api/post/family?id='+first.id);}catch(e){return;}
if(d.posts.length<2||!card.isConnected)return;
list=d.posts;
const at=Math.max(0,list.findIndex(p=>p.id===first.id));
reel.replaceChildren(...list.map(stepMedia));
card.classList.add('family');
line.replaceChildren(chain(list,at,i=>go(i,'smooth')));
go(at,'instant');
now=-1;
show(at);
reel.onscroll=()=>{
const mid=reel.getBoundingClientRect();
const x=mid.left+mid.width/2;
let best=0,gap=Infinity;
[...reel.children].forEach((m,i)=>{
const b=m.getBoundingClientRect(),g=Math.abs(b.left+b.width/2-x);
if(g<gap){gap=g;best=i;}
});
show(best);
};
};
seen.observe(card);
}
return card;
}

function skeleton(grid){
const box=el('div',grid?'skel grid':'skel');
for(let i=0;i<(grid?3:1);i++)box.appendChild(el('div'));
return box;
}

function emptyBox(text,own){
const box=el('div','empty');
box.append(icon('grid'),el('p','',text));
if(own){
const a=el('a','primary',t('common.makeWork'));
a.href='#';
box.appendChild(a);
}
return box;
}

// يعرض أحدث الأعمال: للكل، أو لمستخدم واحد إذا انعطى author
async function listPosts(box,author,ticket,empty,own){
box.replaceChildren(skeleton(!!author));
let next=null;
const roots=new Set(); // كل سلالة تظهر مرة واحدة
const load=async()=>{
const q=new URLSearchParams();
if(author)q.set('author',author);
if(next)q.set('before',next);
const d=await profileApi('/api/posts?'+q);
if(ticket!==profileRequest)return;
if(d.stats){
drawStats(d.stats.posts,d.stats.likes);
}
box.lastChild.remove(); // التحميل أو زر المزيد
const fresh=author?d.posts:d.posts.filter(p=>!roots.has(p.root)&&roots.add(p.root));
box.append(...fresh.map(author?gridItem:feedCard));
next=d.next;
if(next){
const more=el('button','secondary',t('posts.more'));
more.onclick=()=>{
more.disabled=true;
load().catch(e=>{more.disabled=false;more.textContent=t('common.retry',{error:e.message});});
};
box.appendChild(more);
}else if(!box.children.length)box.appendChild(emptyBox(empty,own));
};
try{
await load();
}catch(e){
if(ticket===profileRequest)box.replaceChildren(el('p','pagemsg',e.message));
}
}

async function openPosts(ticket){
const one=location.hash.match(/^#post\/([0-9a-f]{16})$/);
const all=location.hash==='#posts';
$('posts').hidden=!one&&!all;
if(!one){
post=null;
if(/^#(posts|profile|notices|u\/.+)$/.test(location.hash))backTo=location.hash;
}
if(!one&&!all)return;
toggleDrawer(false);
$('postsTitle').textContent=t(one?'posts.one':'posts.title');
$('feed').hidden=!all;
$('stories').hidden=true;
if(all&&profile)loadStories(ticket);
$('posts').classList.toggle('full',!!one);
$('postBack').hidden=!one;
$('post').hidden=true;
$('postsMsg').textContent='';
$('posts').scrollTop=0;
if(all){listPosts($('feed'),null,ticket,t('posts.empty'),!!user);return;}
$('postsMsg').textContent=t('common.loading');
try{
const p=await profileApi('/api/post?id='+one[1]);
if(ticket!==profileRequest)return;
$('postsMsg').textContent='';
showPost(p);
}catch(e){
if(ticket===profileRequest)$('postsMsg').textContent=e.message;
}
}

function showLike(){
drawLike($('postLike'),post);
}

function showComments(){
$('postTalk').replaceChildren(icon('chat'),String(post.comments));
$('postTalk').setAttribute('aria-label',t('posts.writeCount',{n:post.comments}));
$('commentsTitle').textContent=post.comments?t('posts.commentCount',{n:post.comments}):t('posts.noComments');
$('commentList').replaceChildren(...post.comment_list.map(c=>{
const box=el('div','comment');
const text=el('p','',c.text);
text.dir='auto';
box.append(fillAuthor(el('a','author'),c.author,c.created_at),text);
return box;
}));
}

function showPost(p){
post=p;
fillAuthor($('postAuthor'),p.author,p.created_at);
$('postTitle').textContent=p.title;
$('postDesc').textContent=p.description;
$('postDesc').hidden=!p.description;
$('postRemix').hidden=!p.remix_of;
if(p.remix_of){
$('postRemix').textContent=t('posts.remixOf',{title:p.remix_of.title});
$('postRemix').href='#post/'+p.remix_of.id;
}
$('postInfo').textContent=typeName(p.type)+' · '+visibilityName(p.visibility)+' · '+when(p.created_at);
// المستند يُعرض بنفس محوّل Markdown الآمن للردود. أما HTML وSVG فلا يعملان إلا داخل openPlayer
const doc=p.type==='markdown';
$('postDoc').hidden=!doc;
$('postDoc').innerHTML=doc?md(p.content):'';
$('postMedia').replaceChildren(...doc?[]:[media(p.type,p.title,async()=>p)]);
const mark=el('div','stamp'+(justPublished===p.id?' fresh':''));
mark.appendChild(seal(p.author.public_id,p.author.level));
(doc?$('postDoc'):$('postMedia').firstChild).appendChild(mark);
justPublished=null;
$('postChain').replaceChildren();
profileApi('/api/post/family?id='+p.id).then(d=>{
if(post!==p||d.posts.length<2)return;
const at=d.posts.findIndex(x=>x.id===p.id);
$('postChain').replaceChildren(chain(d.posts,at,i=>{location.hash='#post/'+d.posts[i].id;}),el('small','',at<0?'':stepOf(d.posts,at)));
}).catch(()=>{});
$('postDelete').hidden=!p.mine;
$('postShare').hidden=p.visibility!=='public'; // رابط العمل المخفي لا يفتح عند غير صاحبه
$('postChannel').hidden=!canShare(p);
$('postReport').hidden=p.mine;
$('reportForm').hidden=true;
$('reportForm').reset();
$('commentForm').reset();
showLike();
showComments();
$('post').hidden=false;
}

// ينفّذ عملية على المنشور المفتوح، ويقفل الزر حتى تنتهي
async function postAction(btn,url,options,done){
if(btn.disabled)return;
const p=post;
btn.disabled=true;
$('postsMsg').textContent='';
try{
const d=await profileApi(url+'?id='+p.id,options);
if(post===p)done(d,p);
}catch(e){
if(post===p){$('postsMsg').textContent=e.message;$('posts').scrollTop=0;}
}
btn.disabled=false;
}

function sendJson(data){
return {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)};
}

$('postBack').onclick=()=>{location.hash=backTo;};
$('postTalk').onclick=()=>$('commentText').focus();
$('postShare').onclick=()=>shareLink('#post/'+post.id,post.title);
$('postChannel').onclick=()=>openShare({post_id:post.id});
$('postEdit').onclick=()=>remix(post);
$('reportForm').querySelectorAll('.chips button').forEach(b=>{b.onclick=()=>{$('reportReason').value=b.textContent;};});
$('postReport').onclick=()=>{$('reportForm').hidden=!$('reportForm').hidden;};
$('postLike').onclick=e=>postAction(e.currentTarget,'/api/post/like',{method:post.liked?'DELETE':'POST'},(d,p)=>{
Object.assign(p,d);
showLike();
});
$('postDelete').onclick=e=>{
if(confirm(t('posts.confirmDelete')))postAction(e.currentTarget,'/api/post',{method:'DELETE'},()=>{location.hash=backTo;});
};
$('reportForm').addEventListener('submit',e=>{
e.preventDefault();
postAction(e.target.querySelector('[type=submit]'),'/api/post/report',sendJson({reason:$('reportReason').value}),()=>{
$('reportForm').reset();
$('reportForm').hidden=true;
$('postsMsg').textContent=t('posts.reported');
$('posts').scrollTop=0;
});
});
$('commentForm').addEventListener('submit',e=>{
e.preventDefault();
postAction(e.target.querySelector('button'),'/api/post/comments',sendJson({text:$('commentText').value}),(d,p)=>{
p.comment_list=d.comment_list;
p.comments++;
$('commentForm').reset();
showComments();
});
});

/* تشغيل الأعمال: المكان الوحيد الذي يعمل فيه كود من المساعد أو من الناس.
لا تضف أي صلاحية إلى sandbox، خصوصاً allow-same-origin: بدونها لا يصل العمل للحساب ولا لـ localStorage.
وسياسة CSP تمنعه أيضاً من الاتصال بأي موقع أو تحميل أي شيء خارجي. */
const WORK_HEAD='<!DOCTYPE html><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; img-src data: blob:; media-src data: blob:; font-src data:; form-action \'none\'; base-uri \'none\'"><meta name="viewport" content="width=device-width, initial-scale=1">';
const PAPER=['#f6f3ec','#26232e']; // ورقة المستندات: الخلفية والنص
const SVG_STYLE='<style>html,body{height:100%;margin:0}body{display:flex;align-items:center;justify-content:center;background:#fff}svg{width:100%;height:100%}</style>';

// النص أيضاً يُعرض داخل الإطار المعزول: بالقصة بلون حجر صاحبه، وبالمكتبة كورقة
function textDoc(content,stone){
return WORK_HEAD+'<style>html,body{min-height:100%;margin:0}body{box-sizing:border-box;min-height:100vh;display:flex;flex-direction:column;justify-content:center;padding:40px 30px;background:'+stone[0]+';color:'+stone[1]+';font:'+(content.length<280?'600 27px':'18px')+'/1.7 system-ui,sans-serif;overflow-wrap:anywhere}a{color:inherit}pre{overflow:auto;direction:ltr;font-size:14px}button{display:none}.codebar{font-size:13px}</style><body dir="auto">'+md(content)+'</body>';
}

function frameDoc(work){
return WORK_HEAD+(work.type==='svg'?SVG_STYLE+work.content.replace(/^<\?xml[^>]*>/,''):work.content);
}

function openPlayer(work){
const frame=document.createElement('iframe');
frame.setAttribute('sandbox','allow-scripts');
frame.referrerPolicy='no-referrer';
frame.title=t('player.frame');
frame.srcdoc=work.type==='markdown'?textDoc(work.content,PAPER):frameDoc(work);
frame.onload=()=>frame.focus();
$('playerTitle').textContent=work.title||typeName(work.type);
$('stage').replaceChildren(frame);
$('player').hidden=false;
}

function closePlayer(){
$('player').hidden=true;
$('stage').replaceChildren();
}

function openPublish(work){
if(new Blob([work.content]).size>WORK_MAX){alert(t('publish.tooBig'));return;}
const source=cur().source;
pending={type:work.type,content:work.content,remix_of:source?source.id:null};
$('publishForm').reset();
// التعديل على عمل غير عام لا يُنشر للعامة إلا إذا اختار المستخدم ذلك بنفسه
if(source&&source.visibility&&source.visibility!=='public')$('publishForm').elements.visibility.value=source.visibility;
$('publishMsg').textContent='';
const shot=el('div','media');
shot.appendChild(preview(async()=>work));
$('publishMedia').replaceChildren(shot);
$('publish').hidden=false;
$('publish').scrollTop=0;
}

function closePublish(){
pending=null;
$('publish').hidden=true;
}

$('publishForm').addEventListener('submit',async e=>{
e.preventDefault();
const btn=$('publishSubmit');
if(btn.disabled||!pending)return;
const work=pending;
btn.disabled=true;
$('publishMsg').textContent=t('common.publishing');
try{
const d=await profileApi('/api/posts',sendJson({...work,title:$('workTitle').value,description:$('workDesc').value,visibility:$('publishForm').elements.visibility.value}));
if(pending===work){justPublished=d.id;location.hash='#post/'+d.id;}
}catch(err){
if(pending===work)$('publishMsg').textContent=err.message;
}
btn.disabled=false;
});

// يفتح محادثة جديدة مرفقاً بها العمل، ويطلب من المساعد تطويره
function remix(p){
if(!user){askLogin(t('error.signInFirst'));return;}
const stop=msg=>{$('postsMsg').textContent=msg;$('posts').scrollTop=0;};
if(busy)return stop(t('chat.waitReply'));
// السيرفر يرفض المحادثة الأكبر من 200 ألف حرف، فنترك مساحة لبقية الرسائل
if(JSON.stringify(p.content).length>150000)return stop(t('chat.workTooLong'));
const old=state;
const c=newChatObj();
c.source={id:p.id,visibility:p.visibility,title:p.title,type:p.type,content:p.content};
state={chats:[...state.chats.filter(x=>x.messages.length),c],current:c.id};
try{
save();
}catch(e){
state=old;
return stop(t('chat.storageFull'));
}
closeProfile();
input.value=t('chat.remixAsk');
sendMessage();
}

/* ---------- القصص ---------- */

/* مكتبة أعمالي: كل عمل يكتمل بالمحادثة يُحفظ وحده في الحساب */

async function keepWorks(reply,ask){
const title=ask.replace(/\s+/g,' ').trim();
const found=findWorks(reply).works.filter(x=>new Blob([x.content]).size<=WORK_MAX);
for(const [i,x] of found.entries()){
try{
const r=await fetch('/api/works',sendJson({type:x.type,content:x.content,title:(found.length>1?(i+1)+'. ':'')+title}));
if(!r.ok)throw new Error();
}catch(e){
toast(t('library.notSaved'));
return;
}
}
}

const myWorks=new Map(); // محتوى أعمالي للمعاينة

function myWork(id){
if(!myWorks.has(id)){
if(myWorks.size>60)myWorks.delete(myWorks.keys().next().value);
const x=profileApi('/api/work?id='+id);
x.catch(()=>myWorks.delete(id));
myWorks.set(id,x);
}
return myWorks.get(id);
}

function workMeta(x){return typeName(x.type)+' · '+since(x.created_at);}

function emptyLibrary(){
const box=el('div','empty');
box.append(icon('grid'),el('p','',t('library.empty')));
const a=el('a','primary',t('common.makeWork'));
a.href='#';
a.onclick=closeStoryNew;
box.appendChild(a);
return box;
}

async function loadLibrary(ticket){
const box=$('libraryList');
box.replaceChildren(skeleton(true));
$('libraryMsg').textContent='';
let list;
try{
list=(await profileApi('/api/works')).works;
}catch(e){
if(ticket===profileRequest){box.replaceChildren();$('libraryMsg').textContent=e.message;}
return;
}
if(ticket!==profileRequest)return;
const draw=()=>{
if(!list.length){box.replaceChildren(emptyLibrary());return;}
const grid=el('div','shelf');
grid.append(...list.map(x=>{
const card=el('article','shelfitem');
const shot=el('div','media');
shot.appendChild(preview(()=>myWork(x.id)));
const open=el('button','cover');
open.type='button';
open.setAttribute('aria-label',t('library.open',{title:x.title}));
open.onclick=async()=>{
try{openPlayer(await myWork(x.id));}catch(e){$('libraryMsg').textContent=e.message;}
};
shot.appendChild(open);
const info=el('div','shelfinfo');
const text=el('div','who');
const title=el('b','',x.title);
title.dir='auto';
text.append(title,el('small','',workMeta(x)));
const del=el('button','iconbtn');
del.type='button';
del.setAttribute('aria-label',t('library.delete',{title:x.title}));
del.appendChild(icon('trash'));
del.onclick=async()=>{
if(!confirm(t('library.confirmDelete')))return;
del.disabled=true;
try{
await profileApi('/api/work?id='+x.id,{method:'DELETE'});
myWorks.delete(x.id);
list=list.filter(y=>y!==x);
if(ticket===profileRequest)draw();
}catch(e){
del.disabled=false;
$('libraryMsg').textContent=e.message;
}
};
info.append(text,iconButton('servers',t('share.button'),()=>openShare({work_id:x.id})),del);
card.append(shot,info);
return card;
}));
box.replaceChildren(el('p','pagemsg',t('library.count',{count:list.length})),grid);
};
draw();
}

/* شاشة "قصة جديدة": آخر عمل بالأعلى، وتحته بقية المكتبة */

let viewer=null; // {groups:[{person,stories}],g,s,done} للعارض المفتوح
let storyNewRequest=0;

async function openStoryNew(){
const ticket=++storyNewRequest;
const box=$('storyPick');
$('storyForm').reset();
$('storyMsg').textContent='';
$('storyBar').hidden=true;
clearStoryMedia();
$('storyNew').hidden=false;
$('storyNew').scrollTop=0;
box.replaceChildren(el('p','pagemsg',t('common.loading')));
let list;
try{
list=(await profileApi('/api/works')).works;
}catch(e){
if(ticket===storyNewRequest)box.replaceChildren(el('p','pagemsg',e.message));
return;
}
if(ticket!==storyNewRequest)return;
if(!list.length){box.replaceChildren(emptyLibrary());return;}
const choice=(x,i)=>{
const label=el('label','pick');
const radio=el('input');
radio.type='radio';
radio.name='work';
radio.value=x.id;
radio.checked=!i&&!storyMedia;
const shot=el('div','media');
shot.append(preview(()=>myWork(x.id)),icon('check'));
const text=el('div','who');
const title=el('b','',x.title);
title.dir='auto';
text.append(title,el('small','',workMeta(x)));
label.append(radio,shot,text);
return label;
};
const [last,...rest]=list.map(choice);
last.classList.add('latest');
last.lastChild.prepend(el('small','level',t('story.latest')));
const parts=[last];
if(rest.length){
const grid=el('div','shelf three');
grid.append(...rest);
parts.push(el('h2','',t('library.title')),grid);
}
box.replaceChildren(...parts);
$('storyBar').hidden=false;
}

function closeStoryNew(){
storyNewRequest++;
clearStoryMedia();
$('storyNew').hidden=true;
$('storyPick').replaceChildren();
}

$('storyForm').addEventListener('submit',async e=>{
e.preventDefault();
const btn=$('storySubmit'),form=e.target.elements,ticket=storyNewRequest;
if(btn.disabled)return;
btn.disabled=true;
$('storyMsg').textContent=t('common.publishing');
try{
const visibility=form.visibility.value;
if(form.work.value==='media')await sendMedia(storyMedia,visibility,()=>ticket===storyNewRequest,t=>{$('storyMsg').textContent=t;});
else await profileApi('/api/stories',sendJson({work_id:Number(form.work.value),visibility}));
if(ticket===storyNewRequest){
toast(t('story.published'));
closeStoryNew();
loadStories(profileRequest);
}
}catch(err){
if(ticket===storyNewRequest)$('storyMsg').textContent=err.message;
}
btn.disabled=false;
});

/* صورة أو فيديو من الجهاز: يُعاد رسمه هنا قبل الرفع، فيصغر حجمه
وتُحذف البيانات المخفية داخله مثل موقع التصوير */

const VIDEO_SECONDS=30;
const PART_SIZE=1000000; // مثل PART_MAX بالسيرفر، ومن مضاعفات 4
let storyMedia=null; // {file,url,video} الملف المختار

function clearStoryMedia(){
if(storyMedia)URL.revokeObjectURL(storyMedia.url);
storyMedia=null;
$('storyFile').value='';
$('storyFileMsg').textContent='';
$('storyMedia').replaceChildren();
}

$('storyFile').addEventListener('change',async e=>{
const file=e.target.files[0],ticket=storyNewRequest;
if(!file||$('storySubmit').disabled)return;
clearStoryMedia();
const video=file.type.startsWith('video/');
const media={file,video,url:URL.createObjectURL(file)};
storyMedia=media;
let show;
try{
if(!video&&!file.type.startsWith('image/'))throw new Error();
show=await loadMedia(media);
}catch(err){
if(storyMedia===media){
clearStoryMedia();
$('storyFileMsg').textContent=t('story.badFile');
}
return;
}
if(storyMedia!==media||ticket!==storyNewRequest)return;
const label=el('label','pick latest');
const radio=el('input');
radio.type='radio';
radio.name='work';
radio.value='media';
const shot=el('div','media');
show.className='mediafit';
shot.append(show,icon('check'));
const text=el('div','who');
text.append(el('b','',t(video?'story.fromVideo':'story.fromPhoto')));
if(video)text.append(el('small','',t(show.duration>VIDEO_SECONDS?'story.videoCut':'story.videoTime')));
label.append(radio,shot,text);
$('storyMedia').replaceChildren(label);
radio.checked=true;
$('storyBar').hidden=false;
});

// يرجع عنصر صورة أو فيديو جاهزاً للعرض
function loadMedia(media){
return new Promise((ok,no)=>{
const m=document.createElement(media.video?'video':'img');
if(media.video){
m.muted=m.playsInline=true;
m.preload='auto';
m.onloadeddata=()=>m.videoWidth?ok(m):no(new Error());
}else{
m.alt='';
m.onload=()=>ok(m);
}
m.onerror=()=>no(new Error());
m.src=media.url;
});
}

function fitCanvas(w,h,side){
const k=Math.min(1,side/Math.max(w,h));
const c=document.createElement('canvas');
c.width=Math.max(2,Math.round(w*k/2)*2);
c.height=Math.max(2,Math.round(h*k/2)*2);
return c;
}

async function shrinkPhoto(media){
const img=await loadMedia(media);
for(const [side,quality] of [[1600,.85],[1600,.7],[1200,.7],[900,.6]]){
const c=fitCanvas(img.naturalWidth,img.naturalHeight,side);
const g=c.getContext('2d');
g.fillStyle='#fff'; // خلفية الصور الشفافة
g.fillRect(0,0,c.width,c.height);
g.drawImage(img,0,0,c.width,c.height);
const blob=await new Promise(ok=>c.toBlob(ok,'image/jpeg',quality));
if(blob&&blob.size<=PART_SIZE*3/4)return blob;
}
throw fault('story.badPhoto');
}

async function shrinkVideo(media,alive,progress){
const mime=window.MediaRecorder&&HTMLCanvasElement.prototype.captureStream&&['video/mp4;codecs=avc1.42E01F,mp4a.40.2','video/webm;codecs=vp8,opus','video/mp4'].find(t=>MediaRecorder.isTypeSupported(t));
if(!mime)throw fault('story.noVideoSupport');
const sound=new AudioContext(); // قبل أي انتظار، حتى يقبله المتصفح كضغطة من المستخدم
let video,stream;
try{
video=await loadMedia(media);
const c=fitCanvas(video.videoWidth,video.videoHeight,1280);
const g=c.getContext('2d');
const out=sound.createMediaStreamDestination();
sound.createMediaElementSource(video).connect(out); // يُسجَّل الصوت بدون أن يُسمع
video.muted=false;
await sound.resume();
stream=c.captureStream(30);
stream.addTrack(out.stream.getAudioTracks()[0]);
const rec=new MediaRecorder(stream,{mimeType:mime,videoBitsPerSecond:1200000,audioBitsPerSecond:64000});
const chunks=[];
rec.ondataavailable=e=>chunks.push(e.data);
g.drawImage(video,0,0,c.width,c.height);
const end=Math.min(video.duration||VIDEO_SECONDS,VIDEO_SECONDS);
await new Promise((ok,no)=>{
rec.onstop=ok;
rec.onerror=()=>no(fault('story.badVideo'));
video.onerror=rec.onerror;
video.play().then(()=>{
rec.start(1000);
const draw=()=>{
if(rec.state==='inactive')return;
if(!alive())return no(fault('story.canceled'));
g.drawImage(video,0,0,c.width,c.height);
progress(Math.min(99,Math.round(video.currentTime/end*100)));
if(video.ended||video.currentTime>=end)rec.stop();
else requestAnimationFrame(draw);
};
draw();
},no);
// requestAnimationFrame يتوقف بالخلفية، فننتبه من هنا
document.addEventListener('visibilitychange',()=>{if(document.hidden)no(fault('story.background'));},{once:true});
});
return new Blob(chunks,{type:mime.split(';')[0]});
}finally{
if(video){
video.onerror=null;
video.pause();
video.removeAttribute('src');
}
if(stream)stream.getTracks().forEach(t=>t.stop());
sound.close();
}
}

function toBase64(blob){
return new Promise((ok,no)=>{
const r=new FileReader();
r.onload=()=>ok(r.result.slice(r.result.indexOf(',')+1));
r.onerror=()=>no(fault('story.unreadable'));
r.readAsDataURL(blob);
});
}

async function sendMedia(media,visibility,alive,say){
say(t('story.preparing'));
const blob=media.video?await shrinkVideo(media,alive,p=>say(t('story.preparingVideo',{percent:p}))):await shrinkPhoto(media);
const data=await toBase64(blob);
if(!alive())return;
const parts=Math.ceil(data.length/PART_SIZE);
const {id}=await profileApi('/api/stories',sendJson({mime:blob.type,parts,visibility}));
try{
for(let n=0;n<parts;n++){
if(!alive())throw fault('story.canceled');
say(t('story.uploading',{percent:Math.round(n/parts*100)}));
const send=()=>profileApi('/api/story/part?id='+id+'&n='+n,{method:'POST',headers:{'Content-Type':'text/plain'},body:data.slice(n*PART_SIZE,(n+1)*PART_SIZE)});
await send().catch(e=>{
if(e.status&&e.status<500)throw e;
return send(); // انقطاع مؤقت: محاولة ثانية
});
}
}catch(e){
profileApi('/api/story?id='+id,{method:'DELETE'}).catch(()=>{});
throw e;
}
}

// يجمع القطع ويرجع صورة أو فيديو للعرض. ليس كوداً، فلا يحتاج الإطار المعزول
async function storyMediaView(s){
const parts=await Promise.all(Array.from({length:s.parts},(_,n)=>profileApi('/api/story/part?id='+s.id+'&n='+n)));
const bytes=parts.map(p=>Uint8Array.from(atob(p.data),c=>c.charCodeAt(0)));
const video=s.type==='video';
const m=document.createElement(video?'video':'img');
m.className='mediafit';
m.src=URL.createObjectURL(new Blob(bytes,{type:video?(s.mime==='video/mp4'?'video/mp4':'video/webm'):'image/jpeg'}));
m.onerror=()=>m.replaceWith(el('p','pagemsg',t('story.cantShow')));
if(video){
m.playsInline=m.loop=true;
m.setAttribute('aria-label',t('story.videoLabel'));
m.onclick=()=>m.paused?m.play().catch(()=>{}):m.pause();
}else m.alt=t('story.photoLabel');
return m;
}

// يوقف الفيديو الحالي ويحرر ذاكرته
function clearStage(...next){
const old=$('storyStage').querySelector('.mediafit');
if(old){
old.onerror=null;
if(old.pause)old.pause();
URL.revokeObjectURL(old.src);
}
$('storyStage').replaceChildren(...next);
}

function storyCircle(p,label,stories,open){
const b=el('button','storyitem');
b.type='button';
b.setAttribute('role','listitem');
const fresh=stories.some(s=>!s.seen&&!s.mine);
const ring=el('span','storyring'+(stories.length?' live':'')+(fresh?' fresh':''));
const pic=el('span','avatar');
drawAvatar(pic,p);
ring.appendChild(pic);
const name=el('span','',label);
name.dir='auto';
b.append(ring,name);
b.setAttribute('aria-label',t(fresh?'story.hasNew':stories.length?'story.has':'story.none',{name:label}));
b.onclick=open;
return b;
}

async function loadStories(ticket){
const box=$('stories');
let d;
try{
d=await profileApi('/api/stories');
}catch(e){return;} // خلل القصص ما يوقف المنشورات
if(ticket!==profileRequest||!profile)return;
const mine={person:profile,stories:d.mine};
const live=d.friends.filter(p=>p.stories.length).map(p=>({person:p,stories:p.stories}));
const draw=()=>{
const add=el('button','storyitem');
add.type='button';
add.setAttribute('role','listitem');
add.setAttribute('aria-label',t('story.new'));
const plus=el('span','storyring add');
plus.appendChild(icon('plus'));
add.append(plus,el('span','',t('story.new')));
add.onclick=openStoryNew;
const me=mine.stories.length?[storyCircle(profile,t('story.mine'),mine.stories,()=>openStory([mine],0,draw))]:[];
box.replaceChildren(add,...me,...d.friends.map(p=>storyCircle(p,nameOf(p),p.stories,()=>{
const at=live.findIndex(g=>g.person===p&&g.stories.length);
if(at<0)location.hash='#u/'+p.public_id;
else openStory(live,at,draw);
})));
box.hidden=false;
};
draw();
}

// قصص شخص واحد من ملفه: هنا تظهر قصص "الجميع" لغير الأصدقاء
async function loadProfileStory(p,ticket){
let d;
try{
d=await profileApi('/api/stories?author='+p.public_id);
}catch(e){return;}
if(ticket!==profileRequest)return;
const group={person:p,stories:d.stories};
const draw=()=>{
$('pStory').hidden=!group.stories.length;
$('pRing').classList.toggle('live',!!group.stories.length);
$('pRing').classList.toggle('fresh',group.stories.some(s=>!s.seen&&!s.mine));
};
$('pStory').onclick=()=>openStory([group],0,draw);
draw();
}

// يبدأ من أول قصة ما شفتها
function openStory(groups,g,done){
viewer={groups,g,s:0,done};
viewer.s=firstUnseen(groups[g]);
$('story').hidden=false;
showStory();
$('storyNext').focus();
}

function firstUnseen(group){
return Math.max(0,group.stories.findIndex(s=>!s.seen));
}

function closeStory(){
if(!viewer)return;
const done=viewer.done;
viewer=null;
closeSheet();
$('story').hidden=true;
clearStage();
done();
}

async function showStory(){
closeSheet();
const now=viewer,group=now.groups[now.g],s=group.stories[now.s];
fillAuthor($('storyWho'),group.person,s.created_at);
$('storyBars').replaceChildren(...group.stories.map((x,i)=>el('span',i<=now.s?'on':'')));
$('storyDelete').hidden=!s.mine;
$('storyReport').hidden=s.mine||!user;
$('storyViews').hidden=!s.mine;
if(s.mine)drawViews(s);
$('storyLike').hidden=s.mine||!user;
drawStoryLike(s);
clearStage(el('p','pagemsg',t('common.loading')));
const current=()=>viewer===now&&now.groups[now.g]===group&&group.stories[now.s]===s;
try{
const work=await profileApi('/api/story?id='+s.id);
if(!current())return;
if(work.type==='image'||work.type==='video'){
const m=await storyMediaView(work);
if(!current()){URL.revokeObjectURL(m.src);return;}
clearStage(m);
// بعض المتصفحات تمنع الصوت قبل أول ضغطة: نشغّله صامتاً
if(m.play)m.play().catch(()=>{m.muted=true;m.play().catch(()=>{});});
}else{
const frame=document.createElement('iframe');
frame.setAttribute('sandbox','allow-scripts');
frame.referrerPolicy='no-referrer';
frame.title=t('story.one');
frame.srcdoc=work.type==='markdown'?textDoc(work.content,sealOf(group.person.public_id).stone):frameDoc(work);
clearStage(frame);
}
if(!s.mine&&!s.seen&&user){
s.seen=true;
profileApi('/api/story/view?id='+s.id,{method:'POST'}).catch(()=>{});
}
}catch(e){
if(!current())return;
if(e.status===404)dropStory();
else clearStage(el('p','pagemsg',e.message));
}
}

function drawViews(s){
const b=$('storyViews');
b.replaceChildren(icon('eye'),String(s.views),icon('heart'),String(s.likes));
b.setAttribute('aria-label',t('story.viewsLabel',{views:s.views,likes:s.likes}));
}

function drawStoryLike(s){
$('storyLike').replaceChildren(icon('heart'));
$('storyLike').setAttribute('aria-label',t('common.like'));
$('storyLike').setAttribute('aria-pressed',!!s.liked);
}

function currentStory(){return viewer&&viewer.groups[viewer.g].stories[viewer.s];}

// قائمة المشاهدين: لصاحب القصة فقط، والسيرفر يتحقق من ذلك
async function openSheet(){
const s=currentStory();
if(!s||!s.mine||!$('storySheet').hidden)return;
const box=$('viewerList');
$('storySheet').hidden=false;
box.replaceChildren(el('p','pagemsg',t('common.loading')));
try{
const d=await profileApi('/api/story/viewers?id='+s.id);
if(currentStory()!==s)return;
s.views=d.viewers.length>=500?Math.max(s.views,500):d.viewers.length;
s.likes=d.viewers.length>=500?s.likes:d.viewers.filter(v=>v.liked).length;
drawViews(s);
$('sheetTitle').textContent=t('story.viewersCount',{n:s.views});
box.replaceChildren(...d.viewers.map(v=>{
const row=personLink(v,'author viewerrow');
row.lastChild.lastChild.replaceWith(el('small','',since(v.viewed_at)));
if(v.liked){
const heart=el('span','liked');
heart.setAttribute('role','img');
heart.setAttribute('aria-label',t('story.liked'));
heart.appendChild(icon('heart'));
row.appendChild(heart);
}
return row;
}));
if(!d.viewers.length)box.replaceChildren(el('p','pagemsg',t('story.noViews')));
}catch(e){
if(currentStory()===s)box.replaceChildren(el('p','pagemsg',e.message));
}
}

function closeSheet(){
$('storySheet').hidden=true;
$('viewerList').replaceChildren();
}

// يشيل القصة الحالية (انتهت أو انحذفت) ويكمل للي بعده
function dropStory(){
const stories=viewer.groups[viewer.g].stories;
stories.splice(viewer.s,1);
if(viewer.s<stories.length)showStory();
else{viewer.s--;moveStory(1);}
}

function moveStory(step){
if(!viewer)return;
const stories=viewer.groups[viewer.g].stories;
if(stories[viewer.s+step]){viewer.s+=step;showStory();return;}
let g=viewer.g+step;
while(viewer.groups[g]&&!viewer.groups[g].stories.length)g+=step;
if(viewer.groups[g]){
viewer.g=g;
viewer.s=step>0?firstUnseen(viewer.groups[g]):viewer.groups[g].stories.length-1;
showStory();
}else if(step>0)closeStory();
}

// السحب للأعلى يفتح قائمة المشاهدين، وللأسفل يغلقها
let swipeFrom=null,swiped=false;
$('story').addEventListener('touchstart',e=>{
swiped=false;
swipeFrom=$('viewerList').contains(e.target)?null:e.touches[0].clientY;
},{passive:true});
$('story').addEventListener('touchend',e=>{
if(swipeFrom===null)return;
const move=e.changedTouches[0].clientY-swipeFrom;
swiped=Math.abs(move)>50;
if(move<-50)openSheet();
else if(move>50&&!$('storySheet').hidden)closeSheet();
});
function side(step){
if(swiped){swiped=false;return;}
if(!$('storySheet').hidden){closeSheet();return;}
moveStory(step);
}
$('storyNext').onclick=()=>side(1);
$('storyPrev').onclick=()=>side(-1);
$('storyViews').onclick=openSheet;
$('sheetClose').onclick=closeSheet;
$('storyLike').onclick=async e=>{
const btn=e.currentTarget,s=currentStory();
if(btn.disabled||!s)return;
btn.disabled=true;
try{
s.liked=(await profileApi('/api/story/like?id='+s.id,{method:s.liked?'DELETE':'POST'})).liked;
if(currentStory()===s)drawStoryLike(s);
}catch(err){toast(err.message);}
btn.disabled=false;
};
$('storyClose').onclick=closeStory;
$('storyReport').onclick=()=>{
const now=viewer,s=currentStory();
if(!s)return;
const video=$('storyStage').querySelector('video');
if(video)video.pause();
openReport('/api/story/report?id='+s.id,t('story.report'),()=>{
toast(t('story.reported'));
if(viewer===now&&currentStory()===s)dropStory();
});
};
$('storyDelete').onclick=async e=>{
const btn=e.currentTarget,now=viewer,s=now.groups[now.g].stories[now.s];
if(btn.disabled||!confirm(t('story.confirmDelete')))return;
btn.disabled=true;
try{
await profileApi('/api/story?id='+s.id,{method:'DELETE'});
if(viewer===now&&now.groups[now.g].stories[now.s]===s)dropStory();
}catch(err){toast(err.message);}
btn.disabled=false;
};

// التالي جهة اليسار في اللغات التي تُكتب من اليمين، وجهة اليمين في غيرها
document.addEventListener('keydown',e=>{
if(!viewer||!$('storySheet').hidden||$('picker').open)return;
if(e.key==='ArrowLeft')moveStory(i18n.rtl?1:-1);
if(e.key==='ArrowRight')moveStory(i18n.rtl?-1:1);
});

/* ---------- السيرفرات والقنوات ----------
الأزرار هنا للعرض فقط: السيرفر يتحقق من العضوية والدور في كل طلب.
كل نص يكتبه المستخدمون يُعرض بـ textContent، ولا يُستخدم innerHTML في هذا القسم. */

const SERVER_PAGES=['servers','members','channel']; // صفحة servers فيها لوحتان: hubHome وserver
const isMod=role=>role==='owner'||role==='mod';
let hubServers=null; // سيرفراتي في الشريط الجانبي. null = تحتاج تحميلاً
let lastChannel=''; // آخر قناة فتحتها، تظهر مميزة في القائمة
let serversCode=null; // رمز الدعوة في الرابط المفتوح

function hideServerPages(){SERVER_PAGES.forEach(id=>{$(id).hidden=true;});}

function setInvites(n){
for(const id of ['serverBadge','railBadge']){
$(id).textContent=n>99?'99+':n||'';
$(id).hidden=!n;
}
}

// يمسح بيانات الحساب السابق من الصفحة
function clearServers(){
setInvites(0);
clearChannel();
closePicker();
hubServers=null;
lastChannel='';
$('userBarMe').replaceChildren();
for(const id of ['railServers','serverLists','serverBody','memberLists'])$(id).replaceChildren();
}

function openServers(ticket){
const m=location.hash.match(/^#(?:(servers)|(server|members|channel)\/([0-9a-f]{16})|(invite)\/([\w-]{32}))$/);
const page=m&&(m[1]||m[2]||'server');
clearChannel();
closePicker();
const hub=page==='servers'||page==='server';
SERVER_PAGES.forEach(id=>{$(id).hidden=id==='servers'?!hub:id!==page;});
$('hubHome').hidden=page!=='servers';
$('server').hidden=page!=='server';
if(!m)return false;
if(!user){hideServerPages();showAuth();return true;}
toggleDrawer(false);
serversCode=m[5]||null;
if(hub)drawHub(m[3]||'',ticket);
if(page==='servers')loadServers(ticket);
else if(page==='server')loadServer(m[3],ticket);
else if(page==='members')loadMembers(m[3],ticket);
else openChannel(m[3],ticket);
return true;
}

function iconButton(name,label,work){
const b=el('button','iconbtn');
b.type='button';
b.setAttribute('aria-label',label);
b.appendChild(icon(name));
b.onclick=work;
return b;
}

function serverIcon(s,cls=''){
const e=el('span','avatar round '+cls);
drawServerIcon(e,s.icon,s.name);
return e;
}

function drawServerIcon(e,src,name){
if(!src){e.textContent=[...name||'؟'][0].toUpperCase();return;}
const img=document.createElement('img');
img.src=src;
img.alt='';
e.replaceChildren(img);
}

function autoText(tag,cls,text){
const e=el(tag,cls,text);
e.dir='auto';
return e;
}

/* القائمة السفلية: لاختيار القناة، وخيارات الرسائل والأعضاء، والنماذج القصيرة */

let pickerTicket=0;

function openPicker(title,...content){
pickerTicket++;
$('pickerTitle').textContent=title;
$('pickerMsg').textContent='';
$('pickerBody').replaceChildren(...content);
if(!$('picker').open)$('picker').showModal();
return pickerTicket;
}

function closePicker(){
pickerTicket++;
if($('picker').open)$('picker').close();
}

$('picker').addEventListener('close',()=>{pickerTicket++;});
$('picker').addEventListener('click',e=>{if(e.target===$('picker'))closePicker();});

// ينفّذ عملية من القائمة ويغلقها إذا نجحت، ويعرض الخطأ داخلها إذا فشلت
async function pickerDo(work,done){
const ticket=pickerTicket,buttons=[...$('pickerBody').querySelectorAll('button')];
if(buttons.some(b=>b.disabled))return;
buttons.forEach(b=>{b.disabled=true;});
$('pickerMsg').textContent='';
try{
const d=await work();
if(ticket===pickerTicket)closePicker();
if(done)done(d);
}catch(e){
if(ticket===pickerTicket)$('pickerMsg').textContent=e.message;
}
buttons.forEach(b=>{b.disabled=false;});
}

function pickerRow(text,lead,work,cls=''){
const b=el('button','row '+cls);
b.type='button';
b.append(lead,autoText('b','',text));
b.onclick=work;
return b;
}

// sections تُعطى للقناة فقط: تضيف اختيار القسم، وsection هو القسم الحالي
function nameForm(title,label,value,save,done,{sections,section,more=[]}={}){
const form=el('form','fields');
const name=el('input');
name.type='text';
name.dir='auto';
name.minLength=2;
name.maxLength=30;
name.required=true;
name.autocomplete='off';
name.value=value;
name.setAttribute('aria-label',label);
name.placeholder=label;
const ok=el('button','primary',t('common.save'));
form.append(name);
let pick=null;
if(sections&&sections.length){
pick=el('select');
pick.setAttribute('aria-label',t('section.pick'));
pick.append(...[{id:'',name:t('section.none')},...sections].map(x=>{
const o=autoText('option','',x.name);
o.value=x.id;
return o;
}));
pick.value=section||'';
form.append(pick);
}
form.append(ok);
form.onsubmit=e=>{e.preventDefault();pickerDo(()=>save(name.value,pick&&pick.value||null),done);};
openPicker(title,form,...more);
name.focus();
}

/* صفحة السيرفرات */

// يُخزَّن آخر سيرفر مفتوح، فيعيدك إليه تبويب "السيرفرات" مباشرة
function lastServerKey(){return 'enkidu-last-server:'+user;}

document.querySelector('#tabs [data-tab=servers]').addEventListener('click',e=>{
const last=user&&localStorage.getItem(lastServerKey());
if(!last)return;
e.preventDefault();
location.hash='#server/'+last;
});

function drawRail(current){
$('railServers').replaceChildren(...(hubServers||[]).map(s=>{
const a=el('a','railitem');
a.href='#server/'+s.id;
a.setAttribute('aria-label',s.name);
a.title=s.name;
if(s.id===current)a.setAttribute('aria-current','page');
a.append(serverIcon(s));
return a;
}));
if(location.hash==='#servers')$('railHome').setAttribute('aria-current','page');
else $('railHome').removeAttribute('aria-current');
}

function drawUserBar(){
if(profile)$('userBarMe').replaceChildren(...personLink(profile,'').childNodes);
}

async function drawHub(current,ticket){
drawUserBar();
drawRail(current);
if(hubServers||location.hash==='#servers')return; // الصفحة الرئيسية تحمّل القائمة بنفسها
try{
const d=await profileApi('/api/servers');
hubServers=d.servers;
setInvites(d.invites.length);
if(ticket===profileRequest)drawRail(current);
}catch(e){} // لوحة السيرفر تعرض الخطأ
}

function serverRow(s,line,actions){
const row=el('div','person');
const a=el('a','author');
a.href='#server/'+s.id;
const who=el('span','who');
who.append(autoText('b','',s.name),autoText('small','',line));
a.append(serverIcon(s),who);
row.append(a,...actions);
return row;
}

// زر صغير يقفل نفسه أثناء الطلب ويعرض الخطأ في الصفحة
function actionButton(text,cls,msg,work){
const b=el('button',cls,text);
b.type='button';
b.onclick=async()=>{
b.disabled=true;
msg.textContent='';
try{await work();}catch(e){msg.textContent=e.message;}
b.disabled=false;
};
return b;
}

function section(title,...content){
const box=el('section');
box.append(el('h2','',title),...content);
return box;
}

async function joinServer(s,code){
await profileApi('/api/server/join',sendJson({id:s.id,code}));
hubServers=null;
toast(t('server.joined'));
refreshNews();
if(location.hash==='#server/'+s.id)openFromLink();
else location.hash='#server/'+s.id;
}

async function loadServers(ticket){
const box=$('serverLists'),msg=$('serversMsg');
msg.textContent='';
if(!box.firstChild)box.replaceChildren(el('p','pagemsg',t('common.loading')));
try{
const d=await profileApi('/api/servers');
if(ticket!==profileRequest)return;
hubServers=d.servers;
drawRail('');
setInvites(d.invites.length);
const parts=[];
if(d.invites.length)parts.push(section(t('server.invites'),...d.invites.map(s=>serverRow(s,t('server.invitedBy',{name:nameOf({display_name:s.inviter})}),[
actionButton(t('server.join'),'yes',msg,()=>joinServer(s)),
actionButton(t('friends.reject'),'',msg,async()=>{
await profileApi('/api/server/invite/friend?id='+s.id,{method:'DELETE'});
if(ticket===profileRequest)await loadServers(ticket);
})]))));
if(!d.servers.length){
const e=el('div','empty');
const b=el('button','primary',t('server.create'));
b.type='button';
b.onclick=()=>openServerForm();
e.append(icon('servers'),el('p','',t('server.empty')),b);
parts.push(e);
}else if(!d.invites.length&&!d.open.length)parts.push(el('p','pagemsg',t('rail.nothing')));
if(d.open.length)parts.push(section(t('server.open'),...d.open.map(s=>serverRow(s,t('server.members',{n:s.members}),[actionButton(t('server.join'),'',msg,()=>joinServer(s))]))));
box.replaceChildren(...parts);
}catch(e){
if(ticket===profileRequest)box.replaceChildren(el('p','pagemsg',e.message));
}
}

$('serverAdd').onclick=()=>openServerForm();

/* صفحة سيرفر واحد: القنوات للعضو، وبطاقة التعريف مع زر الانضمام لغيره */

function serverCard(s){
const head=el('div','serverhead');
head.append(serverIcon(s,'big'),autoText('strong','',s.name),el('small','',t('visibility.'+s.visibility)+' · '+t('server.members',{n:s.members})));
if(s.description)head.append(autoText('p','',s.description));
return head;
}

async function loadServer(id,ticket){
const box=$('serverBody'),msg=$('serverMsg'),code=serversCode;
box.replaceChildren();
$('serverHead').hidden=$('serverTools').hidden=true;
$('channelSearch').value='';
msg.textContent=t('common.loading');
let s;
try{
s=await profileApi('/api/server?'+(code?'code='+code:'id='+id));
}catch(e){
if(ticket!==profileRequest)return;
msg.textContent=e.message;
// طُردت أو حُذف السيرفر: لا نعيد فتحه، ونحدّث الشريط
if(e.status===403||e.status===404){
if(localStorage.getItem(lastServerKey())===id)localStorage.removeItem(lastServerKey());
hubServers=null;
drawHub('',ticket);
}
return;
}
if(ticket!==profileRequest)return;
msg.textContent='';
if(!s.role){
const head=serverCard(s),row=el('div','prow');
row.append(actionButton(t('server.join'),'primary',msg,()=>joinServer(s,code)));
head.append(row);
box.replaceChildren(head);
return;
}
localStorage.setItem(lastServerKey(),s.id);
drawRail(s.id);
const reload=()=>{if(ticket===profileRequest)loadServer(s.id,ticket);};
const invite=()=>shareLink('#invite/'+s.invite,s.name);
$('serverTitle').textContent=s.name;
$('serverHead').hidden=$('serverTools').hidden=false;
$('serverHead').onclick=()=>openServerMenu(s,invite,reload);
$('serverInvite').hidden=!s.invite;
$('serverInvite').onclick=invite;
const draw=()=>drawChannels(s,$('channelSearch').value,reload);
$('channelSearch').oninput=draw;
draw();
}

// قائمة السيرفر: تُفتح من اسمه بالأعلى
function openServerMenu(s,invite,reload){
const go=(key,name,work,cls)=>pickerRow(t(key),icon(name),work,cls);
const rows=[go('server.membersTitle','friends',()=>{location.hash='#members/'+s.id;})];
if(s.invite)rows.push(go('server.invite','invite',()=>{closePicker();invite();}));
if(isMod(s.role))rows.push(go('channel.add','hash',()=>addChannel(s,null,reload)),
go('section.add','plus',()=>nameForm(t('section.add'),t('section.name'),'',name=>profileApi('/api/server/sections?id='+s.id,sendJson({name})),reload)));
if(s.role==='owner')rows.push(go('server.settings','gear',()=>{closePicker();openServerForm(s);}));
else rows.push(go('server.leave','x',()=>{
if(confirm(t('server.confirmLeave')))pickerDo(()=>profileApi('/api/server/leave?id='+s.id,{method:'POST'}),()=>{
localStorage.removeItem(lastServerKey());
hubServers=null;
location.hash='#servers';
});
},'danger'));
openPicker(s.name,serverCard(s),...rows);
}

function addChannel(s,section,reload){
nameForm(t('channel.add'),t('channel.name'),'',(name,section)=>profileApi('/api/server/channels?id='+s.id,sendJson({name,section})),reload,{sections:s.sections,section});
}

/* القنوات داخل أقسامها. القنوات بدون قسم تظهر أولاً. الأقسام المطوية محفوظة على الجهاز */

const CLOSED_KEY='enkidu-closed-sections';

function closedSections(){
try{return new Set(JSON.parse(localStorage.getItem(CLOSED_KEY)||'[]'));}catch(e){return new Set();}
}

function drawChannels(s,search,reload){
const text=search.trim().toLowerCase(),mod=isMod(s.role),closed=closedSections();
const shown=s.channels.filter(c=>c.name.toLowerCase().includes(text));
const row=c=>{
const line=el('div','channelrow'+(c.id===lastChannel?' current':''));
const a=el('a');
a.href='#channel/'+c.id;
a.append(icon('hash'),autoText('b','',c.name));
line.append(a);
if(mod)line.append(iconButton('edit',t('channel.edit',{name:c.name}),()=>{
const del=el('button','secondary danger',t('channel.delete'));
del.type='button';
del.onclick=()=>{if(confirm(t('channel.confirmDelete')))pickerDo(()=>profileApi('/api/channel?id='+c.id,{method:'DELETE'}),reload);};
nameForm(t('channel.edit',{name:c.name}),t('channel.name'),c.name,(name,section)=>profileApi('/api/channel?id='+c.id,sendJson({name,section})),reload,{sections:s.sections,section:c.section,more:[del]});
}));
return line;
};
const parts=shown.filter(c=>!c.section).map(row);
for(const x of s.sections){
const list=shown.filter(c=>c.section===x.id);
if(text&&!list.length)continue;
const box=el('section'),head=el('div','sectionhead'),body=el('div');
const toggle=el('button');
toggle.type='button';
toggle.append(autoText('b','',x.name),icon('down'));
const show=open=>{body.hidden=!open;toggle.setAttribute('aria-expanded',open);};
show(!!text||!closed.has(x.id)); // نتائج البحث تظهر حتى لو كان القسم مطوياً
toggle.onclick=()=>{
const now=closedSections();
if(body.hidden)now.delete(x.id);else now.add(x.id);
localStorage.setItem(CLOSED_KEY,JSON.stringify([...now]));
show(body.hidden);
};
head.append(toggle);
if(mod){
head.append(iconButton('edit',t('channel.edit',{name:x.name}),()=>{
const url='/api/server/section?id='+s.id+'&section='+x.id;
const del=el('button','secondary danger',t('section.delete'));
del.type='button';
del.onclick=()=>{if(confirm(t('section.confirmDelete')))pickerDo(()=>profileApi(url,{method:'DELETE'}),reload);};
nameForm(t('channel.edit',{name:x.name}),t('section.name'),x.name,name=>profileApi(url,sendJson({name})),reload,{more:[del]});
}),iconButton('plus',t('section.addChannel',{name:x.name}),()=>addChannel(s,x.id,reload)));
}
body.append(...list.map(row));
box.append(head,body);
parts.push(box);
}
if(!shown.length&&(text||!s.sections.length))parts.push(el('p','pagemsg',t(text?'rail.noResults':'channel.none')));
$('serverBody').replaceChildren(...parts);
}

/* إنشاء سيرفر أو الانضمام برابط، ونفس النموذج لتعديل السيرفر */

let editing=null;
let serverImage; // undefined = بدون تغيير، null = حذف، وإلا الصورة الجديدة
let serverImageUrl='';

function openServerForm(s=null){
editing=s;
setServerImage(undefined);
$('joinForm').reset();
$('serverForm').reset();
$('joinMsg').textContent=$('serverFormMsg').textContent='';
$('serverNewTitle').textContent=t(s?'server.settings':'server.new');
$('serverSubmit').textContent=t(s?'common.save':'server.create');
$('joinForm').hidden=$('serverForm').querySelector('h2').hidden=!!s;
$('serverOwner').hidden=!s;
if(s){
$('serverName').value=s.name;
$('serverDesc').value=s.description;
$('serverForm').elements.visibility.value=s.visibility;
}
drawFormIcon();
$('serverNew').hidden=false;
$('serverNew').scrollTop=0;
}

function closeServerForm(){
editing=null;
setServerImage(undefined);
$('serverNew').hidden=true;
}

function setServerImage(image){
if(serverImageUrl)URL.revokeObjectURL(serverImageUrl);
serverImage=image;
serverImageUrl=image?URL.createObjectURL(image):'';
}

function drawFormIcon(){
const src=serverImage===undefined?editing&&editing.icon:serverImageUrl;
drawServerIcon($('serverIcon'),src,$('serverName').value.trim());
$('removeServerIcon').hidden=!src;
}

$('serverName').oninput=drawFormIcon;
$('pickServerIcon').onclick=()=>$('serverIconFile').click();
$('removeServerIcon').onclick=()=>{setServerImage(editing&&editing.icon?null:undefined);drawFormIcon();};
$('serverIconFile').onchange=async e=>{
const file=e.target.files[0],target=editing;
e.target.value='';
if(!file)return;
$('serverFormMsg').textContent='';
try{
const image=await shrinkImage(file,256,256,100*1024);
if($('serverNew').hidden||editing!==target)return;
setServerImage(image);
drawFormIcon();
}catch(err){$('serverFormMsg').textContent=err.message;}
};

$('joinForm').addEventListener('submit',e=>{
e.preventDefault();
const m=$('joinLink').value.trim().match(/(?:#invite\/|^)([\w-]{32})$/);
if(!m){$('joinMsg').textContent=t('server.badLink');return;}
closeServerForm();
if(location.hash==='#invite/'+m[1])openFromLink();
else location.hash='#invite/'+m[1];
});

// يقفل أزرار النموذج أثناء العملية، ويعرض الخطأ إذا بقي مفتوحاً
async function serverFormDo(work){
const buttons=[...$('serverForm').querySelectorAll('button')],ticket=profileRequest,msg=$('serverFormMsg');
if(buttons.some(b=>b.disabled))return;
buttons.forEach(b=>{b.disabled=true;});
msg.textContent=t('common.saving');
try{
await work(()=>ticket===profileRequest&&!$('serverNew').hidden);
}catch(e){
msg.textContent=e.message;
}
buttons.forEach(b=>{b.disabled=false;});
}

function saveServerImage(id,image){
return image===undefined?null:profileApi('/api/server/icon?id='+id,image?{method:'POST',headers:{'content-type':'image/jpeg'},body:image}:{method:'DELETE'});
}

$('serverForm').addEventListener('submit',e=>{
e.preventDefault();
const s=editing,image=serverImage;
const data={name:$('serverName').value,description:$('serverDesc').value,visibility:$('serverForm').elements.visibility.value};
serverFormDo(async open=>{
if(s){
await profileApi('/api/server?id='+s.id,sendJson(data));
await saveServerImage(s.id,image);
hubServers=null;
if(open())openFromLink();
return;
}
const {id}=await profileApi('/api/servers',sendJson(data));
hubServers=null;
// السيرفر أُنشئ فعلاً، فخلل الصورة لا يعيد المستخدم للنموذج حتى لا ينشئه مرتين
try{await saveServerImage(id,image);}catch(err){toast(t('server.iconFailed'));}
if(open())location.hash='#server/'+id;
});
});

$('renewInvite').onclick=()=>{
const s=editing;
if(confirm(t('server.confirmRenew')))serverFormDo(async open=>{
const d=await profileApi('/api/server/invite?id='+s.id,{method:'POST'});
s.invite=d.invite;
if(open())$('serverFormMsg').textContent=t('server.renewed');
});
};

$('deleteServer').onclick=()=>{
const s=editing;
if(confirm(t('server.confirmDelete')))serverFormDo(async open=>{
await profileApi('/api/server?id='+s.id,{method:'DELETE'});
localStorage.removeItem(lastServerKey());
hubServers=null;
if(open())location.hash='#servers';
});
};

/* الأعضاء والمحظورون */

// خيارات الإدارة على شخص. يرجع [] إذا لا يحق لي شيء
function memberRows(server,p,myRole,done){
if(p.me||p.role==='owner'||!isMod(myRole))return [];
const act=(action,question,cls)=>pickerRow(t('member.'+action),icon(action==='promote'?'check':'x'),()=>{
if(question&&!confirm(t(question,{name:nameOf(p)})))return;
pickerDo(()=>profileApi('/api/server/members?id='+server,sendJson({user:p.public_id,action})),()=>{toast(t('member.done'));done();});
},cls);
const rows=[];
if(myRole==='owner'&&p.role)rows.push(act(p.role==='mod'?'demote':'promote'));
if(p.role)rows.push(act('kick','member.confirmKick','danger'));
rows.push(act('ban','member.confirmBan','danger'));
return rows;
}

async function loadMembers(id,ticket){
const box=$('memberLists'),msg=$('membersMsg');
$('membersBack').href='#server/'+id;
box.replaceChildren();
msg.textContent=t('common.loading');
let d;
try{
d=await profileApi('/api/server/members?id='+id);
}catch(e){
if(ticket===profileRequest)msg.textContent=e.message;
return;
}
if(ticket!==profileRequest)return;
msg.textContent='';
const reload=()=>{if(ticket===profileRequest)loadMembers(id,ticket);};
const list=d.members.map(p=>{
const row=el('div','person');
const link=personLink(p,'author');
if(p.role!=='member')link.lastChild.lastChild.after(el('span','role',t('role.'+p.role)));
row.append(link);
if(memberRows(id,p,d.role,reload).length)row.append(iconButton('more',t('member.actions',{name:nameOf(p)}),()=>openPicker(nameOf(p),...memberRows(id,p,d.role,reload))));
return row;
});
box.append(...list);
if(d.bans.length)box.append(section(t('member.banned'),...d.bans.map(p=>{
const row=el('div','person');
row.append(personLink(p,'author'),actionButton(t('member.unban'),'',msg,async()=>{
await profileApi('/api/server/members?id='+id,sendJson({user:p.public_id,action:'unban'}));
reload();
}));
return row;
})));
}

// دعوة صديق من قائمة الأصدقاء
async function openInviteFriend(p){
const ticket=openPicker(t('server.inviteFriend',{name:nameOf(p)}),el('p','pagemsg',t('common.loading')));
try{
const list=(await profileApi('/api/servers')).servers.filter(s=>s.can_invite);
if(ticket!==pickerTicket)return;
$('pickerBody').replaceChildren(...list.length?list.map(s=>pickerRow(s.name,serverIcon(s),()=>
pickerDo(()=>profileApi('/api/server/invite/friend?id='+s.id,sendJson({user:p.public_id})),()=>toast(t('server.invited'))))):[el('p','pagemsg',t('server.noInvitable'))]);
}catch(e){
if(ticket===pickerTicket)$('pickerBody').replaceChildren(el('p','pagemsg',e.message));
}
}

/* مشاركة عمل بقناة: السيرفر ثم القناة. what إما {post_id} أو {work_id} */

// منشور غيري غير العام لا يُشارك، حتى لا يراه من لم يختره صاحبه
function canShare(p){return p.mine||p.visibility==='public';}

async function openShare(what){
if(!user){askLogin(t('error.signInFirst'));return;}
let ticket=openPicker(t('share.server'),el('p','pagemsg',t('common.loading')));
const failed=e=>{if(ticket===pickerTicket)$('pickerBody').replaceChildren(el('p','pagemsg',e.message));};
const choose=async s=>{
ticket=openPicker(t('share.channel',{name:s.name}),el('p','pagemsg',t('common.loading')));
try{
const d=await profileApi('/api/server?id='+s.id);
if(ticket!==pickerTicket)return;
$('pickerBody').replaceChildren(...d.channels.length?d.channels.map(c=>pickerRow(c.name,icon('hash'),()=>
pickerDo(()=>profileApi('/api/channel/works?id='+c.id,sendJson(what)),()=>toast(t('share.done'))))):[el('p','pagemsg',t('channel.none'))]);
}catch(e){failed(e);}
};
try{
const list=(await profileApi('/api/servers')).servers;
if(ticket!==pickerTicket)return;
if(list.length){
$('pickerBody').replaceChildren(...list.map(s=>pickerRow(s.name,serverIcon(s),()=>choose(s))));
return;
}
const go=el('a','primary',t('share.goServers'));
go.href='#servers';
$('pickerBody').replaceChildren(el('p','pagemsg',t('share.noServers')),go);
}catch(e){failed(e);}
}

/* القناة: آخر 50 رسالة، ثم يسأل عن الجديد كل 3 ثوانٍ ما دامت مفتوحة أمام المستخدم */

const CHANNEL_POLL=3000;
let channel=null;

function clearChannel(){
if(channel)clearTimeout(channel.timer);
leaveTalk(channel);
channel=null;
$('channelList').replaceChildren();
$('channelName').replaceChildren();
$('channelMsg').textContent='';
$('channelForm').reset();
$('channelForm').hidden=true;
}

function channelOpen(talk){return channel===talk&&talk.ticket===profileRequest;}

async function openChannel(id,ticket){
lastChannel=id;
const talk=channel={id,ticket,last:null,lastId:0,firstId:0,removals:0,role:'',server:'',timer:0,loading:null,works:new Map(),workUrl:'/api/channel/work'};
$('channelBack').href='#servers';
$('channelMsg').textContent=t('common.loading');
try{
await resetChannel(talk);
if(!channelOpen(talk))return;
$('channelMsg').textContent='';
$('channelForm').hidden=false;
$('channel').scrollTop=$('channel').scrollHeight;
pollChannel(talk);
}catch(e){
if(channelOpen(talk))$('channelMsg').textContent=e.message;
}
}

// يجلب آخر الرسائل ويرسم القناة من جديد: عند الفتح، وعند حذف رسالة
async function resetChannel(talk){
const d=await profileApi('/api/channel/messages?id='+talk.id);
if(!channelOpen(talk))return;
Object.assign(talk,{role:d.channel.role,server:d.channel.server_id,removals:d.removals,last:null,lastId:0,firstId:0});
$('channelBack').href='#server/'+talk.server;
$('channelName').replaceChildren(autoText('b','',d.channel.name),autoText('small','',d.channel.server_name));
const page=$('channel'),fromEnd=page.scrollHeight-page.scrollTop;
const empty=el('p','pagemsg',t('dm.empty'));
empty.id='channelEmpty';
$('channelList').replaceChildren(...d.messages.length?olderButton(talk,d.more):[empty]);
addNewer(talk,d.messages);
page.scrollTop=page.scrollHeight-fromEnd;
}

function addNewer(talk,list){
if(!list.length)return;
const empty=$('channelEmpty');
if(empty)empty.remove();
$('channelList').append(...messageNodes(talk,list,talk.last));
talk.last=list[list.length-1];
talk.lastId=talk.last.id;
if(!talk.firstId)talk.firstId=list[0].id;
}

function olderButton(talk,more){
if(!more)return [];
const b=el('button','secondary',t('channel.older'));
b.type='button';
b.onclick=async()=>{
b.disabled=true;
try{
const d=await profileApi('/api/channel/messages?id='+talk.id+'&before='+talk.firstId);
if(!channelOpen(talk)||!b.isConnected)return;
const page=$('channel'),fromEnd=page.scrollHeight-page.scrollTop;
b.replaceWith(...olderButton(talk,d.more),...messageNodes(talk,d.messages,null));
if(d.messages.length)talk.firstId=d.messages[0].id;
page.scrollTop=page.scrollHeight-fromEnd;
}catch(e){
b.disabled=false;
b.textContent=t('common.retry',{error:e.message});
}
};
return [b];
}

// رسائل الشخص نفسه المتتابعة خلال خمس دقائق تظهر تحت اسم واحد
function messageNodes(talk,list,before){
return list.map(m=>{
const same=before&&before.author.public_id===m.author.public_id&&m.created_at-before.created_at<300000;
before=m;
const box=el('article','chmsg'+(same?'':' first'));
if(!same){
const pic=el('a','avatar');
drawAvatar(pic,m.author);
if(m.author.public_id)pic.href='#u/'+m.author.public_id;
pic.setAttribute('aria-label',nameOf(m.author));
const by=el('div','by');
by.append(nameTag(m.author));
if(isMod(m.role))by.append(el('span','role',t('role.'+m.role)));
by.append(el('small','',when(m.created_at)));
box.append(pic,by);
}
if(m.text)box.append(autoText('p','text',m.text));
if(m.media)box.append(mediaCard(m.media));
if(m.work)box.append(workCard(talk,m));
box.append(iconButton('more',t('channel.more'),()=>openMessageMenu(talk,m)));
return box;
});
}

/* بطاقة العمل: صورة ثابتة داخل iframe بدون أي صلاحية، والضغط يشغّلها في openPlayer
داخل iframe بصلاحية allow-scripts وحدها. هكذا لا يجمّد عمل مؤذٍ القناة لمجرد فتحها */
function workCard(talk,m){
const w=m.work,card=el('div','workcard');
const info=el('div','who');
info.append(autoText('b','',w.title),el('small','',typeName(w.type)));
if(w.maker)info.append(autoText('small','',t('channel.maker',{name:nameOf(w.maker)})));
if(w.gone){
info.append(el('small','',t('channel.workGone')));
card.append(info);
return card;
}
const load=()=>{
if(!talk.works.has(m.id)){
const x=profileApi(talk.workUrl+'?id='+talk.id+'&message='+m.id).then(d=>({...d,framed:true}));
x.catch(()=>talk.works.delete(m.id));
talk.works.set(m.id,x);
}
return talk.works.get(m.id);
};
card.append(media(w.type,w.title,load,e=>toast(e.message)),info);
if(w.post){
const a=el('a','',t('channel.openPost'));
a.href='#post/'+w.post;
info.append(a);
}
return card;
}

function openMessageMenu(talk,m){
const rows=[];
const refresh=()=>{if(channelOpen(talk))fetchChannel(talk).catch(()=>{});};
const url=path=>path+'?id='+talk.id+'&message='+m.id;
if(!m.mine)rows.push(pickerRow(t('channel.report'),icon('flag'),()=>openReport(url('/api/channel/report'),t('channel.reportWhy'),()=>toast(t('posts.reported')))));
if(m.mine||isMod(talk.role))rows.push(pickerRow(t('channel.deleteMessage'),icon('trash'),()=>{
if(confirm(t('channel.confirmMessage')))pickerDo(()=>profileApi(url('/api/channel/message'),{method:'DELETE'}),refresh);
},'danger'));
rows.push(...memberRows(talk.server,{...m.author,role:m.role,me:m.mine},talk.role,()=>{
if(channelOpen(talk))resetChannel(talk).catch(()=>{});
}));
openPicker(t('channel.more'),...rows);
}

// نافذة بلاغ واحدة لرسائل القنوات وللقصص
function openReport(url,title,done){
const form=el('form','fields');
const reason=el('textarea');
reason.dir='auto';
reason.rows=2;
reason.minLength=3;
reason.maxLength=300;
reason.required=true;
reason.placeholder=t('posts.reportPlaceholder');
reason.setAttribute('aria-label',title);
const chips=el('div','chips');
chips.append(...['posts.reportAbuse','posts.reportScam','posts.reportStolen'].map(key=>{
const b=el('button','',t(key));
b.type='button';
b.onclick=()=>{reason.value=b.textContent;};
return b;
}));
form.append(chips,reason,el('button','primary',t('posts.reportSend')));
form.onsubmit=e=>{
e.preventDefault();
pickerDo(()=>profileApi(url,sendJson({reason:reason.value})),done);
};
openPicker(title,form);
}

// طلب واحد فقط بنفس الوقت حتى لا تتكرر رسالة
function fetchChannel(talk){
if(!talk.loading)talk.loading=(async()=>{
const d=await profileApi('/api/channel/messages?id='+talk.id+'&after='+talk.lastId);
if(!channelOpen(talk))return;
if(d.removals!==talk.removals){await resetChannel(talk);return;}
const page=$('channel'),nearEnd=page.scrollHeight-page.scrollTop-page.clientHeight<120;
addNewer(talk,d.messages);
if(nearEnd&&d.messages.length)page.scrollTop=page.scrollHeight;
})().finally(()=>{talk.loading=null;});
return talk.loading;
}

function pollChannel(talk){
clearTimeout(talk.timer);
if(!channelOpen(talk)||document.hidden)return; // يعود من visibilitychange
talk.timer=setTimeout(async()=>{
if(!channelOpen(talk))return;
try{
await fetchChannel(talk);
if(channelOpen(talk))$('channelMsg').textContent='';
}catch(e){
if(!channelOpen(talk))return;
$('channelMsg').textContent=e.message;
if(e.status===401)return;
if(e.status===403){$('channelForm').hidden=true;return;} // طُرد العضو أو حُذفت القناة
}
pollChannel(talk);
},CHANNEL_POLL);
}

document.addEventListener('visibilitychange',()=>{
const talk=channel;
if(!talk)return;
clearTimeout(talk.timer);
if(document.hidden||!channelOpen(talk)||$('channelForm').hidden)return;
fetchChannel(talk).catch(()=>{});
pollChannel(talk);
});

$('channelForm').addEventListener('submit',async e=>{
e.preventDefault();
const talk=channel,btn=e.target.querySelector('.sendbtn');
const text=$('channelText').value.trim();
if(!talk||!text||btn.disabled)return;
btn.disabled=true;
$('channelMsg').textContent='';
try{
await profileApi('/api/channel/messages?id='+talk.id,sendJson({text}));
if(channelOpen(talk)){
if($('channelText').value.trim()===text)$('channelText').value=''; // لا يمسح ما كتبه أثناء الإرسال
if(talk.loading)await talk.loading.catch(()=>{});
await fetchChannel(talk);
if(channelOpen(talk))$('channel').scrollTop=$('channel').scrollHeight;
}
}catch(err){
if(channelOpen(talk))toast(err.message);
}
btn.disabled=false;
});

$('channelText').addEventListener('keydown',e=>{
if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&matchMedia('(pointer:fine)').matches){
e.preventDefault();
$('channelForm').requestSubmit();
}
});

/* ---------- مرفقات الرسائل (القنوات والأصدقاء) ----------
الفحص هنا للسرعة فقط، والسيرفر يعيد كل الفحوصات ويتأكد من نوع الملف الحقيقي */

const MB=1024*1024;
const FILE_TYPES={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/gif':'gif','video/mp4':'mp4','video/webm':'webm','application/pdf':'pdf','text/plain':'txt'};
const FILE_MAX={image:5,video:25,file:10}; // MB
const PHOTO_SIDE=1600;
let attachTo=null; // المكان الذي فُتحت منه قائمة المرفقات
let uploading=null; // {talk,xhr,canceled} رفع واحد في الوقت نفسه

// كل مكان: المحادثة المفتوحة، ومسارات الإرسال، وما بعد الإرسال
const TALKS={
dm:{now:()=>dm,open:dmOpen,path:'/api/messages/',async sent(talk){
talk.active=Date.now();
if(talk.loading)await talk.loading.catch(()=>{});
await fetchDm(talk);
if(dmOpen(talk))pollDm(talk);
}},
channel:{now:()=>channel,open:channelOpen,path:'/api/channel/',async sent(talk){
if(talk.loading)await talk.loading.catch(()=>{});
await fetchChannel(talk);
}}
};

function fileSize(bytes){
const big=bytes>=MB;
return new Intl.NumberFormat(i18n.locale,{style:'unit',unit:big?'megabyte':'kilobyte',maximumFractionDigits:big?1:0}).format(big?bytes/MB:Math.max(1,bytes/1024));
}

function mediaCard(m){
const url='/api/media?id='+m.id;
if(m.kind==='image'){
const b=el('button','shot'),img=el('img');
b.type='button';
b.setAttribute('aria-label',t('attach.openPhoto',{name:m.name}));
img.loading='lazy';
img.alt='';
img.onerror=()=>{b.replaceChildren(el('small','',t('attach.gone')));b.disabled=true;};
img.src=url;
b.append(img);
b.onclick=()=>openPhoto(url,m.name);
return b;
}
if(m.kind==='video'){
const v=el('video','shot');
v.controls=v.playsInline=true;
v.preload='metadata';
v.setAttribute('aria-label',m.name);
v.src=url;
return v;
}
const card=el('div','filecard'),who=el('div','who'),get=el('a','iconbtn');
who.append(autoText('b','',m.name),el('small','',fileSize(m.size)));
get.href=url;
get.download=m.name;
get.setAttribute('aria-label',t('attach.download',{name:m.name}));
get.append(icon('save'));
card.append(icon('markdown'),who,get);
return card;
}

function openPhoto(url,name){
$('photoImage').src=url;
$('photoImage').alt=name;
$('photo').showModal();
}

function closePhoto(){if($('photo').open)$('photo').close();}

$('photo').addEventListener('close',()=>$('photoImage').removeAttribute('src'));
$('photo').addEventListener('click',e=>{if(e.target===$('photo'))closePhoto();});

// الخروج من المحادثة يلغي رفعها
function leaveTalk(talk){
closePhoto();
if(!talk)return;
if(attachTo&&attachTo.talk===talk)attachTo=null;
if(uploading&&uploading.talk===talk)cancelUpload();
}

for(const place of Object.keys(TALKS))$(place+'Attach').onclick=()=>{
const talk=TALKS[place].now();
if(!talk)return;
if(uploading){toast(t('attach.busy'));return;}
attachTo={place,talk};
const pick=input=>()=>{closePicker();$(input).value='';$(input).click();};
openPicker(t('attach.button'),
pickerRow(t('attach.media'),icon('image'),pick('attachMedia')),
pickerRow(t('attach.file'),icon('markdown'),pick('attachFile')),
pickerRow(t('attach.work'),icon('grid'),()=>pickWork(attachTo)),
el('p','pagemsg',t('attach.hint')));
};

async function pickWork(to){
const ticket=openPicker(t('attach.work'),el('p','pagemsg',t('common.loading')));
try{
const list=(await profileApi('/api/works')).works;
if(ticket!==pickerTicket)return;
$('pickerBody').replaceChildren(...list.length?list.map(x=>{
const row=pickerRow(x.title,icon(x.type),()=>pickerDo(()=>profileApi(TALKS[to.place].path+'works?id='+to.talk.id,sendJson({work_id:x.id})),()=>afterSend(to)));
row.append(el('small','',typeName(x.type)));
return row;
}):[emptyLibrary()]);
}catch(e){
if(ticket===pickerTicket)$('pickerBody').replaceChildren(el('p','pagemsg',e.message));
}
}

async function afterSend({place,talk}){
const at=TALKS[place];
if(!at.open(talk))return;
await at.sent(talk).catch(()=>{}); // إذا تعذّر التحديث الآن فستظهر الرسالة مع التحديث التالي
if(at.open(talk))$(place).scrollTop=$(place).scrollHeight;
}

for(const id of ['attachMedia','attachFile'])$(id).addEventListener('change',e=>{
const file=e.target.files[0];
if(file&&attachTo&&!uploading)sendFile(attachTo,file,id==='attachFile');
});

// بعض الأجهزة لا تحدد نوع الملف، فنأخذه من الامتداد
function fileType(file){
if(Object.hasOwn(FILE_TYPES,file.type))return file.type;
const ext=(file.name.match(/\.(\w+)$/)||['',''])[1].toLowerCase();
return file.type?'':Object.keys(FILE_TYPES).find(k=>FILE_TYPES[k]===ext)||'';
}

async function sendFile(to,file,isFile){
const job=uploading={talk:to.talk,xhr:null,canceled:false};
const bar=uploadBar(to.place,file.name);
try{
let type=fileType(file),body=file;
const kind=type.split('/')[0];
if(!type||isFile!==(kind!=='image'&&kind!=='video'))throw fault('error.mediaType');
if(kind==='image'&&type!=='image/gif'){ // الرسم على canvas يوقف حركة gif
body=await shrinkForChat(file,type);
type=body.type;
}
const max=FILE_MAX[isFile?'file':kind];
if(body.size>max*MB)throw fault('error.mediaTooBig',{max});
if(!body.size)throw fault('error.fileInvalid');
if(job.canceled)throw fault('attach.canceled');
const ext=FILE_TYPES[type],own=file.name.match(/^(.*)\.(\w+)$/);
const name=type==='image/jpeg'&&own&&/^jpe?g$/i.test(own[2])?file.name:(own?own[1]:file.name)+'.'+ext;
await sendBytes(job,TALKS[to.place].path+'media?id='+to.talk.id+'&name='+encodeURIComponent(name),body,type,bar.progress);
if(uploading===job)uploading=null;
bar.close();
await afterSend(to);
}catch(e){
if(uploading===job)uploading=null;
if(e.key==='attach.canceled'){bar.close();toast(e.message);}
else bar.failed(e.message);
}
}

// fetch لا يعطي تقدم الرفع، لذلك XMLHttpRequest
function sendBytes(job,url,body,type,progress){
return new Promise((ok,no)=>{
const x=job.xhr=new XMLHttpRequest();
x.open('POST',url);
x.setRequestHeader('content-type',type);
x.responseType='json';
x.upload.onprogress=e=>{if(e.lengthComputable)progress(Math.floor(e.loaded/e.total*100));};
x.onload=()=>{try{ok(readReply(x.response||{},x.status));}catch(e){no(e);}};
x.onerror=()=>no(fault('error.offline'));
x.onabort=()=>no(fault('attach.canceled'));
x.send(body);
});
}

function cancelUpload(){
if(!uploading)return;
uploading.canceled=true;
if(uploading.xhr)uploading.xhr.abort();
}

function uploadBar(place,name){
const box=$(place+'Upload'),line=el('div','who'),state=el('small','',t('story.preparing')),meter=el('progress');
line.setAttribute('role','status');
meter.max=100;
meter.setAttribute('aria-label',t('attach.progress'));
line.append(autoText('b','',name),state,meter);
const cancel=iconButton('x',t('attach.cancel'),cancelUpload);
box.classList.remove('bad');
box.replaceChildren(line,cancel);
box.hidden=false;
const close=()=>{box.hidden=true;box.replaceChildren();};
return {
close,
progress(percent){
meter.value=percent;
state.textContent=percent<100?t('story.uploading',{percent}):t('attach.finishing');
},
failed(text){
box.classList.add('bad');
state.textContent=text;
meter.remove();
cancel.setAttribute('aria-label',t('common.close'));
cancel.onclick=close;
}
};
}

// يصغّر الصورة إلى 1600px، وإعادة رسمها تحذف البيانات المخفية داخلها مثل موقع التصوير
async function shrinkForChat(file,type){
const url=URL.createObjectURL(file);
try{
const img=await loadMedia({url});
const c=fitCanvas(img.naturalWidth,img.naturalHeight,PHOTO_SIDE);
const g=c.getContext('2d');
g.imageSmoothingQuality='high';
// webp يحفظ الشفافية. المتصفح الذي لا يدعمه يرجع png فننتقل إلى jpeg بخلفية بيضاء
for(const out of type==='image/jpeg'?['image/jpeg']:['image/webp','image/jpeg'])for(const quality of [.85,.7,.5]){
g.clearRect(0,0,c.width,c.height);
if(out==='image/jpeg'){g.fillStyle='#fff';g.fillRect(0,0,c.width,c.height);}
g.drawImage(img,0,0,c.width,c.height);
const blob=await new Promise(ok=>c.toBlob(ok,out,quality));
if(blob&&blob.type===out&&blob.size<=FILE_MAX.image*MB)return blob;
}
}catch(e){
}finally{
URL.revokeObjectURL(url);
}
throw fault('profile.badImage');
}

/* ---------- اكتشاف الأعمال بالردود ---------- */

// يرجع {works:[{type,content}],cut} حيث cut يعني أن الكود انقطع قبل نهايته
function findWorks(text){
const lines=text.replace(/\r/g,'').split('\n');
const works=[],docs=[];
let cut=false;
for(let i=0;i<lines.length;i++){
const open=lines[i].match(/^\s*```\s*([\w+#-]*)/);
if(!open)continue;
const isDoc=/^(md|markdown)$/i.test(open[1]);
const body=[];
let depth=1;
for(i++;i<lines.length;i++){
const fence=lines[i].match(/^\s*```\s*(\S*)/);
// مستند Markdown ممكن يحتوي كتل كود بداخله
if(fence&&!(isDoc&&fence[1]&&++depth)&&--depth===0)break;
body.push(lines[i]);
}
const code=body.join('\n').trim();
if(isDoc){
if(depth===0&&code)docs.push({type:'markdown',content:code});
continue;
}
const work=codeWork(code);
if(work)works.push(work);
else if(depth&&/^\s*(<!doctype html|<html|<\?xml|<svg)/i.test(code))cut=true;
}
if(!works.length&&!cut&&!text.includes('```')){
const work=codeWork(text);
if(work)works.push(work);
}
if(works.length||cut)return {works,cut};
if(docs.length)return {works:docs,cut};
// رد مكتوب كمستند: عنوانان على الأقل
if((text.match(/^#{1,6}\s+\S/gm)||[]).length>=2)return {works:[{type:'markdown',content:text.trim()}],cut};
return {works,cut};
}

function codeWork(code){
let m=code.match(/(?:<!doctype html|<html[\s>])[\s\S]*<\/html>/i);
if(m)return {type:'html',content:m[0]};
if(/<(?:!doctype html|html[\s>])/i.test(code))return null;
m=code.match(/^(?:<\?xml[^>]*>|<!--[\s\S]*?-->|<!doctype svg[^>]*>|\s)*(<svg[\s>][\s\S]*<\/svg>)/i);
return m?{type:'svg',content:m[1]}:null;
}

function addWorkButtons(div,text){
const {works,cut}=findWorks(text);
works.forEach(w=>{
const box=el('div','work');
const info=el('div','workinfo');
info.append(icon(w.type),typeName(w.type));
const row=el('div','works');
if(w.type!=='markdown'){
const run=el('button','run',t('posts.play'));
run.prepend(icon('play'));
run.onclick=()=>openPlayer(w);
row.appendChild(run);
}
const pub=el('button','',t('publish.submit'));
pub.prepend(icon('up'));
pub.onclick=()=>openPublish(w);
row.appendChild(pub);
if(w.type!=='markdown')box.appendChild(preview(async()=>w));
box.append(info,row);
div.appendChild(box);
});
if(cut){
const row=el('div','works');
row.appendChild(el('small','',t('chat.cut')));
div.appendChild(row);
}
}

/* ---------- المحادثات ---------- */

function uid(){return Date.now().toString(36)+Math.random().toString(36).slice(2,7);}

function newChatObj(){
return {id:uid(),title:'',messages:[],updated:Date.now()};
}

function emptyState(){
const c=newChatObj();
return {chats:[c],current:c.id};
}

// محادثات كل حساب محفوظة لوحدها على الجهاز
function chatsKey(){return 'enkidu-chats:'+user;}

function loadState(){
if(!user)return emptyState();
// المحادثات القديمة (قبل نظام الحسابات) تنتقل لأول حساب يسجّل دخوله
const legacy=localStorage.getItem('enkidu-chats');
if(legacy&&!localStorage.getItem(chatsKey()))localStorage.setItem(chatsKey(),legacy);
localStorage.removeItem('enkidu-chats');
let s=null;
try{s=JSON.parse(localStorage.getItem(chatsKey())||'null');}catch(e){}
if(!s||!Array.isArray(s.chats)||!s.chats.length){
s={chats:[],current:null};
let old=[];
try{old=JSON.parse(localStorage.getItem('enkidu-chat')||'[]');}catch(e){}
const c=newChatObj();
if(old.length){
c.messages=old;
const f=old.find(m=>m.role==='user');
if(f)c.title=f.text.slice(0,40);
}
s.chats.push(c);
s.current=c.id;
localStorage.removeItem('enkidu-chat');
}
if(!s.chats.some(c=>c.id===s.current))s.current=s.chats[0].id;
return s;
}

let state=loadState();

function save(){
if(user)localStorage.setItem(chatsKey(),JSON.stringify(state));
}

function cur(){
return state.chats.find(c=>c.id===state.current);
}

function toggleDrawer(open){
drawer.classList.toggle('open',open);
overlay.classList.toggle('open',open);
}

function dropIfEmpty(){
const c=cur();
if(c&&!c.messages.length&&state.chats.length>1){
state.chats=state.chats.filter(x=>x.id!==c.id);
}
}

function newChat(){
if(busy)return;
if(cur().messages.length){
const n=newChatObj();
state.chats.push(n);
state.current=n.id;
}
chatError=null;
save();
render();
toggleDrawer(false);
}

function switchChat(id){
if(busy)return;
if(id!==state.current){
dropIfEmpty();
state.current=id;
chatError=null;
save();
render();
}
toggleDrawer(false);
}

function deleteChat(id){
if(busy)return;
if(!confirm(t('drawer.confirmDelete')))return;
state.chats=state.chats.filter(c=>c.id!==id);
if(!state.chats.length)state.chats.push(newChatObj());
if(!state.chats.some(c=>c.id===state.current)){
const latest=[...state.chats].sort((a,b)=>b.updated-a.updated)[0];
state.current=latest.id;
}
chatError=null;
save();
render();
}

/* ---------- تنسيق الردود (Markdown آمن) ---------- */

function esc(s){
return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
}

function inline(s){
const codes=[];
s=s.replace(/`([^`\n]+)`/g,(m,c)=>{codes.push(c);return '\u0000'+(codes.length-1)+'\u0000';});
s=s.replace(/\*\*([^*\n]+?)\*\*/g,'<strong>$1</strong>');
s=s.replace(/(^|[^*\w])\*([^*\n]+?)\*(?!\*)/g,'$1<em>$2</em>');
s=s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g,'<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
s=s.replace(/\u0000(\d+)\u0000/g,(m,i)=>'<code>'+codes[i]+'</code>');
return s;
}

function md(text){
const lines=esc(text.replace(/\r/g,'')).split('\n');
let html='',i=0,para=[];
const flush=()=>{
if(para.length){html+='<p>'+para.map(inline).join('<br>')+'</p>';para=[];}
};
while(i<lines.length){
const l=lines[i];
let m;
if((m=l.match(/^\s*```\s*([\w+#-]*)/))){
flush();
const code=[];
i++;
while(i<lines.length&&!/^\s*```/.test(lines[i])){code.push(lines[i]);i++;}
i++;
html+='<div class="code"><div class="codebar"><span>'+(m[1]||'code')+'</span><button class="copy">'+t('common.copy')+'</button></div><pre><code>'+code.join('\n')+'</code></pre></div>';
continue;
}
if(!l.trim()){flush();i++;continue;}
if((m=l.match(/^\s*(#{1,6})\s+(.*)$/))){
flush();
const h=m[1].length<=2?3:4;
html+='<h'+h+'>'+inline(m[2])+'</h'+h+'>';
i++;
continue;
}
if(/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(l)){flush();html+='<hr>';i++;continue;}
if(/^\s*&gt;/.test(l)){
flush();
const q=[];
while(i<lines.length&&/^\s*&gt;/.test(lines[i])){q.push(lines[i].replace(/^\s*&gt;\s?/,''));i++;}
html+='<blockquote>'+q.map(inline).join('<br>')+'</blockquote>';
continue;
}
if(/^\s*[-*•]\s+/.test(l)){
flush();
const it=[];
while(i<lines.length&&/^\s*[-*•]\s+/.test(lines[i])){it.push(lines[i].replace(/^\s*[-*•]\s+/,''));i++;}
html+='<ul>'+it.map(x=>'<li>'+inline(x)+'</li>').join('')+'</ul>';
continue;
}
if(/^\s*\d+[.)]\s+/.test(l)){
flush();
const it=[];
while(i<lines.length&&/^\s*\d+[.)]\s+/.test(lines[i])){it.push(lines[i].replace(/^\s*\d+[.)]\s+/,''));i++;}
html+='<ol>'+it.map(x=>'<li>'+inline(x)+'</li>').join('')+'</ol>';
continue;
}
para.push(l);
i++;
}
flush();
return html;
}

/* ---------- الواجهة ---------- */

function setAi(div,text){
div.dataset.raw=text;
div.querySelector('.body').innerHTML=md(text);
}

function addBubble(cls,text,final){
const div=document.createElement('div');
div.className='msg '+cls;
if(cls==='ai'){
const body=document.createElement('div');
body.className='body';
div.appendChild(body);
if(!i18n.rtl)body.dir='auto'; // رد عربي داخل واجهة إنجليزية
setAi(div,text);
if(final){
const b=document.createElement('button');
b.className='copyall';
b.textContent=t('chat.copyReply');
div.appendChild(b);
addWorkButtons(div,text);
}
}else{
if(!i18n.rtl)div.dir='auto';
div.textContent=text;
}
messages.appendChild(div);
return div;
}

async function copyText(text,btn){
try{
await navigator.clipboard.writeText(text);
}catch(e){
const ta=document.createElement('textarea');
ta.value=text;
ta.style.position='fixed';
ta.style.opacity='0';
(document.querySelector('dialog[open]')||document.body).appendChild(ta); // ما خارج النافذة المفتوحة لا يمكن تحديده
ta.select();
try{document.execCommand('copy');}catch(_){}
ta.remove();
}
const old=btn.textContent;
btn.textContent=t('common.copied');
setTimeout(()=>{btn.textContent=old;},1500);
}

messages.addEventListener('click',e=>{
const b=e.target.closest('button.copy,button.copyall');
if(!b)return;
if(b.classList.contains('copy')){
const code=b.closest('.code').querySelector('code');
copyText(code.textContent,b);
}else{
const m=b.closest('.msg');
copyText(m.dataset.raw||'',b);
}
});

function renderList(){
chatList.innerHTML='';
const sorted=[...state.chats].sort((a,b)=>b.updated-a.updated);
sorted.forEach(c=>{
const item=document.createElement('div');
item.className='item'+(c.id===state.current?' active':'');
const title=document.createElement('span');
title.className='t';
title.textContent=c.messages.length&&c.title||t('drawer.newChat');
const d=document.createElement('button');
d.className='del';
d.appendChild(icon('trash'));
d.setAttribute('aria-label',t('drawer.deleteChat'));
d.onclick=e=>{e.stopPropagation();deleteChat(c.id);};
item.onclick=()=>switchChat(c.id);
item.append(title,d);
chatList.appendChild(item);
});
}

function render(){
const c=cur();
messages.innerHTML='';
welcome.style.display=(c.messages.length||busy)?'none':'block';
c.messages.forEach((m,i)=>{
const div=addBubble(m.role==='user'?'user':'ai',m.text,true);
if(i===0&&c.source)div.appendChild(el('small','source',t('chat.attached',{title:c.source.title})));
});
if(chatError)addBubble('err','⚠️ '+t(...chatError));
messages.scrollTop=messages.scrollHeight;
renderList();
}

async function streamGemini(c,onText){
let h=c.messages.slice(-12);
while(h.length&&h[0].role!=='user')h.shift();
const stamp='[تاريخ اليوم الآن: '+new Date().toLocaleString('ar-IQ',{dateStyle:'full',timeStyle:'short'})+']\n';
// العمل المرفق (من زر "عدّل عليه") يُرسل مع أول رسالة بالمحادثة
const source=m=>c.source&&m===c.messages[0]?'\n\nالعمل ('+c.source.title+'):\n````'+c.source.type+'\n'+c.source.content+'\n````':'';
const body=JSON.stringify({
systemInstruction:{parts:[{text:SYSTEM}]},
contents:h.map((m,i)=>({role:m.role==='user'?'user':'model',parts:[{text:(i===h.length-1?stamp:'')+m.text+source(m)}]})),
generationConfig:{maxOutputTokens:8192}
});

const res=await fetch('/api/chat',{
method:'POST',
headers:{'content-type':'application/json'},
body
});

if(res.status===401){
showAuth(t('auth.expired'));
throw new Error('AUTH');
}

const left=res.headers.get('x-remaining');
if(left!==null)setQuota(Number(left));
const level=Number(res.headers.get('x-level'));
if(level)setLevel(level);

if(!res.ok){
const d=await res.json().catch(()=>({}));
const banned=banMessage(d,res.status);
if(banned){
askLogin(banned);
throw new Error('AUTH');
}
// خطأ من Gemini نفسه: نصه إنجليزي دائماً، فيبقى للمطوّر والمستخدم يرى رسالة بلغته
if(!d.error||!d.error.key){
console.error(d);
throw fault('error.aiFailed',{status:res.status});
}
throw serverFault(d,res.status);
}

const reader=res.body.getReader();
const dec=new TextDecoder();
let buf='',acc='';
while(true){
const {done,value}=await reader.read();
if(done)break;
buf+=dec.decode(value,{stream:true});
const lines=buf.split('\n');
buf=lines.pop();
for(const line of lines){
if(!line.startsWith('data:'))continue;
const j=line.slice(5).trim();
if(!j)continue;
try{
const d=JSON.parse(j);
const parts=(d.candidates&&d.candidates[0]&&d.candidates[0].content&&d.candidates[0].content.parts)||[];
const t=parts.map(p=>p.text||'').join('');
if(t){acc+=t;onText(acc);}
}catch(e){}
}
}
return acc||t('chat.noReply');
}

async function sendMessage(){
if(busy)return;
const text=input.value.trim();
if(!text)return;
if(!user){showAuth();return;}

const c=cur();
chatError=null;
c.messages.push({role:'user',text});
if(c.messages.length===1)c.title=text.slice(0,40);
c.updated=Date.now();
input.value='';
save();
busy=true;
sendBtn.disabled=true;
render();

const live=addBubble('ai','...',false);
messages.scrollTop=messages.scrollHeight;

try{
const reply=await streamGemini(c,t=>{
setAi(live,t);
messages.scrollTop=messages.scrollHeight;
});
c.messages.push({role:'assistant',text:reply});
keepWorks(reply,text);
c.updated=Date.now();
save();
}catch(e){
c.messages.pop();
if(!c.messages.length)c.title='';
input.value=text;
save();
if(e.message!=='AUTH'){
chatError=e.key?[e.key,e.params]:[e.name==='QuotaExceededError'?'chat.storageFull':e instanceof TypeError?'error.offline':'error.unexpected'];
if(!e.key)console.error(e);
}
}finally{
busy=false;
sendBtn.disabled=false;
render();
}
}

$('ideas').addEventListener('click',e=>{
const b=e.target.closest('button');
if(b){input.value=b.dataset.ask;input.focus();}
});

input.addEventListener('keydown',e=>{
if(e.key==='Enter'&&!e.shiftKey){
e.preventDefault();
sendMessage();
}
});

document.addEventListener('keydown',e=>{
if(e.key!=='Escape'||$('picker').open||$('photo').open||$('usernamePage').open||$('codePage').open)return; // النوافذ تغلق نفسها
if(adding)openFromLink();
else if(!$('storySheet').hidden)closeSheet();
else if(!$('story').hidden)closeStory();
else if(!$('storyNew').hidden)closeStoryNew();
else if(!$('player').hidden)closePlayer();
else if(!$('publish').hidden)closePublish();
else if(!$('serverNew').hidden)closeServerForm();
else if(!$('server').hidden)location.hash='#servers';
else if(!$('members').hidden)$('membersBack').click();
else if(!$('channel').hidden)$('channelBack').click();
else if(!$('settings').hidden||!$('library').hidden)location.hash='#profile';
else if(!$('notices').hidden||!$('profile').hidden||!$('posts').hidden||!$('friends').hidden||!$('dm').hidden||!$('servers').hidden)closeProfile();
else toggleDrawer(false);
});

if('serviceWorker' in navigator){
window.addEventListener('load',()=>{
navigator.serviceWorker.register('/sw.js').catch(()=>{});
});
}

i18n.fill();
localStorage.removeItem('enkidu-pass'); // كلمة السر المشتركة القديمة
setProfile(null);
render();
checkSession();
openFromLink();
