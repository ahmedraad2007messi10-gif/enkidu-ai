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
let errorText='';
let user=localStorage.getItem(USER_KEY)||'';
let registering=false;

/* ---------- الحساب ---------- */

const $=id=>document.getElementById(id);

function setMode(reg){
registering=reg;
$('authTitle').textContent=reg?'أنشئ حسابك الجديد':'سجّل دخولك للمتابعة';
$('authSubmit').textContent=reg?'إنشاء حساب':'دخول';
$('authSwitch').textContent=reg?'عندك حساب؟ سجّل دخولك':'ما عندك حساب؟ أنشئ واحداً';
$('authPass').autocomplete=reg?'new-password':'current-password';
$('authMsg').textContent='';
}

function showAuth(msg){
setMode(false);
$('authMsg').textContent=msg||'';
$('auth').hidden=false;
if(location.hash==='#profile')closeProfile();
toggleDrawer(false);
}

// يعرض شاشة الدخول فوق الصفحة المفتوحة، وبعد الدخول نرجع لنفس الصفحة
function askLogin(msg){
showAuth(msg);
closePublish();
$('profile').hidden=$('posts').hidden=true;
}

function setQuota(remaining,limit){
const q=$('quota');
if(limit)q.dataset.limit=limit;
q.textContent='المتبقي اليوم: '+remaining+' من '+q.dataset.limit;
q.classList.toggle('empty',remaining===0);
q.hidden=!q.dataset.limit;
}

function enter(account){
if(account.username!==user){
user=account.username;
localStorage.setItem(USER_KEY,user);
input.value='';
errorText='';
state=loadState();
save();
render();
}
setProfile(account.profile);
setQuota(account.remaining,account.limit);
$('auth').hidden=true;
}

$('authSwitch').onclick=()=>setMode(!registering);

$('authForm').addEventListener('submit',async e=>{
e.preventDefault();
const btn=$('authSubmit');
const msg=$('authMsg');
if(btn.disabled)return;
btn.disabled=$('authSwitch').disabled=true;
msg.textContent='';
try{
const r=await fetch(registering?'/api/register':'/api/login',{
method:'POST',
headers:{'content-type':'application/json'},
body:JSON.stringify({username:$('authUser').value,password:$('authPass').value})
});
const d=await r.json().catch(()=>({}));
if(r.ok){
$('authForm').reset();
enter(d);
openFromLink();
}else{
msg.textContent=(d.error&&d.error.message)||'صار خطأ ('+r.status+')، حاول مرة ثانية';
}
}catch(err){
msg.textContent='ما كدرت أتصل. تأكد من الإنترنت.';
}
btn.disabled=$('authSwitch').disabled=false;
});

async function logout(){
if(busy)return;
try{
const r=await fetch('/api/logout',{method:'POST'});
if(!r.ok)throw new Error();
}catch(e){
alert('ما كدرت أسجّل الخروج. تأكد من الإنترنت وحاول مرة ثانية.');
return;
}
localStorage.removeItem(USER_KEY);
user='';
setProfile(null);
input.value='';
errorText='';
state=emptyState();
render();
$('quota').hidden=true;
showAuth();
}

async function checkSession(){
if(!user){showAuth();return;}
try{
const r=await fetch('/api/me');
if(r.ok)enter(await r.json());
else if(r.status===401)showAuth();
}catch(e){}
}

/* ---------- البروفايل ---------- */

const NO_NAME='عضو بدون اسم';
let profile=null;
let profileRequest=0;

function drawAvatar(el,p){
el.textContent='';
const name=(p&&p.display_name)||'';
if(p&&p.avatar){
const img=document.createElement('img');
img.src=p.avatar;
img.alt='';
el.appendChild(img);
}else{
el.textContent=name?[...name][0]:'👤';
}
}

function setLevel(level){
$('accountLevel').textContent='المستوى '+level;
$('accountLevel').hidden=!level;
}

function setProfile(p){
profile=p||null;
$('accountName').textContent=(p&&p.display_name)||user;
drawAvatar($('accountAvatar'),p);
setLevel(p&&p.level);
}

