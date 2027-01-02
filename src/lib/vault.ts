export const categories=[
  {name:'计划与专注',keys:['lw.plan.v1','lw.focus.v1'],hint:'今日计划、计时设置和专注历史'},
  {name:'三级备考',keys:['ncre3-quiz-v2','ncre3-ext-v1','ncre3-round-quiz','ncre3-round-ext','ncre3-signup-prep-v1'],hint:'主库、扩展库、错题、模考和练习断点'},
  {name:'资讯简报',keys:['lw.saved','lw.follow','lw.mute','lw.read'],hint:'收藏、关注、屏蔽词与已读记录'},
  {name:'工作台偏好',keys:['lw-theme','lw.landscape','lw.home-tools.v1','lw.image-preset.v1','lw.desk.v1'],hint:'主题、风景、常用工具与图片参数'}
];
export type Records=Record<string,string>;
const keys=categories.flatMap(group=>group.keys);
const utf8=new TextEncoder();
const magic='lw-backup-1';
export function snapshot(storage:Pick<Storage,'getItem'>){
  const data:Records={};
  for(const key of keys){
    const value=storage.getItem(key);
    if(value!==null)data[key]=value;
  }
  return data;
}
function base64(bytes:Uint8Array){
  let text='';
  for(let i=0;i<bytes.length;i+=16384)text+=String.fromCharCode(...bytes.subarray(i,i+16384));
  return btoa(text);
}
const unpack=(text:string)=>Uint8Array.from(atob(text),c=>c.charCodeAt(0));
async function derive(password:string,salt:Uint8Array<ArrayBuffer>){
  if(!globalThis.crypto?.subtle)throw Error('请在支持加密的 HTTPS 浏览器中打开。');
  const raw=await crypto.subtle.importKey('raw',utf8.encode(password),'PBKDF2',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:600000,hash:'SHA-256'},raw,
    {name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
export async function seal(data:Records,password:string){
  check(data);
  if(password.length<10)throw Error('请使用至少 10 位的备份密码。');
  const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12));
  const payload=utf8.encode(JSON.stringify({date:new Date().toISOString(),data}));
  const bytes=await crypto.subtle.encrypt({name:'AES-GCM',iv},await derive(password,salt),payload);
  return JSON.stringify({format:magic,salt:base64(salt),iv:base64(iv),body:base64(new Uint8Array(bytes))});
}
export async function openBackup(text:string,password:string):Promise<{date:string,data:Records}>{
  const file=JSON.parse(text);
  if(file?.format!==magic||typeof file.body!=='string')throw Error('不是支持的工作台备份。');
  const iv=unpack(file.iv),salt=unpack(file.salt);
  if(iv.length!==12||salt.length!==16)throw Error('备份格式无效。');
  const key=await derive(password,salt);
  const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv},key,unpack(file.body))
    .catch(()=>{throw Error('密码不正确或文件已损坏，未更改本机数据。')});
  const result=JSON.parse(new TextDecoder().decode(plain));
  check(result.data);
  if(!Number.isFinite(Date.parse(result.date)))throw Error('无效备份日期');
  return result;
}
function object(value:unknown):value is Record<string,any>{
  return !!value&&typeof value==='object'&&!Array.isArray(value);
}
function valid(key:string,raw:string){
  if(key==='lw-theme')return ['dark','light'].includes(raw);
  if(key==='lw.landscape')return /^\d$/.test(raw);
  if(key==='lw.desk.v1')return ['focus','full'].includes(raw);
  const v=JSON.parse(raw,(k,value)=>{
    if(['__proto__','constructor','prototype'].includes(k))throw Error('无效字段');
    return value;
  });
  if(key==='lw.saved')return Array.isArray(v)&&v.every(it=>object(it)&&typeof it.title==='string'&&
    typeof it.url==='string'&&/^https?:\/\//i.test(it.url)&&typeof it.source==='string');
  if(['lw.follow','lw.read','lw.mute','lw.home-tools.v1'].includes(key))return Array.isArray(v)&&v.every(x=>typeof x==='string');
  if(!object(v))return false;
  if(key==='lw.plan.v1')return typeof v.active==='string'&&Array.isArray(v.items)&&v.items.every((i:unknown)=>
    object(i)&&typeof i.title==='string'&&typeof i.id==='string'&&typeof i.done==='string');
  if(key==='lw.focus.v1')return Array.isArray(v.durations)&&v.durations.length===3&&v.durations.every((n:number)=>Number.isInteger(n)&&n>0&&n<=120)&&
    [0,1,2].includes(v.mode)&&Number.isFinite(v.left)&&Number.isFinite(v.end)&&object(v.history)&&
    Object.values(v.history).every(day=>Array.isArray(day)&&day.every(Number.isFinite));
  if(key==='lw.image-preset.v1')return Object.values(v).every(x=>typeof x==='string');
  if(key==='ncre3-signup-prep-v1')return Object.values(v).every(x=>typeof x==='boolean');
  if(/[<>]/.test(raw))return false;
  if(key.startsWith('ncre3-round-'))return Array.isArray(v.ids)&&Number.isInteger(v.i)&&v.i>=0&&v.i<v.ids.length&&
    Array.isArray(v.skipped)&&Array.isArray(v.wrong)&&typeof v.label==='string';
  return object(v.done)&&Array.isArray(v.wrong)&&Array.isArray(v.fav)&&Array.isArray(v.exams)&&
    (!v.daily||object(v.daily.log))&&(!v.rev||object(v.rev)&&Object.values(v.rev).every(x=>object(x)&&typeof x.due==='string'));
}
function check(data:Records){
  if(!object(data))throw Error('无效备份');
  for(const [key,raw] of Object.entries(data)){
    if(!keys.includes(key)||typeof raw!=='string'||!valid(key,raw))throw Error('备份记录无效，未写入。');
  }
}
export function restore(storage:Pick<Storage,'getItem'|'setItem'|'removeItem'>,data:Records){
  check(data);
  const before=snapshot(storage);
  const written:string[]=[];
  try{
    for(const [key,value] of Object.entries(data)){
      storage.setItem(key,value);
      written.push(key);
    }
  }catch(error){
    for(const key of written.reverse()){
      if(key in before)storage.setItem(key,before[key]);
      else storage.removeItem(key);
    }
    throw error;
  }
}
