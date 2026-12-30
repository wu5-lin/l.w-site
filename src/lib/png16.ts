import {decode} from 'fast-png';
import {zlibSync} from 'fflate';
import type {PDFDocument} from 'pdf-lib';

// Bypass both canvas and pdf-lib's 8-bit PNG decoder. PDF image samples
// are big-endian, with unassociated alpha in a separate grayscale XObject.
export function addPng16(doc:PDFDocument,bytes:Uint8Array){
  const png=decode(bytes,{checkCrc:true});
  const {width,height,channels,data,transparency,iccEmbeddedProfile}=png;
  if(png.depth!==16||!(data instanceof Uint16Array)||data.length!==width*height*channels)
    throw Error('无法保留 PNG 的 16 位样本。');
  const colors=channels<=2?1:3;
  const alpha=channels>colors?new Uint8Array(width*height*2):undefined;
  // Compact in place. Each output sample ends at or before its input.
  const pixels=new Uint8Array(data.buffer,data.byteOffset,width*height*colors*2);
  for(let i=0,j=0,k=0;i<data.length;){
    for(let c=0;c<colors;c++){
      const v=data[i++];
      pixels[j++]=v>>>8;
      pixels[j++]=v;
    }
    if(alpha){
      const v=data[i++];
      alpha[k++]=v>>>8;
      alpha[k++]=v;
    }
  }
  const ctx=doc.context;
  const base={Type:'XObject',Subtype:'Image',Width:width,Height:height,BitsPerComponent:16,Filter:'FlateDecode'};
  const space=colors===1?'DeviceGray':'DeviceRGB';
  const profile=iccEmbeddedProfile&&ctx.register(ctx.flateStream(iccEmbeddedProfile.profile,{N:colors,Alternate:space}));
  const mask=alpha&&ctx.register(ctx.stream(zlibSync(alpha,{level:2}),{...base,ColorSpace:'DeviceGray'}));
  const image=ctx.register(ctx.stream(zlibSync(pixels,{level:2}),{
    ...base,ColorSpace:profile?['ICCBased',profile]:space,SMask:mask,
    Mask:transparency?.length===colors?Array.from(transparency).flatMap(v=>[v,v]):undefined
  }));
  const scale=Math.min(1,14400/Math.max(width,height));
  const w=width*scale,h=height*scale;
  const page=doc.addPage([w,h]);
  const key=page.node.newXObject('Image',image);
  page.node.addContentStream(ctx.register(ctx.stream('q\n'+w+' 0 0 '+h+' 0 0 cm\n'+key+' Do\nQ\n')));
  return doc;
}
