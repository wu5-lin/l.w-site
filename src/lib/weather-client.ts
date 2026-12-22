import {greeting} from './landscape';
import {observation, place, refreshInterval, weatherGreeting, type Place, type Weather} from './weather';

const card=document.querySelector<HTMLElement>('.verse')!;
const care=card.querySelector<HTMLElement>('.care')!;
const button=document.querySelector<HTMLButtonElement>('#outside')!;
const dialog=document.querySelector<HTMLDialogElement>('#weather-window')!;
const locate=dialog.querySelector<HTMLButtonElement>('#locate')!;
const disable=dialog.querySelector<HTMLButtonElement>('#weather-off')!;
const search=dialog.querySelector('form')!;
const city=search.querySelector('input')!;
const results=dialog.querySelector<HTMLElement>('#cities')!;
const status=dialog.querySelector<HTMLElement>('#weather-feedback')!;
const key='lw.outside.v1';
let weather:Weather|undefined;
let point:Place|undefined;
let nextUpdate=0;
let refreshTimer=0;
let pending:AbortController|undefined;
let lastError='';

function restore(){
  try{
    const value=JSON.parse(sessionStorage.getItem(key)||'null');
    if(!value||value.expires<=Date.now()||!Number.isFinite(value.expires)||typeof value.name!=='string')return;
    const reading=observation({time:value.time/1000,temperature_2m:value.temperature,weather_code:value.code},value.name);
    if(reading)return {...reading,expires:Math.min(reading.expires,value.expires)};
  }catch{}
}

function greet(){
  const now=new Date();
  care.textContent=weather?weatherGreeting(weather,now.getHours()):greeting(now.getMonth()+1,now.getHours());
}

function render(){
  greet();
  const temp=weather?weather.label+' · '+weather.temperature+'°C':'';
  button.querySelector('span')!.textContent=temp||'看看窗外';
  button.title=weather?weather.name+' · '+temp+'，点击调整天气联动':'选择城市或使用当前位置';
  button.setAttribute('aria-label',weather?'看看窗外，'+button.title:'看看窗外');
  disable.hidden=!weather;
  if(weather){
    card.dataset.sky=button.dataset.sky=weather.sky;
  }else{
    delete card.dataset.sky;
    delete button.dataset.sky;
  }
  dialog.querySelector('h2')!.textContent=weather?.name||'看看窗外';
  dialog.querySelector('.conditions')!.textContent=temp||'让风景跟着当地的雨雪变化';
  const time=weather?new Date(weather.time).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false}):'';
  dialog.querySelector('.weather-time')!.textContent=weather?'模型时刻 '+time+' · '+(point?'每 15 分钟更新':'本次天气快照'):'';
  window.dispatchEvent(new CustomEvent('lw:weather',{detail:weather||null}));
}

function apply(reading?:Weather,location?:Place){
  weather=reading;
  point=location;
  clearTimeout(refreshTimer);
  nextUpdate=Date.now()+refreshInterval;
  if(point)refreshTimer=window.setTimeout(sync,refreshInterval);
  try{
    if(weather)sessionStorage.setItem(key,JSON.stringify(weather));
    else sessionStorage.removeItem(key);
  }catch{}
  render();
}

async function fetchJSON(url:URL,signal:AbortSignal){
  const response=await fetch(url,{signal,referrerPolicy:'no-referrer',credentials:'omit',cache:'no-store'});
  if(!response.ok)throw Error('weather');
  return response.json();
}

async function forecast(location:Place,signal:AbortSignal){
  const url=new URL('https://api.open-meteo.com/v1/forecast');
  url.search=new URLSearchParams({
    latitude:String(location.latitude),longitude:String(location.longitude),
    current:'temperature_2m,weather_code',timeformat:'unixtime',forecast_days:'1',
  }).toString();
  const {current}=await fetchJSON(url,signal);
  const reading=observation(current,location.name);
  if(!reading)throw Error('weather');
  if(signal.aborted)return;
  lastError='';
  apply(reading,location);
  if(dialog.open)dialog.close();
}

