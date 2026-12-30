import {runImage,overlapCut,ROW,type ImageJob} from './image-core';
import wasm from './overlap.wasm?url&inline';
import {archive,type Part} from './image-zip';

async function loadMatcher(){
  try{
    const bytes=Uint8Array.from(atob(wasm.split(',')[1]),c=>c.charCodeAt(0));
    const {instance}=await WebAssembly.instantiate(bytes);
    const {memory,buffer,overlap}=instance.exports as {
      memory:WebAssembly.Memory,buffer:()=>number,overlap:(a:number,b:number)=>number
    };
    const input=new Uint8Array(memory.buffer,buffer());
    return (a:Uint8Array,b:Uint8Array)=>{
      input.set(a);
      input.set(b,a.length);
      const cut=overlap(a.length/ROW,b.length/ROW);
      return cut?{end:cut>>>16,start:cut&65535}:undefined;
    };
  }catch{return overlapCut}
}

self.onmessage=async({data}:MessageEvent<ImageJob|Part[]>)=>{
  try{
    if(Array.isArray(data)){
      self.postMessage({output:await archive(data)});
      return;
    }
    if(typeof OffscreenCanvas==='undefined'||!OffscreenCanvas.prototype.convertToBlob||
        typeof createImageBitmap==='undefined'||!new OffscreenCanvas(1,1).getContext('2d')){
      self.postMessage({unsupported:true});
      return;
    }
    const match=data.trim?await loadMatcher():overlapCut;
    self.postMessage({output:await runImage(data,match)});
  }catch(error){self.postMessage({error:(error as Error).message||'处理失败'})}
};
