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
  const timer=read('lw.focus.v1');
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
window.addEventListener('storage',e=>{if(!e.key||e.key==='lw.focus.v1'||e.key.startsWith('ncre3-round-')) refresh()});
document.addEventListener('visibilitychange',()=>document.hidden?clearInterval(interval):refresh());
refresh();
