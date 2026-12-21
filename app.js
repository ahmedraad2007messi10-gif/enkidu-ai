const SYSTEM='أنت Enkidu AI، مساعد ذكي ودود. رد بنفس لغة المستخدم، وإذا كتب بالعربية العراقية رد عليه ببساطة وبأسلوب قريب منه. خلي ردودك مختصرة ومباشرة إلا إذا طلب المستخدم تفصيل.';

const input=document.getElementById('input');
const messages=document.getElementById('messages');
const welcome=document.getElementById('welcome');
const sendBtn=document.getElementById('send');
const drawer=document.getElementById('drawer');
const overlay=document.getElementById('overlay');
const chatList=document.getElementById('chatList');

let busy=false;
let errorText='';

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

function addBubble(cls,text){
const div=document.createElement('div');
div.className='msg '+cls;
div.textContent=text;
messages.appendChild(div);
return div;
}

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
c.messages.forEach(m=>addBubble(m.role==='user'?'user':'ai',m.text));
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
headers:{'content-type':'application/json'},
body
});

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

const live=addBubble('ai','...');
messages.scrollTop=messages.scrollHeight;

try{
const reply=await streamGemini(c,t=>{
live.textContent=t;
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
errorText=e.message==='Failed to fetch'?'Network error. Check your internet.':e.message;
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

render();
