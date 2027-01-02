import test from 'node:test';
import assert from 'node:assert/strict';
import {encode,decode} from 'fast-png';
import {unzipSync} from 'fflate';
import {createSession} from '../src/lib/pdf-core.ts';

test('original images retain every 16-bit RGBA sample and shared objects appear once',async()=>{
  const data=Uint16Array.of(0,1,300,0,65535,514,15,32769,1234,0,23,65535);
  const file=new File([encode({width:3,height:1,channels:4,data,depth:16})],'a.png',{type:'image/png'});
  const pdf=await createSession()({action:'export',jobs:[{id:1,file,pages:[0,0]}]},()=>{});
  const result=await createSession()({action:'extract',jobs:[{id:2,file:pdf,pages:[1,0]}]},()=>{});
  assert.ok(result instanceof Blob);
  const entries=Object.entries(unzipSync(new Uint8Array(await result.arrayBuffer())));
  assert.equal(entries.length,1);
  const [name,bytes]=entries[0];
  assert.match(name,/p0002.*\.png$/);
  const image=decode(bytes);
  assert.equal(image.depth,16);
  assert.deepEqual(image.data,data);
});

test('JPEG bytes are returned unchanged without page rendering',async()=>{
  const {default:sharp}=await import('sharp');
  const jpeg=await sharp('public/liji/edits-zh.png').jpeg().toBuffer();
  const file=new File([jpeg],'photo.jpg',{type:'image/jpeg'});
  const pdf=await createSession()({action:'export',jobs:[{id:1,file,pages:[0]}]},()=>{});
  const zip=await createSession()({action:'extract',jobs:[{id:2,file:pdf,pages:[0]}]},()=>{});
  const [[name,data]]=Object.entries(unzipSync(new Uint8Array(await zip.arrayBuffer())));
  assert.match(name,/\.jpg$/);
  assert.ok(jpeg.equals(data));
});

test('Flate PNG predictor rows restore the original pixels across streamed ZIP chunks',async()=>{
  const {PDFDocument}=await import('pdf-lib');
  const doc=await PDFDocument.create(),ctx=doc.context,page=doc.addPage([2,2]);
  const ref=ctx.register(ctx.flateStream(Uint8Array.of(1,20,30,2,5,40),{
    Type:'XObject',Subtype:'Image',Width:2,Height:2,ColorSpace:'DeviceGray',BitsPerComponent:8,
    DecodeParms:{Predictor:15,Columns:2}
  }));
  page.node.newXObject('sample',ref);
  const file=new File([await doc.save()],'sample.pdf',{type:'application/pdf'});
  const run=createSession(),chunks=[];
  let part=await run({action:'extract',jobs:[{id:1,file,pages:[0]}],stream:true},()=>{});
  while(part instanceof Blob){chunks.push(part);part=await run({action:'next'},()=>{})}
  assert.equal(part,1);
  const [image]=Object.values(unzipSync(new Uint8Array(await new Blob(chunks).arrayBuffer())));
  assert.deepEqual([...decode(image).data],[20,50,25,90]);
});
