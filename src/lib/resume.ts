const rail=document.getElementById('resume-tools')!;
function read(key:string){
  try {return JSON.parse(localStorage.getItem(key)||'null')} catch {return null}
}
function link(url:string,text:string){
  const a=document.createElement('a');
  a.href=url;
  a.textContent=text;
  rail.append(a);
  rail.hidden=false;
  return a;
}
let interval:number|undefined;
function refresh(){
  clearInterval(interval);
  rail.replaceChildren();
  rail.hidden=true;
  for(const [bank,name] of [['quiz','主库'],['ext','扩展库']]){
    const round=read('ncre3-round-'+bank);
    if(!Array.isArray(round?.ids)||!Number.isInteger(round.i)||round.i<0||round.i>=round.ids.length) continue;
    link('/tools/ncre3/'+bank+'.html?run=resume','继续'+name+' · 第 '+(round.i+1)+' / '+round.ids.length+' 题');
  }
  const main=read('ncre3-quiz-v2');
  const now=new Date();
  const timer=read('lw.focus.v1');
  const log=timer?.history?.[[now.getFullYear(),now.getMonth()+1,now.getDate()].join('-')];
  const minutes=Array.isArray(log)?log.filter(Number.isFinite).reduce((a,b)=>a+b,0):0;
  document.getElementById('desk-minutes')!.textContent=String(minutes);
  const solved=main?.daily?.log?.[[now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-')];
  document.getElementById('desk-questions')!.textContent=Number.isInteger(solved)?String(solved):'0';
  const tile=document.querySelector<HTMLElement>('.tile-grid [data-tool="ncre3"]');
  if(tile){
    const done=solved;
    const goal=main?.daily?.goal;
    const active=Number.isInteger(done)&&done>0&&Number.isInteger(goal)&&goal>0;
    const description=tile.querySelector('small')!;
    tile.dataset.brief??=description.textContent||'';
    description.textContent=active?'今日 '+done+' / '+goal+' 题':tile.dataset.brief;
    tile.style.setProperty('--today',active?Math.min(100,done*100/goal)+'%':'0%');
    tile.title=active?description.textContent:'三级网络技术';
  }
  const phase=['专注','短休息','长休息'][timer?.mode];
  if(!phase||!Number.isFinite(timer.left)||!Number.isFinite(timer.end)) return;
  if(!timer.end && timer.left>=timer.durations?.[timer.mode]*60000) return;
  const a=link('/tools/focus/#immersive','');
  function update(){
    const seconds=Math.ceil((timer.end?timer.end-Date.now():timer.left)/1000);
    if(seconds<=0){
      clearInterval(interval);
      a.textContent=phase+'结束 · 查看番茄钟';
      return;
    }
    a.textContent=(timer.end?phase+'中':'继续'+phase)+' · '+String(Math.floor(seconds/60)).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0');
  }
  if(timer.end) interval=window.setInterval(update,1000);
  update();
}
window.addEventListener('pageshow',refresh);
window.addEventListener('storage',e=>{if(!e.key||e.key==='lw.focus.v1'||e.key.startsWith('ncre3-')) refresh()});
document.addEventListener('visibilitychange',()=>document.hidden?clearInterval(interval):refresh());
refresh();

const desk=document.querySelector<HTMLElement>('.desk')!;
const mode=document.getElementById('desk-mode')!;
function layout(simple:boolean){
  desk.classList.toggle('simple',simple);
  mode.setAttribute('aria-pressed',String(simple));
  mode.querySelector('span')!.textContent=simple?'完整布局':'精简布局';
}
function syncLayout(){
  try{layout(localStorage.getItem('lw.desk.v1')==='focus')}catch{layout(false)}
}
mode.onclick=()=>{
  const simple=!desk.classList.contains('simple');
  layout(simple);
  try{localStorage.setItem('lw.desk.v1',simple?'focus':'full')}catch{}
};
window.addEventListener('storage',e=>{if(e.key==='lw.desk.v1')syncLayout()});
syncLayout();
