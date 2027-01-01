/* المظهر: تلقائي أو فاتح أو ليلي. يعمل قبل رسم الصفحة حتى لا تومض بلون الوضع الآخر. */
const theme=(()=>{
const KEY='enkidu-theme';
const device=matchMedia('(prefers-color-scheme: light)');
let choice='auto';
try{choice=localStorage.getItem(KEY)||'auto';}catch(e){}
if(!['auto','light','dark'].includes(choice))choice='auto';
function apply(){
const light=choice==='light'||(choice==='auto'&&device.matches);
document.documentElement.dataset.theme=light?'light':'dark';
document.querySelector('meta[name=theme-color]').content=light?'#ffffff':'#000000';
}
device.addEventListener('change',apply);
apply();
return {
get:()=>choice,
set(value){
choice=value;
try{localStorage.setItem(KEY,value);}catch(e){}
apply();
}
};
})();