function showProfile(p,own){
$('profileMsg').textContent='';
$('profileForm').hidden=true;
drawAvatar($('pAvatar'),p);
$('pName').textContent=p.display_name||NO_NAME;
$('pLevel').textContent='المستوى '+p.level;
$('pRank').textContent=p.rank;
$('pBio').textContent=p.bio||(own?'ما كتبت نبذة بعد.':'');
$('pOwn').hidden=!own;
if(own){
$('pBar').setAttribute('aria-valuemax',p.level_need);
$('pBar').setAttribute('aria-valuenow',p.level_xp);
$('pBar').firstElementChild.style.width=(p.level_xp/p.level_need*100)+'%';
$('pXp').textContent='باقي '+(p.level_need-p.level_xp)+' XP للمستوى '+(p.level+1)+' (مجموعك '+p.xp+' XP)';
}
$('profileView').hidden=false;
}

function editProfile(on){
if(!on){showProfile(profile,true);return;}
$('profileMsg').textContent='';
drawAvatar($('eAvatar'),profile);
$('removeAvatar').hidden=!profile.avatar;
$('eName').value=profile.display_name||'';
$('eBio').value=profile.bio;
$('profileView').hidden=true;
$('profileForm').hidden=false;
}

function closeProfile(){
history.replaceState(null,'',location.pathname);
openFromLink();
}

