import test from 'node:test';
import assert from 'node:assert/strict';
import {encode} from 'fast-png';
import {unzlibSync} from 'fflate';
import {PDFDocument,PDFName,PDFRawStream} from 'pdf-lib';
import {createSession} from '../src/lib/pdf-core.ts';

async function stream(jobs){
  const run=createSession();
  const parts=[];
  let next=await run({action:'merge',jobs},()=>{});
  while(next instanceof Blob){
    assert.ok(next.size>0&&next.size<=1024*1024);
    parts.push(next);
    next=await run({action:'next'},()=>{});
  }
  assert.equal(next,0);
  assert.ok(parts.length>1);
  return new Blob(parts).arrayBuffer();
}

test('single PDF disk output writes offsets, reversed ranges, repeats and separate sources',async()=>{
  const jobs=[];
  for(const id of [1,2]){
    const src=await PDFDocument.create();
    for(const width of [100,200])src.addPage([width+id,300]);
    const file=new File([await src.save()],'doc.pdf',{type:'application/pdf'});
    jobs.push({id,file,pages:[1,0,1]});
  }
  const bytes=await stream(jobs);
  const text=Buffer.from(bytes).toString('latin1');
  const start=Number(text.match(/startxref\n(\d+)/)[1]);
  const lines=text.slice(start).split('\n');
  assert.equal(lines[0],'xref');
  for(let i=1;i<Number(lines[1].split(' ')[1]);i++){
    const offset=Number(lines[i+2].slice(0,10));
    assert.ok(text.startsWith(i+' 0 obj\n',offset));
  }
  const doc=await PDFDocument.load(bytes);
  assert.deepEqual(doc.getPages().map(p=>p.getWidth()),[201,101,201,202,102,202]);
  const run=createSession();
  await run({action:'merge',jobs},()=>{});
  await run({action:'discard'});
  await assert.rejects(run({action:'next'}));
});

for(const channels of [1,2,3,4]){
  test('16-bit PNG samples and alpha survive both PDF paths, channels='+channels,async()=>{
    // Deliberately exercise low bits and fully transparent pixels.
    const values=Uint16Array.from([0,1,256,65535,257,32769,12345,0,8,13,21,34,55,89,144,233].slice(0,4*channels));
    const file=new File([encode({width:2,height:2,depth:16,channels,data:values})],'deep.png',{type:'image/png'});
    const jobs=[{file,id:1,pages:[0]}];
    const regular=await createSession()({action:'export',jobs},()=>{});
    for(const bytes of [await regular.arrayBuffer(),await stream(jobs)]){
      const pdf=await PDFDocument.load(bytes);
      const images=pdf.context.enumerateIndirectObjects().map(([,o])=>o)
        .filter(o=>o instanceof PDFRawStream&&o.dict.get(PDFName.of('Subtype'))?.toString()==='/Image');
      const alpha=channels%2===0;
      assert.equal(images.length,alpha?2:1);
      const image=images.find(o=>!alpha||o.dict.has(PDFName.of('SMask')));
      function samples(item){
        assert.equal(item.dict.get(PDFName.of('BitsPerComponent')).asNumber(),16);
        const raw=Buffer.from(unzlibSync(item.contents));
        return Array.from({length:raw.length/2},(_,i)=>raw.readUInt16BE(i*2));
      }
      const isAlpha=(_,i)=>alpha&&i%channels===channels-1;
      assert.deepEqual(samples(image),Array.from(values).filter((v,i)=>!isAlpha(v,i)));
      if(alpha)assert.deepEqual(samples(image.dict.lookup(PDFName.of('SMask'))),Array.from(values).filter(isAlpha));
    }
  });
}
