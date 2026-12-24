export type Item={ id:string; title:string; done:string };
export type Plan={ items:Item[]; active:string };
export const key='lw.plan.v1';
export function today(now=new Date()){
  return [now.getFullYear(),now.getMonth()+1,now.getDate()].join('-');
}

// Carry unfinished items to the next day. Never copy a task into a URL.
export function readPlan(day=today()):Plan{
  try{
    return currentPlan(JSON.parse(localStorage.getItem(key)||'{}'),day);
  }catch{return {items:[],active:''}}
}
export function currentPlan(saved:Partial<Plan>|null,day:string):Plan{
  if(!Array.isArray(saved?.items))return {items:[],active:''};
  const items=saved.items.filter(x=>x && typeof x.id==='string' &&
    typeof x.title==='string' && (x.done===''||x.done===day));
  return {items,active:items.find(x=>x.id===saved.active&&!x.done)?.id||''};
}
export function storePlan(plan:Plan){
  try{localStorage.setItem(key,JSON.stringify(plan));return true}catch{return false}
}
export function observePlan(refresh:()=>void){
  let day=today();
  window.addEventListener('storage',e=>{if(e.key===key||e.key===null)refresh()});
  window.addEventListener('pageshow',refresh);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh()});
  setInterval(()=>{if(day!==today()){day=today();refresh()}},30000);
  refresh();
}