// #profile = ملفي، و #u/xxxx = الصفحة العامة لأي مستخدم، و #posts = المنشورات، و #post/xxxx = منشور واحد
async function openFromLink(){
const ticket=++profileRequest;
const other=location.hash.match(/^#u\/([0-9a-f]{16})$/);
const own=location.hash==='#profile';
closePlayer();
closePublish();
openPosts(ticket);
$('profile').hidden=!own&&!other;
if(!own&&!other)return;
if(own&&!user){showAuth();return;}
toggleDrawer(false);
$('profileTitle').textContent=own?'ملفي':'الملف الشخصي';
$('profileView').hidden=$('profileForm').hidden=true;
$('profileMsg').textContent='جاري التحميل...';
try{
const p=await profileApi(own?'/api/profile':'/api/public-profile?id='+other[1]);
if(ticket!==profileRequest)return;
if(own)setProfile(p);
showProfile(p,own);
listPosts($('pPosts'),own?p.public_id:other[1],ticket,own?'ما نشرت أي عمل بعد.':'لا توجد أعمال منشورة.');
}catch(e){
if(ticket===profileRequest)$('profileMsg').textContent=e.message;
}
}

async function profileApi(url,options){
let r;
try{
r=await fetch(url,options);
}catch(e){
throw new Error('ما كدرت أتصل. تأكد من الإنترنت.');
}
const d=await r.json().catch(()=>({}));
if(r.status===401)askLogin(user?'انتهت جلستك، سجّل دخولك من جديد':'سجّل دخولك أولاً');
if(!r.ok)throw new Error((d.error&&d.error.message)||'صار خطأ ('+r.status+')، حاول مرة ثانية');
return d;
}

// يقفل أزرار التعديل أثناء الإرسال ويعرض الخطأ إن وجد
async function changeProfile(work,done){
const buttons=[...$('profileForm').querySelectorAll('button')];
const ticket=profileRequest;
const msg=$('profileMsg');
buttons.forEach(b=>{b.disabled=true;});
msg.textContent='جاري الحفظ...';
try{
const p=await work();
setProfile(p);
if(ticket===profileRequest){msg.textContent='';done();}
}catch(e){
if(ticket===profileRequest)msg.textContent=e.message;
}
buttons.forEach(b=>{b.disabled=false;});
}

// يقص الصورة مربعة من الوسط، يصغّرها إلى 256×256، ويضغطها JPEG تحت 100KB
async function shrinkImage(file){
const url=URL.createObjectURL(file);
try{
const img=new Image();
img.src=url;
await img.decode();
const side=Math.min(img.naturalWidth,img.naturalHeight);
const canvas=document.createElement('canvas');
canvas.width=canvas.height=256;
const g=canvas.getContext('2d');
g.fillStyle='#202635';
g.fillRect(0,0,256,256);
g.imageSmoothingQuality='high';
g.drawImage(img,(img.naturalWidth-side)/2,(img.naturalHeight-side)/2,side,side,0,0,256,256);
for(const quality of [.85,.7,.5,.3]){
const blob=await new Promise(ok=>canvas.toBlob(ok,'image/jpeg',quality));
if(blob&&blob.size<=100*1024)return blob;
}
}catch(e){
}finally{
URL.revokeObjectURL(url);
}
throw new Error('ما كدرت أقرأ هذي الصورة، جرّب صورة ثانية');
}

function avatarChanged(){
drawAvatar($('eAvatar'),profile);
$('removeAvatar').hidden=!profile.avatar;
$('profileMsg').textContent='تم حفظ الصورة ✓';
}

$('pickAvatar').onclick=()=>$('avatarFile').click();

$('avatarFile').onchange=e=>{
const file=e.target.files[0];
e.target.value='';
if(file)changeProfile(async()=>profileApi('/api/profile/avatar',{
method:'POST',
headers:{'content-type':'image/jpeg'},
body:await shrinkImage(file)
}),avatarChanged);
};

$('removeAvatar').onclick=()=>{
if(confirm('تحذف صورتك الشخصية؟'))changeProfile(()=>profileApi('/api/profile/avatar',{method:'DELETE'}),avatarChanged);
};

$('profileForm').addEventListener('submit',e=>{
e.preventDefault();
if($('saveProfile').disabled)return;
changeProfile(()=>profileApi('/api/profile',{
method:'POST',
headers:{'content-type':'application/json'},
body:JSON.stringify({display_name:$('eName').value,bio:$('eBio').value})
}),()=>showProfile(profile,true));
});

$('shareProfile').onclick=e=>copyText(location.origin+'/#u/'+profile.public_id,e.target);

window.addEventListener('hashchange',openFromLink);

/* ---------- المنشورات ---------- */

const ICONS={html:'🎮',svg:'🎨',markdown:'📄'};
const TYPES={html:'لعبة / صفحة',svg:'رسم',markdown:'مستند'};
const VISIBILITY={public:'عام',friends:'أصدقاء فقط',private:'خاص'};
const WORK_MAX=200*1024;
let post=null;
let pending=null;
let backTo='#posts';

function el(tag,cls,text){
const e=document.createElement(tag);
if(cls)e.className=cls;
if(text!==undefined)e.textContent=text;
return e;
}

function when(ms){return new Date(ms).toLocaleString('ar-IQ',{dateStyle:'medium',timeStyle:'short'});}

function fillAuthor(a,p){
const pic=el('span','avatar');
drawAvatar(pic,p);
const name=el('span','',p.display_name||NO_NAME);
name.dir='auto';
a.replaceChildren(pic,name,el('span','level','المستوى '+p.level));
if(p.public_id)a.href='#u/'+p.public_id;
else a.removeAttribute('href');
return a;
}

function tile(p){
const a=el('a','tile '+p.type,ICONS[p.type]);
a.href='#post/'+p.id;
a.setAttribute('aria-label',p.title);
return a;
}

function gridItem(p){
const a=tile(p);
const t=el('span','',(p.visibility==='public'?'':'🔒 ')+p.title);
t.dir='auto';
a.appendChild(t);
return a;
}

function feedCard(p){
const card=el('div','card');
const text=el('a','cardtext');
text.href='#post/'+p.id;
const title=el('strong','',p.title);
title.dir='auto';
text.appendChild(title);
if(p.description){
const d=el('p','desc',p.description);
d.dir='auto';
text.appendChild(d);
}
text.appendChild(el('small','','❤️ '+p.likes+' · 💬 '+p.comments+' · '+when(p.created_at)));
card.append(fillAuthor(el('a','author'),p.author),tile(p),text);
return card;
}

// يعرض أحدث الأعمال: للكل، أو لمستخدم واحد إذا انعطى author
async function listPosts(box,author,ticket,empty){
box.replaceChildren(el('p','','جاري التحميل...'));
let next=null;
const load=async()=>{
const q=new URLSearchParams();
if(author)q.set('author',author);
if(next)q.set('before',next);
const d=await profileApi('/api/posts?'+q);
if(ticket!==profileRequest)return;
box.lastChild.remove(); // رسالة التحميل أو زر المزيد
box.append(...d.posts.map(author?gridItem:feedCard));
next=d.next;
if(next){
const more=el('button','secondary','عرض المزيد');
more.onclick=()=>{
more.disabled=true;
load().catch(e=>{more.disabled=false;more.textContent=e.message+' اضغط للمحاولة.';});
};
box.appendChild(more);
}else if(!box.children.length)box.appendChild(el('p','',empty));
};
try{
await load();
}catch(e){
if(ticket===profileRequest)box.replaceChildren(el('p','',e.message));
}
}

async function openPosts(ticket){
const one=location.hash.match(/^#post\/([0-9a-f]{16})$/);
const all=location.hash==='#posts';
$('posts').hidden=!one&&!all;
if(!one){
post=null;
if(/^#(posts|profile|u\/.+)$/.test(location.hash))backTo=location.hash;
}
if(!one&&!all)return;
toggleDrawer(false);
$('postsTitle').textContent=one?'المنشور':'المنشورات';
$('feed').hidden=!all;
$('post').hidden=true;
$('postsMsg').textContent='';
$('posts').scrollTop=0;
if(all){listPosts($('feed'),null,ticket,'لا توجد منشورات بعد. اطلب من Enkidu لعبة أو رسماً وانشره!');return;}
$('postsMsg').textContent='جاري التحميل...';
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
$('postLike').textContent=(post.liked?'❤️':'🤍')+' إعجاب ('+post.likes+')';
$('postLike').setAttribute('aria-pressed',post.liked);
}

function showComments(){
$('commentsTitle').textContent='التعليقات ('+post.comments+')';
$('commentList').replaceChildren(...post.comment_list.map(c=>{
const box=el('div','comment');
const text=el('p','',c.text);
text.dir='auto';
box.append(fillAuthor(el('a','author'),c.author),text,el('small','',when(c.created_at)));
return box;
}));
}

function showPost(p){
post=p;
fillAuthor($('postAuthor'),p.author);
$('postTitle').textContent=p.title;
$('postDesc').textContent=p.description;
$('postDesc').hidden=!p.description;
$('postRemix').hidden=!p.remix_of;
if(p.remix_of){
$('postRemix').textContent='✏️ معدّل من: '+p.remix_of.title;
$('postRemix').href='#post/'+p.remix_of.id;
}
$('postInfo').textContent=TYPES[p.type]+' · '+VISIBILITY[p.visibility]+' · '+when(p.created_at);
// المستند يُعرض بنفس محوّل Markdown الآمن للردود. أما HTML وSVG فلا يعملان إلا داخل openPlayer
const doc=p.type==='markdown';
$('postDoc').hidden=!doc;
$('postRun').hidden=doc;
$('postDoc').innerHTML=doc?md(p.content):'';
$('postDelete').hidden=!p.mine;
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
$('postRun').onclick=()=>openPlayer(post);
$('postEdit').onclick=()=>remix(post);
$('postReport').onclick=()=>{$('reportForm').hidden=!$('reportForm').hidden;};
$('postLike').onclick=e=>postAction(e.currentTarget,'/api/post/like',{method:post.liked?'DELETE':'POST'},(d,p)=>{
Object.assign(p,d);
showLike();
});
$('postDelete').onclick=e=>{
if(confirm('تحذف هذا المنشور نهائياً؟'))postAction(e.currentTarget,'/api/post',{method:'DELETE'},()=>{location.hash=backTo;});
};
$('reportForm').addEventListener('submit',e=>{
e.preventDefault();
postAction(e.target.querySelector('button'),'/api/post/report',sendJson({reason:$('reportReason').value}),()=>{
$('reportForm').reset();
$('reportForm').hidden=true;
$('postsMsg').textContent='وصل بلاغك، شكراً لك ✓';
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
const SVG_STYLE='<style>html,body{height:100%;margin:0}body{display:flex;align-items:center;justify-content:center;background:#fff}svg{width:100%;height:100%}</style>';

function openPlayer(work){
const frame=document.createElement('iframe');
frame.setAttribute('sandbox','allow-scripts');
frame.referrerPolicy='no-referrer';
frame.title='العمل';
frame.srcdoc=WORK_HEAD+(work.type==='svg'?SVG_STYLE+work.content.replace(/^<\?xml[^>]*>/,''):work.content);
frame.onload=()=>frame.focus();
$('playerTitle').textContent=work.title||TYPES[work.type];
$('stage').replaceChildren(frame);
$('player').hidden=false;
}

function closePlayer(){
$('player').hidden=true;
$('stage').replaceChildren();
}

function openPublish(work){
if(new Blob([work.content]).size>WORK_MAX){alert('حجم العمل أكبر من 200KB وما ينفع للنشر.');return;}
const source=cur().source;
pending={type:work.type,content:work.content,remix_of:source?source.id:null};
$('publishForm').reset();
$('publishMsg').textContent='';
$('publish').hidden=false;
$('workTitle').focus();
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
$('publishMsg').textContent='جاري النشر...';
try{
const d=await profileApi('/api/posts',sendJson({...work,title:$('workTitle').value,description:$('workDesc').value,visibility:$('workVisibility').value}));
if(pending===work)location.hash='#post/'+d.id;
}catch(err){
if(pending===work)$('publishMsg').textContent=err.message;
}
btn.disabled=false;
});

// يفتح محادثة جديدة مرفقاً بها العمل، ويطلب من المساعد تطويره
function remix(p){
if(!user){askLogin('سجّل دخولك أولاً');return;}
const stop=msg=>{$('postsMsg').textContent=msg;$('posts').scrollTop=0;};
if(busy)return stop('انتظر حتى يكتمل رد المساعد الحالي.');
// السيرفر يرفض المحادثة الأكبر من 200 ألف حرف، فنترك مساحة لبقية الرسائل
if(JSON.stringify(p.content).length>150000)return stop('هذا العمل كبير وما يكدر المساعد يعدّل عليه.');
const old=state;
const c=newChatObj();
c.source={id:p.id,title:p.title,type:p.type,content:p.content};
state={chats:[...state.chats.filter(x=>x.messages.length),c],current:c.id};
try{
save();
}catch(e){
state=old;
return stop('ذاكرة المحادثات بجهازك ممتلئة. احذف محادثات قديمة وحاول مرة ثانية.');
}
closeProfile();
input.value='طوّر هذا العمل وأضف له تحسينات';
sendMessage();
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
works.forEach((w,i)=>{
const row=el('div','works');
const number=works.length>1?' '+(i+1):'';
if(w.type!=='markdown'){
const run=el('button','','▶ تشغيل'+number);
run.onclick=()=>openPlayer(w);
row.appendChild(run);
}
const pub=el('button','','⬆ نشر'+number);
pub.onclick=()=>openPublish(w);
row.appendChild(pub);
div.appendChild(row);
});
if(cut){
const row=el('div','works');
row.appendChild(el('small','','انقطع الكود قبل أن يكتمل، فما ينفع للتشغيل أو النشر. اطلب نسخة أبسط وأقصر.'));
div.appendChild(row);
}
}

/* ---------- المحادثات ---------- */

function uid(){return Date.now().toString(36)+Math.random().toString(36).slice(2,7);}

function newChatObj(){
return {id:uid(),title:'محادثة جديدة',messages:[],updated:Date.now()};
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
errorText='';
save();
render();
toggleDrawer(false);
}

function switchChat(id){
if(busy)return;
if(id!==state.current){
dropIfEmpty();
state.current=id;
errorText='';
save();
render();
}
toggleDrawer(false);
}

function deleteChat(id){
if(busy)return;
if(!confirm('تحذف هذي المحادثة؟'))return;
state.chats=state.chats.filter(c=>c.id!==id);
if(!state.chats.length)state.chats.push(newChatObj());
if(!state.chats.some(c=>c.id===state.current)){
const latest=[...state.chats].sort((a,b)=>b.updated-a.updated)[0];
state.current=latest.id;
}
errorText='';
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
html+='<div class="code"><div class="codebar"><span>'+(m[1]||'code')+'</span><button class="copy">نسخ</button></div><pre><code>'+code.join('\n')+'</code></pre></div>';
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
setAi(div,text);
if(final){
const b=document.createElement('button');
b.className='copyall';
b.textContent='نسخ الرد';
div.appendChild(b);
addWorkButtons(div,text);
}
}else{
div.textContent=text;
}
messages.appendChild(div);
return div;
}

async function copyText(t,btn){
try{
await navigator.clipboard.writeText(t);
}catch(e){
const ta=document.createElement('textarea');
ta.value=t;
ta.style.position='fixed';
ta.style.opacity='0';
document.body.appendChild(ta);
ta.select();
try{document.execCommand('copy');}catch(_){}
ta.remove();
}
const old=btn.textContent;
btn.textContent='تم ✓';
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
const t=document.createElement('span');
t.className='t';
t.textContent=c.title;
const d=document.createElement('button');
d.className='del';
d.textContent='🗑';
d.onclick=e=>{e.stopPropagation();deleteChat(c.id);};
item.onclick=()=>switchChat(c.id);
item.append(t,d);
chatList.appendChild(item);
});
}

function render(){
const c=cur();
messages.innerHTML='';
welcome.style.display=(c.messages.length||busy)?'none':'block';
c.messages.forEach((m,i)=>{
const div=addBubble(m.role==='user'?'user':'ai',m.text,true);
if(i===0&&c.source)div.appendChild(el('small','source','📎 '+c.source.title));
});
if(errorText)addBubble(/^[\u0600-\u06FF]/.test(errorText)?'err ar':'err','⚠️ '+errorText);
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
generationConfig:{maxOutputTokens:1024}
});

const res=await fetch('/api/chat',{
method:'POST',
headers:{'content-type':'application/json'},
body
});

if(res.status===401){
showAuth('انتهت جلستك، سجّل دخولك من جديد');
throw new Error('AUTH');
}

const left=res.headers.get('x-remaining');
if(left!==null)setQuota(Number(left));
const level=Number(res.headers.get('x-level'));
if(level)setLevel(level);

if(!res.ok){
let msg='unknown error',code='';
try{const d=await res.json();msg=(d.error&&d.error.message)||msg;code=d.error&&d.error.code;}catch(e){}
if(code==='DAILY_LIMIT')throw new Error(msg);
throw new Error('['+res.status+'] '+msg);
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
return acc||'(ما كدرت أرد على هذا السؤال)';
}

async function sendMessage(){
if(busy)return;
const text=input.value.trim();
if(!text)return;
if(!user){showAuth();return;}

const c=cur();
errorText='';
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
c.updated=Date.now();
save();
}catch(e){
c.messages.pop();
if(!c.messages.length)c.title='محادثة جديدة';
input.value=text;
save();
if(e.message!=='AUTH'){
errorText=e.message==='Failed to fetch'?'Network error. Check your internet.':e.message;
}
}finally{
busy=false;
sendBtn.disabled=false;
render();
}
}

input.addEventListener('keydown',e=>{
if(e.key==='Enter'&&!e.shiftKey){
e.preventDefault();
sendMessage();
}
});

document.addEventListener('keydown',e=>{
if(e.key!=='Escape')return;
if(!$('player').hidden)closePlayer();
else if(!$('publish').hidden)closePublish();
else if(!$('profile').hidden||!$('posts').hidden)closeProfile();
else toggleDrawer(false);
});

if('serviceWorker' in navigator){
window.addEventListener('load',()=>{
navigator.serviceWorker.register('/sw.js').catch(()=>{});
});
}

localStorage.removeItem('enkidu-pass'); // كلمة السر المشتركة القديمة
setProfile(null);
render();
checkSession();
openFromLink();
