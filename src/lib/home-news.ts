import {topicRules} from './digest-topics';

type Story={title:string;source:string;url:string;summary?:string;date:string};
const panel=document.querySelector<HTMLElement>('.headlines')!;
const list=panel.querySelector<HTMLElement>('.news-list')!;
const status=panel.querySelector<HTMLElement>('#headlines-status')!;
const next=panel.querySelector<HTMLButtonElement>('#news-next')!;
const retry=panel.querySelector<HTMLButtonElement>('#retry-news')!;
const tabs=panel.querySelectorAll<HTMLButtonElement>('[data-feed]');
let mode='all',offset=0,items:Story[]|undefined,failed=false;
const size=3;

function local(key:string):unknown[]{
  try{
    const value=JSON.parse(localStorage.getItem('lw.'+key)||'[]');
    if(Array.isArray(value))return value;
  }catch{}
  return [];
}
const words=(key:string)=>local(key).filter((s):s is string=>typeof s==='string'&&!!s);
function valid(item:unknown):item is Story{
  const s=item as Story;
  return !!s&&typeof s.title==='string'&&!!s.title&&typeof s.source==='string'&&
    typeof s.date==='string'&&typeof s.url==='string'&&/^https?:\/\//i.test(s.url);
}

function render(){
  const saved=mode==='saved';
  const read=new Set(words('read'));
  const bookmarks=new Set(local('saved').filter(valid).map(item=>item.url));
  const mute=words('mute');
  const follow=words('follow');
  const urls=new Set<string>();
  const titles=new Set<string>();
  const news=(saved?local('saved').filter(valid):items||[]).filter(item=>{
    if(mode==='unread'&&read.has(item.url))return false;
    const text=[item.title,item.source,item.summary].join(' ').toLowerCase();
    const matches=(term:string)=>text.includes(term.toLowerCase())||
      topicRules.some(([label,re])=>label===term&&re.test(item.title));
    if(!saved&&mute.some(matches))return false;
    if(mode==='follow'&&!follow.some(matches))return false;
    if(urls.has(item.url)||(!saved&&titles.has(item.title)))return false;
    urls.add(item.url);
    titles.add(item.title);
    return true;
  });
  list.replaceChildren();
  if(offset>=news.length)offset=0;
  let message='';
  if(!news.length){
    if(saved)message='还没有收藏。点报道右侧的书签，即可留到稍后阅读。';
    else if(failed)message='暂时连不上简报，仍可查看本机收藏。';
    else if(!items)message='正在读取简报…';
    else if(mode==='unread')message='这一期没有未读报道了。';
    else if(mode==='follow')message=follow.length?'这一期没有匹配的报道。':'打开「全部简报」添加关注词，相关报道会出现在这里。';
    else message='暂无可显示的报道，可检查简报的屏蔽设置。';
  }
  list.setAttribute('aria-busy',String(!saved&&!items&&!failed));
  status.textContent=message;
  status.hidden=!message;
  retry.hidden=saved||!failed;
  next.disabled=news.length<=size;
  for(const tab of tabs)tab.setAttribute('aria-pressed',String(tab.dataset.feed===mode));
  for(const item of news.slice(offset,offset+size)){
    const link=document.createElement('a');
    link.target='_blank';
    link.rel='noopener noreferrer';
    link.href=item.url;
    link.title=item.title;
    link.classList.toggle('seen',read.has(item.url));
    const title=document.createElement('strong'),meta=document.createElement('span');
    title.textContent=item.title;
    meta.textContent=item.source+'  ·  '+item.date.slice(5).replace('-','.')+'  ↗';
    link.append(title,meta);
    const markRead=()=>{
      try{
        const urls=new Set(words('read'));
        urls.add(item.url);
        localStorage.setItem('lw.read',JSON.stringify([...urls].slice(-1500)));
        if(mode==='unread')setTimeout(render,0);
        else link.classList.add('seen');
      }catch{}
    };
    link.onclick=markRead;
    link.onauxclick=e=>{if(e.button===1)markRead()};
    const story=document.createElement('article');
    const save=document.createElement('button');
    save.className='save-news';
    save.type='button';
    save.innerHTML='<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M6 4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17l-6-4-6 4Z"/></svg>';
    function indicate(on:boolean){
      save.title=on?'取消收藏':'收藏报道';
      save.setAttribute('aria-label',save.title+' · '+item.title);
      save.setAttribute('aria-pressed',String(on));
    }
    indicate(bookmarks.has(item.url));
    save.onclick=()=>{
      try{
        const before=JSON.parse(localStorage.getItem('lw.saved')||'[]');
        if(!Array.isArray(before))throw Error();
        const kept=before.filter(entry=>entry?.url!==item.url);
        const add=kept.length===before.length;
        if(add)kept.unshift(item);
        localStorage.setItem('lw.saved',JSON.stringify(kept));
        if(saved)render();
        else indicate(add);
      }catch{
        status.hidden=false;
        status.textContent='无法更新收藏，请检查浏览器存储空间。';
      }
    };
    story.append(link,save);
    if(typeof item.summary==='string'&&item.summary.trim()&&item.summary.trim()!==item.title){
      const preview=document.createElement('details');
      preview.innerHTML='<summary>速览</summary><p></p>';
      preview.querySelector('p')!.textContent=item.summary.trim();
      preview.ontoggle=()=>{
        if(preview.open)for(const other of list.querySelectorAll('details[open]')){
          if(other!==preview)other.removeAttribute('open');
        }
      };
      story.append(preview);
    }
    list.append(story);
  }
}

async function load(){
  failed=false;
  render();
  try{
    const res=await fetch('/tools/digest/digest.json');
    if(!res.ok)throw Error();
    const data=await res.json();
    // Rotate between sections within each day instead of showing only the first feed.
    const entries=Object.values<Story[]>(data.categories).filter(Array.isArray);
    const mixed:Story[]=[];
    for(let i=0;entries.some(section=>i<section.length);i++){
      for(const section of entries)if(valid(section[i]))mixed.push(section[i]);
    }
    items=mixed.sort((a,b)=>b.date.localeCompare(a.date));
  }catch{failed=true}
  render();
}
for(const tab of tabs)tab.onclick=()=>{mode=tab.dataset.feed!;offset=0;render()};
next.onclick=()=>{offset+=size;render()};
retry.onclick=load;
window.addEventListener('online',()=>{if(failed)load()});
window.addEventListener('storage',e=>{
  if(!e.key||['lw.mute','lw.follow','lw.read','lw.saved'].includes(e.key))render();
});
window.addEventListener('pageshow',e=>{if(e.persisted)render()});
// The feed is a small local file; loading it immediately avoids a stuck "reading…" state when the panel starts below the fold.
load();
export {};
