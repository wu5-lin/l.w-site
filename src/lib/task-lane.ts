// Each lane accepts one job at a time and reuses its worker for the batch.
export function taskLane<I,O>(start:()=>Worker, fallback:(input:I)=>Promise<O>, signal:AbortSignal,
  onProgress?:(value:number)=>void){
  let worker:Worker|undefined;
  try{worker=start()}catch{ /* Worker unavailable or blocked by policy. */ }
  let rejectPending:((error:unknown)=>void)|undefined;
  function stop(){
    worker?.terminate();
    worker=undefined;
    rejectPending?.(signal.reason);
    rejectPending=undefined;
  }
  signal.addEventListener('abort',stop,{once:true});
  return async(input:I):Promise<O>=>{
    if(signal.aborted)throw signal.reason;
    if(!worker)return fallback(input);
    return new Promise<O>((resolve,reject)=>{
      rejectPending=reject;
      const retry=()=>{
        if(!worker)return;
        rejectPending=undefined;
        stop();
        resolve(fallback(input));
      };
      worker!.onerror=e=>{e.preventDefault();retry()};
      worker!.onmessageerror=retry;
      worker!.onmessage=({data})=>{
        if(typeof data.progress==="number"){onProgress?.(data.progress);return}
        rejectPending=undefined;
        if(data.unsupported)retry();
        else if(data.error)reject(new Error(data.error));
        else resolve(data.output);
      };
      try{worker!.postMessage(input)}catch{retry()}
    });
  };
}
