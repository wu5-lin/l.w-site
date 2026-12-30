import test from 'node:test';
import assert from 'node:assert/strict';
import {PDFDocument} from 'pdf-lib';
import {unzipSync} from 'fflate';
import {createSession} from '../src/lib/pdf-core.ts';
import {compact,pageCount,pageRange} from '../src/lib/page-range.ts';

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
  const merged=await run({action:'export',jobs},()=>{});
  assert.deepEqual(await widths(await merged.arrayBuffer()),expected);
  const chunks=[];
  for(const [i,index] of jobs[0].pages.entries()){
    const part=await run({action:'split',page:i+1,index,source,stream:true});
    assert.ok(part instanceof Blob&&part.size>0);
    chunks.push(part);
  }
  chunks.push(await run({action:'finish',pages:4}));
  const files=unzipSync(new Uint8Array(await new Blob(chunks).arrayBuffer()));
  assert.deepEqual((await Promise.all(Object.values(files).map(widths))).flat(),expected);
  controller.abort();
  await assert.rejects(run({action:'export',jobs},()=>{}),{name:'AbortError'});
  const fresh=await createSession()({action:'export',jobs},()=>{});
  assert.deepEqual(await widths(await fresh.arrayBuffer()),expected);
});

test('streamed PNG archive preserves bytes and order and rejects interrupted sessions',async()=>{
  const run=createSession();
  const pages=[new Blob(['first']),new Blob(['second']),new Blob(['first'])];
  const append=(page,blob)=>run({action:'png',page,blob});
  await assert.rejects(append(2,pages[1]));
  await append(1,pages[0]);
  await assert.rejects(append(3,pages[1]));
  await run({action:'discard'});
  await assert.rejects(run({action:'finish',pages:1}));
  await append(1,pages[1]);
  await assert.rejects(run({action:'finish',pages:2}));
  for(const [i,part] of pages.entries())assert.equal(await append(i+1,part),i+1);
  const zip=await run({action:'finish',pages:pages.length});
  const files=unzipSync(new Uint8Array(await zip.arrayBuffer()));
  assert.deepEqual(Object.keys(files),['0001.png','0002.png','0003.png']);
  for(const [i,data] of Object.values(files).entries()){
    assert.deepEqual(data,new Uint8Array(await pages[i].arrayBuffer()));
  }
  await assert.rejects(run({action:'finish',pages:3}));
});

test('page board preserves reversed ranges, duplicates and group boundaries',()=>{
  for(const range of ['1','1-11,4-1,1,2','8,8,8,7,9-16,16-1','3,1,3']){
    const pages=pageRange(range,16);
    assert.deepEqual(pageRange(compact(pages),16),pages);
  }
});

test('disk ZIP emits each PNG separately, with only the directory left at finish',async()=>{
  const run=createSession();
  const pages=['a'.repeat(5000),'b'.repeat(6000),'c'.repeat(7000)];
  const chunks=[];
  for(const [i,text] of pages.entries()){
    const part=await run({action:'png',stream:true,page:i+1,blob:new Blob([text])});
    assert.ok(part.size>text.length&&part.size<text.length+100);
    chunks.push(part);
  }
  const tail=await run({action:'finish',pages:pages.length});
  assert.ok(tail.size<1000);
  const zip=unzipSync(new Uint8Array(await new Blob([...chunks,tail]).arrayBuffer()));
  assert.deepEqual(Object.values(zip).map(bytes=>new TextDecoder().decode(bytes)),pages);
});

test('site PNG keeps native dimensions and avoids JPEG compression in merged PDF',async()=>{
  const {readFile}=await import('node:fs/promises');
  const bytes=await readFile(new URL('../public/liji/edits-zh.png',import.meta.url));
  const file=new File([bytes],'edits.png',{type:'image/png'});
  const run=createSession();
  const out=await run({action:'export',jobs:[{file,id:1,pages:[0]}]},()=>{});
  const pdf=await PDFDocument.load(await out.arrayBuffer());
  const [page]=pdf.getPages();
  assert.equal(page.getWidth(),bytes.readUInt32BE(16));
  assert.equal(page.getHeight(),bytes.readUInt32BE(20));
  assert.equal(Buffer.from(await out.arrayBuffer()).includes('/DCTDecode'),false);
});
