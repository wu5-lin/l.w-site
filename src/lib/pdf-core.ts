import {extractImages} from './pdf-images.ts';
import {mergePdf} from './pdf-stream.ts';
import {addPng16} from './png16.ts';
import {PDFDocument} from 'pdf-lib';
import {Zip,ZipPassThrough} from 'fflate';

export type Source={id:number,file:File};
export type Job=Source & {pages:number[]};
export type Request=
  | {action:'inspect'|'image',source:Source}
  | {action:'export'|'merge',jobs:Job[]}
  | {action:'extract',jobs:Job[],stream?:boolean}
  | {action:'next'}
  | {action:'png',page:number,blob:Blob,stream?:boolean}
  | {action:'split',source:Source,index:number,page:number,stream?:boolean}
  | {action:'finish',pages:number}
  | {action:'discard'};

// JPEG pixels are stored as-is. Respect camera orientation when the PDF
// viewer would otherwise ignore EXIF. Only inspect bounded APP1 segments.
function oriented(bytes:Uint8Array){
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.length);
  for(let i=2;i+4<=bytes.length&&bytes[i]===255;){
    const type=bytes[i+1];
    if(type===218||type===217)break;
    const next=i+2+view.getUint16(i+2);
    if(next<=i+3||next>bytes.length)break;
    const base=i+10;
    if(type===225&&base+8<=next&&view.getUint32(i+4)===0x45786966){
      const le=bytes[base]===73;
      const dir=base+view.getUint32(base+4,le);
      if(dir+2>next)break;
      const count=view.getUint16(dir,le);
      for(let j=dir+2;j+12<=next&&j<dir+2+12*count;j+=12){
        if(view.getUint16(j,le)===274)return view.getUint16(j+8,le)>1;
      }
    }
    i=next;
  }
  return false;
}

async function rasterPng(file:File){
  const bitmap=await createImageBitmap(file);
  const canvas=typeof document==='undefined'?new OffscreenCanvas(1,1):document.createElement('canvas');
  try{
    canvas.width=bitmap.width;
    canvas.height=bitmap.height;
    canvas.getContext('2d')!.drawImage(bitmap,0,0);
    const png='convertToBlob' in canvas?await canvas.convertToBlob({type:'image/png'}):
      await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/png'));
    if(!png)throw Error('无法按原尺寸转换图片');
    return await png.arrayBuffer();
  }finally{bitmap.close();canvas.width=canvas.height=0}
}

async function imagePage(file:File){
  const doc=await PDFDocument.create();
  const bytes=file.type==='image/webp'?undefined:new Uint8Array(await file.arrayBuffer());
  if(file.type==='image/png'&&bytes?.[24]===16)return addPng16(doc,bytes);
  const image=bytes&&file.type==='image/png'?await doc.embedPng(bytes):
    bytes&&file.type==='image/jpeg'&&!oriented(bytes)?await doc.embedJpg(bytes):
    await doc.embedPng(await rasterPng(file));
  const {width,height}=image;
  const scale=Math.min(1,14400/Math.max(width,height));
  const size={width:width*scale,height:height*scale};
  doc.addPage([size.width,size.height]).drawImage(image,{x:0,y:0,...size});
  return doc;
}

function blob(bytes:Uint8Array,type='application/pdf'){
  return new Blob([bytes as Uint8Array<ArrayBuffer>],{type});
}

// ZIP_STORED avoids recompressing PNGs. Consume each page before the next one
// arrives instead of allocating both a full set of byte arrays and a final ZIP.
function pageArchive(stream=false){
  const chunks:Blob[]=[];
  let count=0,complete=false;
  const zip=new Zip((error,data,final)=>{
    if(error)throw error;
    chunks.push(new Blob([data as Uint8Array<ArrayBuffer>]));
    complete=final;
  });
  return {
    append(page:number,bytes:Uint8Array,ext:'png'|'pdf'){
      if(page!==count+1)throw Error('导出顺序异常，请重新生成。');
      const file=new ZipPassThrough(String(page).padStart(4,'0')+'.'+ext);
      zip.add(file);
      file.push(bytes,true);
      count++;
      return stream?new Blob(chunks.splice(0)):count;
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
  let archive:ReturnType<typeof pageArchive>|undefined;
  let merge:ReturnType<typeof mergePdf>|ReturnType<typeof extractImages>|undefined;
  const docs=new Map<number,PDFDocument>();
  const sizes=new Map<number,number>();
  let used=0;
  function forget(id:number){
    used-=sizes.get(id)??0;
    sizes.delete(id);
    docs.delete(id);
  }
  async function load({id,file}:Source){
    const cached=docs.get(id);
    if(cached)return cached;
    const doc=file.type.startsWith('image/')?await imagePage(file):await PDFDocument.load(await file.arrayBuffer());
    if(!doc.getPageCount())throw Error('文档没有页面');
    const page=doc.getPage(0);
    const cost=file.type.startsWith('image/')?Math.max(file.size,page.getWidth()*page.getHeight()*8):file.size;
    while(docs.size&&(used+cost>48*1024*1024||docs.size>=12))forget(docs.keys().next().value!);
    used+=cost;
    sizes.set(id,cost);
    docs.set(id,doc);
    return doc;
  }
  return async(request:Request,progress:(n:number)=>void):Promise<number|Blob>=>{
    switch(request.action){
      case 'inspect': return (await load(request.source)).getPageCount();
      case 'image': return blob(await (await load(request.source)).save());
      case 'split':
      case 'png': {
        if(request.page===1)archive=pageArchive(request.stream);
        if(!archive)throw Error('打包任务已中断，请重试。');
        if(request.action==='png')return archive.append(request.page,new Uint8Array(await request.blob.arrayBuffer()),'png');
        const doc=await load(request.source);
        const part=await PDFDocument.create();
        part.addPage((await part.copyPages(doc,[request.index]))[0]);
        return archive.append(request.page,await part.save(),'pdf');
      }
      case 'discard': archive=undefined;merge=undefined;return 0;
      case 'extract':
        merge=extractImages(request.jobs,load,progress,signal);
        if(!request.stream){
          const parts:Blob[]=[];
          try{for await(const part of merge)parts.push(part)}
          finally{merge=undefined}
          return new Blob(parts,{type:'application/zip'});
        }
        break;
      case 'merge':
        merge=mergePdf(request.jobs,async job=>{
          const doc=await load(job);
          forget(job.id);
          return doc;
        },progress,signal);
        break;
      case 'next': break;
      case 'finish':
        if(!archive)throw Error('打包任务已中断，请重试。');
        try{return archive.finish(request.pages)}
        finally{archive=undefined}
      case 'export': {
        const result=await PDFDocument.create();
        let n=0;
        for(const job of request.jobs){
          signal?.throwIfAborted();
          const doc=await load(job);
          for(const page of await result.copyPages(doc,job.pages))result.addPage(page);
          progress(n+=job.pages.length);
        }
        return blob(await result.save());
      }
    }
    if(!merge)throw Error('PDF 写入已中断，请重试。');
    const part=await merge.next();
    if(!part.done)return part.value;
    merge=undefined;
    return part.value??0;
  };
}
