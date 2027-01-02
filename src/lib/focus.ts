import {readPlan,storePlan,today,observePlan} from './plan';
import {backdrop,sceneIndex,sceneNames,saveScene} from './landscape';
const get = <T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as T;
const modes=Array.from(document.querySelectorAll<HTMLButtonElement>('.modes button'));
const fields=Array.from(document.querySelectorAll<HTMLInputElement>('.durations input'));
const names=modes.map(b=>b.textContent!);
const start=get('start'), message=get('message');
const noise=get<HTMLInputElement>('noise'), chime=get<HTMLInputElement>('chime');
const key='lw.focus.v1';
const initial=()=>({durations:[25,5,15],mode:0,end:0,left:1500000,history:{} as Record<string,number[]>});
function load(){
  try{
    const saved=JSON.parse(localStorage.getItem(key)||'null');
    if(saved?.durations?.length===3 && saved.history && names[saved.mode]) return saved as ReturnType<typeof initial>;
  }catch{}
  return initial();
}
let state=load();
function save(){
  try{localStorage.setItem(key,JSON.stringify(state))}
  catch{get('storage').textContent='本机存储不可用，记录只在当前页面生效。'}
}
function dateKey(date:Date){
  return [date.getFullYear(),date.getMonth()+1,date.getDate()].join('-');
}
let shownDate='';
function stats(){
  const now=new Date();
  shownDate=dateKey(now);
  const today=state.history[shownDate]||[];
  get('total').textContent=today.length+' 轮 · '+today.reduce((a,b)=>a+b,0)+' 分钟';
  get('week').replaceChildren();
  for(let i=6;i>=0;i--){
    const d=new Date(now);
    d.setDate(now.getDate()-i);
    const bar=document.createElement('span');
    bar.textContent=(i?(d.getMonth()+1)+'/'+d.getDate():'今天')+'\n'+(state.history[dateKey(d)]?.length||0)+' 轮';
    get('week').append(bar);
  }
}
let context:AudioContext|undefined, audio:AudioBufferSourceNode|undefined;
async function enableAudio(){
  try{
    context??=new AudioContext();
    await context.resume();
    syncNoise();
  }catch{message.textContent='浏览器无法播放声音，计时仍可使用。'}
}
function syncNoise(){
  if(!noise.checked || !state.end){
    audio?.stop();
    audio=undefined;
  }else if(context && !audio){
    const buffer=context.createBuffer(1,context.sampleRate*3,context.sampleRate);
    const samples=buffer.getChannelData(0);
    for(let i=0;i<samples.length;i++) samples[i]=(Math.random()*2-1)*0.045;
    audio=context.createBufferSource();
    audio.buffer=buffer;
    audio.loop=true;
    audio.connect(context.destination);
    audio.start();
  }
}
function ring(){
  if(!context || !chime.checked) return;
  const oscillator=context.createOscillator(), gain=context.createGain();
  oscillator.frequency.value=660;
  const t=context.currentTime;
  gain.gain.setValueAtTime(0,t);
  gain.gain.linearRampToValueAtTime(.12,t+.03);
  gain.gain.exponentialRampToValueAtTime(.001,t+1.2);
  oscillator.connect(gain).connect(context.destination);
  oscillator.start();
  oscillator.stop(t+1.3);
}
function duration(){return state.durations[state.mode]*60000}
function select(i:number){
  state.mode=i;
  state.end=0;
  state.left=duration();
  message.textContent='';
  syncNoise();
  save();
  tick();
}
function finish(){
  const finished=state.mode;
  let next=0;
  if(!finished){
    const day=dateKey(new Date(state.end));
    const entries=state.history[day]??=[];
    entries.push(state.durations[0]);
    next=entries.length%4===0?2:1;
    stats();
  }
  select(next);
  message.textContent=names[finished]+'已完成，下一轮为'+names[next]+'。';
  ring();
}
const view=document.querySelector<HTMLDialogElement>('.horizon')!;
const viewButton=view.querySelector<HTMLButtonElement>('.action')!;
const landscape=view.querySelector<HTMLButtonElement>('.land')!;
const draw=backdrop(view.querySelector('canvas')!);
let scene=sceneIndex();
function updateScene(){
  landscape.textContent=sceneNames[scene]+'  ↻';
  draw(scene);
}
landscape.onclick=()=>{
  scene=(scene+1)%sceneNames.length;
  saveScene(scene);
  updateScene();
};
view.querySelector<HTMLButtonElement>('.exit')!.onclick=()=>view.close();
view.onclose=()=>{
  if(location.hash==='#immersive') history.replaceState(null,'',location.pathname+location.search);
};
viewButton.onclick=()=>start.click();
get('focus-view').onclick=()=>{
  scene=sceneIndex();
  view.showModal();
  updateScene();
  viewButton.focus();
  tick();
};
function tick(){
  if(shownDate!==dateKey(new Date())) stats();
  const remaining=state.end?state.end-Date.now():state.left;
  if(state.end && remaining<=0){finish();return}
  const seconds=Math.ceil(remaining/1000);
  const clock=String(Math.floor(seconds/60)).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0');
  const timer=document.querySelector('.dial time')!;
  if(timer.textContent!==clock) timer.textContent=clock;
  const title=(state.end?clock+' '+names[state.mode]:'番茄钟')+' · lw';
  if(document.title!==title) document.title=title;
  document.querySelector<SVGCircleElement>('.progress')!.style.strokeDashoffset=String(100-remaining/duration()*100);
  const paused=state.left<duration();
  const action=state.end?'暂停':paused?'继续':'开始';
  if(start.textContent!==action) start.textContent=action;
  const phase=state.end?names[state.mode]+'中':paused?'已暂停':'准备'+names[state.mode];
  if(get('phase').textContent!==phase) get('phase').textContent=phase;
  if(view.open){
    const text=view.querySelector('time')!;
    if(text.textContent!==clock) text.textContent=clock;
    if(viewButton.textContent!==action) viewButton.textContent=action;
    const label=view.querySelector('span')!;
    if(label.textContent!==phase) label.textContent=phase;
    const info=view.querySelector('output')!;
    if(info.value!==message.textContent) info.value=message.textContent||'';
    view.querySelector<HTMLElement>('.track div')!.style.width=(100-remaining/duration()*100)+'%';
  }
  modes.forEach((b,i)=>{
    if(b.getAttribute('aria-pressed')!==String(i===state.mode)){
      b.disabled=i===state.mode;
      b.setAttribute('aria-pressed',String(i===state.mode));
    }
  });
}
start.onclick=()=>{
  message.textContent='';
  if(state.end){
    if(state.end<=Date.now()) return finish();
    state.left=Math.max(1,state.end-Date.now());
    state.end=0;
  }else{
    state.end=Date.now()+state.left;
    if(noise.checked||chime.checked) void enableAudio();
  }
  syncNoise();
  save();
  tick();
};
get('reset').onclick=()=>select(state.mode);
modes.forEach((b,i)=>b.onclick=()=>select(i));
get('apply').onclick=()=>{
  if(!fields.every(field=>field.reportValidity())) return;
  state.durations=fields.map(f=>f.valueAsNumber);
  select(state.mode);
};
noise.onchange=()=>noise.checked?void enableAudio():syncNoise();
chime.onchange=()=>{if(chime.checked) void enableAudio()};
function restore(){
  state=load();
  fields.forEach((f,i)=>f.value=String(state.durations[i]));
  stats();
  tick();
  syncNoise();
}
window.addEventListener('storage',e=>{if(e.key===key) restore()});
document.addEventListener('visibilitychange',tick);
window.addEventListener('pageshow',e=>{if(e.persisted) restore()});
restore();
function openView(){
  const minutes=Number(new URLSearchParams(location.hash.slice(1)).get('minutes'));
  if(Number.isInteger(minutes)&&minutes>=1&&minutes<=120){
    if(state.end||state.left!==duration()){
      message.textContent='保留当前计时。结束或重置后，可手动设置 '+minutes+' 分钟。';
    }else{
      fields[0].value=String(minutes);
      state.durations[0]=minutes;
      select(0);
      message.textContent='已设为 '+minutes+' 分钟，点开始计时。';
    }
    history.replaceState(null,'',location.pathname+location.search);
  }
  if(location.hash==='#immersive'&&!view.open) get('focus-view').click();
}
window.addEventListener('hashchange',openView);
openView();
setInterval(tick,500);
export {};

// The active task is local. Completing a task never cancels a running timer.
const taskButtons=document.querySelectorAll<HTMLButtonElement>('.focus-task');
function showTask(){
  const plan=readPlan();
  const task=plan.items.find(x=>x.id===plan.active);
  for(const button of taskButtons){
    button.hidden=!task;
    button.textContent=task?'○　'+task.title:'';
    button.title=task?'标记完成 · '+task.title:'';
    button.setAttribute('aria-label',button.title);
    button.onclick=()=>{
      const current=readPlan();
      const item=current.items.find(x=>x.id===task?.id);
      if(item&&current.active===item.id){
        item.done=today();
        current.active='';
        if(!storePlan(current))return;
      }
      showTask();
    };
  }
}
observePlan(showTask);
