import {pageBoard} from './page-board';
import {pngPool,PngWorkerError} from './png-pool';
import {taskLane} from './task-lane';
import type {Request,Job,Source,createSession} from './pdf-core';
import { pageRange, pageCount } from './page-range';
import worker from 'pdfjs-dist/build/pdf.worker.min.mjs?worker&url';

export function mount(root:Document | HTMLElement, initial:File[]=[],send?:(files:File[])=>void,standalone=root===document){
  const board=pageBoard();
  const disk=root.querySelector<HTMLButtonElement>('#stream-save')!;
  const transfer=root.querySelector<HTMLButtonElement>('#to-images')!;
  const picker=(window as Window & {showSaveFilePicker?:(options:{suggestedName:string,types:unknown[]})=>Promise<FileSystemFileHandle>}).showSaveFilePicker;
  const files=root.querySelector<HTMLInputElement>('#files')!;
  const area=root.querySelector<HTMLFieldSetElement>('.pdf fieldset')!;
  const list=root.querySelector('#docs')!;
  const submit=root.querySelector<HTMLButtonElement>('#export')!;
  const status=root.querySelector('#result')!;
  const docs:(Source & {count:number,range:string,deep:boolean})[]=[];
  const bar=root.querySelector<HTMLElement>('.pdf-task')!;
  const meter=bar.querySelector('progress')!;
  const label=bar.querySelector('span')!;
  const summary=root.querySelector('#page-summary')!;
  const mode=root.querySelector<HTMLSelectElement>('#mode')!;
  // Keep one completed export in this workspace only. PDF rasterization may depend
  // on page order, loaded fonts and display scale. Never mix pages between renders.
  let previous:{key:string,data:Blob}|undefined;
  const prepare=()=>import('pdfjs-dist');
  let warm:import('pdfjs-dist').PDFWorker|undefined;
  function releaseWarm(){
    warm?.destroy();
    warm=undefined;
  }
  function warmup(){
    if(mode.value!=='png'||!docs.length){releaseWarm();return}
    if(warm)return;
    const signal=controller.signal;
    void prepare().then(pdfjs=>{
      if(signal.aborted||area.disabled||mode.value!=='png'||!docs.length||warm)return;
      pdfjs.GlobalWorkerOptions.workerSrc=worker;
      const instance=new pdfjs.PDFWorker();
      warm=instance;
      instance.promise.catch(()=>{if(warm===instance)releaseWarm()});
    }).catch(()=>{ /* Normal export retries on demand. */ });
  }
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
    board.close();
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
    releaseWarm();
    controller=new AbortController();
    run=undefined;
    display();
    finish();
    status.textContent='已取消，可调整后重新生成。';
  };
  function validate(){
    options.hidden=mode.value!=='png';
    warmup();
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
    const extracting=mode.value==='extract';
    root.querySelector<HTMLElement>('#extract-options')!.hidden=!extracting;
    if(extracting&&docs.some(d=>d.file.type.startsWith('image/')))error='提取原图只接受 PDF，请移除图片或改为合并。';
    submit.disabled=!total||!!error;
    disk.hidden=!picker;
    disk.textContent=mode.value==='pdf'?'直接存到磁盘 · 分块写入 PDF':'直接存到磁盘 · 逐页写入 ZIP';
    disk.disabled=submit.disabled;
    transfer.hidden=extracting||!send||!docs.length;
    transfer.disabled=submit.disabled;
    root.querySelector<HTMLElement>('#image-note')!.hidden=!docs.some(d=>d.file.type.startsWith('image/'));
    summary.textContent=error||(total?docs.length+' 份文件 · '+total+' 页 · '+
      (extracting?'提取原图':mode.value==='pdf'?'1 个 PDF':total+(mode.value==='png'?' 张 PNG':' 个 PDF')):'');
  }
  mode.onchange=()=>{status.textContent='';validate()};

  let defaultRange='';
  function applyTask(){
    if(area.disabled)return;
    const params=new URLSearchParams(location.hash.slice(1));
    const range=params.get('pages')||'';
    defaultRange=/^[1-9]\d{0,4}(-[1-9]\d{0,4})?(,[1-9]\d{0,4}(-[1-9]\d{0,4})?){0,19}$/.test(range)?range:'';
    const mode=params.get('mode');
    if(mode&&['pdf','split','png','extract'].includes(mode))root.querySelector<HTMLSelectElement>('#mode')!.value=mode;
    validate();
    if(defaultRange){
      for(const doc of docs)doc.range=defaultRange;
      display();
      status.textContent='将提取每份 PDF 的第 '+defaultRange+' 页，选择文件后可修改。';
    }
  }

  const thumbnails:string[]=[];
  function clearThumbnails(){
    for(const url of thumbnails.splice(0))URL.revokeObjectURL(url);
  }
  function display(){
    clearThumbnails();
    submit.disabled=!docs.length;
    board.close();
    list.replaceChildren();
    docs.forEach((entry,i)=>{
      const row=document.createElement('article');
      const title=document.createElement('strong');
      title.textContent=entry.file.name+' · '+entry.count+' 页';
      if(entry.deep){
        const badge=document.createElement('span');
        badge.className='png-depth';
        badge.textContent='16 位 PNG';
        title.append(badge);
      }
      if(entry.file.type.startsWith('image/')){
        const preview=new Image();
        preview.loading='lazy';
        preview.decoding='async';
        preview.alt='';
        preview.src=URL.createObjectURL(entry.file);
        thumbnails.push(preview.src);
        title.prepend(preview);
      }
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
            previous=undefined;
            controller.abort();
            controller=new AbortController();
            run=undefined;
          }
          display();
          status.textContent='';
        };
        row.append(button);
      });
      board.attach(row,entry,input,()=>{status.textContent='';validate()});
      list.append(row);
    });
    validate();
  }
  if(standalone){
    applyTask();
    window.addEventListener('hashchange',applyTask);
  }
  files.disabled=false;
  files.onchange=()=>read(Array.from(files.files||[]));
  async function read(selected:File[]){
    if(!selected.length||area.disabled)return;
    previous=undefined;
    files.value='';
    const signal=begin('正在读取文件…',selected.length);
    const errors:string[]=[];
    try{
      for(const [i,file] of selected.entries()){
        const source={file,id:++serial};
        label.textContent='正在读取 '+(i+1)+' / '+selected.length+' 份文件';
        try{
          const [count,depth]=await Promise.all([
            dispatch({action:'inspect',source}) as Promise<number>,
            file.type==='image/png'?file.slice(24,25).arrayBuffer().then(b=>new Uint8Array(b)[0]).catch(()=>0):0
          ]);
          if(signal.aborted)return;
          docs.push({...source,count,range:defaultRange,deep:depth===16});
        }catch(error){
          if(signal.aborted)return;
          errors.push(file.name+(file.type.startsWith('image/')?' · '+(error as Error).message:' 无法读取，可能已加密、损坏或没有页面。'));
        }
        meter.value=i+1;
      }
      display();
      status.textContent=errors.join(' ');
    }finally{if(!signal.aborted){finish();warmup()}}
  }

  async function pngPages(job:Job,offset:number,signal:AbortSignal,
    pdfjs:typeof import('pdfjs-dist'), renderer:import('pdfjs-dist').PDFWorker,pool:ReturnType<typeof pngPool>,write:(page:number,blob:Blob)=>Promise<void>){
    signal.throwIfAborted();
    const file=job.file.type.startsWith('image/')?await dispatch({action:'image',source:job}) as Blob:job.file;
    const data=await file.arrayBuffer();
    signal.throwIfAborted();
    const task=pdfjs.getDocument({data,useSystemFonts:true,worker:renderer,disableWorkerRendering:true});
    const canvas=document.createElement('canvas');
    let writing:Promise<void>=Promise.resolve();
    const cancel=()=>{void task.destroy().catch(()=>{})};
    signal.addEventListener('abort',cancel,{once:true});
    try{
      const pdf=await task.promise;
      // Snapshot in draw order. Bound pending PNGs and drain the oldest first,
      // keeping a single ZIP write in flight even if the browser encodes out of order.
      const pending:Promise<Blob|null|Error>[]=[];
      async function flush(){
        const blob=await pending.shift();
        signal.throwIfAborted();
        if(blob instanceof Error)throw blob;
        if(!blob)throw Error('图片转换失败，请减少导出页数。');
        await writing;
        signal.throwIfAborted();
        const page=++offset;
        writing=write(page,blob).then(()=>{
          if(!signal.aborted)update(page);
        });
        // Observe a failed write even if a subsequent render fails before the next flush.
        void writing.catch(()=>{});
      }
      // Preload only the next page descriptor. Draw in order on the same canvas:
      // concurrent rasterization can change the output of documents sharing fonts.
      let next=pdf.getPage(job.pages[0]+1);
      for(let i=0;i<job.pages.length;i++){
        signal.throwIfAborted();
        const page=await next;
        if(i+1<job.pages.length){
          next=pdf.getPage(job.pages[i+1]+1);
          void next.catch(()=>{}); // Still awaited on the next iteration unless cancelled.
        }
        try{
          const size=page.getViewport({scale:1});
          const viewport=page.getViewport({scale:Math.min(2,4096/Math.max(size.width,size.height))});
          canvas.width=Math.ceil(viewport.width);
          canvas.height=Math.ceil(viewport.height);
          const render=page.render({canvas,viewport});
          label.textContent='正在渲染第 '+(offset+pending.length+1)+' / '+meter.max+' 页';
          await render.promise;
          signal.throwIfAborted();
          pending.push(pool.encode(canvas).catch(error=>error));
          const keep=canvas.width*canvas.height>4_000_000?0:2;
          while(pending.length>keep)await flush();
        }finally{page.cleanup()}
      }
      while(pending.length)await flush();
    }finally{
      signal.removeEventListener('abort',cancel);
      canvas.width=canvas.height=0;
      if(!signal.aborted)await Promise.all([task.destroy(),writing]);
    }
  }

  submit.onclick=()=>generate('download');
  disk.onclick=()=>generate('disk');
  transfer.onclick=()=>generate('images');
  async function generate(destination:'download'|'disk'|'images'){
    if(area.disabled||submit.disabled)return;
    const jobs=docs.map(({id,file,range,count})=>({id,file,pages:pageRange(range,count)}));
    const total=jobs.reduce((sum,j)=>sum+j.pages.length,0);
    const images=destination==='images';
    const stream=destination==='disk';
    const format=images?'png':mode.value;
    const name=format==='extract'?'PDF原图.zip':format==='pdf'?'整理文档.pdf':format==='png'?'页面图片.zip':'拆分文档.zip';
    const outputs:File[]=[];
    let writer:FileSystemWritableFileStream|undefined;
    let bytes=0;
    const signal=begin('正在处理 '+total+' 页…',total);
    const abort=()=>{void writer?.abort().catch(()=>{})};
    signal.addEventListener('abort',abort,{once:true});
    async function append(part:Blob|number){
      signal.throwIfAborted();
      if(!writer)return;
      if(!(part instanceof Blob))throw Error('写入数据不完整');
      await writer.write(part);
      signal.throwIfAborted();
      if(format==='pdf'){
        bytes+=part.size;
        label.textContent='已写入 '+bytes.toLocaleString()+' 字节 · '+meter.value+' / '+total+' 页';
      }
    }
    async function write(page:number,blob:Blob){
      signal.throwIfAborted();
      if(images){
        bytes+=blob.size;
        if(bytes>128*1024*1024)throw Error('转入图片超过 128 MB，请分批选择页码。');
        outputs.push(new File([blob],String(page).padStart(4,'0')+'.png',{type:'image/png'}));
      }else await append(await dispatch({action:'png',page,blob,stream}));
    }
    const cancelButton=bar.querySelector('button')!;
    let extracted=0;
    let reused=false;
    try{
      if(stream){
        label.textContent='请选择保存位置…';
        const type=format==='pdf'?{description:'PDF',accept:{'application/pdf':['.pdf']}}:
          {description:'ZIP',accept:{'application/zip':['.zip']}};
        const handle=await picker!.call(window,{suggestedName:name,types:[type]});
        signal.throwIfAborted();
        writer=await handle.createWritable();
        signal.throwIfAborted();
      }
      let data:Blob|undefined;
      if(format==='png'){
        const key=JSON.stringify([window.devicePixelRatio,jobs.map(j=>[j.id,j.pages])]);
        if(!images&&previous?.key===key){
          data=previous.data;
          reused=true;
        }else{
          previous=undefined;
          const pdfjs=await prepare();
          signal.throwIfAborted();
          pdfjs.GlobalWorkerOptions.workerSrc=worker;
          const renderer=warm??new pdfjs.PDFWorker();
          warm=undefined;
          const pool=pngPool(signal);
          async function draw(){
            let offset=0;
            for(const job of jobs){
              await pngPages(job,offset,signal,pdfjs,renderer,pool,write);
              offset+=job.pages.length;
            }
          }
          try{
            await draw();
          }catch(error){
            if(signal.aborted||!(error instanceof PngWorkerError))throw error;
            // Transferred snapshots are gone. Restart with toBlob and a clean ZIP.
            pool.dispose();
            await dispatch({action:'discard'});
            signal.throwIfAborted();
            outputs.length=bytes=0;
            if(writer){await writer.truncate(0);await writer.seek(0)}
            signal.throwIfAborted();
            update(0);
            await draw();
          }finally{
            pool.dispose();
            renderer.destroy();
          }
          signal.throwIfAborted();
          if(images){
            send!(outputs);
            status.textContent='已生成 '+total+' 张 PNG。';
            return;
          }
          label.textContent='正在打包图片…';
          data=await dispatch({action:'finish',pages:total}) as Blob;
          if(!stream&&!signal.aborted&&data.size<=64*1024*1024)previous={key,data};
        }
      }else if(format==='extract'){
        const chunks:Blob[]=[];
        let part=await dispatch({action:'extract',jobs,stream:true});
        while(part instanceof Blob){
          signal.throwIfAborted();
          if(writer)await append(part);
          else chunks.push(part);
          part=await dispatch({action:'next'});
        }
        extracted=part;
        if(!writer)data=new Blob(chunks,{type:'application/zip'});
      }else if(format==='split'){
        let page=0;
        for(const {id,file,pages} of jobs){
          for(const index of pages){
            signal.throwIfAborted();
            await append(await dispatch({action:'split',source:{id,file},index,page:++page,stream}));
            signal.throwIfAborted();
            update(page);
          }
        }
        data=await dispatch({action:'finish',pages:total}) as Blob;
      }else if(writer){
        let part=await dispatch({action:'merge',jobs});
        while(part instanceof Blob){
          await append(part);
          part=await dispatch({action:'next'});
        }
        if(part!==0)throw Error('PDF 写入不完整。');
      }else{
        data=await dispatch({action:'export',jobs}) as Blob;
      }
      signal.throwIfAborted();
      const receipt=extracted?'已提取 '+Math.abs(extracted)+' 张原图。'+
        (extracted<0?'部分对象无法无损还原，详见 ZIP 内的 skipped.txt。':''):'';
      if(writer){
        if(data)await append(data);
        cancelButton.disabled=true;
        label.textContent='正在完成磁盘写入…';
        await writer.close();
        writer=undefined;
        status.textContent=receipt||'已保存 '+(format==='pdf'?'PDF':'ZIP')+'，共 '+total+' 页。';
        return;
      }
      if(!data)throw Error('没有导出数据');
      const link=document.createElement('a');
      link.href=URL.createObjectURL(data);
      link.download=name;
      link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),60000);
      status.textContent=receipt||(reused?'已复用上次导出，共 ':'已生成 ')+total+' 页，已请求下载。';
    }catch(e){
      if(writer)await writer.abort().catch(()=>{});
      if(!signal.aborted&&(stream||format!=='pdf')&&!images)await dispatch({action:'discard'}).catch(()=>{});
      if(!signal.aborted)status.textContent=(e as Error).name==='AbortError'?'已取消保存。':'未能导出 · '+(e as Error).message;
    }
    finally{
      signal.removeEventListener('abort',abort);
      if(!signal.aborted){cancelButton.disabled=false;finish()}
    }
  }
  const incoming=initial.length?initial:Array.from(files.files||[]);
  if(incoming.length)void read(incoming);
  return ()=>{
    board.close();
    clearThumbnails();
    controller.abort();
    previous=undefined;
    releaseWarm();
    window.removeEventListener('hashchange',applyTask);
  };
}
