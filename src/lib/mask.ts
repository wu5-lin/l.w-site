export function mountMask(download:(blob:Blob,name:string,type:string)=>void){
  const canvas=document.querySelector<HTMLCanvasElement>('#mask-canvas')!;
  const ctx=canvas.getContext('2d')!;
  const empty=document.getElementById('empty-image')!;
  const file=document.querySelector<HTMLInputElement>('#original')!;
  const status=document.getElementById('metadata')!;
  const blank=document.querySelector<HTMLButtonElement>('#clear-image')!;
  const undo=document.querySelector<HTMLButtonElement>('#undo')!;
  const save=document.querySelector<HTMLButtonElement>('#save-image')!;
  type Point={x:number,y:number};
  type Rect={from:Point,to:Point};
  let image:ImageBitmap|undefined, rects:Rect[]=[], start:Point|undefined;
  let info='',version=0,pointer=-1;
  function fill({from,to}:Rect){
    const left=Math.floor(Math.min(from.x,to.x)),top=Math.floor(Math.min(from.y,to.y));
    ctx.fillStyle='#161616';
    ctx.fillRect(left,top,Math.ceil(Math.max(from.x,to.x))-left,Math.ceil(Math.max(from.y,to.y))-top);
  }
  function paint(){
    if(!image)return;
    ctx.clearRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(image,0,0);
    for(const rect of rects)fill(rect);
    status.textContent=info+' · 已遮挡 '+rects.length+' 处';
    undo.disabled=!rects.length;
    save.disabled=!!start;
  }
  function clear(){
    version++;
    image?.close();image=undefined;
    canvas.width=canvas.height=0;
    rects=[];start=undefined;pointer=-1;
    empty.hidden=false;
    canvas.hidden=blank.disabled=save.disabled=undo.disabled=true;
    status.textContent='';
  }
  async function load(source:File){
    clear();
    const ticket=version;
    status.textContent='正在本机打开图片…';
    try{
      if(!['image/jpeg','image/png','image/webp'].includes(source.type))throw Error();
      const bytes=new Uint8Array(await source.slice(0,1048576).arrayBuffer());
      const marker=/Exif\x00\x00|eXIf|EXIF/.test(new TextDecoder('latin1').decode(bytes));
      const bmp=await createImageBitmap(source);
      if(ticket!==version){bmp.close();return}
      if(bmp.width*bmp.height>32000000||Math.max(bmp.width,bmp.height)>16384){bmp.close();throw Error()}
      image=bmp;
      canvas.width=bmp.width;canvas.height=bmp.height;
      info=bmp.width+' × '+bmp.height+' · 首段'+(marker?'检测到':'未发现')+' EXIF 标记';
      empty.hidden=true;
      canvas.hidden=blank.disabled=false;
      paint();
    }catch{if(ticket===version)status.textContent='无法打开。请使用有效的静态图片，最多 3200 万像素，长边不超过 16384。'}
  }
  function point(e:PointerEvent){
    const box=canvas.getBoundingClientRect();
    return {x:Math.min(1,Math.max(0,(e.clientX-box.left)/box.width))*canvas.width,y:Math.min(1,Math.max(0,(e.clientY-box.top)/box.height))*canvas.height};
  }
  canvas.onpointerdown=e=>{
    if(start||!image||e.button!==0)return;
    canvas.setPointerCapture(e.pointerId);
    pointer=e.pointerId;start=point(e);save.disabled=true;
  };
  canvas.onpointermove=e=>{
    if(start&&e.pointerId===pointer){paint();fill({from:start,to:point(e)})}
  };
  canvas.onpointerup=e=>{
    if(!start||e.pointerId!==pointer)return;
    const to=point(e);
    if(Math.abs(start.x-to.x)>=1&&Math.abs(start.y-to.y)>=1)rects.push({from:start,to});
    start=undefined;pointer=-1;paint();
  };
  canvas.onlostpointercapture=()=>{if(start){start=undefined;pointer=-1;paint()}};
  undo.onclick=()=>{rects.pop();paint()};
  blank.onclick=clear;
  file.onchange=()=>{const img=file.files?.[0];file.value='';if(img)void load(img)};
  window.addEventListener('paste',e=>{
    if(document.getElementById('redactor')!.hidden||document.querySelector('dialog[open]'))return;
    const img=e.clipboardData?.files[0];
    if(img?.type.startsWith('image/')){e.preventDefault();void load(img)}
  });
  save.onclick=()=>{
    if(!image||start)return;
    if(!rects.length&&!confirm('还没有遮挡区域。仅重新编码图片并移除原始元数据？'))return;
    const ticket=version;
    canvas.toBlob(blob=>{
      if(ticket!==version)return;
      if(blob)download(blob,'图片.png','image/png');
      else status.textContent='导出失败，请尝试尺寸较小的图片。';
    },'image/png');
  };
}
