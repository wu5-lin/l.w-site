// 主库和扩展库共用的练习流程。只保存题目 ID，不复制题干或用户输入。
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
      ids, i, skipped, label:session.label, pool:session.pool, right:session.right,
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
  function run(mode) {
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
    const fresh = shuffle(base.filter(q=>state.done[q.id]===undefined));
    const selected = distinct(review.concat(shuffle(mistakes),fresh,shuffle(base.slice()))).slice(0,10);
    launch(selected, '今日速练');
  }
  function showQuestion() {
    clearTimeout(queueTimer);
    byId('feedback').textContent='';
    byId('pause-round').hidden = session.isExam;
    byId('auto').parentNode.hidden = session.isExam;
    byId('quiz').querySelector('.quit').textContent = session.isExam ? '提前交卷' : '结束并查看成绩';
    window.scrollTo(0,0);
    checkpoint();
  }
  function graded(ok) {
    const note=byId('feedback');
    note.textContent=ok ? '答对了' : '答错了 · 已加入错题本';
    note.className=ok?'correct':'incorrect';
    byId('bar-fill').style.width=(session.i+1)/session.list.length*100+'%';
    checkpoint();
    if (ok && !session.isExam && byId('auto').checked && session.i+1<session.list.length) {
      queueTimer=setTimeout(()=>{if (!document.hidden && !document.querySelector('dialog[open]')) nextQ();},1100);
    }
  }
  function finish() {
    clearTimeout(queueTimer);
    if (!session.isExam) clear();
    const skipped = session.skipped.slice();
    const btn = byId('retry-skipped');
    btn.hidden = !skipped.length;
    btn.textContent = '补练跳过的 '+skipped.length+' 题';
    btn.onclick = () => launch(skipped,'补练跳题');
    window.scrollTo(0,0);
  }
  function ready() {
    const actions=byId('study-actions');
    topicDrill();
    actions.querySelectorAll('button').forEach(b=>b.disabled=false);
    updateResume();
    byId('quick').onclick=()=>run('smart');
    byId('all-errors').onclick=()=>run('wrong');
    byId('resume').onclick=resume;
    const params=new URLSearchParams(location.search);
    const mode=params.get('run');
    if (['resume','smart','wrong','due'].includes(mode)) {
      history.replaceState(null,'',location.pathname+location.hash);
      run(mode);
    }
  }
  function init(){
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
  return {ready,init,clear,graded,finish,showQuestion,distinct};
})();