// One operation at a time. Closing the panel also invalidates late location callbacks.
function cancel(){
  pending?.abort();
  pending=undefined;
  locate.disabled=false;
  search.querySelector('button')!.disabled=false;
}
async function request(message:string,task:(signal:AbortSignal)=>Promise<void>,background=false){
  cancel();
  const op=pending=new AbortController();
  const signal=op.signal;
  if(!background){
    status.textContent=message;
    results.replaceChildren();
    locate.disabled=search.querySelector('button')!.disabled=true;
  }
  const timeout=setTimeout(()=>{
    if(pending!==op)return;
    cancel();
    failed('请求超时，请换个网络或稍后重试。');
  },background?12000:25000);
  function failed(message:string){
    if(background){
      lastError=message;
      nextUpdate=Date.now()+5*60_000;
    }else status.textContent=message;
  }
  try{
    await task(signal);
  }catch(error){
    if(signal.aborted)return;
    const reason=error instanceof Error?error.message:'';
    if(reason==='denied')failed('没有取得定位权限，可以直接搜索城市。');
    else if(reason==='location')failed('暂时无法定位，请搜索城市或重试。');
    else failed(navigator.onLine?'没有获取到最新天气，请稍后重试。':'当前已离线，联网后再试。');
  }finally{
    clearTimeout(timeout);
    if(pending===op)cancel();
  }
}

function useLocation(signal:AbortSignal){
  return new Promise<Place>((resolve,reject)=>{
    if(!navigator.geolocation){reject(Error('location'));return}
    signal.addEventListener('abort',()=>reject(Error('cancelled')),{once:true});
    navigator.geolocation.getCurrentPosition(({coords})=>{
      if(signal.aborted)return;
      try{resolve(place(coords.latitude,coords.longitude))}catch{reject(Error('location'))}
    },error=>reject(Error(error.code===1?'denied':'location')),
    {enableHighAccuracy:false,maximumAge:300000,timeout:11000});
  });
}
locate.onclick=()=>request('正在获取位置…',async signal=>{
  const location=await useLocation(signal);
  if(signal.aborted)return;
  status.textContent='正在查询附近天气…';
  await forecast(location,signal);
});
type City=Place & {admin1?:string;country?:string};
search.onsubmit=e=>{
  e.preventDefault();
  const name=city.value.trim();
  if(name.length<2){status.textContent='请至少输入两个字。';return}
  request('正在查找城市…',async signal=>{
    const url=new URL('https://geocoding-api.open-meteo.com/v1/search');
    url.search=new URLSearchParams({name,language:'zh',count:'5',format:'json'}).toString();
    const data=await fetchJSON(url,signal);
    if(signal.aborted)return;
    for(const item of (data.results||[]) as City[]){
      if(!item.name||!Number.isFinite(item.latitude)||!Number.isFinite(item.longitude))continue;
      const target=place(item.latitude,item.longitude,item.name);
      const option=document.createElement('button');
      option.type='button';
      option.textContent=[...new Set([item.name,item.admin1,item.country].filter(Boolean))].join(' · ');
      option.onclick=()=>request('正在查询天气…',s=>forecast(target,s));
      results.append(option);
    }
    status.textContent=results.childElementCount?'选择要查看的地点':'没有找到该城市，试试其他名称。';
  });
};
city.oninput=()=>{cancel();results.replaceChildren();status.textContent=''};
button.onclick=()=>{
  cancel();
  status.textContent=lastError;
  dialog.showModal();
};
function closePanel(){
  cancel();
  dialog.close();
}
dialog.querySelector<HTMLButtonElement>('.dismiss')!.onclick=closePanel;
dialog.oncancel=cancel;
dialog.onclose=()=>{results.replaceChildren();city.value=''};
disable.onclick=()=>{
  closePanel();
  lastError='';
  apply();
};

function sync(){
  if(document.hidden)return;
  // A suspended page may wake up with both a refresh and an expiry due.
  const due=point&&!pending&&!dialog.open&&navigator.onLine&&Date.now()>=nextUpdate?point:undefined;
  if(weather&&weather.expires<=Date.now()){
    apply();
    lastError='上次天气已过期，请重新选择位置。';
  }else greet();
  if(due)request('',signal=>forecast(due,signal),true);
}
button.hidden=false;
weather=restore();
render();
setInterval(sync,60000);
document.addEventListener('visibilitychange',sync);
window.addEventListener('online',sync);
window.addEventListener('pagehide',()=>{cancel();clearTimeout(refreshTimer);point=undefined});
window.addEventListener('pageshow',e=>{
  if(e.persisted){weather=restore();render()}
  sync();
});
