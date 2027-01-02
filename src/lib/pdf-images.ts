import {PDFName,PDFDict,PDFRawStream,PDFArray,decodePDFRawStream,type PDFDocument} from 'pdf-lib';
import {encode} from 'fast-png';
import {Zip,ZipPassThrough,zlibSync} from 'fflate';
import type {Job} from './pdf-core.ts';

const get=(dict:PDFDict,key:string)=>dict.lookup(PDFName.of(key));
const pad=(n:number)=>String(n).padStart(4,'0');

function* objects(resources:PDFDict|undefined,seen:Set<PDFRawStream>):Generator<PDFRawStream>{
  const refs=resources&&get(resources,'XObject');
  if(!(refs instanceof PDFDict))return;
  for(const key of refs.keys()){
    const item=refs.lookup(key);
    if(!(item instanceof PDFRawStream)||seen.has(item))continue;
    seen.add(item);
    const kind=String(get(item.dict,'Subtype'));
    if(kind==='/Image')yield item;
    if(kind==='/Form'){
      const nested=get(item.dict,'Resources');
      if(nested instanceof PDFDict)yield* objects(nested,seen);
    }
  }
}

// PDF PNG prediction adds a filter byte per row. Work bytewise even for
// 16-bit pixels so the low bytes never pass through a display canvas.
function unfilter(src:Uint8Array,width:number,height:number,stride:number){
  const row=width*stride;
  if(src.length!==(row+1)*height)throw Error('预测行长度不匹配');
  const out=new Uint8Array(row*height);
  for(let y=0,k=0,i=0;y<height;y++){
    const filter=src[k++];
    if(filter>4)throw Error('未知预测器');
    for(let x=0;x<row;x++,i++){
      const a=x>=stride?out[i-stride]:0,b=y?out[i-row]:0,c=y&&x>=stride?out[i-row-stride]:0;
      const da=Math.abs(b-c),db=Math.abs(a-c),dc=Math.abs(a+b-2*c);
      const paeth=da<=db&&da<=dc?a:db<=dc?b:c;
      out[i]=src[k++]+(filter===0?0:filter===1?a:filter===2?b:filter===3?(a+b)>>1:paeth);
    }
  }
  return out;
}

function pixels(image:PDFRawStream){
  const d=image.dict;
  const width=Number(get(d,'Width')),height=Number(get(d,'Height'));
  const depth=Number(get(d,'BitsPerComponent'));
  const cs=get(d,'ColorSpace');
  const profile=cs instanceof PDFArray&&String(cs.lookup(0))==='/ICCBased'?cs.lookup(1):undefined;
  const channels=profile instanceof PDFRawStream?Number(get(profile.dict,'N')):
    String(cs)==='/DeviceGray'?1:String(cs)==='/DeviceRGB'?3:0;
  if((channels!==1&&channels!==3)||get(d,'Decode')||!(depth===8||depth===16))throw Error('不支持该图片格式');
  let bytes=decodePDFRawStream(image).decode();
  const parms=get(d,'DecodeParms');
  const params=parms instanceof PDFArray&&parms.size()===1?parms.lookup(0):parms;
  if(params){
    if(!(params instanceof PDFDict))throw Error('多重预测器');
    const n=Number(get(params,'Predictor')??1);
    if(n>=10&&n<=15){
      if(Number(get(params,'Columns')??1)!==width||Number(get(params,'Colors')??1)!==channels||
        Number(get(params,'BitsPerComponent')??8)!==depth)throw Error('预测器尺寸不匹配');
      bytes=unfilter(bytes,width,height,channels*depth/8);
    }else if(n!==1)throw Error('未知预测器');
  }
  if(bytes.length!==width*height*channels*depth/8)throw Error('图片数据不完整');
  const data=depth===16?new Uint16Array(bytes.length/2):bytes;
  if(depth===16)for(let i=0;i<data.length;i++)data[i]=(bytes[i*2]<<8)|bytes[i*2+1];
  return {width,height,channels,depth,data,profile};
}

// A single PDF color key maps to PNG tRNS without expanding the color
// channels or losing the values under transparent pixels.
function colorKey(png:Uint8Array,key:PDFArray,channels:number,depth:number){
  if(key.size()!==channels*2)throw Error('透明色长度不符');
  const payload=new Uint8Array(channels*2);
  const view=new DataView(payload.buffer);
  for(let c=0;c<channels;c++){
    const value=Number(key.lookup(2*c));
    if(!Number.isInteger(value)||value<0||value>=2**depth||value!==Number(key.lookup(2*c+1)))throw Error('透明色范围不支持');
    view.setUint16(2*c,value);
  }
  return insertChunk(png,'tRNS',payload);
}

