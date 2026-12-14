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
    input('quality').disabled=lossless;
    panel.querySelector('#quality-label')!.textContent=lossless?'无损':input('quality').value+'%';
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
      canvas.width=Math.max(1,Math.round(w*scale));
      canvas.height=Math.max(1,Math.round(h*scale));
      const ctx=canvas.getContext('2d')!;
      const kind=input('kind').value;
      if(kind==='jpeg'){
        ctx.fillStyle='#fff';
        ctx.fillRect(0,0,canvas.width,canvas.height);
      }
      ctx.imageSmoothingQuality='high';
      ctx.drawImage(bitmap,(bitmap.width-w)/2,(bitmap.height-h)/2,w,h,0,0,canvas.width,canvas.height);
      const mime='image/'+kind;
      const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,mime,Number(input('quality').value)/100));
      if(!blob || blob.type!==mime) throw Error('浏览器不能导出此格式或尺寸');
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
      size.textContent=canvas.width+' × '+canvas.height+' · '+file.size.toLocaleString()+' → '+blob.size.toLocaleString()+' 字节';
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
    if(!input('edge').reportValidity()) return;
    resetResults();
    panel.disabled=true;
    const failed:string[]=[];
    try{
      for(const [i,file] of selected.entries()){
        result.textContent='正在处理 '+(i+1)+' / '+selected.length;
        try{await processImage(file,i+1)}
        catch{failed.push(file.name)}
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
  changed();
  return resetResults;
}
