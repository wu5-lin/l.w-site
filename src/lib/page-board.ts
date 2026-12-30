import {pageRange,compact} from './page-range';
import worker from 'pdfjs-dist/build/pdf.worker.min.mjs?worker&url';

type Entry={file:File,count:number,range:string};
const batch=8;

export function pageBoard(){
  let close=()=>{};
  function attach(row:HTMLElement,entry:Entry,input:HTMLInputElement,validate:()=>void){
    if(entry.file.type.startsWith('image/'))return;
    const toggle=document.createElement('button');
    toggle.type='button';
    toggle.textContent='排页';
    toggle.setAttribute('aria-expanded','false');
    toggle.setAttribute('aria-label','排页 · '+entry.file.name);
    const panel=document.createElement('section');
    panel.className='page-board';
    panel.hidden=true;
    row.append(toggle,panel);
    toggle.onclick=async()=>{
      const wasOpen=!panel.hidden;
      close();
      if(wasOpen)return;
      let pages:number[];
      try{pages=pageRange(input.value,entry.count)}catch{input.focus();return}
      let start=0,revision=0,drag=-1;
      const history:number[][]=[];
      const cache=new Map<number,HTMLCanvasElement>();
      let task:import('pdfjs-dist').PDFDocumentLoadingTask|undefined;
      let render:import('pdfjs-dist').RenderTask|undefined;
      let closed=false;
      const reset=()=>{
        closed=true;
        revision++;
        render?.cancel();
        void task?.destroy().catch(()=>{});
        cache.clear();
        panel.replaceChildren();
        panel.hidden=true;
        toggle.setAttribute('aria-expanded','false');
        input.removeEventListener('input',reset);
        toggle.textContent='排页';
        close=()=>{};
      };
      close=reset;
      input.addEventListener('input',reset);
      panel.hidden=false;
      toggle.textContent='收起';
      toggle.setAttribute('aria-expanded','true');
      panel.textContent='正在加载缩略图…';
      try{
        const pdfjs=await import('pdfjs-dist');
        if(closed)return;
        pdfjs.GlobalWorkerOptions.workerSrc=worker;
        const data=await entry.file.arrayBuffer();
        if(closed)return;
        task=pdfjs.getDocument({data,useSystemFonts:true,disableWorkerRendering:true});
        const pdf=await task.promise;
        if(closed)return;
        function button(label:string,fn:()=>void,disabled=false,description=label){
          const b=document.createElement('button');
          b.type='button';
          b.textContent=label;
          b.disabled=disabled;
          b.title=description;
          b.setAttribute('aria-label',description);
          b.onclick=fn;
          return b;
        }
        function apply(next:number[],focus:number,undo=false){
          if(!undo){
            history.push(pages);
            if(history.length>12)history.shift();
          }
          pages=next;
          input.value=compact(pages);
          entry.range=input.value;
          validate();
          start=Math.floor(Math.max(0,focus)/batch)*batch;
          show();
          panel.querySelectorAll<HTMLElement>('.page-tile')[focus-start]?.focus({preventScroll:true});
        }
        function move(i:number,j:number){
          if(j===i||i<0||j<0||j>=pages.length)return;
          const next=pages.slice();
          next.splice(j,0,...next.splice(i,1));
          apply(next,j);
        }
        function show(){
          const rev=++revision;
          render?.cancel();
          const nav=document.createElement('div');
          nav.className='row';
          const end=Math.min(pages.length,start+batch);
          const counter=document.createElement('small');
          counter.textContent=(start+1)+'–'+end+' / '+pages.length;
          nav.append(button('上一组',()=>{start-=batch;show()},!start),counter,
            button('下一组',()=>{start+=batch;show()},end===pages.length),
            button('撤销',()=>apply(history.pop()!,0,true),!history.length),
            button('全部页',()=>apply(pageRange('',entry.count),0)));
          const grid=document.createElement('div');
          grid.className='page-grid';
          const tip=document.createElement('small');
          tip.textContent='按输出顺序排列 · 拖动或用箭头移动，× 排除该页';
          panel.replaceChildren(nav,tip,grid);
          const slots:HTMLElement[]=[];
          for(let i=start;i<end;i++){
            const tile=document.createElement('div');
            tile.className='page-tile';
            tile.tabIndex=-1;
            tile.draggable=true;
            tile.ondragstart=e=>{drag=i;e.dataTransfer!.setData('text/plain',String(i))};
            tile.ondragend=()=>{drag=-1};
            tile.ondragover=e=>{if(drag>=0)e.preventDefault()};
            tile.ondrop=e=>{
              e.preventDefault();
              if(!row.closest('fieldset')?.disabled)move(drag,i);
              drag=-1;
            };
            const slot=document.createElement('div');
            slot.className='thumbnail';
            slot.textContent='…';
            slots.push(slot);
            const title=document.createElement('small');
            title.textContent=(i+1)+' · 原第 '+(pages[i]+1)+' 页';
            tile.append(slot,title,button('←',()=>move(i,i-1),!i,'前移第 '+(i+1)+' 项'),
              button('→',()=>move(i,i+1),i===pages.length-1,'后移第 '+(i+1)+' 项'),
              button('×',()=>apply(pages.filter((_,k)=>k!==i),Math.min(i,pages.length-2)),pages.length===1,'排除第 '+(i+1)+' 项'));
            grid.append(tile);
          }
          void paint(rev,slots);
        }
        async function paint(rev:number,slots:HTMLElement[]){
          for(const [j,slot] of slots.entries()){
            if(rev!==revision)return;
            const index=pages[start+j];
            try{
              let canvas=cache.get(index);
              if(!canvas){
                const page=await pdf.getPage(index+1);
                if(rev!==revision)return;
                const size=page.getViewport({scale:1});
                const viewport=page.getViewport({scale:Math.min(220/size.width,280/size.height)});
                canvas=document.createElement('canvas');
                canvas.width=Math.ceil(viewport.width);
                canvas.height=Math.ceil(viewport.height);
                render=page.render({canvas,viewport});
                await render.promise;
                if(rev!==revision)return;
                page.cleanup();
                if(cache.size>=16)cache.delete(cache.keys().next().value!);
                cache.set(index,canvas);
              }
              const copy=document.createElement('canvas');
              copy.width=canvas.width;
              copy.height=canvas.height;
              copy.getContext('2d')!.drawImage(canvas,0,0);
              slot.replaceChildren(copy);
            }catch{slot.textContent='无预览'}
          }
        }
        show();
      }catch{
        if(!closed)panel.textContent='缩略图加载失败，可继续用页码排页。';
      }
    };
  }
  return {attach,close:()=>close()};
}
