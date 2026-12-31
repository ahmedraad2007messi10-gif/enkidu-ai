const SYSTEM='أنت Enkidu AI، مساعد ذكي ودود. أجب دائماً بلغة عربية فصحى مبسطة وواضحة، حتى لو كتب المستخدم بالعامية، إلا إذا طلب لغة أخرى. اجعل ردودك مختصرة ومباشرة إلا إذا طلب المستخدم التفصيل.';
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
clearFriends();
toggleDrawer(false);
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
// يكمل فتح الصفحة التي طلبت تسجيل الدخول
if(location.hash&&$('profile').hidden&&$('friends').hidden)openFromLink();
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
let backToFriends=false;

function drawAvatar(el,p){
el.textContent='';
const name=(p&&p.display_name)||'';
if(p&&p.avatar){
const img=document.createElement('img');
img.loading='lazy';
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
$('pFriend').hidden=true;
if(own){
$('pBar').setAttribute('aria-valuemax',p.level_need);
$('pBar').setAttribute('aria-valuenow',p.level_xp);
$('pBar').firstElementChild.style.width=(p.level_xp/p.level_need*100)+'%';
$('pXp').textContent='باقي '+(p.level_need-p.level_xp)+' XP للمستوى '+(p.level+1)+' (مجموعك '+p.xp+' XP)';
$('pPublicId').textContent=p.public_id;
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
const back=backToFriends&&location.hash.startsWith('#u/')?'#friends':'';
history.replaceState(null,'',location.pathname+back);
openFromLink();
}

// #profile = ملفي، و #friends = الأصدقاء، و #u/xxxx = الصفحة العامة لأي مستخدم
async function openFromLink(){
const ticket=++profileRequest;
const other=location.hash.match(/^#u\/([0-9a-f]{16})$/);
const own=location.hash==='#profile';
const friends=location.hash==='#friends';
if(!other)backToFriends=friends;
$('profile').hidden=!own&&!other;
$('friends').hidden=!friends;
if(friends){
if(!user){showAuth();return;}
toggleDrawer(false);
loadFriends();
return;
}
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
if(other)await loadFriendButton(other[1],ticket);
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
if(r.status===401)showAuth('انتهت جلستك، سجّل دخولك من جديد');
if(!r.ok)throw Object.assign(new Error((d.error&&d.error.message)||'صار خطأ ('+r.status+')، حاول مرة ثانية'),{status:r.status});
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

/* ---------- الأصدقاء ---------- */

const EMPTY_FRIENDS={
friends:'ما عندك أصدقاء بعد. ابحث عن شخص وأرسل له طلب صداقة.',
incoming:'ما عندك طلبات واردة.',
outgoing:'ما عندك طلبات مرسلة.'
};
// أزرار كل حالة: [النص، العملية]. الزر بدون عملية يعرض الحالة فقط
const FRIEND_BUTTONS={
none:[['إضافة صديق','add']],
outgoing:[['تم الإرسال ✓'],['إلغاء الطلب','cancel']],
incoming:[['قبول طلب الصداقة','accept'],['رفض الطلب','reject']],
friends:[['أصدقاء ✓'],['حذف الصديق','remove']]
};
let friendLists=null;
let friendTab='friends';
let friendsRequest=0;
let searchRequest=0;

function sendFriendAction(id,action){
return profileApi('/api/friends',{
method:'POST',
headers:{'content-type':'application/json'},
body:JSON.stringify({id,action})
});
}

function confirmFriendAction(action){
return action!=='remove'||confirm('تحذف هذا الصديق؟');
}

function showText(el,text){
el.textContent=text;
el.hidden=!text;
}

// يمسح بيانات الحساب السابق ويخفي الصفحة
function clearFriends(){
friendsRequest++;
searchRequest++;
friendLists=null;
friendTab='friends';
$('friends').hidden=true;
$('searchForm').reset();
$('searchSubmit').disabled=false;
$('searchResults').textContent='';
showText($('searchMsg'),'');
showText($('friendsMsg'),'');
drawFriends();
}

function personRow(p,actions){
const row=document.createElement('div');
row.className='person';
const link=document.createElement('a');
link.href='#u/'+p.public_id;
const avatar=document.createElement('span');
avatar.className='avatar';
drawAvatar(avatar,p);
const who=document.createElement('span');
who.className='who';
const line=document.createElement('span');
line.className='nameline';
const name=document.createElement('span');
name.className='pname';
name.dir='auto';
name.textContent=p.display_name||NO_NAME;
const level=document.createElement('span');
level.className='level';
level.textContent='المستوى '+p.level;
const rank=document.createElement('small');
rank.textContent=p.rank;
line.append(name,level);
who.append(line,rank);
link.append(avatar,who);
row.appendChild(link);
actions.forEach(([text,action])=>{
const b=document.createElement('button');
b.className=action==='accept'?'act main':'act';
b.textContent=text;
b.onclick=()=>changeFromList(p.public_id,action);
row.appendChild(b);
});
return row;
}

function drawFriends(){
const titles={friends:'أصدقائي',incoming:'طلبات واردة',outgoing:'طلبات مرسلة'};
const actions={friends:[['حذف','remove']],incoming:[['قبول','accept'],['رفض','reject']],outgoing:[['إلغاء','cancel']]};
for(const tab in titles){
const b=$('tab-'+tab);
const count=friendLists?friendLists[tab].length:0;
b.textContent=titles[tab]+(count?' ('+count+')':'');
b.setAttribute('aria-selected',tab===friendTab);
}
const list=$('friendList');
list.setAttribute('aria-labelledby','tab-'+friendTab);
list.textContent='';
if(!friendLists)return;
const people=friendLists[friendTab];
if(people.length)list.append(...people.map(p=>personRow(p,actions[friendTab])));
else{
const empty=document.createElement('p');
empty.textContent=EMPTY_FRIENDS[friendTab];
list.appendChild(empty);
}
}

async function loadFriends(message){
const ticket=++friendsRequest;
showText($('friendsMsg'),message||(friendLists?'':'جاري التحميل...'));
try{
const lists=await profileApi('/api/friends');
if(ticket!==friendsRequest)return;
friendLists=lists;
showText($('friendsMsg'),message||'');
drawFriends();
}catch(e){
if(ticket===friendsRequest)showText($('friendsMsg'),message||e.message);
}
}

async function changeFromList(id,action){
if(!confirmFriendAction(action))return;
const ticket=++friendsRequest;
$('friendList').querySelectorAll('button').forEach(b=>{b.disabled=true;});
let message='';
try{
await sendFriendAction(id,action);
}catch(e){
message=e.message;
}
if(ticket!==friendsRequest)return;
drawFriends(); // يرجّع الأزرار حتى لو فشل التحديث
await loadFriends(message);
}

for(const tab of ['friends','incoming','outgoing'])$('tab-'+tab).onclick=()=>{
friendTab=tab;
drawFriends();
};

$('searchForm').addEventListener('submit',async e=>{
e.preventDefault();
if($('searchSubmit').disabled)return;
const ticket=++searchRequest;
const text=$('searchText').value.trim();
const link=text.match(/#u\/([0-9a-f]{16})$/); // يقبل لصق رابط الملف العام كاملاً
$('searchSubmit').disabled=true;
$('searchResults').textContent='';
showText($('searchMsg'),'جاري البحث...');
try{
const d=await profileApi('/api/users/search?q='+encodeURIComponent(link?link[1]:text));
if(ticket!==searchRequest)return;
showText($('searchMsg'),d.users.length?'':'ما لقينا أحد بهذا الاسم أو المعرّف.');
$('searchResults').append(...d.users.map(p=>personRow(p,[])));
}catch(err){
if(ticket===searchRequest)showText($('searchMsg'),err.message);
}
if(ticket===searchRequest)$('searchSubmit').disabled=false;
});

$('searchText').addEventListener('input',e=>{
if(e.target.value)return;
searchRequest++;
$('searchSubmit').disabled=false;
$('searchResults').textContent='';
showText($('searchMsg'),'');
});

function drawFriendButton(id,state,ticket){
const buttons=FRIEND_BUTTONS[state];
$('pFriend').hidden=!buttons;
if(!buttons)return;
[$('friendMain'),$('friendOther')].forEach((b,i)=>{
const [text,action]=buttons[i]||[];
b.hidden=!text;
b.textContent=text||'';
b.disabled=!action;
b.onclick=()=>changeFromProfile(id,action,ticket);
});
}

// الزائر بدون حساب يشوف زر الإضافة، والضغط عليه يطلب تسجيل الدخول
async function loadFriendButton(id,ticket){
let state='none';
if(user){
try{
state=(await profileApi('/api/friends/status?id='+id)).state;
}catch(e){
if(e.status!==401)throw e;
}
}
if(ticket===profileRequest)drawFriendButton(id,state,ticket);
}

async function changeFromProfile(id,action,ticket){
if(!user){
$('profile').hidden=true;
showAuth('سجّل دخولك حتى تضيف أصدقاء');
return;
}
if(!confirmFriendAction(action))return;
$('friendMain').disabled=$('friendOther').disabled=true;
$('profileMsg').textContent='';
try{
const d=await sendFriendAction(id,action);
if(ticket===profileRequest)drawFriendButton(id,d.state,ticket);
}catch(e){
if(ticket!==profileRequest)return;
if(e.status===401){$('profile').hidden=true;return;}
$('profileMsg').textContent=e.message;
await loadFriendButton(id,ticket).catch(()=>{
if(ticket===profileRequest)$('friendMain').disabled=$('friendOther').disabled=false;
});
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
c.messages.forEach(m=>addBubble(m.role==='user'?'user':'ai',m.text,true));
if(errorText)addBubble(/^[\u0600-\u06FF]/.test(errorText)?'err ar':'err','⚠️ '+errorText);
messages.scrollTop=messages.scrollHeight;
renderList();
}

async function streamGemini(c,onText){
let h=c.messages.slice(-12);
while(h.length&&h[0].role!=='user')h.shift();
const stamp='[تاريخ اليوم الآن: '+new Date().toLocaleString('ar-IQ',{dateStyle:'full',timeStyle:'short'})+']\n';
const body=JSON.stringify({
systemInstruction:{parts:[{text:SYSTEM}]},
contents:h.map((m,i)=>({role:m.role==='user'?'user':'model',parts:[{text:(i===h.length-1?stamp:'')+m.text}]})),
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
if(!$('profile').hidden||!$('friends').hidden)closeProfile();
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
