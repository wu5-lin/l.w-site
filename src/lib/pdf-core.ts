import {PDFDocument} from 'pdf-lib';
import {zipSync,Zip,ZipPassThrough} from 'fflate';

export type Source={id:number,file:File};
export type Job=Source & {pages:number[]};
export type Request=
  | {action:'inspect'|'image',source:Source}
  | {action:'export',jobs:Job[],split:boolean}
  | {action:'png',page:number,blob:Blob}
  | {action:'finish',pages:number}
  | {action:'discard'};

async function imagePage(file:File){
  const bitmap=await createImageBitmap(file);
  const canvas=typeof document==='undefined'?new OffscreenCanvas(1,1):document.createElement('canvas');
  try{
    const scale=Math.min(1,4096/Math.max(bitmap.width,bitmap.height));
    canvas.width=Math.max(1,Math.round(bitmap.width*scale));
    canvas.height=Math.max(1,Math.round(bitmap.height*scale));
    const ctx=canvas.getContext('2d')!;
    ctx.fillStyle='#fff';
    ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
    const blob='convertToBlob' in canvas?
      await canvas.convertToBlob({type:'image/jpeg',quality:0.92}):
      await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/jpeg',0.92));
    if(!blob||blob.type!=='image/jpeg')throw Error('无法转换图片');
    const doc=await PDFDocument.create();
    const image=await doc.embedJpg(await blob.arrayBuffer());
    doc.addPage([image.width,image.height]).drawImage(image,{x:0,y:0,width:image.width,height:image.height});
    return doc;
  }finally{bitmap.close();canvas.width=canvas.height=0}
}

function blob(bytes:Uint8Array,type='application/pdf'){
  return new Blob([bytes as Uint8Array<ArrayBuffer>],{type});
}

// ZIP_STORED avoids recompressing PNGs. Consume each page before the next one
// arrives instead of allocating both a full set of byte arrays and a final ZIP.
function pngArchive(){
  const chunks:Blob[]=[];
  let count=0,complete=false;
  const zip=new Zip((error,data,final)=>{
    if(error)throw error;
    chunks.push(new Blob([data as Uint8Array<ArrayBuffer>]));
    complete=final;
  });
  return {
    async append(page:number,blob:Blob){
      if(page!==count+1)throw Error('导出顺序异常，请重新生成。');
      const file=new ZipPassThrough(String(page).padStart(4,'0')+'.png');
      zip.add(file);
      file.push(new Uint8Array(await blob.arrayBuffer()),true);
      return ++count;
    },
    finish(pages:number){
      if(count!==pages)throw Error('导出页数不完整，请重新生成。');
      zip.end();
      if(!complete)throw Error('图片打包失败。');
      return new Blob(chunks,{type:'application/zip'});
    },
  };
}

// One session per open workspace. Files travel by structured clone, parsed documents stay here.
export function createSession(signal?:AbortSignal){
  let archive:ReturnType<typeof pngArchive>|undefined;
  const docs=new Map<number,PDFDocument>();
  async function load({id,file}:Source){
    const cached=docs.get(id);
    if(cached)return cached;
    const doc=file.type.startsWith('image/')?await imagePage(file):await PDFDocument.load(await file.arrayBuffer());
    if(!doc.getPageCount())throw Error('文档没有页面');
    docs.set(id,doc);
    return doc;
  }
  return async(request:Request,progress:(n:number)=>void):Promise<number|Blob>=>{
    switch(request.action){
      case 'inspect': return (await load(request.source)).getPageCount();
      case 'image': return blob(await (await load(request.source)).save());
      case 'png':
        if(request.page===1)archive=pngArchive();
        if(!archive)throw Error('打包任务已中断，请重试。');
        return archive.append(request.page,request.blob);
      case 'discard': archive=undefined;return 0;
      case 'finish':
        if(!archive)throw Error('打包任务已中断，请重试。');
        try{return archive.finish(request.pages)}
        finally{archive=undefined}
      case 'export': {
        const result=await PDFDocument.create();
        const parts:Record<string,Uint8Array>={};
        let n=0;
        for(const job of request.jobs){
          signal?.throwIfAborted();
          const doc=await load(job);
          if(request.split){
            for(const index of job.pages){
              signal?.throwIfAborted();
              const out=await PDFDocument.create();
              out.addPage((await out.copyPages(doc,[index]))[0]);
              parts[String(++n).padStart(4,'0')+'.pdf']=await out.save();
              progress(n);
            }
          }else{
            for(const page of await result.copyPages(doc,job.pages))result.addPage(page);
            progress(n+=job.pages.length);
          }
        }
        return request.split?blob(zipSync(parts,{level:0}),'application/zip'):blob(await result.save());
      }
    }
  };
}
