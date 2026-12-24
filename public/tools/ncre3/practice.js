// 主库和扩展库共用的练习流程。断点只记录题号、选项下标和进度，不保存填空原文。
const practice = (() => {
  const ext = location.pathname.endsWith('ext.html');
  const key = 'ncre3-round-' + (ext ? 'ext' : 'quiz');
  const byId = id => document.getElementById(id);
  let queueTimer, restoring = false;
  function questions() { return ext ? POOL : BANK.concat(REAL, BLANK, APPLY); }
  function read() {
    try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
  }
  function updateResume() {
    const data = read(), btn = byId('resume');
    btn.hidden = !data || !Array.isArray(data.ids) || !(data.i < data.ids.length);
    if (!btn.hidden) btn.textContent = '继续上次 · 第 ' + (data.i + 1) + ' / ' + data.ids.length + ' 题';
  }
  function clear() {
    try { localStorage.removeItem(key); } catch {}
    updateResume();
  }
  function checkpoint() {
    if (session.isExam || restoring) return;
    const i = session.i + Number(session.answered);
    if (i >= session.list.length) {
      if (!session.skipped.length) return clear();
    }
    const ids = session.list.map(q => q.id);
    const skipped = session.skipped.map(q => q.id);
    // 最后一题答完只剩跳题时，记录一个单独的补练轮次。
    const pending = i >= ids.length;
    const data = pending ? {ids:skipped, i:0, label:'补练跳题', wrong:[], right:0, skipped:[]} : {
      ids, i, skipped, picks:session.picks.map(p=>Number.isInteger(p)?p:null), label:session.label, pool:session.pool, right:session.right,
      wrong:(ext ? session.sw : session.sessionWrong).map(q => q.id)
    };
    try { localStorage.setItem(key, JSON.stringify(data)); }
    catch { byId('feedback').textContent = '浏览器存储不可用，无法保存本轮进度。'; }
  }
  function resume() {
    const data = read();
    if (!data || !Array.isArray(data.ids)) return;
    const map = new Map(questions().map(q => [q.id, q]));
    const lookup = ids => ids.map(id => map.get(id)).filter(Boolean);
    const list = lookup(data.ids);
    if (list.length !== data.ids.length || !list[data.i]) {
      clear();
      byId('study-note').textContent='题库已有变化，请重新开始。累计进度仍保留。';
      return;
    }
    restoring = true;
    try {
      launch(list, data.label, data.pool);
      session.i = data.i;
      session.picks=Array.isArray(data.picks)?data.picks:[];
      session.right = data.right;
      session.skipped = lookup(data.skipped);
      session[ext?'sw':'sessionWrong'] = lookup(data.wrong);
      session.wrong = data.wrong.length;
    } finally { restoring = false; }
    renderQ();
  }
  function distinct(list) {
    const keys = new Set();
    return list.filter(q => {
      const k = q.o ? JSON.stringify([q.q.trim(),q.o.slice().sort()]) : q.id;
      if (keys.has(k)) return false;
      keys.add(k);
      return true;
    });
  }
  function topicDrill() {
    const actions = byId('study-actions');
    if (byId('drill-form')) return;
    const form = document.createElement('form');
    form.id = 'drill-form';
    form.innerHTML = '<input type="search" aria-label="专项练习关键词" placeholder="输入考点，如 VLAN、子网、IPv6" required maxlength="50"><button>组卷练习</button><output></output>';
    actions.append(form);
    const tags=document.createElement('div');
    tags.className='hot-topics';
    for(const word of ['子网','VLAN','IPv6','路由','交换机']){
      const button=document.createElement('button');
      button.textContent=word;
      button.onclick=()=>{input.value=word;form.requestSubmit()};
      tags.append(button);
    }
    actions.append(tags);
    const input = form.querySelector('input');
    const status = form.querySelector('output');
    const bank = questions().map(q=>[q,[q.ch,q.q,...(q.o||[])].join(' ').toLowerCase()]);
    let list = [];
    function filter() {
      const term = input.value.trim().toLowerCase();
      list = term ? distinct(bank.filter(([,text])=>text.includes(term)).map(([q])=>q)) : [];
      status.textContent = term ? list.length ? '匹配 '+list.length+' 题 · 优先错题和未做题，最多练 10 题' : '没有匹配题目，试试其他关键词' : '';
    }
    input.oninput = filter;
    form.onsubmit = event=>{
      event.preventDefault();
      filter();
      if (!list.length) return input.focus();
      const priority = q => state.done[q.id]===0 ? 0 : state.done[q.id]===undefined ? 1 : 2;
      const picked = shuffle(list.slice()).sort((a,b)=>priority(a)-priority(b)).slice(0,10);
      launch(picked, '考点专项');
    };
  }
  function launch(list, label, pool='bank') {
    if (ext) begin(list, label);
    else begin(list, label, pool);
  }
  function run(mode,params) {
    const all = questions();
    if (!all.length) return;
    const due = new Set(reviewDueIds());
    const wrong = new Set(state.wrong);
    const review = all.filter(q=>due.has(q.id)).sort((a,b)=>state.rev[a.id].due.localeCompare(state.rev[b.id].due));
    const mistakes = all.filter(q=>wrong.has(q.id));
    if (mode === 'resume') return resume();
    if (mode === 'wrong' || mode === 'due') {
      const list = mode === 'wrong' ? mistakes : review.slice(0,30);
      if (!list.length) {
        byId('study-note').textContent='没有待练题目，可以开始速练。';
        return;
      }
      return launch(list, mode === 'wrong' ? '全部错题' : '到期复习');
    }
    const base = ext ? POOL : BANK.concat(REAL);
    if(mode==='custom'){
      const count=Number(params.get('count'));
      const limit=[5,10,20,30].includes(count)?count:10;
      const scope=params.get('scope');
      const sets=new Map([
        ['smart',['混合速练',all]],
        ['fresh',['新题练习',all.filter(q=>state.done[q.id]===undefined)]],
        ['wrong',['错题重练',mistakes]],
      ]);
      if(!ext){
        sets.set('choice',['单项选择',BANK.concat(REAL)]);
        sets.set('real',['历年真题',REAL]);
        sets.set('blank',['综合填空',BLANK]);
        sets.set('apply',['应用题',APPLY]);
      }
      const [title,pool]=sets.get(scope)||sets.get('smart');
      const allowed=new Set(pool);
      const ordered=review.filter(q=>allowed.has(q))
        .concat(shuffle(mistakes.filter(q=>allowed.has(q))),
                shuffle(pool.filter(q=>state.done[q.id]===undefined)),
                shuffle(pool.slice()));
      const list=distinct(ordered).slice(0,limit);
      if(!list.length){
        byId('study-note').textContent='此范围暂无可练题目，可以试试其他专项或速练。';
        return;
      }
      return launch(list,title);
    }
    const fresh = shuffle(base.filter(q=>state.done[q.id]===undefined));
    const selected = distinct(review.concat(shuffle(mistakes),fresh,shuffle(base.slice()))).slice(0,10);
    launch(selected, '今日速练');
  }
  // Drafts stay in memory. Only the final answer for each question changes study records.
  function start(){
    session.picks=[];
    session.orders=[];
    session.flags=new Set();
    byId('quiz').classList.toggle('exam',session.isExam);
    sheet.classList.toggle('exam',session.isExam);
    const feedback=byId('feedback');
    if(session.isExam) byId('quiz').querySelector('.practice-tools').append(feedback);
    else byId('exp').before(feedback);
    byId('quiz').querySelector('.kbd-hint,.kbd').textContent=session.isExam
      ? '按 A–D 或 1–4 选择，Enter 继续。交卷前随时可改答，请勿刷新。'
      : '按 A–D 或 1–4 选择，Enter 继续。点击已答题号可回看解析。';
  }
  const answered=i=>session.picks[i]!=null && String(session.picks[i]).trim()!=='';
  function jump(i){
    if(i<0||i>=session.list.length||session.submitted)return;
    session.i=i;
    if(innerWidth<950) byId('map-toggle').setAttribute('aria-expanded','false');
    renderQ();
  }
  function previous(){
    if(session.isExam)return jump(session.i-1);
    let i=session.i-1;
    while(i>=0&&session.skipped.includes(session.list[i]))i--;
    if(i>=0)showReview(i,'已答');
  }
  function advance(){
    if(session.i+1===session.list.length)submit();
    else jump(session.i+1);
  }
  function examPick(position){
    const q=session.list[session.i];
    if(!q.o||session.submitted||q.o[position]==null)return;
    session.picks[session.i]=session.order?.[position]??position;
    paintDraft();
  }
  function paintDraft(){
    const i=session.i;
    byId('opt-area').querySelectorAll('.opt').forEach((el,k)=>{
      const selected=(session.order?.[k]??k)===session.picks[i];
      el.classList.toggle('chosen',selected);
      el.nextElementSibling.disabled=selected;
      el.setAttribute('aria-pressed',String(selected));
    });
    const marked=session.flags.has(i);
    byId('mark').textContent=marked?'已标记':'标记';
    byId('mark').setAttribute('aria-pressed',String(marked));
    byId('feedback').textContent=answered(i)?'已作答 · 可修改':'交卷后判分';
    byId('feedback').className='';
    byId('next').textContent=i===session.list.length-1?'检查并交卷':answered(i)?'下一题':'跳过';
    byId('next').classList.add('show');
    byId('skip').style.visibility='hidden';
    updateSheet();
  }
  function submit(){
    if(session.submitted)return;
    if(!session.isExam)return endSession();
    const missing=session.list.findIndex((_,i)=>!answered(i));
    const dialog=byId('confirm-exam');
    byId('exam-summary').textContent='已答 '+session.list.filter((_,i)=>answered(i)).length+' / '+session.list.length+
      ' 题，标记 '+session.flags.size+' 题。'+(missing<0?'已答完全部题目。':'未答题不计分。');
    for(const [id,index] of [['check-empty',missing],['check-flag',Math.min(...session.flags)]]){
      const b=byId(id);
      b.hidden=index<0||!Number.isFinite(index);
      b.onclick=()=>{dialog.close();jump(index)};
    }
    dialog.showModal();
  }
  function scoreExam(){
    const dialog=byId('confirm-exam');
    if(dialog.open)dialog.close();
    for(const [i,q] of session.list.entries()){
      if(!answered(i)){session.skipped.push(q);continue}
      const value=session.picks[i];
      recordAnswer(q,!ext&&q.type==='f'?matchAns(value,q):value===q.a);
    }
    save();
  }
  function showReview(i,label){
    clearTimeout(queueTimer);
    const q=session.list[i],selected=session.picks[i];
    byId('review-heading').textContent='第 '+(i+1)+' 题 · '+label+' · '+(q.ch||'本轮复习');
    byId('review-text').textContent=q.q;
    byId('review-table').innerHTML=(!ext && q.tbl)?tblHTML(q.tbl):'';
    const answer=Number.isInteger(selected)?q.o?.[selected]:selected;
    byId('review-pick').textContent=answer?'你的答案　'+answer:'';
    byId('review-answer').textContent='参考答案　'+(q.o?.[q.a]??q.ans??'详见解析');
    byId('review-note').textContent=q.e||'暂无解析';
    if(typeof subnetLab!=='undefined')subnetLab.explain(byId('review-note'),q);
    review.showModal();
    review.scrollTop=0;
  }
  // A single sheet for practice review, exam navigation and final results.
  let sheet,review,grid,lastRound;
  function mountSheet(){
    sheet=document.createElement('aside');
    sheet.id='round-map';
    sheet.innerHTML=`
      <button id="map-toggle" aria-controls="map-body" aria-expanded="false">
        <strong>本轮答题卡</strong><span id="map-count"></span>
      </button>
      <div id="map-body">
        <div id="round-dial"><strong id="dial-count"></strong><span id="dial-text"></span></div>
        <div id="map-legend"></div>
        <div id="map-grid"></div>
        <p id="map-help"></p>
      </div>`;
    byId('quiz').before(sheet);
    grid=byId('map-grid');
    const toggle=byId('map-toggle');
    toggle.onclick=()=>{
      clearTimeout(queueTimer);
      toggle.setAttribute('aria-expanded',String(toggle.getAttribute('aria-expanded')!=='true'));
      revealCurrent();
    };
    review=document.createElement('dialog');
    review.id='question-review';
    review.setAttribute('aria-labelledby','review-heading');
    review.innerHTML=`
      <header><strong id="review-heading"></strong><button id="back-to-quiz">关闭</button></header>
      <p id="review-text"></p><div id="review-table"></div>
      <p id="review-pick"></p><p id="review-answer"></p><div id="review-note"></div>`;
    document.body.append(review);
    byId('back-to-quiz').onclick=()=>review.close();
    sheet.insertAdjacentHTML('afterend',`<dialog id="confirm-exam" aria-labelledby="confirm-title">
      <h2 id="confirm-title">确认交卷？</h2><p id="exam-summary"></p>
      <div><button id="check-empty">去未答题</button><button id="check-flag">看标记题</button></div>
      <div><button id="keep-going">继续作答</button><button id="turn-in">交卷看成绩</button></div>
    </dialog>`);
    byId('turn-in').onclick=()=>endSession();
    byId('keep-going').onclick=()=>byId('confirm-exam').close();
    byId('mark').onclick=()=>{
      const i=session.i;
      if(!session.flags.delete(i))session.flags.add(i);
      paintDraft();
    };
    grid.onclick=e=>{
      const b=e.target.closest('button[data-index]');
      if(!b||b.disabled)return;
      const i=Number(b.dataset.index);
      if(session.isExam&&!session.submitted)jump(i);
      else showReview(i,b.title);
    };
  }
  function revealCurrent(){
    const b=grid.querySelector('[aria-current]');
    if(!b || !grid.clientHeight) return;
    if(b.offsetTop<grid.scrollTop || b.offsetTop+b.offsetHeight>grid.scrollTop+grid.clientHeight){
      grid.scrollTop=b.offsetTop-grid.clientHeight/2;
    }
  }
  function updateSheet(done=false){
    if(!sheet) return;
    if(lastRound!==session){
      lastRound=session;
      grid.replaceChildren();
      byId('map-toggle').setAttribute('aria-expanded','false');
    }
    const exam=session.isExam&&!done;
    const total=session.list.length;
    const count=exam?session.list.filter((_,i)=>answered(i)).length:session.right+session.wrong;
    const skipped=new Set(session.skipped.map(q=>q.id));
    const wrong=new Set((ext?session.sw:session.sessionWrong).map(q=>q.id));
    const ratio=Math.round(count*100/total);
    byId('map-count').textContent=count+' / '+total;
    byId('dial-count').textContent=ratio+'%';
    sheet.style.setProperty('--filled',ratio+'%');
    sheet.classList.toggle('exam',exam);
    byId('dial-text').textContent=done?'本轮已答':exam?'模考进度':'练习进度';
    if(exam)byId('bar-fill').style.width=ratio+'%';
    byId('map-legend').innerHTML=exam?
      '<span>已答 '+count+'</span><span>标记 '+session.flags.size+'</span><span>未答 '+(total-count)+'</span>':
      '<span>答对 '+session.right+'</span><span>答错 '+session.wrong+'</span><span>跳过 '+skipped.size+'</span>';
    byId('map-help').textContent=exam?'点击题号跳转，金色圆点表示待检查。':'点击已答题号，回看你的答案和解析。';
    const judged=done&&session.isExam?total:session.i+Number(session.answered);
    // Keep the grid bounded even for a full sequential question bank.
    const start=Math.floor(session.i/50)*50;
    const page=done?0:start;
    const paint=offset=>{
      const cells=document.createDocumentFragment();
      const pageButton=(text,target)=>{
        const b=document.createElement('button');
        b.className='map-page';
        b.textContent=text;
        b.onclick=e=>{e.stopPropagation();clearTimeout(queueTimer);paint(target);grid.scrollTop=0};
        cells.append(b);
      };
      if(offset>0) pageButton('↑ 前 50 题',offset-50);
      for(let i=offset;i<Math.min(offset+50,total);i++){
        const q=session.list[i];
        const kind=exam?(answered(i)?'answered':'todo'):skipped.has(q.id)?'skip':i<judged?(wrong.has(q.id)?'miss':'hit'):'todo';
        const b=document.createElement('button');
        b.dataset.index=String(i);
        b.className=kind;
        b.textContent=String(i+1);
        b.title={answered:'已答',skip:'已跳过',hit:'答对',miss:'答错',todo:'未答'}[kind];
        if(session.flags.has(i)){b.classList.add('flagged');b.title+=' · 已标记'}
        b.setAttribute('aria-label','第 '+(i+1)+' 题，'+b.title);
        if(i===session.i&&!done) b.setAttribute('aria-current','step');
        b.disabled=!exam&&(kind==='skip'||kind==='todo');
        cells.append(b);
      }
      if(offset+50<total) pageButton('↓ 后续题目',offset+50);
      grid.replaceChildren(cells);
    };
    paint(page);
    revealCurrent();
  }
  function showQuestion() {
    clearTimeout(queueTimer);
    paper.show();
    byId('feedback').textContent='';
    byId('pause-round').hidden = session.isExam;
    byId('mark').hidden=!session.isExam;
    byId('prev').hidden=!session.i||(!session.isExam&&session.skipped.length===session.i);
    byId('prev').textContent=session.isExam?'上一题':'回看上题';
    if(session.isExam){
      const input=byId('blank-in');
      if(input){
        input.value=session.picks[session.i]??'';
        input.placeholder='输入答案后可随时修改';
        input.oninput=()=>{
          const was=answered(session.i);
          session.picks[session.i]=input.value;
          if(was!==answered(session.i))paintDraft();
        };
        byId('blank-submit').hidden=true;
      }
      paintDraft();
    }
    byId('auto').parentNode.hidden = session.isExam;
    byId('quiz').querySelector('.quit').textContent = session.isExam ? '检查并交卷' : '结束练习';
    window.scrollTo(0,0);
    if(!session.isExam)updateSheet();
    checkpoint();
  }
  function graded(ok,selected) {
    paper.graded();
    const question=session.list[session.i];
    // The page finishes rendering its text explanation after grading.
    queueMicrotask(()=>{
      if(typeof subnetLab!=='undefined'&&session?.list[session.i]===question&&!session.isExam&&!byId('exp').querySelector('.bit-example'))subnetLab.explain(byId('exp'),question);
    });
    if(selected!=null){
      session.picks[session.i]=selected;
    }
    updateSheet();
    const note=byId('feedback');
    const position=Array.from(byId('opt-area').querySelectorAll('.opt')).findIndex(el=>el.classList.contains('right'));
    note.textContent=ok ? '答对了' : position>=0?'正确答案 '+String.fromCharCode(65+position)+' · 已入错题本':'已加入错题本';
    note.className=ok?'correct':'incorrect';
    byId('bar-fill').style.width=(session.i+1)/session.list.length*100+'%';
    checkpoint();
    if (ok && !session.isExam && byId('paper').hidden && byId('auto').checked && session.i+1<session.list.length) {
      queueTimer=setTimeout(()=>{if (!document.hidden && !document.querySelector('dialog[open]')) nextQ();},1100);
    }
  }
  function renderMistakes() {
    const errors=new Set((ext?session.sw:session.sessionWrong).map(q=>q.id));
    byId('res-redo').classList.toggle('hide',!errors.size);
    const list=byId('res-wronglist');
    list.replaceChildren();
    if(!errors.size)return;
    for(const [i,q] of session.list.entries()){
      if(!errors.has(q.id))continue;
      const li=document.createElement('li');
      li.innerHTML='<details><summary></summary><div class="w-detail"><div></div><div class="w-pick"></div><div class="w-ans"></div><div class="w-note"></div></div></details>';
      const prompt=q.q.split('\n')[0];
      li.querySelector('summary').textContent=(i+1)+'. '+prompt.slice(0,44)+(prompt.length>44?'…':'');
      const body=li.querySelector('.w-detail');
      body.firstChild.textContent=q.q;
      if(!ext&&q.tbl)body.firstChild.insertAdjacentHTML('beforeend',tblHTML(q.tbl));
      const selected=session.picks[i];
      if(selected!=null)body.querySelector('.w-pick').textContent='你的答案　'+(Number.isInteger(selected)?q.o[selected]:selected);
      body.querySelector('.w-ans').textContent='参考答案　'+(q.o?.[q.a]??q.ans);
      body.querySelector('.w-note').textContent=q.e||'';
      if(typeof subnetLab!=='undefined')subnetLab.explain(body,q);
      list.append(li);
    }
  }
  function finish() {
    if(review?.open) review.close();
    updateSheet(true);
    byId('map-toggle').setAttribute('aria-expanded',String(session.list.length<=10));
    renderMistakes();
    const marked=session.list.filter((_,i)=>session.flags.has(i));
    const retry=byId('retry-marked');
    retry.hidden=!marked.length;
    retry.textContent='重练标记的 '+marked.length+' 题';
    retry.onclick=()=>launch(marked,'标记题复习');
    clearTimeout(queueTimer);
    if (!session.isExam) clear();
    const skipped = session.skipped.slice();
    const btn = byId('retry-skipped');
    btn.hidden = !skipped.length;
    btn.textContent = '补练跳过的 '+skipped.length+' 题';
    btn.onclick = () => launch(skipped,'补练跳题');
    window.scrollTo(0,0);
  }
  function progress(){
    const pool=questions();
    const bar=byId('coverage');
    if(!pool.length || !bar) return;
    const seen=pool.filter(q=>state.done[q.id]!==undefined).length;
    const errors=new Set(state.wrong);
    const groups=new Map();
    for(const q of pool){
      if(!errors.has(q.id)) continue;
      const name=q.ch||'其他';
      if(!groups.has(name)) groups.set(name,[]);
      groups.get(name).push(q);
    }
    bar.innerHTML='<span></span><progress aria-label="已练进度"></progress>';
    bar.firstChild.textContent=(ext?'可练选择题':'主库已练')+'　'+seen+' / '+pool.length;
    bar.lastChild.max=pool.length;
    bar.lastChild.value=seen;
    const weak=byId('weak-topics');
    weak.hidden=!groups.size;
    weak.replaceChildren();
    if(!groups.size) return;
    const title=document.createElement('strong');
    title.textContent='按章节重练错题';
    weak.append(title);
    for(const [name,list] of [...groups].sort((a,b)=>b[1].length-a[1].length).slice(0,3)){
      const b=document.createElement('button');
      b.textContent=name+' · '+list.length+' 题';
      b.onclick=()=>launch(shuffle(list.slice()),'错题专项 · '+name);
      weak.append(b);
    }
  }
  function ready() {
    const actions=byId('study-actions');
    progress();
    topicDrill();
    actions.querySelectorAll('button').forEach(b=>b.disabled=false);
    updateResume();
    byId('quick').onclick=()=>run('smart');
    byId('all-errors').onclick=()=>run('wrong');
    byId('resume').onclick=resume;
    const params=new URLSearchParams(location.search);
    const mode=params.get('run');
    if(mode==='topic'&&params.get('q')){
      history.replaceState(null,'',location.pathname+location.hash);
      const form=byId('drill-form');
      form.querySelector('input').value=params.get('q').slice(0,50);
      form.requestSubmit();
      return;
    }
    if (['resume','smart','wrong','due','custom'].includes(mode)) {
      history.replaceState(null,'',location.pathname+location.hash);
      run(mode,params);
    }
  }
  function init(){
    mountSheet();
    paper.mount(()=>clearTimeout(queueTimer));
    const font=byId('size-toggle');
    function resize(large){
      byId('quiz').classList.toggle('large-type',large);
      font.setAttribute('aria-pressed',String(large));
      font.textContent=large?'标准字':'大字';
    }
    try{resize(localStorage.getItem('ncre3-type')==='large')}catch{}
    font.onclick=()=>{
      const large=font.getAttribute('aria-pressed')!=='true';
      resize(large);
      try{localStorage.setItem('ncre3-type',large?'large':'standard')}catch{}
    };
    document.addEventListener('keydown',e=>{
      if(!session?.isExam||session.submitted||e.isComposing||e.ctrlKey||e.metaKey||e.altKey||
        byId('quiz').classList.contains('hide')||document.querySelector('dialog[open]'))return;
      if(e.target.closest?.('#paper,.subnet-lab')||e.key==='Enter'&&e.target.matches('button:not(.opt)'))return;
      if(e.key==='Enter'||(!e.target.matches('input')&&['ArrowLeft','ArrowRight'].includes(e.key))){
        e.preventDefault();
        if(!e.repeat)e.key==='ArrowLeft'?previous():advance();
      }
    },true);
    window.addEventListener('beforeunload',e=>{
      if(session?.isExam&&!session.submitted){e.preventDefault();e.returnValue=true}
    });
    byId('exp').addEventListener('pointerdown',()=>clearTimeout(queueTimer));
    byId('exp').addEventListener('focusin',()=>clearTimeout(queueTimer));
    const auto=byId('auto');
    try { auto.checked=localStorage.getItem('ncre3-auto')==='1'; } catch {}
    auto.onchange=()=>{
      clearTimeout(queueTimer);
      try{localStorage.setItem('ncre3-auto',auto.checked?'1':'0')}catch{}
    };
    byId('pause-round').onclick=()=>{
      clearTimeout(queueTimer);
      checkpoint();
      updateResume();
      goHome();
      window.scrollTo(0,0);
    };
    document.addEventListener('visibilitychange',()=>{if(document.hidden) clearTimeout(queueTimer)});
  }
  return {ready,init,clear,graded,finish,showQuestion,distinct,progress,start,examPick,previous,advance,submit,scoreExam};
})();

