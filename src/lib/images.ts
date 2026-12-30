import { runImage, type ImageJob, type Output } from './image-core.ts';
import { taskLane } from './task-lane.ts';
export { ROW, overlapCut, stitchLayout } from './image-core.ts';

export function mount(root:Document | HTMLElement, initial:File[]=[],send?:(files:File[])=>void,standalone=root===document){
  const panel = root.querySelector<HTMLFieldSetElement>('.pictures fieldset')!;
  const input = (id:string) => panel.querySelector<HTMLInputElement>('#'+id)!;
  const files = input('pictures');
  // The native picker can finish before the lazy tool module arrives.
  let selected=initial.length?[...initial]:Array.from(files.files||[]);
  files.value='';
  const queue=panel.querySelector<HTMLOListElement>('#queue')!;
  const thumbs:string[]=[];
  function clearThumbs(){thumbs.splice(0).forEach(url=>URL.revokeObjectURL(url))}
  function renderQueue(){
    clearThumbs();
    queue.replaceChildren();
    queue.hidden=selected.length<2;
    if(queue.hidden) return;
    selected.forEach((file,i)=>{
      const row=document.createElement('li');
      const img=new Image();
      img.loading='lazy';
      img.decoding='async';
      img.src=thumbs[thumbs.push(URL.createObjectURL(file))-1];
      img.alt='';
      const name=document.createElement('span');
      name.textContent=(i+1)+'. '+file.name;
      row.append(img,name);
      for(const [label,text,to] of [['上移','↑',i-1],['下移','↓',i+1],['移除','×',-1]] as const){
        const button=document.createElement('button');
        button.type='button';
        button.textContent=text;
        button.setAttribute('aria-label',label+' '+file.name);
        button.disabled=label!=='移除'&&(to<0||to>=selected.length);
        button.onclick=()=>{
          selected.splice(i,1);
          if(label!=='移除') selected.splice(to,0,file);
          changed();
          renderQueue();
          // Keep keyboard focus on the picture that moved.
          const next=queue.children[label==='移除'?Math.min(i,selected.length-1):to];
          (next?.querySelector<HTMLButtonElement>('button:not(:disabled)'))?.focus();
        };
        row.append(button);
      }
      queue.append(row);
    });
  }
  const convert = panel.querySelector<HTMLButtonElement>('#convert')!;
  const pack = panel.querySelector<HTMLButtonElement>('#pack')!;
  const stitch = panel.querySelector<HTMLButtonElement>('#stitch')!;
  const result = panel.querySelector('#image-result')!;
  const previews = panel.querySelector('#previews')!;
  const outputs: {name:string,blob:Blob,url:string}[] = [];

  const original=panel.querySelector<HTMLButtonElement>('#to-pdf')!;
  const processed=panel.querySelector<HTMLButtonElement>('#output-pdf')!;
  original.onclick=()=>send?.(selected.slice());
  processed.onclick=()=>send?.(outputs.map(({blob,name})=>new File([blob],name,{type:blob.type})));

  const limit=input('limit');
  const buttons=panel.querySelectorAll<HTMLButtonElement>('button[data-kb]');
  const forget=panel.querySelector<HTMLButtonElement>('#forget-image-settings')!;
  const key='lw.image-preset.v1';
  const fields=['kind','crop','edge','quality','limit'];
  const defaults=fields.map(id=>input(id).value);
  function usePreset(){
    try{
      const data=JSON.parse(localStorage.getItem(key)||'null');
      if(!data)return;
      fields.forEach((id,i)=>{
        const field=input(id);
        if(typeof data[id]!=='string')return;
        field.value=data[id];
        if(!field.validity.valid||(!field.value&&defaults[i]))field.value=defaults[i];
      });
      forget.hidden=false;
    }catch{ /* optional browser preferences */ }
  }
  function applyTask(){
    if(panel.disabled)return;
    const params=new URLSearchParams(location.hash.slice(1));
    const kb=params.get('kb');
    const format=params.get('format');
    if(format&&['webp','jpeg','png'].includes(format))input('kind').value=format;
    if(kb||format){
      limit.value=kb&&/^\d+$/.test(kb)&&Number(kb)>=1&&Number(kb)<=50000?kb:'';
      input('crop').value='0';
      input('edge').value='';
      changed();
    }
  }
  buttons.forEach(button=>button.onclick=()=>{limit.value=button.dataset.kb||'';changed()});
  panel.querySelector<HTMLButtonElement>('#save-image-settings')!.onclick=()=>{
    if(!limit.reportValidity()||!input('edge').reportValidity())return;
    try{
      localStorage.setItem(key,JSON.stringify(Object.fromEntries(fields.map(id=>[id,input(id).value]))));
      forget.hidden=false;
      result.textContent='已在此浏览器保存参数，不保存图片或文件名。';
    }catch{result.textContent='此浏览器不允许保存设置。'}
  };
  forget.onclick=()=>{
    try{localStorage.removeItem(key);forget.hidden=true;result.textContent='已取消常用设置，下次将使用默认值。'}
    catch{result.textContent='无法清除设置，请检查浏览器权限。'}
  };

  function resetResults(){
    for(const item of outputs) URL.revokeObjectURL(item.url);
    outputs.length=0;
    original.hidden=!send||!selected.length;
    processed.hidden=true;
    previews.replaceChildren();
    pack.disabled=true;
    result.textContent='';
  }
  function changed(){
    resetResults();
    convert.disabled=!selected.length;
    stitch.disabled=selected.length<2;
    panel.querySelector('#selection')!.textContent=selected.length?
      '已选 '+selected.length+' 张 · '+selected.reduce((sum,f)=>sum+f.size,0).toLocaleString()+' 字节 · 动图仅保留静态画面':'支持多选，动图仅保留静态画面。';
    const lossless=input('kind').value==='png';
    const capped=limit.valueAsNumber>0;
    buttons.forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.kb===limit.value)));
    panel.querySelector('#size-hint')!.textContent=capped?
      '每张最多 '+(limit.valueAsNumber*1000).toLocaleString()+' 字节。'+(lossless?'PNG 将等比缩小尺寸。':'自动调节质量，必要时等比缩小尺寸。'):
      '不限制文件大小，可自行调节导出质量。';
    input('quality').disabled=lossless||capped;
    panel.querySelector('#quality-label')!.textContent=lossless?'无损':capped?'自动':input('quality').value+'%';
  }
  panel.oninput=event=>{
    if(event.target===files){
      selected=Array.from(files.files||[]);
      // Cleared so that picking a removed picture again still fires.
      files.value='';
      renderQueue();
    }
    changed();
  };
  panel.querySelector<HTMLButtonElement>('#clear-pics')!.onclick=()=>{files.value='';selected=[];renderQueue();changed()};
  function preview(file:Pick<File,"size"|"name">,index:number,{width,height,blob}:Output){
    const kind=input('kind').value;
    const cap=limit.valueAsNumber;
    const name='image-'+String(index).padStart(3,'0')+'.'+(kind==='jpeg'?'jpg':kind);
    const url=URL.createObjectURL(blob);
    outputs.push({name,blob,url});
    const row=document.createElement('article');
    const img=new Image();
    img.loading='lazy';
    img.decoding='async';
    img.src=url;
    img.alt='结果预览';
    const desc=document.createElement('div');
    desc.textContent=file.name;
    const size=document.createElement('small');
    size.textContent=width+' × '+height+' · '+file.size.toLocaleString()+' → '+blob.size.toLocaleString()+' 字节'+(cap?' · 已达标':'');
    desc.append(size);
    const link=document.createElement('a');
    link.className='download';
    link.href=url;
    link.download=name;
    link.textContent='下载 '+name.split('.').pop()!.toUpperCase();
    row.append(img,desc,link);
    previews.append(row);
  }
  // Keep cancellation available while the form fieldset is disabled.
  const meter=panel.parentElement!.querySelector<HTMLElement>('.image-progress')!;
  const progress=meter.querySelector('progress')!;
  const status=meter.querySelector('span')!;
  let active:AbortController|undefined;
  const worker=()=>new Worker(new URL('./image-worker.ts',import.meta.url),{type:'module'});
  function begin(label:string){
    active=new AbortController();
    panel.disabled=true;
    progress.removeAttribute('value');
    status.textContent=label;
    meter.hidden=false;
    return active;
  }
  function finish(task:AbortController){
    if(active!==task)return;
    active=undefined;
    task.abort();
    meter.hidden=true;
    panel.disabled=false;
    pack.disabled=!outputs.length;
    processed.hidden=!send||!outputs.length;
  }
  meter.querySelector('button')!.onclick=()=>{
    if(!active)return;
    finish(active);
    result.textContent='已取消'+(outputs.length?' · 保留 '+outputs.length+' 张已完成图片':'');
  };
  async function process(join:boolean){
    if(active||!limit.reportValidity()||!input('edge').reportValidity())return;
    resetResults();
    const count=join?1:selected.length;
    const task=begin(join?'正在拼接 '+selected.length+' 张图片':'正在处理 0 / '+count);
    const settings={kind:input('kind').value,crop:join?'0':input('crop').value,
      max:input('edge').valueAsNumber,quality:Number(input('quality').value)/100,cap:limit.valueAsNumber*1000};
    const failed:string[]=[];
    const ready=new Map<number,Output|null>();
    let next=0,shown=0,done=0,trimmed=0;
    async function lane(){
      const run=taskLane<ImageJob,Output>(worker,job=>runImage(job),task.signal);
      while(next<count&&!task.signal.aborted){
        const i=next++;
        const file=selected[i];
        try{
          const output=await run({files:join?selected:[file],trim:join&&input('trim').checked,settings});
          if(task.signal.aborted)return;
          ready.set(i,output);
          trimmed=output.trimmed;
        }catch(error){
          if(task.signal.aborted)return;
          failed.push(file.name+'（'+(error as Error).message+'）');
          ready.set(i,null);
        }
        progress.max=count;
        progress.value=++done;
        status.textContent='已处理 '+done+' / '+count;
        while(ready.has(shown)){
          const output=ready.get(shown);
          if(output){
            const source=join?{name:'长图（'+selected.length+' 张）',size:selected.reduce((sum,f)=>sum+f.size,0)}:selected[shown];
            preview(source,shown+1,output);
          }
          ready.delete(shown++);
        }
      }
    }
    try{
      // Limit concurrent decodes on smaller devices and for large input files.
      const parallel=count>1&&typeof Worker!=='undefined'&&typeof OffscreenCanvas!=='undefined'&&
        navigator.hardwareConcurrency>=4&&!selected.some(f=>f.size>8*1024*1024);
      await Promise.all(parallel?[lane(),lane()]:[lane()]);
      if(task.signal.aborted)return;
      if(join)result.textContent=failed.length?'拼接失败：'+failed[0]+'。长图请尝试 JPG 或 PNG。':
        '已按列表顺序拼成一张长图'+(trimmed?' · 裁掉了 '+trimmed+' 处重叠':'');
      else result.textContent='已处理 '+outputs.length+' 张'+(failed.length?' · 未能处理 '+failed.join('、')+'，请检查格式和尺寸。':'');
    }finally{finish(task)}
  }
  convert.onclick=()=>process(false);
  stitch.onclick=()=>process(true);
  pack.onclick=async()=>{
    const task=begin('正在打包 '+outputs.length+' 张图片');
    try{
      const run=taskLane<typeof outputs,Blob>(worker,async files=>(await import('./image-zip')).archive(files),task.signal);
      const zip=await run(outputs.slice());
      if(task.signal.aborted)return;
      const link=document.createElement('a');
      link.href=URL.createObjectURL(zip);
      link.download='images.zip';
      link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),60000);
    }catch{if(!task.signal.aborted)result.textContent='打包失败，请分批处理或单独下载。'}
    finally{finish(task)}
  };
  usePreset();
  if(standalone){
    applyTask();
    window.addEventListener('hashchange',applyTask);
  }
  renderQueue();
  changed();
  return ()=>{
    active?.abort();
    window.removeEventListener('hashchange',applyTask);
    clearThumbs();
    resetResults();
  };
}
