import {taskLane} from './task-lane';
import type {Request,Job,Source,createSession} from './pdf-core';
import { pageRange, pageCount } from './page-range';
import rendererSrc from 'pdfjs-dist/build/pdf.renderer.min.mjs?worker&url';
import worker from 'pdfjs-dist/build/pdf.worker.min.mjs?worker&url';

export function mount(root:Document | HTMLElement, initial:File[]=[]){
  const files=root.querySelector<HTMLInputElement>('#files')!;
  const area=root.querySelector<HTMLFieldSetElement>('.pdf fieldset')!;
  const list=root.querySelector('#docs')!;
  const submit=root.querySelector<HTMLButtonElement>('#export')!;
  const status=root.querySelector('#result')!;
  const docs:(Source & {count:number,range:string})[]=[];
  const bar=root.querySelector<HTMLElement>('.pdf-task')!;
  const meter=bar.querySelector('progress')!;
  const label=bar.querySelector('span')!;
  const summary=root.querySelector('#page-summary')!;
  const mode=root.querySelector<HTMLSelectElement>('#mode')!;
  const classic=root.querySelector<HTMLInputElement>('#png-classic')!;
  const options=root.querySelector<HTMLElement>('#png-options')!;
  let serial=0;
  let controller=new AbortController();
  let run:ReturnType<typeof makeLane>|undefined;
  const dispatch=(request:Request)=>(run??=makeLane())(request);

  function update(n:number){
    meter.value=n;
    label.textContent='已处理 '+n+' / '+meter.max+' 页';
  }
  function makeLane(){
    const signal=controller.signal;
    let local:ReturnType<typeof createSession>|undefined;
    const progress=(n:number)=>{if(!signal.aborted)update(n)};
    return taskLane<Request,number|Blob>(
      ()=>new Worker(new URL('./pdf-engine.ts',import.meta.url),{type:'module'}),
      async request=>{
        local??=(await import('./pdf-core')).createSession(signal);
        return local(request,progress);
      },signal,progress);
  }
  function begin(text:string,total:number){
    area.disabled=true;
    status.textContent='';
    bar.hidden=false;
    label.textContent=text;
    meter.max=total;
    meter.value=0;
    return controller.signal;
  }
  function finish(){
    bar.hidden=true;
    area.disabled=false;
  }
  bar.querySelector('button')!.onclick=()=>{
    controller.abort();
    controller=new AbortController();
    run=undefined;
    display();
    finish();
    status.textContent='已取消，可调整后重新生成。';
  };
  function validate(){
    options.hidden=mode.value!=='png';
    let total=0,error='';
    const inputs=list.querySelectorAll('input');
    docs.forEach(({range,count,file},i)=>{
      try{
        total+=pageCount(range,count);
        inputs[i]?.removeAttribute('aria-invalid');
      }catch(e){
        inputs[i]?.setAttribute('aria-invalid','true');
        error ||= file.name+' · '+(e as Error).message;
      }
    });
    submit.disabled=!total||!!error;
    summary.textContent=error||(total?docs.length+' 份文件 · '+total+' 页 · '+
      (mode.value==='pdf'?'1 个 PDF':total+(mode.value==='png'?' 张 PNG':' 个 PDF')):'');
  }
  mode.onchange=()=>{status.textContent='';validate()};

  let defaultRange='';
  function applyTask(){
    if(area.disabled)return;
    const params=new URLSearchParams(location.hash.slice(1));
    const range=params.get('pages')||'';
    defaultRange=/^[1-9]\d{0,4}(-[1-9]\d{0,4})?$/.test(range)?range:'';
    const mode=params.get('mode');
    if(mode&&['pdf','split','png'].includes(mode))root.querySelector<HTMLSelectElement>('#mode')!.value=mode;
    validate();
    if(defaultRange){
      for(const doc of docs)doc.range=defaultRange;
      display();
      status.textContent='将提取每份 PDF 的第 '+defaultRange+' 页，选择文件后可修改。';
    }
  }

  function display(){
    submit.disabled=!docs.length;
    list.replaceChildren();
    docs.forEach((entry,i)=>{
      const row=document.createElement('article');
      const title=document.createElement('strong');
      title.textContent=entry.file.name+' · '+entry.count+' 页';
      const input=document.createElement('input');
      input.placeholder='全部页';
      input.setAttribute('aria-label',entry.file.name+' 的页码');
      input.value=entry.range;
      input.oninput=()=>{entry.range=input.value;status.textContent='';validate()};
      row.append(title,input);
      ['上移','下移','移除'].forEach((name,j)=>{
        const button=document.createElement('button');
        button.textContent=name;
        const target=i+(j===0?-1:1);
        button.disabled=j!==2 && !docs[target];
        button.onclick=()=>{
          docs.splice(i,1);
          if(j!==2) docs.splice(target,0,entry);
          if(j===2){
            controller.abort();
            controller=new AbortController();
            run=undefined;
          }
          display();
          status.textContent='';
        };
        row.append(button);
      });
      list.append(row);
    });
    validate();
  }
  if(root===document){
    applyTask();
    window.addEventListener('hashchange',applyTask);
  }
  files.disabled=false;
  files.onchange=()=>read(Array.from(files.files||[]));
  async function read(selected:File[]){
    if(!selected.length||area.disabled)return;
    files.value='';
    const signal=begin('正在读取文件…',selected.length);
    const errors:string[]=[];
    try{
      for(const [i,file] of selected.entries()){
        const source={file,id:++serial};
        label.textContent='正在读取 '+(i+1)+' / '+selected.length+' 份文件';
        try{
          const count=await dispatch({action:'inspect',source}) as number;
          if(signal.aborted)return;
          docs.push({...source,count,range:defaultRange});
        }catch{
          if(signal.aborted)return;
          errors.push(file.name+' 无法读取，可能已加密、损坏或没有页面。');
        }
        meter.value=i+1;
      }
      display();
      status.textContent=errors.join(' ');
    }finally{if(!signal.aborted)finish()}
  }

  async function pngPages(job:Job,parts:Blob[],signal:AbortSignal,
    pdfjs:typeof import('pdfjs-dist'), renderer:import('pdfjs-dist').PDFWorker,disableWorkerRendering:boolean){
    signal.throwIfAborted();
    const file=job.file.type.startsWith('image/')?await dispatch({action:'image',source:job}) as Blob:job.file;
    const data=await file.arrayBuffer();
    signal.throwIfAborted();
    const task=pdfjs.getDocument({data,useSystemFonts:true,worker:renderer,disableWorkerRendering});
    const canvas=document.createElement('canvas');
    const cancel=()=>{void task.destroy().catch(()=>{})};
    signal.addEventListener('abort',cancel,{once:true});
    try{
      const pdf=await task.promise;
      // toBlob snapshots the canvas synchronously. Overlap one encode with the next render.
      let encoding:Promise<Blob|null>|undefined;
      async function flush(){
        if(!encoding)return;
        const blob=await encoding;
        signal.throwIfAborted();
        if(!blob)throw Error('图片转换失败，请减少导出页数。');
        parts.push(blob);
        update(parts.length);
        encoding=undefined;
      }
      for(const index of job.pages){
        signal.throwIfAborted();
        const page=await pdf.getPage(index+1);
        try{
          const size=page.getViewport({scale:1});
          const viewport=page.getViewport({scale:Math.min(2,4096/Math.max(size.width,size.height))});
          canvas.width=Math.ceil(viewport.width);
          canvas.height=Math.ceil(viewport.height);
          const render=page.render({canvas,viewport});
          label.textContent=(render.isWorkerRendering?'后台渲染':'正在渲染')+'第 '+(parts.length+(encoding?2:1))+' / '+meter.max+' 页';
          await render.promise;
          await flush();
          signal.throwIfAborted();
          encoding=new Promise<Blob|null>(resolve=>canvas.toBlob(resolve));
          if(canvas.width*canvas.height>8_000_000)await flush();
        }finally{page.cleanup()}
      }
      await flush();
    }finally{
      signal.removeEventListener('abort',cancel);
      canvas.width=canvas.height=0;
      if(!signal.aborted)await task.destroy();
    }
  }

  submit.onclick=async()=>{
    if(area.disabled||submit.disabled)return;
    const jobs=docs.map(({id,file,range,count})=>({id,file,pages:pageRange(range,count)}));
    const total=jobs.reduce((sum,j)=>sum+j.pages.length,0);
    const format=mode.value;
    let usedClassic=false;
    const signal=begin('正在处理 '+total+' 页…',total);
    try{
      let data:Blob;
      if(format==='png'){
        const parts:Blob[]=[];
        const pdfjs=await import('pdfjs-dist');
        signal.throwIfAborted();
        pdfjs.GlobalWorkerOptions.workerSrc=worker;
        pdfjs.GlobalWorkerOptions.rendererSrc=rendererSrc;
        const renderer=new pdfjs.PDFWorker();
        let port:Worker|undefined;
        try{
          if(!classic.checked&&jobs.length>1&&typeof OffscreenCanvas!=='undefined'){
            try{
              port=new Worker(rendererSrc,{type:'module'});
              pdfjs.GlobalWorkerOptions.rendererPorts=[port];
            }catch{ /* PDF.js can also initialize its own renderer. */ }
          }
          for(const job of jobs){
            const start=parts.length;
            try{
              await pngPages(job,parts,signal,pdfjs,renderer,classic.checked);
            }catch(error){
              if(signal.aborted||classic.checked)throw error;
              // A worker failure midway must not duplicate already rendered pages.
              usedClassic=true;
              parts.length=start;
              update(start);
              await pngPages(job,parts,signal,pdfjs,renderer,true);
            }
          }
        }finally{
          if(port){
            pdfjs.GlobalWorkerOptions.rendererPorts=pdfjs.GlobalWorkerOptions.rendererPorts.filter(p=>p!==port);
            port.terminate();
          }
          renderer.destroy();
        }
        signal.throwIfAborted();
        label.textContent='正在打包图片…';
        data=await dispatch({action:'pack',parts}) as Blob;
      }else{
        data=await dispatch({action:'export',jobs,split:format==='split'}) as Blob;
      }
      if(signal.aborted)return;
      const link=document.createElement('a');
      link.href=URL.createObjectURL(data);
      link.download=format==='pdf'?'整理文档.pdf':format==='png'?'页面图片.zip':'拆分文档.zip';
      link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),60000);
      status.textContent='已生成 '+total+' 页，已请求下载。'+(usedClassic?'部分文档已回退到原版渲染。':'');
    }catch(e){if(!signal.aborted)status.textContent='未能导出 · '+(e as Error).message}
    finally{if(!signal.aborted)finish()}
  };
  if(initial.length)void read(initial);
  return ()=>{
    controller.abort();
    window.removeEventListener('hashchange',applyTask);
  };
}
