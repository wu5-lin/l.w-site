(()=>{
  function mount(){
    if(document.getElementById('lw-command')) return;
    if(location.hostname==='lw-jalen.pages.dev'){
      const entry=document.querySelector('.direct-link');
      if(entry){
        entry.removeAttribute('href');
        entry.title='正在使用直连入口，进度保存在当前域名';
        entry.lastChild.textContent='直连版';
      }
      const footerLink=document.querySelector('.direct-footer');
      if(footerLink){footerLink.href='https://lw.jalen.ccwu.cc/';footerLink.textContent='原站首页'}
    }
    const dialog=document.createElement('dialog');
    dialog.id='lw-command';
    dialog.setAttribute('aria-label','快捷指令');
    dialog.innerHTML=`
      <section class="command-head">
        <strong>快捷任务</strong><span>本机识别</span>
        <button type="button" class="dismiss" aria-label="关闭快捷任务">×</button>
      </section>
      <input type="search" aria-label="搜索指令或文章" placeholder="输入任务，或搜索工具与文章" maxlength="160" autocomplete="off" autofocus>
      <section class="command-examples" aria-label="试填指令">
        <button type="button">图片压到 200 KB</button>
        <button type="button">提取 PDF 第 3 到 8 页的原图</button>
        <button type="button">专注 45 分钟</button>
      </section>
      <div></div>
      <footer aria-live="polite">↑ ↓ 选择　Enter 打开　Esc 关闭</footer>`;
    document.body.append(dialog);
    // Added from here so a closed dialog never holds up the first paint.
    document.head.append(Object.assign(document.createElement('link'),{rel:'stylesheet',href:'/commands.css'}));
    const input=dialog.querySelector('input');
    const list=dialog.querySelector('div');
    const footer=dialog.querySelector('footer');
    const hint=footer.textContent;
    dialog.querySelector('.dismiss').onclick=()=>dialog.close();
    const examples=dialog.querySelector('.command-examples');
    for(const button of examples.children)button.onclick=()=>{
      input.value=button.textContent;
      input.focus();
      input.select();
      render();
    };
    const commands=[
      ['PDF · 提取内嵌原图','/tools/pdf/#mode=extract'],
      ['数据中心 · 备份与恢复','/tools/data/'],
      ['AI 输出整理 · 表格检查 / Excel','/tools/ai/#table'],
      ['LaTeX 公式转换 · MathML','/tools/ai/#math'],
      ['参考文献 · BibTeX / RIS 转 APA','/tools/ai/#refs'],
      ['文本脱敏 · 手机号 / 邮箱 / 路径','/tools/ai/#privacy'],
      ['截图打码 · 检查 EXIF','/tools/ai/#mask'],
      ['图片压到 200 KB 以内','/tools/images/#kb=200'],
      ['Markdown 转 Word / PDF · 清理格式','/tools/ai/#text'],
      ['对比两份 AI 回答','/tools/ai/#compare'],
      ['三级 · 今日速练 10 题','/tools/ncre3/quiz.html?run=smart'],
      ['三级 · 限时模考','/tools/ncre3/quiz.html#exam'],
      ['子网掩码 · 错因复盘','/tools/ncre3/ext.html?run=mask'],
      ['复习今日错题','/tools/ncre3/quiz.html?run=wrong'],
      ['Liji · 桌面图像测量','/liji/'],
      ['PDF 工具 · 合并 / 拆分 / 转图片','/tools/pdf/'],
      ['图片工具箱 · 压缩 / 裁剪 / 转换','/tools/images/'],
      ['开发小工具 · JSON / Base64 / 时间戳 / 密码 / 二维码','/tools/dev/'],
      ['图片转 PDF','/tools/pdf/'],
      ['番茄钟 · 专注 / 休息 / 白噪音','/tools/focus/'],
      ['沉浸专注 · 风景番茄钟','/tools/focus/#immersive'],
      ['小憩 · 放河灯','/tools/play/#lantern'],
      ['小憩 · 风景华容道','/tools/play/#puzzle'],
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
    // Emit only known local routes and validated parameters. Never send raw task text to tools.
    function parseTask(text){
      const q=text.normalize('NFKC').toLowerCase().replace(/\s+/g,'');
      if(!q)return;
      const ai='/tools/ai/#';
      if(/数据中心|备份|恢复数据|迁移数据|导入进度/.test(q))return ['数据中心 · 备份与恢复','/tools/data/'];
      if(/专注|番茄钟|倒计时/.test(q)){
        const minutes=Number(q.match(/(?<![.\d-])(\d{1,3})(?:分钟|分|min)/)?.[1]);
        return minutes>=1&&minutes<=120?['专注 '+minutes+' 分钟 · 确认后开始','/tools/focus/#minutes='+minutes]:['设置番茄钟','/tools/focus/'];
      }
      const count=q.match(/(?<!\d)(5|10|20|30)道?(?:错题|新题|选择题|真题|填空题|应用题|题)/)?.[1];
      if(count&&!/子网|掩码/.test(q)){
        const topic=[['错题','wrong'],['新题','fresh'],['选择','choice'],['真题','real'],['填空','blank'],['应用','apply']].find(([k])=>q.includes(k));
        const bank=/扩展/.test(q)&&(!topic||['wrong','fresh'].includes(topic[1]))?'ext':'quiz';
        return [(bank==='ext'?'扩展库':'主库')+' · '+(topic?.[0]||'智能练习')+' · '+count+' 题','/tools/ncre3/'+bank+'.html?run=custom&count='+count+'&scope='+(topic?.[1]||'smart')];
      }
      if(/打码|遮盖|exif|去定位|抹掉|遮挡/.test(q))return ['截图打码 · 导出重新编码的 PNG',ai+'mask'];
      if(/隐私|脱敏|匿名|敏感|手机号|身份证|去除邮箱/.test(q))return ['检查敏感内容 · 预览替换',ai+'privacy'];
      if(/公式|latex|mathml/.test(q))return ['LaTeX 公式转换 · 预览 MathML',ai+'math'];
      if(/参考文献|bibtex|引用格式|vancouver/.test(q))return ['参考文献 · 格式整理',ai+'refs'];
      if(/表格|excel|xlsx|csv|查重|空值/.test(q))return ['整理表格 · 核对后导出 Excel',ai+'table'];
      if(/对比|比较|差异/.test(q))return ['逐行对比两段文字',ai+'compare'];
      if(/word|docx|markdown|去格式|纯文本|清理文本|整理.*回答/.test(q))return ['整理文字 · 导出 Word 或打印 PDF',ai+'text'];
      if(/(图片|照片|jpg|png).*(转|合并|做成|拼成).*pdf/.test(q))return ['图片转 PDF · 合并为一个文件','/tools/pdf/'];
      if(/json|base64|时间戳|哈希|二维码|qrcode|sha-?\d|随机密码|urldecode|url编码|url解码|字数/.test(q))return ['开发小工具 · 格式化与编解码','/tools/dev/'];
      if(/pdf|提取.*页|拆.*页|提取原图/.test(q)){
        const span=q.match(/(?:第|提取|pdf|截取|抽取|拆分)([\d、,页至到第~—-]+)页/);
        const pages=span?.[1].replace(/[页第]/g,'').replace(/[~—至到]/g,'-').replace(/、/g,',')||'';
        const range=/^[1-9]\d{0,4}(-[1-9]\d{0,4})?(,[1-9]\d{0,4}(-[1-9]\d{0,4})?){0,19}$/.test(pages)?pages:'';
        const original=/原图|内嵌|嵌入|抽图|原始图/.test(q)||(/提取.*(图片|图像)/.test(q)&&!/转/.test(q));
        const mode=original?'extract':/图片|png|转图/.test(q)?'png':/拆|分开/.test(q)?'split':'pdf';
        return ['PDF · '+(range?'第 '+range+' 页 · ':'')+({extract:'提取内嵌原图',pdf:'提取或合并',png:'整页转 PNG',split:'逐页拆分'})[mode],
          '/tools/pdf/#mode='+mode+(range?'&pages='+range:'')];
      }
      if(/子网掩码|练.*子网|掩码题/.test(q))return ['子网掩码专项 · 逐题核对网络位','/tools/ncre3/ext.html?run=mask'];
      if(/子网/.test(q))return ['子网划分计算器','/tools/ncre3/subnet.html'];
      if(/到期/.test(q))return ['三级网络技术 · 到期复习','/tools/ncre3/'+(/扩展/.test(q)?'ext':'quiz')+'.html?run=due'];
      if(/错题|复习|刷题/.test(q))return ['三级网络技术 · '+(/错题/.test(q)?'错题重做':'今日速练'),
        '/tools/ncre3/'+(/扩展/.test(q)?'ext':'quiz')+'.html?run='+(/错题/.test(q)?'wrong':'smart')];
      if(/长图|拼接/.test(q))return ['图片拼长图 · 按选择顺序上下拼接','/tools/images/'];
      const match=q.match(/(?:^|[^0-9.-])(\d+(?:\.\d+)?)(kb?|mb?|千字节|兆)(?![a-z])/);
      if(match||/图片|压缩|照片|压图|webp|jpg|jpeg/.test(q)){
        const kb=match?Math.floor(Number(match[1])*(/^(m|兆)/.test(match[2])?1000:1)):0;
        if((match&&(kb<1||kb>50000))||/无损|不缩放|不改尺寸/.test(q))return ['打开图片工具箱 · 请手动核对限制','/tools/images/'];
        const format=/jpg|jpeg/.test(q)?'jpeg':/png/.test(q)?'png':'webp';
        return ['批量转 '+format.toUpperCase()+(kb?' · 每张 ≤ '+kb+' KB':' · 自选质量'),
          '/tools/images/#format='+format+(kb?'&kb='+kb:'')];
      }
      if(/河灯|许愿/.test(q))return ['放一盏河灯','/tools/play/#lantern'];
      if(/华容道|拼图|游戏/.test(q))return ['风景华容道','/tools/play/#puzzle'];
      if(/简报|资讯|热点/.test(q))return ['查看最新简报','/tools/digest/'];
    }
    function render(){
      const q=input.value.trim();
      examples.hidden=!!q;
      const matches=commands.filter(([name])=>name.toLowerCase().includes(q.toLowerCase()));
      const suggestion=parseTask(q);
      if(suggestion){
        const index=matches.findIndex(([,route])=>route===suggestion[1]);
        if(index!==-1)matches.splice(index,1);
        matches.unshift(suggestion);
      }
      matches.push([q?'全文搜索「'+q+'」':'站内全文搜索',q?'/search/#q='+encodeURIComponent(q):'/search/']);
      list.replaceChildren();
      for(const [name,action] of matches){
        const b=document.createElement('button');
        b.textContent=name;
        if(action===suggestion?.[1])b.dataset.suggested='true';
        b.onclick=()=>{
          if(typeof action==='function')return action();
          dialog.close();
          location.assign(action);
        };
        list.append(b);
      }
      footer.textContent=suggestion?'本机识别 · 回车打开工具，确认后再处理':hint;
      selected=0;
      highlight();
    }
    function open(e){
      e.preventDefault();
      input.value=e.currentTarget?.dataset?.task||'';
      if(!dialog.open) dialog.showModal();
      input.focus();
      render();
    }
    input.oninput=render;
    document.querySelectorAll('[data-task]').forEach(button=>button.addEventListener('click',open));
    dialog.addEventListener('close',()=>{input.value='';list.replaceChildren()});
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
    if(trigger.matches('.nav-icon') && !trigger.querySelector('kbd'))trigger.append(document.createElement('kbd'));
    const shortcut=navigator.platform.includes('Mac')?'⌘ K':'Ctrl K';
    document.querySelectorAll('.nav-icon kbd,[data-task] kbd').forEach(key=>key.textContent=shortcut);
    trigger.title='快捷任务与搜索 · Ctrl / ⌘ K';
    trigger.setAttribute('aria-label',trigger.title);
    trigger.onclick=open;
  }
  if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',mount);
  else mount();

  // Fetch a page while the pointer rests on its link. The service worker answers the click with it.
  const seen=new Set([location.pathname]);
  let rest=0;
  function ahead(e){
    clearTimeout(rest);
    const a=e.target.closest?.('a[href]');
    if(!a||a.origin!==location.origin||!/(\/|\.html)$/.test(a.pathname)||seen.has(a.pathname)||
      navigator.connection?.saveData||/2g/.test(navigator.connection?.effectiveType||'')||!navigator.serviceWorker?.controller) return;
    rest=setTimeout(()=>{
      seen.add(a.pathname);
      setTimeout(()=>seen.delete(a.pathname),60000);
      fetch(a.pathname).catch(()=>seen.delete(a.pathname));
    },e.type==='touchstart'?0:65);
  }
  document.addEventListener('pointerover',ahead,{passive:true});
  document.addEventListener('touchstart',ahead,{passive:true});
})();
