const SYSTEM='أنت Enkidu AI، مساعد ذكي ودود. أجب دائماً بلغة عربية فصحى مبسطة وواضحة، حتى لو كتب المستخدم بالعامية، إلا إذا طلب لغة أخرى. اجعل ردودك مختصرة ومباشرة إلا إذا طلب المستخدم التفصيل.';
const PASS_KEY='enkidu-pass';

const input=document.getElementById('input');
const messages=document.getElementById('messages');
const welcome=document.getElementById('welcome');
const sendBtn=document.getElementById('send');
const drawer=document.getElementById('drawer');
const overlay=document.getElementById('overlay');
const chatList=document.getElementById('chatList');

let busy=false;
let errorText='';
let lockEl=null;

/* ---------- كلمة السر ---------- */

function getPass(){return localStorage.getItem(PASS_KEY)||'';}

function showLock(msg){
if(!lockEl){
lockEl=document.createElement('div');
lockEl.style.cssText='position:fixed;inset:0;z-index:100;background:#10131d;display:flex;align-items:center;justify-content:center;padding:24px;direction:rtl';
lockEl.innerHTML='<div style="width:100%;max-width:360px;text-align:center"><div style="font-size:26px;font-weight:bold;margin-bottom:8px">Enkidu AI</div><div style="color:#a7a5b6;margin-bottom:22px">اكتب كلمة السر للدخول</div><input id="lockInput" type="password" autocomplete="current-password" placeholder="كلمة السر" style="width:100%;padding:14px;border-radius:14px;border:1px solid #292d3b;background:#202635;color:#fff;font-size:16px;outline:none;text-align:center"><button id="lockBtn" style="width:100%;margin-top:12px;padding:14px;border-radius:14px;background:#9278f5;font-size:16px;font-weight:bold">دخول</button><div id="lockMsg" style="color:#ff8a9b;margin-top:14px;min-height:20px"></div></div>';
document.body.appendChild(lockEl);
document.getElementById('lockBtn').onclick=submitLock;
document.getElementById('lockInput').addEventListener('keydown',e=>{if(e.key==='Enter')submitLock();});
}
document.getElementById('lockMsg').textContent=msg||'';
setTimeout(()=>{const i=document.getElementById('lockInput');if(i)i.focus();},50);
}

async function submitLock(){
const inp=document.getElementById('lockInput');
const btn=document.getElementById('lockBtn');
const msg=document.getElementById('lockMsg');
const pw=inp.value.trim();
if(!pw)return;
btn.disabled=true;
msg.textContent='جاري التحقق...';
try{
const r=await fetch('/api/chat',{
method:'POST',
headers:{'content-type':'application/json','x-enkidu-key':pw,'x-check':'1'},
body:'{}'
});
if(r.ok){
localStorage.setItem(PASS_KEY,pw);
lockEl.remove();
lockEl=null;
return;
}
if(r.status===401){
msg.textContent='كلمة السر غلط';
inp.value='';
}else{
msg.textContent='صار خطأ ('+r.status+')، حاول مرة ثانية';
}
}catch(e){
msg.textContent='ما كدرت أتصل. تأكد من الإنترنت.';
}
btn.disabled=false;
}

/* ---------- المحادثات ---------- */

function uid(){return Date.now().toString(36)+Math.random().toString(36).slice(2,7);}

function newChatObj(){
return {id:uid(),title:'محادثة جديدة',messages:[],updated:Date.now()};
}

function loadState(){
let s=null;
try{s=JSON.parse(localStorage.getItem('enkidu-chats')||'null');}catch(e){}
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
localStorage.setItem('enkidu-chats',JSON.stringify(state));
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
if(errorText)addBubble('err','⚠️ '+errorText);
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
headers:{'content-type':'application/json','x-enkidu-key':getPass()},
body
});

if(res.status===401){
localStorage.removeItem(PASS_KEY);
showLock('كلمة السر غير صحيحة، اكتبها من جديد');
throw new Error('AUTH');
}

if(!res.ok){
let msg='unknown error';
try{const d=await res.json();msg=(d.error&&d.error.message)||msg;}catch(e){}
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
if(!getPass()){showLock();return;}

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
if(e.key==='Escape')toggleDrawer(false);
});

if('serviceWorker' in navigator){
window.addEventListener('load',()=>{
navigator.serviceWorker.register('/sw.js').catch(()=>{});
});
}

render();
if(!getPass())showLock();
