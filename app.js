const MODELS=['gemini-3.5-flash-lite','gemini-2.5-flash-lite','gemini-3.6-flash','gemini-3.8-flash'];
const BASE='https://generativelanguage.googleapis.com/v1beta/models/';
const SYSTEM='أنت Enkidu AI، مساعد ذكي ودود. رد بنفس لغة المستخدم، وإذا كتب بالعربية العراقية رد عليه ببساطة وبأسلوب قريب منه. خلي ردودك مختصرة ومباشرة إلا إذا طلب المستخدم تفصيل. تاريخ اليوم ووقته الآن: '+new Date().toLocaleString('ar-IQ',{dateStyle:'full',timeStyle:'short'})+'. اعتمد عليه عند السؤال عن التاريخ أو الوقت.';
const KEY_NAME='enkidu-gkey';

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

function askKey(){
const old=localStorage.getItem(KEY_NAME)||'';
const k=prompt('الصق مفتاح Gemini هنا (ينحفظ بمتصفحك فقط):',old);
if(k&&k.trim()){
localStorage.setItem(KEY_NAME,k.trim());
return k.trim();
}
return old||null;
}

async function streamGemini(key,onText){
let h=history.slice(-12);
while(h.length&&h[0].role!=='user')h.shift();
const body=JSON.stringify({
systemInstruction:{parts:[{text:SYSTEM}]},
contents:h.map(m=>({role:m.role==='user'?'user':'model',parts:[{text:m.text}]})),
generationConfig:{maxOutputTokens:1024}
});

let res,used='';
for(const model of MODELS){
used=model;
res=await fetch(BASE+model+':streamGenerateContent?alt=sse',{
method:'POST',
headers:{'content-type':'application/json','x-goog-api-key':key},
body
});
if(res.status!==404&&res.status!==429)break;
}

if(!res.ok){
let msg='unknown error';
try{const d=await res.json();msg=(d.error&&d.error.message)||msg;}catch(e){}
throw new Error('['+res.status+'] '+used+': '+msg);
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

let key=localStorage.getItem(KEY_NAME);
if(!key){
key=askKey();
if(!key)return;
}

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
const reply=await streamGemini(key,t=>{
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