// Per-question scratch work lives only for the current round. No storage or network.
const paper=(()=>{
  let current,desk,toggle,svg,notes,undo,clear,stroke;
  function mount(cancelAdvance){
    toggle=document.createElement('button');
    toggle.id='paper-toggle';
    toggle.setAttribute('aria-controls','paper');
    toggle.innerHTML='<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="m4 16 12-12a3 3 0 0 1 4 4L8 20l-5 1zM14 6l4 4M13 20h8"/></svg>草稿纸';
    document.getElementById('size-toggle').after(toggle);
    desk=document.createElement('section');
    desk.id='paper';
    desk.setAttribute('aria-label','本题演算区');
    desk.innerHTML='<div><small>本题草稿 · 仅本轮保留</small><button data-undo>撤销</button><button data-clear>清空</button><button data-fold>收起</button></div>'+
      '<svg viewBox="0 0 640 245" preserveAspectRatio="none" aria-label="可用触控笔、手指或鼠标书写"></svg>'+
      '<textarea rows="2" placeholder="在上方手写，或在这里输入演算过程…" aria-label="本题文字草稿" maxlength="4000"></textarea>';
    svg=desk.querySelector('svg');
    notes=desk.querySelector('textarea');
    undo=desk.querySelector('[data-undo]');
    clear=desk.querySelector('[data-clear]');
    desk.onpointerdown=cancelAdvance;
    desk.onfocusin=cancelAdvance;
    function fold(open){
      cancelAdvance();
      desk.hidden=!open;
      current.open=open;
      toggle.setAttribute('aria-expanded',String(open));
    }
    toggle.onclick=()=>fold(desk.hidden);
    desk.querySelector('[data-fold]').onclick=()=>{fold(false);toggle.focus()};
    notes.oninput=()=>{current.note=notes.value;sync()};
    undo.onclick=()=>{
      const last=current.paths.pop();
      if(last?.all){current.paths=last.all;current.note=last.note}
      draw();
    };
    clear.onclick=()=>{
      const visible=current.paths.filter(x=>typeof x==='string');
      current.paths=[{all:visible,note:current.note}];
      current.note='';
      draw();
    };
    function point(e){
      const r=svg.getBoundingClientRect();
      return Math.round((e.clientX-r.left)*640/r.width)+' '+Math.round((e.clientY-r.top)*245/r.height);
    }
    svg.onpointerdown=e=>{
      if(!e.isPrimary||e.button!==0||stroke)return;
      svg.setPointerCapture(e.pointerId);
      stroke=addPath('M'+point(e)+'l.1 .1');
    };
    svg.onpointermove=e=>{
      if(!stroke||!svg.hasPointerCapture(e.pointerId))return;
      stroke.setAttribute('d',stroke.getAttribute('d')+' L'+point(e));
    };
    svg.onlostpointercapture=()=>{
      if(!stroke)return;
      current.paths.push(stroke.getAttribute('d'));
      stroke=null;
      sync();
    };
  }
  function addPath(d){
    const path=document.createElementNS('http://www.w3.org/2000/svg','path');
    path.setAttribute('d',d);
    svg.append(path);
    return path;
  }
  function sync(){
    const used=!!(current.note||svg.childElementCount);
    toggle.classList.toggle('written',used);
    clear.disabled=!used;
    undo.disabled=!current.paths.length;
  }
  function draw(){
    stroke=null;
    svg.replaceChildren();
    for(const d of current.paths)if(typeof d==='string')addPath(d);
    notes.value=current.note;
    sync();
  }
  function show(){
    const area=document.getElementById('opt-area');
    const index=session.i;
    session.scratch??=[];
    current=session.scratch[index]??={paths:[],note:'',excluded:new Set(),open:false};
    const blank=document.getElementById('blank-in');
    (blank||area).before(desk);
    desk.hidden=!current.open;
    toggle.setAttribute('aria-expanded',String(current.open));
    draw();
    area.querySelectorAll('button.opt').forEach((option,i)=>{
      const row=document.createElement('div');
      row.className='option-line';
      option.before(row);
      const strike=document.createElement('button');
      strike.className='strike';
      strike.innerHTML='<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="m6 18 12-12"/></svg>';
      row.append(option,strike);
      function paint(){
        const excluded=current.excluded.has(i);
        row.classList.toggle('excluded',excluded);
        strike.setAttribute('aria-pressed',String(excluded));
        strike.title=(excluded?'恢复':'排除')+'选项 '+String.fromCharCode(65+i);
        strike.setAttribute('aria-label',strike.title);
      }
      strike.onclick=()=>{
        if(!current.excluded.delete(i))current.excluded.add(i);
        paint();
      };
      paint();
    });
  }
  // Re-activating a crossed option only restores it. It never submits an answer.
  function restore(i){
    if(!current?.excluded.has(i))return false;
    document.querySelectorAll('#opt-area .strike')[i].click();
    return true;
  }
  function graded(){
    document.querySelectorAll('#opt-area .strike').forEach(button=>button.hidden=true);
    document.querySelectorAll('#opt-area .excluded').forEach(el=>el.classList.remove('excluded'));
  }
  return {mount,show,restore,graded};
})();
