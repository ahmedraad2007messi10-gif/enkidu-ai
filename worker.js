const MODELS=['gemini-3.5-flash-lite','gemini-2.5-flash-lite','gemini-3.6-flash','gemini-3.8-flash'];
const BASE='https://generativelanguage.googleapis.com/v1beta/models/';

function json(obj,status){
return new Response(JSON.stringify(obj),{status,headers:{'content-type':'application/json'}});
}

export default {
async fetch(request,env){
const url=new URL(request.url);
if(url.pathname!=='/api/chat')return env.ASSETS.fetch(request);
if(request.method!=='POST')return json({error:{message:'Method not allowed'}},405);
if(request.headers.get('origin')!==url.origin)return json({error:{message:'Forbidden'}},403);
if(!env.GEMINI_API_KEY)return json({error:{message:'Server not configured'}},500);
const pass=request.headers.get('x-enkidu-key')||'';
const real=env.APP_PASSWORD||'';
let ok=real.length>0&&pass.length===real.length;
if(ok){let d=0;for(let i=0;i<real.length;i++)d|=pass.charCodeAt(i)^real.charCodeAt(i);ok=d===0;}
if(!ok)return json({error:{message:'Wrong key'}},401);
if(request.headers.get('x-check')==='1')return json({ok:true},200);
const body=await request.text();
if(body.length>200000)return json({error:{message:'Request too large'}},413);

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
};
