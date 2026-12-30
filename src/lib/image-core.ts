// Every picture is scaled to the narrowest width, then stacked top to bottom.
export function stitchLayout(sizes:{width:number,height:number}[]){
  const width=Math.min(...sizes.map(s=>s.width));
  let height=0;
  const rows=sizes.map(s=>{
    const row={y:height,height:Math.round(s.height*width/s.width)};
    height+=row.height;
    return row;
  });
  return {width,height,rows};
}

// Each screenshot row is reduced to ROW grey averages; rows match within JPEG noise.
export const ROW=32;
function sameRow(a:Uint8Array,i:number,b:Uint8Array,j:number){
  let diff=0;
  for(let x=0;x<ROW;x++) diff+=Math.abs(a[i*ROW+x]-b[j*ROW+x]);
  return diff<=ROW*8;
}
// Where scrolled screenshot `a` should end and `b` should start: try every scroll distance and keep
// the one with the longest matching textured run. Headers, clocks, footers and floating buttons
// need not match, because `a` is cut where the run ends and `b` resumes from the same content.
// shortcut: needs pixel-aligned scrolls over a plain background; fixed wallpapers need feature matching.
export function overlapCut(a:Uint8Array,b:Uint8Array){
  const ah=a.length/ROW,bh=b.length/ROW;
  // Rows that carry detail and are not simply identical in place (fixed bars, blank margins).
  const textured=new Uint8Array(ah);
  for(let y=1;y<ah;y++) textured[y]=Number(!sameRow(a,y,a,y-1)&&!(y<bh&&sameRow(a,y,b,y)));
  let best=7,cut:{end:number,start:number}|undefined;
  for(let shift=1;shift<=ah-24;shift++){
    let length=0,score=0,gap=0;
    const stop=Math.min(ah,bh+shift);
    for(let y=shift;y<stop;y++){
      if(sameRow(a,y,b,y-shift)){
        gap=0;
        length++;
        score+=textured[y];
        // At least 24 rows with 8 textured ones; more texture wins.
        if(length>=24&&score>best){best=score;cut={end:y+1,start:y+1-shift}}
      }else if(++gap>2) length=score=0;
    }
  }
  return cut;
}

function signature(source:ImageBitmap,width:number,height:number){
  const canvas=makeCanvas();
  canvas.width=width;
  canvas.height=height;
  const ctx=canvas.getContext('2d',{willReadFrequently:true})!;
  ctx.drawImage(source,0,0,width,height);
  const data=ctx.getImageData(0,0,width,height).data;
  const out=new Uint8Array(height*ROW);
  for(let y=0;y<height;y++) for(let cell=0;cell<ROW;cell++){
    const from=Math.floor(cell*width/ROW),to=Math.max(from+1,Math.floor((cell+1)*width/ROW));
    let sum=0;
    for(let x=from;x<to;x++){
      const p=(y*width+Math.min(x,width-1))*4;
      sum+=data[p]*.3+data[p+1]*.6+data[p+2]*.1;
    }
    out[y*ROW+cell]=sum/(to-from);
  }
  canvas.width=canvas.height=0;
  return out;
}

export type Settings={crop:string,max:number,kind:string,cap:number,quality:number};
export type ImageJob={files:File[],trim:boolean,settings:Settings};
export type Output={blob:Blob,width:number,height:number,trimmed:number};
function makeCanvas():HTMLCanvasElement|OffscreenCanvas {
  return typeof document==='undefined'?new OffscreenCanvas(1,1):document.createElement('canvas');
}

