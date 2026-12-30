import test from 'node:test';
import assert from 'node:assert/strict';
import {pngPool,PngWorkerError} from '../src/lib/png-pool.ts';

test('PNG snapshots use bounded workers, clean up on cancel and support a native retry',async t=>{
  const workers=[];
  const png=new Blob(['png'],{type:'image/png'});
  const canvas={toBlob:resolve=>resolve(png)};
  const globals={
    Worker:class {
      constructor(){workers.push(this)}
      postMessage(bitmap,list){assert.deepEqual(list,[bitmap])}
      terminate(){this.closed=true}
    },
    OffscreenCanvas:class {},
    createImageBitmap:async()=>({close(){}})
  };
  for(const [key,value] of Object.entries(globals)){
    const original=Object.getOwnPropertyDescriptor(globalThis,key);
    t.after(()=>original?Object.defineProperty(globalThis,key,original):delete globalThis[key]);
    Object.defineProperty(globalThis,key,{value,configurable:true});
  }
  const control=new AbortController();
  const pool=pngPool(control.signal);
  const a=pool.encode(canvas),b=pool.encode(canvas);
  assert.equal(await pool.encode(canvas),png);
  assert.equal(workers.length,2);
  workers[1].onmessage({data:png});
  assert.equal(await b,png);
  const c=pool.encode(canvas);
  await Promise.resolve();
  assert.equal(workers.length,2);
  workers[1].onmessage({data:null});
  await assert.rejects(c,PngWorkerError);
  pool.dispose();
  await assert.rejects(a,PngWorkerError);
  assert.ok(workers.every(w=>w.closed));
  assert.equal(await pool.encode(canvas),png);
  const next=pngPool(control.signal);
  const pending=next.encode(canvas);
  control.abort();
  await assert.rejects(pending,PngWorkerError);
  assert.ok(workers.at(-1).closed);
  await assert.rejects(next.encode(canvas),{name:'AbortError'});
});
