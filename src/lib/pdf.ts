import { PDFDocument } from 'pdf-lib';
import { pageRange } from './page-range';
import worker from 'pdfjs-dist/build/pdf.worker.min.mjs?worker&url';

// Redraw through a canvas: applies EXIF rotation and handles WebP, which pdf-lib cannot embed.
async function imagePage(file:File){
  const bitmap=await createImageBitmap(file);
  const scale=Math.min(1,4096/Math.max(bitmap.width,bitmap.height));
  const canvas=document.createElement('canvas');
  canvas.width=Math.max(1,Math.round(bitmap.width*scale));
  canvas.height=Math.max(1,Math.round(bitmap.height*scale));
  const c=canvas.getContext('2d')!;
  c.fillStyle='#fff';
  c.fillRect(0,0,canvas.width,canvas.height);
  c.drawImage(bitmap,0,0,canvas.width,canvas.height);
  bitmap.close();
  const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/jpeg',0.92));
  if(!blob) throw Error();
  const doc=await PDFDocument.create();
  const image=await doc.embedJpg(await blob.arrayBuffer());
  doc.addPage([image.width,image.height]).drawImage(image,{x:0,y:0,width:image.width,height:image.height});
  return doc;
}

export function mount(root:Document | HTMLElement, initial:File[]=[]){
  const files=root.querySelector<HTMLInputElement>('#files')!;
  const area=root.querySelector<HTMLFieldSetElement>('.pdf fieldset')!;
  const list=root.querySelector('#docs')!;
  const submit=root.querySelector<HTMLButtonElement>('#export')!;
  const status=root.querySelector('#result')!;
  const docs:{file:File,doc:PDFDocument,range:string}[]=[];

  let defaultRange='';
  function applyTask(){
    const params=new URLSearchParams(location.hash.slice(1));
    const range=params.get('pages')||'';
    defaultRange=/^[1-9]\d{0,4}(-[1-9]\d{0,4})?$/.test(range)?range:'';
    const mode=params.get('mode');
    if(mode&&['pdf','split','png'].includes(mode))root.querySelector<HTMLSelectElement>('#mode')!.value=mode;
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
      title.textContent=entry.file.name+' · '+entry.doc.getPageCount()+' 页';
      const input=document.createElement('input');
      input.placeholder='全部页';
      input.setAttribute('aria-label',entry.file.name+' 的页码');
      input.value=entry.range;
      input.oninput=()=>entry.range=input.value;
      row.append(title,input);
      ['上移','下移','移除'].forEach((name,j)=>{
        const button=document.createElement('button');
        button.textContent=name;
        const target=i+(j===0?-1:1);
        button.disabled=j!==2 && !docs[target];
        button.onclick=()=>{
          docs.splice(i,1);
          if(j!==2) docs.splice(target,0,entry);
          display();
          status.textContent='';
        };
        row.append(button);
      });
      list.append(row);
    });
  }
  if(root===document){
    applyTask();
    window.addEventListener('hashchange',applyTask);
  }
  files.disabled=false;
  files.onchange=()=>read(Array.from(files.files||[]));
  async function read(selected:File[]){
    area.disabled=true;
    status.textContent='正在读取…';
    const errors=[];
    for(const file of selected){
      try{
        const doc=file.type.startsWith('image/')?await imagePage(file):await PDFDocument.load(await file.arrayBuffer());
        if(!doc.getPageCount()) throw Error();
        docs.push({file,doc,range:defaultRange});
      }catch{errors.push(file.name+' 无法读取，可能已加密、损坏或没有页面。')}
    }
    files.value='';
    display();
    status.textContent=errors.join(' ');
    area.disabled=false;
  }

  async function pngPages(doc:PDFDocument,file:File,pages:number[],append:(data:Uint8Array)=>void){
    const pdfjs=await import('pdfjs-dist');
    pdfjs.GlobalWorkerOptions.workerSrc=worker;
    const task=pdfjs.getDocument({data:file.type.startsWith('image/')?await doc.save():await file.arrayBuffer(),useSystemFonts:true});
    try{
      const pdf=await task.promise;
      const canvas=document.createElement('canvas');
      for(const index of pages){
        const page=await pdf.getPage(index+1);
        const size=page.getViewport({scale:1});
        const viewport=page.getViewport({scale:Math.min(2,4096/Math.max(size.width,size.height))});
        canvas.width=Math.ceil(viewport.width);
        canvas.height=Math.ceil(viewport.height);
        await page.render({canvas,viewport}).promise;
        const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve));
        if(!blob) throw Error('图片转换失败，请减少导出页数。');
        append(new Uint8Array(await blob.arrayBuffer()));
        page.cleanup();
      }
    }finally{await task.destroy()}
  }

  submit.onclick=async()=>{
    area.disabled=true;
    const mode=root.querySelector<HTMLSelectElement>('#mode')!.value;
    try {
      const jobs=docs.map(({doc,file,range})=>{
        try{return {doc,file,pages:pageRange(range,doc.getPageCount())}}
        catch(e){throw Error(file.name+' · '+(e as Error).message)}
      });
      const total=jobs.reduce((sum,j)=>sum+j.pages.length,0);
      status.textContent='正在处理 '+total+' 页…';
      const result=await PDFDocument.create();
      const parts:Record<string,Uint8Array>={};
      let n=0;
      function append(data:Uint8Array){
        parts[String(++n).padStart(4,'0')+(mode==='png'?'.png':'.pdf')]=data;
        status.textContent='已处理 '+n+' / '+total+' 页';
      }
      for(const {doc,file,pages} of jobs){
        if(mode==='png') await pngPages(doc,file,pages,append);
        else if(mode==='split'){
          for(const index of pages){
            const out=await PDFDocument.create();
            out.addPage((await out.copyPages(doc,[index]))[0]);
            append(await out.save());
          }
        }else{
          for(const page of await result.copyPages(doc,pages)) result.addPage(page);
        }
      }
      const data=mode==='pdf'?await result.save():(await import('fflate')).zipSync(parts,{level:0});
      const link=document.createElement('a');
      link.href=URL.createObjectURL(new Blob([new Uint8Array(data)],{type:mode==='pdf'?'application/pdf':'application/zip'}));
      link.download=mode==='pdf'?'整理文档.pdf':mode==='png'?'页面图片.zip':'拆分文档.zip';
      link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),60000);
      status.textContent='已生成 '+total+' 页，已请求下载。';
    }catch(e){status.textContent='未能导出 · '+(e as Error).message}
    finally{area.disabled=false}
  };
  if(initial.length) void read(initial);
}
