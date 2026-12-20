const SYSTEM='أنت Enkidu AI، مساعد ذكي ودود. رد بنفس لغة المستخدم، وإذا كتب بالعربية العراقية رد عليه ببساطة وبأسلوب قريب منه. خلي ردودك مختصرة ومباشرة إلا إذا طلب المستخدم تفصيل.';

const input=document.getElementById('input');
const messages=document.getElementById('messages');
const welcome=document.getElementById('welcome');
const sendBtn=document.getElementById('send');

let history=JSON.parse(localStorage.getItem('enkidu-chat')||'[]');
let busy=false;
let errorText='';

function addBubble(cls,text){
const div=document.createElement('div');
div.className='msg '+cls;
div.textContent=text;
messages.appendChild(div);
return div;
}

function render(){
messages.innerHTML='';
welcome.style.display=(history.length||busy)?'none':'block';
history.forEach(m=>addBubble(m.role==='user'?'user':'ai',m.text));
if(errorText)addBubble('err','⚠️ '+errorText);
messages.scrollTop=messages.scrollHeight;
}

function save(){
localStorage.setItem('enkidu-chat',JSON.stringify(history));
}

function newChat(){
if(busy)return;
history=[];
errorText='';
save();
render();
}

function askKey(){}

async function streamGemini(onText){
let h=history.slice(-12);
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

errorText='';
history.push({role:'user',text});
input.value='';
save();
busy=true;
sendBtn.disabled=true;
render();

const live=addBubble('ai','...');
messages.scrollTop=messages.scrollHeight;

try{
const reply=await streamGemini(t=>{
live.textContent=t;
messages.scrollTop=messages.scrollHeight;
});
history.push({role:'assistant',text:reply});
save();
}catch(e){
history.pop();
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

render();
