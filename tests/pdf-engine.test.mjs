import test from 'node:test';
import assert from 'node:assert/strict';
import {PDFDocument} from 'pdf-lib';
import {unzipSync} from 'fflate';
import {createSession} from '../src/lib/pdf-core.ts';
import {pageCount,pageRange} from '../src/lib/page-range.ts';

test('live count matches output including reversed and repeated pages',()=>{
  for(const range of ['','2','3-1，2','1-3,3,1']){
    assert.equal(pageCount(range,3),pageRange(range,3).length);
  }
  assert.throws(()=>pageCount('0,3',3));
  assert.throws(()=>pageCount('3-4',3));
});

test('PDF worker preserves order, duplicate pages, split order and reload after cancellation',async()=>{
  const original=await PDFDocument.create();
  for(const width of [100,200,300])original.addPage([width,400]);
  const file=new File([await original.save()],'sample.pdf',{type:'application/pdf'});
  const source={file,id:1};
  const jobs=[{...source,pages:pageRange('3-1,2',3)}];
  const controller=new AbortController();
  const run=createSession(controller.signal);
  assert.equal(await run({action:'inspect',source}),3);
  const widths=async bytes=>(await PDFDocument.load(bytes)).getPages().map(page=>page.getWidth());
  const expected=[300,200,100,200];
  const merged=await run({action:'export',jobs,split:false},()=>{});
  assert.deepEqual(await widths(await merged.arrayBuffer()),expected);
  const progress=[];
  const split=await run({action:'export',jobs,split:true},n=>progress.push(n));
  const files=unzipSync(new Uint8Array(await split.arrayBuffer()));
  assert.deepEqual(progress,[1,2,3,4]);
  assert.deepEqual((await Promise.all(Object.values(files).map(widths))).flat(),expected);
  controller.abort();
  await assert.rejects(run({action:'export',jobs,split:false},()=>{}),{name:'AbortError'});
  const fresh=await createSession()({action:'export',jobs,split:false},()=>{});
  assert.deepEqual(await widths(await fresh.arrayBuffer()),expected);
});
