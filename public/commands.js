(()=>{
  function mount(){
    if(document.getElementById('lw-command')) return;
    const dialog=document.createElement('dialog');
    dialog.id='lw-command';
    dialog.setAttribute('aria-label','快捷指令');
    dialog.innerHTML='<input type="search" aria-label="搜索指令或文章" placeholder="输入工具、页面或文章关键词…" autofocus><div></div><footer>↑ ↓ 选择　Enter 打开　Esc 关闭</footer>';
    document.body.append(dialog);
    const input=dialog.querySelector('input');
    const list=dialog.querySelector('div');
    const footer=dialog.querySelector('footer');
    const hint=footer.textContent;
    const commands=[
      ['PDF 工具 · 合并 / 拆分 / 转图片','/tools/pdf/'],
      ['图片工具箱 · 压缩 / 裁剪 / 转换','/tools/images/'],
      ['番茄钟 · 专注 / 休息 / 白噪音','/tools/focus/'],
      ['沉浸专注 · 风景番茄钟','/tools/focus/#immersive'],
      ['收藏导航 · 网站与开源项目','/links/'],
      ['资讯简报','/tools/digest/'],['碎碎念 · 个人动态','/moments/'],
      ['三级网络技术备考','/tools/ncre3/'],['全部工具','/tools/'],
      ['首页','/'],['文章归档','/archive/'],['标签','/tags/'],['现在','/now/'],
      ['离线下载 · 题库、阅读与工具','/tools/#offline-packs'],
      ['SEM 粒径分析','/tools/particle/'],
      ['切换深浅色主题',()=>{
        document.querySelector('#theme-toggle,.ncre-theme-btn')?.click();
        dialog.close();
      }],
      ['复制邮箱',async()=>{
        const mail='hello'+'@'+'jalen.ccwu.cc';
        try {await navigator.clipboard.writeText(mail);footer.textContent='邮箱已复制'}
        catch {footer.textContent=mail}
      }]
    ];
    let selected=0;
    function highlight(){
      [...list.children].forEach((b,i)=>b.classList.toggle('chosen',i===selected));
      list.children[selected]?.scrollIntoView({block:'nearest'});
    }
    function render(){
      const q=input.value.trim();
      const matches=commands.filter(([name])=>name.toLowerCase().includes(q.toLowerCase()));
      matches.push([q?'全文搜索「'+q+'」':'站内全文搜索','/search/?q='+encodeURIComponent(q)]);
      list.replaceChildren();
      for(const [name,action] of matches){
        const b=document.createElement('button');
        b.textContent=name;
        b.onclick=()=>typeof action==='function'?action():location.assign(action);
        list.append(b);
      }
      footer.textContent=hint;
      selected=0;
      highlight();
    }
    function open(e){
      e.preventDefault();
      input.value='';
      if(!dialog.open) dialog.showModal();
      input.focus();
      render();
    }
    input.oninput=render;
    dialog.addEventListener('click',e=>{if(e.target===dialog) dialog.close()});
    document.addEventListener('keydown',e=>{
      if(e.isComposing) return;
      if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k') return open(e);
      if(!dialog.open) return;
      e.stopPropagation();
      if(e.target!==input) return;
      if(e.key==='Enter'){e.preventDefault();list.children[selected]?.click()}
      if(['ArrowDown','ArrowUp'].includes(e.key)){
        e.preventDefault();
        selected=(selected+(e.key==='ArrowDown'?1:-1)+list.children.length)%list.children.length;
        highlight();
      }
    },true);
    let trigger=document.querySelector('a.nav-icon[href="/search/"]');
    if(!trigger){
      const nav=document.querySelector('.ncre-bar,.topnav');
      if(!nav) return;
      trigger=document.createElement('button');
      trigger.textContent='搜索';
      trigger.className='ncre-theme-btn lw-open';
      nav.append(trigger);
    }
    if(trigger.matches('.nav-icon')){
      const key=document.createElement('kbd');
      key.textContent=navigator.platform.includes('Mac')?'⌘ K':'Ctrl K';
      trigger.append(key);
    }
    trigger.title='快捷指令与搜索 · Ctrl / ⌘ K';
    trigger.setAttribute('aria-label',trigger.title);
    trigger.onclick=open;
  }
  if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',mount);
  else mount();
})();
