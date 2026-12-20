export function mount(root:Document | HTMLElement, initial:File[]=[]){
  const panel = root.querySelector<HTMLFieldSetElement>('.pictures fieldset')!;
  const input = (id:string) => panel.querySelector<HTMLInputElement>('#'+id)!;
  const files = input('pictures');
  let selected=initial;
  const convert = panel.querySelector<HTMLButtonElement>('#convert')!;
  const pack = panel.querySelector<HTMLButtonElement>('#pack')!;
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
    if(event.target===files) selected=Array.from(files.files||[]);
    changed();
  };
  panel.querySelector<HTMLButtonElement>('#clear-pics')!.onclick=()=>{files.value='';selected=[];changed()};
  async function processImage(file:File, index:number){
    if(!['image/png','image/jpeg','image/webp'].includes(file.type)) throw Error('格式不支持');
    const bitmap=await createImageBitmap(file);
    const canvas=document.createElement('canvas');
    try{
      const [a,b]=input('crop').value.split(':').map(Number);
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
  changed();
  return resetResults;
}
