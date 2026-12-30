type Tool='pdf'|'images';

export function workspace(root:HTMLElement,initial:File[]=[],start:Tool=root.dataset.start as Tool,standalone=true){
  const nav=root.querySelector<HTMLElement>('.desk-nav')!;
  const hero=standalone?root.closest('.tool-page')?.querySelector('.page-title'):null;
  const title=hero?.querySelector('h1');
  const intro=hero?.querySelector('p');
  const originalTitle=title?.textContent,originalText=intro?.textContent;
  const status=root.querySelector<HTMLElement>('.desk-status')!;
  const tabs=nav.querySelectorAll<HTMLButtonElement>('[data-switch]');
  const panes=Array.from(root.querySelectorAll<HTMLElement>('[data-tool]'));
  const templates=panes.map(pane=>pane.cloneNode(true) as HTMLElement);
  const mounted=new Map<HTMLElement,()=>void>();
  let current=start;
  let version=0;
  const busy=()=>root.querySelector('fieldset:disabled');
  function reset(pane:HTMLElement){
    mounted.get(pane)?.();
    mounted.delete(pane);
    const template=templates[panes.indexOf(pane)];
    pane.replaceChildren(...Array.from(template.childNodes,node=>node.cloneNode(true)));
  }
  function dispose(){
    version++;
    panes.forEach(reset);
  }
  async function open(tool:Tool,files:File[]=[],focus=false){
    const id=++version;
    const pane=panes.find(el=>el.dataset.tool===tool)!;
    if(files.length&&mounted.has(pane)&&pane.querySelector('#docs article,#to-pdf:not([hidden])')&&
       !confirm('转入会替换目标工具里的文件，继续吗？'))return;
    status.textContent='';
    if(!mounted.has(pane)||files.length){
      try{
        status.textContent='正在打开工具…';
        const mod=tool==='pdf'?await import('./pdf'):await import('./images');
        if(id!==version)return;
        status.textContent='';
        if(busy())return;
        if(mounted.has(pane))reset(pane);
        const other=tool==='pdf'?'images':'pdf';
        const send=(batch:File[])=>void open(other,batch,true);
        mounted.set(pane,mod.mount(pane,files,send,standalone&&tool===start&&!files.length));
      }catch{
        if(id===version)status.textContent='工具加载失败，请联网后重试。';
        return;
      }
    }
    current=tool;
    if(title&&intro){
      title.textContent=tool===start?originalTitle!:(tool==='pdf'?'PDF 工具':'图片工具箱');
      intro.textContent=tool===start?originalText!:(tool==='pdf'?'合并、拆分、重排，或把页面转成图片。':'批量压缩、裁剪、转格式，或把截图拼成长图。');
    }
    panes.forEach(el=>el.hidden=el!==pane);
    tabs.forEach(tab=>tab.setAttribute('aria-pressed',String(tab.dataset.switch===tool)));
    if(focus){
      nav.scrollIntoView({block:'nearest'});
      nav.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus({preventScroll:true});
    }
  }
  tabs.forEach(tab=>tab.onclick=()=>{if(!busy())void open(tab.dataset.switch as Tool,[],true)});
  nav.querySelector<HTMLButtonElement>('[data-empty]')!.onclick=()=>{
    if(busy()||!confirm('清空两边的文件和处理结果？'))return;
    dispose();
    void open(current);
  };
  void open(start,initial);
  return dispose;
}
