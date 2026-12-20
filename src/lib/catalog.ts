const grid=document.querySelector<HTMLElement>('[data-catalog]')!;
const home=grid.dataset.catalog==='home';
const cards=Array.from(grid.querySelectorAll<HTMLElement>('[data-tool]'));
const defaults=cards.filter(el=>el.dataset.default==='yes').map(el=>el.dataset.tool!);
const key='lw.home-tools.v1';
const status=document.getElementById('pin-status');
const empty=document.querySelector<HTMLElement>('[data-no-pins]');
const search=document.querySelector<HTMLInputElement>('#tool-filter');
const filters=Array.from(document.querySelectorAll<HTMLButtonElement>('[data-filter]'));
const normalize=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/\s+/g,'');
const catalog=cards.map(el=>normalize([el.textContent,el.dataset.keys].join(' ')));
let group='全部';
function readPins(){
  try{
    const value=JSON.parse(localStorage.getItem(key)||'null');
    if(Array.isArray(value))return new Set<string>(value.filter(id=>cards.some(c=>c.dataset.tool===id)));
  }catch{}
  return new Set(defaults);
}
let pins=readPins();
function display(){
  const terms=search?.value.trim().split(/\s+/).map(normalize)||[];
  let shown=0;
  cards.forEach((card,i)=>{
    const pinned=pins.has(card.dataset.tool!);
    if(home){card.hidden=!pinned;return}
    const button=card.querySelector<HTMLButtonElement>('.pin-tool')!;
    button.setAttribute('aria-pressed',String(pinned));
    button.title=pinned?'从首页移除':'添加到首页';
    card.hidden=!(group==='全部'||(group==='常用'?pinned:card.dataset.group===group))||!terms.every(term=>catalog[i].includes(term));
    if(!card.hidden)shown++;
  });
  if(home){if(empty)empty.hidden=!!pins.size;return}
  document.getElementById('tool-count')!.textContent=shown+' 个工具';
  document.getElementById('tool-empty')!.hidden=shown>0;
  filters.forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.filter===group)));
}
function commit(next:Set<string>,message:string){
  try{
    localStorage.setItem(key,JSON.stringify([...next]));
    pins=next;
    display();
    if(status)status.textContent=message+' · 首页共 '+pins.size+' 个工具';
  }catch{if(status)status.textContent='浏览器不允许保存常用工具。'}
}
for(const card of cards){
  card.querySelector<HTMLButtonElement>('.pin-tool')?.addEventListener('click',()=>{
    const id=card.dataset.tool!,next=new Set(pins);
    const remove=next.delete(id);
    if(!remove)next.add(id);
    commit(next,(remove?'已移除「':'已添加「')+card.querySelector('strong')!.textContent+'」');
  });
}
for(const button of filters)button.onclick=()=>{group=button.dataset.filter!;display()};
document.getElementById('reset-pins')?.addEventListener('click',()=>commit(new Set(defaults),'已恢复默认'));
document.getElementById('clear-filter')?.addEventListener('click',()=>{
  if(!search)return;
  group='全部';search.value='';display();search.focus();
});
search?.addEventListener('input',display);
function sync(){pins=readPins();display()}
window.addEventListener('pageshow',sync);
window.addEventListener('storage',e=>{if(!e.key||e.key===key)sync()});
display();
export {};