export async function runImage({files,trim,settings}:ImageJob, match=overlapCut):Promise<Output>{
  const bitmaps:ImageBitmap[]=[];
  try{
    let pixels=0;
    for(const file of files){
      if(!['image/png','image/jpeg','image/webp'].includes(file.type)) throw Error('格式不支持');
      const bitmap=await createImageBitmap(file);
      bitmaps.push(bitmap);
      pixels+=bitmap.width*bitmap.height;
      if(files.length>1&&pixels>100_000_000)throw Error('原图像素总量过大，请分批拼接');
    }
    if(files.length===1)return await encodeImage(bitmaps[0],settings,0);
    const {width,height:full,rows}=stitchLayout(bitmaps);
    // Common canvas limits; past them browsers return a blank or null image.
    if(width>32767||width*full>100_000_000||rows.some(r=>r.height<1||r.height>32767)) throw Error('太长了，请分批拼接');
    const slices=rows.map(row=>({top:0,end:row.height}));
    let trimmed=0;
    if(trim){
      let previous=signature(bitmaps[0],width,rows[0].height);
      for(let i=1;i<bitmaps.length;i++){
        const current=signature(bitmaps[i],width,rows[i].height);
        const cut=match(previous,current);
        if(cut&&cut.end>slices[i-1].top){
          slices[i-1].end=cut.end;
          slices[i].top=cut.start;
          trimmed++;
        }
        previous=current;
      }
    }
    const height=slices.reduce((sum,s)=>sum+s.end-s.top,0);
    if(height>32767) throw Error('太长了，请分批拼接');
    const canvas=makeCanvas();
    canvas.width=width;
    canvas.height=height;
    const ctx=canvas.getContext('2d')!;
    ctx.imageSmoothingQuality='high';
    let y=0;
    bitmaps.forEach((bitmap,i)=>{
      const {top,end}=slices[i],scale=width/bitmap.width;
      ctx.drawImage(bitmap,0,top/scale,bitmap.width,(end-top)/scale,0,y,width,end-top);
      bitmap.close();
      y+=end-top;
    });
    try{return await encodeImage(canvas,settings,trimmed)}
    finally{canvas.width=canvas.height=0}
  }finally{bitmaps.forEach(bitmap=>bitmap.close())}
}

async function encodeImage(bitmap:ImageBitmap|HTMLCanvasElement|OffscreenCanvas,
  {crop,max,kind,cap,quality:preferred}:Settings,trimmed:number){
  // Reuse the joined canvas when no scaling, retry or white JPEG background is needed.
  const direct=!cap&&!(bitmap instanceof ImageBitmap)&&kind!=='jpeg'&&(!max||max>=Math.max(bitmap.width,bitmap.height));
  const canvas=direct?bitmap:makeCanvas();
  try{
    const [a,b]=crop.split(':').map(Number);
    let w=bitmap.width,h=bitmap.height;
    if(a){
      if(w/h>a/b) w=h*a/b;
      else h=w*b/a;
    }
    const scale=max?Math.min(1,max/Math.max(w,h)):1;
    const ctx=canvas.getContext('2d')!;
    const mime='image/'+kind;
    const encode=async(quality:number)=>{
      const data='convertToBlob' in canvas?await canvas.convertToBlob({type:mime,quality}):await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,mime,quality));
      if(!data||data.type!==mime)throw Error('浏览器不支持该格式或尺寸');
      return data;
    };
    let blob:Blob|undefined;
    let ratio=scale;
    // Test the encoded bytes. Shrink from the original only if lowering quality isn't enough.
    for(let pass=0;pass<18&&!blob;pass++){
      if(canvas!==bitmap){
        canvas.width=Math.max(1,Math.round(w*ratio));
        canvas.height=Math.max(1,Math.round(h*ratio));
        if(kind==='jpeg'){
          ctx.fillStyle='#fff';
          ctx.fillRect(0,0,canvas.width,canvas.height);
        }
        ctx.imageSmoothingQuality='high';
        ctx.drawImage(bitmap,(bitmap.width-w)/2,(bitmap.height-h)/2,w,h,0,0,canvas.width,canvas.height);
      }
      if(!cap){blob=await encode(preferred);break}
      let lo=.46,hi=.96;
      const high=await encode(hi);
      if(high.size<=cap){blob=high;break}
      const low=kind==='png'?high:await encode(lo);
      if(low.size>cap){
        ratio*=Math.max(.33,Math.min(.86,Math.sqrt(cap/low.size)));
        continue;
      }
      blob=low;
      for(let i=0;i<6;i++){
        const quality=(lo+hi)/2;
        const test=await encode(quality);
        if(test.size<=cap){lo=quality;blob=test}
        else hi=quality;
      }
    }
    if(!blob||(cap&&blob.size>cap))throw Error('请提高大小上限或更换格式');
    return {blob,width:canvas.width,height:canvas.height,trimmed};
  }finally{if(canvas!==bitmap)canvas.width=canvas.height=0}
}
