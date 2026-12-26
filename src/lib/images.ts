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
  const canvas=document.createElement('canvas');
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

export function mount(root:Document | HTMLElement, initial:File[]=[]){
  const panel = root.querySelector<HTMLFieldSetElement>('.pictures fieldset')!;
  const input = (id:string) => panel.querySelector<HTMLInputElement>('#'+id)!;
  const files = input('pictures');
  let selected=[...initial];
  const queue=panel.querySelector<HTMLOListElement>('#queue')!;
  const thumbs:string[]=[];
  function clearThumbs(){thumbs.splice(0).forEach(url=>URL.revokeObjectURL(url))}
  function renderQueue(){
    clearThumbs();
    queue.replaceChildren();
    queue.hidden=selected.length<2;
    if(queue.hidden) return;
    selected.forEach((file,i)=>{
      const row=document.createElement('li');
      const img=new Image();
      img.src=thumbs[thumbs.push(URL.createObjectURL(file))-1];
      img.alt='';
      const name=document.createElement('span');
      name.textContent=(i+1)+'. '+file.name;
      row.append(img,name);
      for(const [label,text,to] of [['上移','↑',i-1],['下移','↓',i+1],['移除','×',-1]] as const){
        const button=document.createElement('button');
        button.type='button';
        button.textContent=text;
        button.setAttribute('aria-label',label+' '+file.name);
        button.disabled=label!=='移除'&&(to<0||to>=selected.length);
        button.onclick=()=>{
          selected.splice(i,1);
          if(label!=='移除') selected.splice(to,0,file);
          changed();
          renderQueue();
          // Keep keyboard focus on the picture that moved.
          const next=queue.children[label==='移除'?Math.min(i,selected.length-1):to];
          (next?.querySelector<HTMLButtonElement>('button:not(:disabled)'))?.focus();
        };
        row.append(button);
      }
      queue.append(row);
    });
  }
  const convert = panel.querySelector<HTMLButtonElement>('#convert')!;
  const pack = panel.querySelector<HTMLButtonElement>('#pack')!;
  const stitch = panel.querySelector<HTMLButtonElement>('#stitch')!;
  const result = panel.querySelector('#image-result')!;
  const previews = panel.querySelector('#previews')!;
  const outputs: {name:string,blob:Blob,url:string}[] = [];

  const limit=input('limit');
  const buttons=panel.querySelectorAll<HTMLButtonElement>('button[data-kb]');
  const forget=panel.querySelector<HTMLButtonElement>('#forget-image-settings')!;
  const key='lw.image-preset.v1';
  const fields=['kind','crop','edge','quality','limit'];
  const defaults=fields.map(id=>input(id).value);
  function usePreset(){
    try{
      const data=JSON.parse(localStorage.getItem(key)||'null');
      if(!data)return;
      fields.forEach((id,i)=>{
        const field=input(id);
        if(typeof data[id]!=='string')return;
        field.value=data[id];
        if(!field.validity.valid||(!field.value&&defaults[i]))field.value=defaults[i];
      });
      forget.hidden=false;
    }catch{ /* optional browser preferences */ }
  }
  function applyTask(){
    if(panel.disabled)return;
    const params=new URLSearchParams(location.hash.slice(1));
    const kb=params.get('kb');
    const format=params.get('format');
    if(format&&['webp','jpeg','png'].includes(format))input('kind').value=format;
    if(kb||format){
      limit.value=kb&&/^\d+$/.test(kb)&&Number(kb)>=1&&Number(kb)<=50000?kb:'';
      input('crop').value='0';
      input('edge').value='';
      changed();
    }
  }
  buttons.forEach(button=>button.onclick=()=>{limit.value=button.dataset.kb||'';changed()});
  panel.querySelector<HTMLButtonElement>('#save-image-settings')!.onclick=()=>{
    if(!limit.reportValidity()||!input('edge').reportValidity())return;
    try{
      localStorage.setItem(key,JSON.stringify(Object.fromEntries(fields.map(id=>[id,input(id).value]))));
      forget.hidden=false;
      result.textContent='已在此浏览器保存参数，不保存图片或文件名。';
    }catch{result.textContent='此浏览器不允许保存设置。'}
  };
  forget.onclick=()=>{
    try{localStorage.removeItem(key);forget.hidden=true;result.textContent='已取消常用设置，下次将使用默认值。'}
    catch{result.textContent='无法清除设置，请检查浏览器权限。'}
  };

  function resetResults(){
    for(const item of outputs) URL.revokeObjectURL(item.url);
    outputs.length=0;
    previews.replaceChildren();
    pack.disabled=true;
    result.textContent='';
  }
  function changed(){
    resetResults();
    convert.disabled=!selected.length;
    stitch.disabled=selected.length<2;
    panel.querySelector('#selection')!.textContent=selected.length?
      '已选 '+selected.length+' 张 · '+selected.reduce((sum,f)=>sum+f.size,0).toLocaleString()+' 字节 · 动图仅保留静态画面':'支持多选，动图仅保留静态画面。';
    const lossless=input('kind').value==='png';
    const capped=limit.valueAsNumber>0;
    buttons.forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.kb===limit.value)));
    panel.querySelector('#size-hint')!.textContent=capped?
      '每张最多 '+(limit.valueAsNumber*1000).toLocaleString()+' 字节。'+(lossless?'PNG 将等比缩小尺寸。':'自动调节质量，必要时等比缩小尺寸。'):
      '不限制文件大小，可自行调节导出质量。';
    input('quality').disabled=lossless||capped;
    panel.querySelector('#quality-label')!.textContent=lossless?'无损':capped?'自动':input('quality').value+'%';
  }
  panel.oninput=event=>{
    if(event.target===files){
      selected=Array.from(files.files||[]);
      // Cleared so that picking a removed picture again still fires.
      files.value='';
      renderQueue();
    }
    changed();
  };
  panel.querySelector<HTMLButtonElement>('#clear-pics')!.onclick=()=>{files.value='';selected=[];renderQueue();changed()};
  async function processImage(file:File, index:number, crop=input('crop').value){
    if(!['image/png','image/jpeg','image/webp'].includes(file.type)) throw Error('格式不支持');
    const bitmap=await createImageBitmap(file);
    const canvas=document.createElement('canvas');
    try{
      const [a,b]=crop.split(':').map(Number);
      let w=bitmap.width,h=bitmap.height;
      if(a){
        if(w/h>a/b) w=h*a/b;
        else h=w*b/a;
      }
      const max=input('edge').valueAsNumber;
      const scale=max?Math.min(1,max/Math.max(w,h)):1;
      const ctx=canvas.getContext('2d')!;
      const kind=input('kind').value;
      const mime='image/'+kind;
      const cap=limit.valueAsNumber*1000;
      const encode=async(quality:number)=>{
        const data=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,mime,quality));
        if(!data||data.type!==mime)throw Error('浏览器不支持该格式或尺寸');
        return data;
      };
      let blob:Blob|undefined;
      let ratio=scale;
      // Test the encoded bytes. Shrink from the original only if lowering quality isn't enough.
      for(let pass=0;pass<18&&!blob;pass++){
        canvas.width=Math.max(1,Math.round(w*ratio));
        canvas.height=Math.max(1,Math.round(h*ratio));
        if(kind==='jpeg'){
          ctx.fillStyle='#fff';
          ctx.fillRect(0,0,canvas.width,canvas.height);
        }
        ctx.imageSmoothingQuality='high';
        ctx.drawImage(bitmap,(bitmap.width-w)/2,(bitmap.height-h)/2,w,h,0,0,canvas.width,canvas.height);
        if(!cap){blob=await encode(Number(input('quality').value)/100);break}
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
      if(!blob||blob.size>cap)throw Error('请提高大小上限或更换格式');
      const name='image-'+String(index).padStart(3,'0')+'.'+(kind==='jpeg'?'jpg':kind);
      const url=URL.createObjectURL(blob);
      outputs.push({name,blob,url});
      const row=document.createElement('article');
      const img=new Image();
      img.src=url;
      img.alt='结果预览';
      const desc=document.createElement('div');
      desc.textContent=file.name;
      const size=document.createElement('small');
      size.textContent=canvas.width+' × '+canvas.height+' · '+file.size.toLocaleString()+' → '+blob.size.toLocaleString()+' 字节'+(cap?' · 已达标':'');
      desc.append(size);
      const link=document.createElement('a');
      link.className='download';
      link.href=url;
      link.download=name;
      link.textContent='下载 '+name.split('.').pop()!.toUpperCase();
      row.append(img,desc,link);
      previews.append(row);
    }finally{
      bitmap.close();
      canvas.width=canvas.height=0;
    }
  }
  convert.onclick=async()=>{
    if(!limit.reportValidity()||!input('edge').reportValidity()) return;
    resetResults();
    panel.disabled=true;
    const failed:string[]=[];
    try{
      for(const [i,file] of selected.entries()){
        result.textContent='正在处理 '+(i+1)+' / '+selected.length;
        try{await processImage(file,i+1)}
        catch(error){failed.push(file.name+'（'+(error as Error).message+'）')}
      }
      result.textContent='已处理 '+outputs.length+' 张'+(failed.length?' · 未能处理 '+failed.join('、')+'，请检查格式和尺寸。':'');
      pack.disabled=!outputs.length;
    }finally{panel.disabled=false}
  };
  async function join(){
    const bitmaps:ImageBitmap[]=[];
    const canvas=document.createElement('canvas');
    try{
      for(const file of selected) bitmaps.push(await createImageBitmap(file));
      const {width,height:full,rows}=stitchLayout(bitmaps);
      // Common canvas limits; past them browsers return a blank or null image.
      if(width*full>100_000_000) throw Error('太长了，请分批拼接');
      const slices=rows.map(row=>({top:0,end:row.height}));
      let trimmed=0;
      if(input('trim').checked){
        let previous=signature(bitmaps[0],width,rows[0].height);
        for(let i=1;i<bitmaps.length;i++){
          const current=signature(bitmaps[i],width,rows[i].height);
          const cut=overlapCut(previous,current);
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
      canvas.width=width;
      canvas.height=height;
      const ctx=canvas.getContext('2d')!;
      ctx.imageSmoothingQuality='high';
      let y=0;
      bitmaps.forEach((bitmap,i)=>{
        const {top,end}=slices[i],scale=width/bitmap.width;
        ctx.drawImage(bitmap,0,top/scale,bitmap.width,(end-top)/scale,0,y,width,end-top);
        y+=end-top;
      });
      const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/png'));
      if(!blob) throw Error('浏览器无法生成这么大的图片');
      return {trimmed,file:new File([blob],'长图（'+selected.length+' 张）',{type:'image/png'})};
    }finally{
      bitmaps.forEach(bitmap=>bitmap.close());
      canvas.width=canvas.height=0;
    }
  }
  stitch.onclick=async()=>{
    if(!limit.reportValidity()||!input('edge').reportValidity()) return;
    resetResults();
    panel.disabled=true;
    result.textContent='正在拼接 '+selected.length+' 张';
    try{
      const {file,trimmed}=await join();
      await processImage(file,1,'0');
      result.textContent='已按列表顺序拼成一张长图'+(trimmed?' · 裁掉了 '+trimmed+' 处重叠':'');
      pack.disabled=false;
    }catch(error){result.textContent='拼接失败：'+(error as Error).message+'。WebP 最高 16383 像素，更长请选 JPG 或 PNG。'}
    finally{panel.disabled=false}
  };
  pack.onclick=async()=>{
    panel.disabled=true;
    try{
      const {zipSync}=await import('fflate');
      const parts:Record<string,Uint8Array>={};
      for(const {name,blob} of outputs) parts[name]=new Uint8Array(await blob.arrayBuffer());
      const link=document.createElement('a');
      link.href=URL.createObjectURL(new Blob([new Uint8Array(zipSync(parts,{level:0}))],{type:'application/zip'}));
      link.download='images.zip';
      link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),60000);
    }catch{result.textContent='打包失败，请分批处理或单独下载。'}
    finally{panel.disabled=false}
  };
  usePreset();
  if(root===document){
    applyTask();
    window.addEventListener('hashchange',applyTask);
  }
  renderQueue();
  changed();
  return ()=>{clearThumbs();resetResults()};
}
