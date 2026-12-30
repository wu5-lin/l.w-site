export class PngWorkerError extends Error {}

// Transfer immutable snapshots only. The PDF renderer retains its DOM canvas.
export function pngPool(signal:AbortSignal){
  const workers=new Map<Worker,()=>void>();
  const free:Worker[]=[];
  let stopped=false;
  function dispose(){
    stopped=true;
    signal.removeEventListener('abort',dispose);
    for(const [worker,fail] of workers){
      worker.terminate();
      fail();
    }
    workers.clear();
    free.length=0;
  }
  signal.addEventListener('abort',dispose,{once:true});

  async function encode(canvas:HTMLCanvasElement):Promise<Blob|null>{
    signal.throwIfAborted();
    if(stopped||typeof Worker==='undefined'||typeof OffscreenCanvas==='undefined'||
       typeof createImageBitmap==='undefined'||(!free.length&&workers.size>=2)){
      return new Promise(resolve=>canvas.toBlob(resolve));
    }
    let bitmap:ImageBitmap|undefined;
    try{
      const worker=free.pop()??new Worker(new URL('./png-encode.ts',import.meta.url),{type:'module'});

      return await new Promise<Blob>((resolve,reject)=>{
        const timer=setTimeout(fail,30000);
        function fail(){
          clearTimeout(timer);
          reject(new PngWorkerError());
        }
        workers.set(worker,fail);
        worker.onerror=worker.onmessageerror=fail;
        worker.onmessage=({data})=>{
          if(!(data instanceof Blob)||!data.size||data.type!=='image/png')return fail();
          clearTimeout(timer);
          free.push(worker);
          resolve(data);
        };
        createImageBitmap(canvas).then(snapshot=>{
          bitmap=snapshot;
          if(stopped){snapshot.close();return}
          worker.postMessage(snapshot,[snapshot]);
        }).catch(fail);
      });
    }catch{
      bitmap?.close();
      throw new PngWorkerError();
    }
  }
  return {encode,dispose};
}
