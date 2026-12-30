import {createSession,type Request} from './pdf-core';
const run=createSession();
self.onmessage=async({data}:MessageEvent<Request>)=>{
  if('source' in data&&data.source.file.type.startsWith('image/')&&
    (typeof OffscreenCanvas==='undefined'||!OffscreenCanvas.prototype.convertToBlob)){
    self.postMessage({unsupported:true});
    return;
  }
  try{
    const output=await run(data,progress=>self.postMessage({progress}));
    self.postMessage({output});
  }catch(error){self.postMessage({error:(error as Error).message||'无法处理文档'})}
};