function insertChunk(png:Uint8Array,type:string,payload:Uint8Array){
  const chunk=new Uint8Array(12+payload.length);
  const view=new DataView(chunk.buffer);
  view.setUint32(0,payload.length);
  chunk.set(new TextEncoder().encode(type),4);
  chunk.set(payload,8);
  let crc=0xffffffff;
  for(const byte of chunk.subarray(4,-4)){
    crc^=byte;
    for(let bit=0;bit<8;bit++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);
  }
  view.setUint32(chunk.length-4,~crc);
  const result=new Uint8Array(png.length+chunk.length);
  result.set(png.subarray(0,33));
  result.set(chunk,33);
  result.set(png.subarray(33),33+chunk.length);
  return result;
}

function png(image:PDFRawStream){
  const source=pixels(image);
  const bytes=encodePixels(image,source);
  if(!(source.profile instanceof PDFRawStream))return bytes;
  const compressed=zlibSync(decodePDFRawStream(source.profile).decode());
  const payload=new Uint8Array(5+compressed.length);
  payload.set([73,67,67,0,0]); // profile name, NUL, deflate
  payload.set(compressed,5);
  return insertChunk(bytes,'iCCP',payload);
}

function encodePixels(image:PDFRawStream,{width,height,channels,depth,data}:ReturnType<typeof pixels>){
  const mask=get(image.dict,'SMask');
  const key=get(image.dict,'Mask');
  if(!mask){
    const bytes=encode({width,height,channels,depth,data});
    if(key instanceof PDFArray)return colorKey(bytes,key,channels,depth);
    if(key)throw Error('不支持独立硬蒙版');
    return bytes;
  }
  if(!(mask instanceof PDFRawStream)||get(mask.dict,'Matte'))throw Error('透明通道不支持');
  const a=pixels(mask);
  if(a.width!==width||a.height!==height||a.channels!==1||a.depth!==depth)throw Error('透明通道不匹配');
  const result=depth===16?new Uint16Array(data.length+a.data.length):new Uint8Array(data.length+a.data.length);
  for(let i=0,j=0,k=0;i<a.data.length;i++){
    for(let c=0;c<channels;c++)result[j++]=data[k++];
    result[j++]=a.data[i];
  }
  return encode({width,height,channels:channels+1,depth,data:result});
}

export async function* extractImages(jobs:Job[],load:(job:Job)=>Promise<PDFDocument>,progress:(n:number)=>void,signal?:AbortSignal){
  const chunks:Blob[]=[];
  const zip=new Zip((err,bytes)=>{
    if(err)throw err;
    chunks.push(new Blob([bytes as Uint8Array<ArrayBuffer>]));
  });
  function add(name:string,data:Uint8Array){
    const entry=new ZipPassThrough(name);
    zip.add(entry);
    entry.push(data,true);
  }
  let count=0,page=0;
  const skipped:string[]=[];
  for(const [i,job] of jobs.entries()){
    if(job.file.type.startsWith('image/'))throw Error('提取原图时请只选择 PDF。');
    const pdf=await load(job);
    const seen=new Set<PDFRawStream>();
    for(const index of job.pages){
      signal?.throwIfAborted();
      let pos=0;
      for(const image of objects(pdf.getPage(index).node.Resources(),seen)){
        const base='doc'+pad(i+1)+'-p'+pad(index+1)+'-'+pad(++pos);
        const filter=get(image.dict,'Filter');
        const codec=String(filter instanceof PDFArray&&filter.size()===1?filter.lookup(0):filter);
        if(codec==='/DCTDecode'||codec==='/JPXDecode'){
          const bytes=image.contents;
          if(codec==='/DCTDecode'&&(bytes[0]!==255||bytes[1]!==216)){skipped.push(base);continue}
          add(base+(codec==='/DCTDecode'?'.jpg':bytes[0]===255?'.j2k':'.jp2'),bytes);
          const mask=get(image.dict,'SMask');
          if(mask instanceof PDFRawStream){
            let alpha;
            try{alpha=png(mask)}catch{skipped.push(base+'-alpha')}
            if(alpha)add(base+'-alpha.png',alpha);
          }
        }else{
          let bytes;
          try{bytes=png(image)}catch{skipped.push(base);continue}
          add(base+'.png',bytes);
        }
        count++;
        yield new Blob(chunks.splice(0));
      }
      progress(++page);
    }
  }
  if(!count)throw Error(skipped.length?'没有可无损提取的图片，可改用整页 PNG。':'所选页没有独立图片对象。');
  if(skipped.length)add('skipped.txt',new TextEncoder().encode('无法无损转换的图片对象\n'+skipped.join('\n')));
  zip.end();
  yield new Blob(chunks);
  // A negative count signals that the archive also has an omissions report.
  return skipped.length?-count:count;
}
