import {PDFContext,PDFName,PDFObjectCopier,PDFRawStream,type PDFObject,type PDFRef,type PDFDocument} from 'pdf-lib';
import type {Job} from './pdf-core.ts';

const block=1024*1024;

// Backpressure comes from the caller: it only requests another chunk once
// the preceding disk write has completed. Offsets count bytes, not characters.
class Output {
  private buf=new Uint8Array(block);
  private used=0;
  private offsets:number[]=[];
  private position=0;

  get pending(){return this.used>0}
  take(){
    const data=new Blob([this.buf.subarray(0,this.used)],{type:'application/pdf'});
    this.used=0;
    return data;
  }
  *bytes(data:Uint8Array){
    for(let i=0;i<data.length;){
      const n=Math.min(block-this.used,data.length-i);
      this.buf.set(data.subarray(i,i+n),this.used);
      i+=n;
      this.used+=n;
      this.position+=n;
      if(this.used===block)yield this.take();
    }
  }
  *ascii(text:string){
    for(let i=0;i<text.length;i++){
      this.buf[this.used++]=text.charCodeAt(i);
      this.position++;
      if(this.used===block)yield this.take();
    }
  }
  *value(obj:PDFObject):Generator<Blob>{
    const n=obj.sizeInBytes();
    if(n<=block-this.used){
      const size=obj.copyBytesInto(this.buf,this.used);
      this.used+=size;
      this.position+=size;
      if(this.used===block)yield this.take();
    }else if(n<=block){
      yield this.take();
      yield* this.value(obj);
    }else{
      const bytes=new Uint8Array(n);
      obj.copyBytesInto(bytes,0);
      yield* this.bytes(bytes);
    }
  }
  *object(ref:PDFRef,obj:PDFObject){
    this.offsets[ref.objectNumber]=this.position;
    yield* this.ascii(ref.objectNumber+' 0 obj\n');
    if(obj instanceof PDFRawStream){
      // Don't allocate a second object-sized buffer for images and fonts.
      obj.updateDict();
      yield* this.value(obj.dict);
      yield* this.ascii('\nstream\n');
      yield* this.bytes(obj.contents);
      yield* this.ascii('\nendstream');
    }else yield* this.value(obj);
    yield* this.ascii('\nendobj\n');
  }
  *end(root:PDFRef,count:number){
    const xref=this.position;
    if(xref>9999999999)throw Error('超过 PDF 索引容量，请分批导出。');
    yield* this.ascii('xref\n0 '+count+'\n0000000000 65535 f \n');
    for(let i=1;i<count;i++){
      const offset=this.offsets[i];
      yield* this.ascii(offset===undefined?'0000000000 00000 f \n':String(offset).padStart(10,'0')+' 00000 n \n');
    }
    yield* this.ascii('trailer\n<< /Size '+count+' /Root '+root+' >>\nstartxref\n'+xref+'\n%%EOF\n');
    if(this.used)yield this.take();
  }
}

// One copier per source keeps shared resources and inherited page attributes.
// Only page references, byte offsets and the current source survive across jobs.
export async function* mergePdf(jobs:Job[],load:(job:Job)=>Promise<PDFDocument>,
  progress:(n:number)=>void,signal?:AbortSignal){
  const out=new Output();
  const context=PDFContext.create();
  const root=context.nextRef(),tree=context.nextRef();
  const kids:PDFRef[]=[];
  yield* out.ascii('%PDF-1.7\n%\xE2\xE3\xCF\xD3\n');
  for(const job of jobs){
    signal?.throwIfAborted();
    const source=await load(job);
    await source.flush();
    const copier=PDFObjectCopier.for(source.context,context);
    for(const index of job.pages){
      signal?.throwIfAborted();
      const leaf=copier.copy(source.getPage(index).node);
      leaf.set(PDFName.of('Parent'),tree);
      kids.push(context.register(leaf));
      for(const [ref,obj] of context.enumerateIndirectObjects()){
        yield* out.object(ref,obj);
        context.delete(ref);
      }
      progress(kids.length);
      if(kids.length===1&&out.pending)yield out.take();
    }
  }
  if(!kids.length)throw Error('没有可保存的页面');
  yield* out.object(tree,context.obj({Type:'Pages',Kids:kids,Count:kids.length}));
  yield* out.object(root,context.obj({Type:'Catalog',Pages:tree}));
  yield* out.end(root,context.largestObjectNumber+1);
}
