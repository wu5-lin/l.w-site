/* =========================================================
   每日简报 前端逻辑
   读取同目录的 digest.json，按 类别 / 地区 / 关键词 筛选渲染
   ========================================================= */
(function () {
  "use strict";

  var DATA_URL = "digest.json";
  var state = { cat: "全部", region: "全部", q: "" };
  var DATA = null;

  var $ = function (id) { return document.getElementById(id); };

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // 仅允许 http(s) 协议，避免 javascript:/data: 等注入
  function safeUrl(u) {
    var s = String(u == null ? "" : u).trim();
    return /^https?:\/\//i.test(s) ? s : "#";
  }

  function regionLabel(r) { return r === "cn" ? "国内" : (r === "en" ? "国际" : ""); }


  function read(key) {
    try {
      const value=JSON.parse(localStorage.getItem('lw.'+key)||'[]');
      return Array.isArray(value)?value:[];
    } catch { return []; }
  }
  function save(key,value){
    try { localStorage.setItem('lw.'+key,JSON.stringify(value)); }
    catch { $('notice').textContent='浏览器存储不可用或已满，部分更改仅在本页有效。'; }
  }
  const seen=new Set(read('read'));
  let saved=read('saved'), history=read('history'), visible=[];
  let follow=read('follow'), mute=read('mute');
  state.view='all';
  function updatedDay(raw){
    const stamp=Date.parse(raw.replace(' ','T').replace(' UTC','Z'));
    return Number.isFinite(stamp)?new Date(stamp+28800000).toISOString().slice(0,10):'';
  }
  function snapshot(json){
    const day=updatedDay(json.updated||'');
    if(day){
      history=[json,...history.filter(h=>updatedDay(h.updated)!==day)].slice(0,7);
      save('history',history);
    }
    $('history').replaceChildren(...history.map((h,i)=>new Option(updatedDay(h.updated),String(i))));
  }
  function source(){
    return state.view==='history'?history[$('history').selectedIndex]:DATA;
  }
  function matches(it,words){
    const hay=[it.title,it.summary,it.source].join(' ').toLowerCase();
    return words.some(w=>hay.includes(w)||topicRules.some(([label,re])=>label===w && re.test(it.title)));
  }
  function filterItems(){
    const items=state.view==='saved'?saved.slice():Object.values(source()?.categories||{}).flat();
    if(state.view==='topics' && $('past').checked){
      for(const snapshot of history) items.push(...Object.values(snapshot.categories||{}).flat());
    }
    const picker=$('sourceFilter');
    const names=[...new Set(items.filter(it=>
      (state.cat==='全部'||it.category===state.cat) &&
      (state.region==='全部'||it.region===state.region)
    ).map(it=>it.source))].sort((a,b)=>a.localeCompare(b,'zh-CN'));
    const current=picker.value;
    picker.replaceChildren(new Option('全部来源 · '+names.length,''),...names.map(n=>new Option(n,n)));
    if(names.includes(current)) picker.value=current;
    const urls=new Set(),titles=new Set();
    return items.filter(it=>{
      if(safeUrl(it.url)==='#') return false;
      if(picker.value && picker.value!==it.source) return false;
      if(state.cat!=='全部'&&it.category!==state.cat) return false;
      if(state.region!=='全部'&&it.region!==state.region) return false;
      if(state.view==='unread'&&seen.has(it.url)) return false;
      if(state.view==='follow'&&!matches(it,follow)) return false;
      if(state.view!=='saved'&&matches(it,mute)) return false;
      if(!matches(it,[state.q.trim().toLowerCase()])) return false;
      const title=it.source+'|'+it.title.toLowerCase().replace(/[\s，。！？、：；]/g,'');
      if(state.view!=='saved'&&(urls.has(it.url)||titles.has(title))) return false;
      urls.add(it.url);
      titles.add(title);
      return true;
    });
  }
  function words(id){
    return [...new Set($(id).value.toLowerCase().split(/[,，\n]/).map(w=>w.trim()).filter(Boolean))];
  }
  $('follow').value=follow.join('，');
  $('mute').value=mute.join('，');
  $('apply').onclick=()=>{
    follow=words('follow');
    mute=words('mute');
    $('notice').textContent='已保存到本机。';
    save('follow',follow);
    save('mute',mute);
    render();
  };
  $('history').onchange=render;
  $('sourceFilter').onchange=render;
  $('past').onchange=render;
  function updateRead(item,on){
    if(on) seen.add(item.url); else seen.delete(item.url);
    save('read',[...seen].slice(-1500));
  }
  function handleCard(e){
    const target=e.target.closest('a,button');
    if(!target) return;
    const item=visible[target.closest('article').dataset.index];
    if(target.matches('a')){
      updateRead(item,true);
      setTimeout(render,0);
    }else if(target.dataset.action==='save'){
      if(saved.some(s=>s.url===item.url)) saved=saved.filter(s=>s.url!==item.url);
      else saved.unshift(item);
      save('saved',saved);
      render();
    }else{
      updateRead(item,!seen.has(item.url));
      render();
    }
  }
  $('grid').onclick=handleCard;
  $('grid').onauxclick=e=>{if(e.button===1) handleCard(e)};
  window.addEventListener('storage',e=>{
    if(e.key==='lw.read'){seen.clear();read('read').forEach(url=>seen.add(url))}
    if(e.key==='lw.saved') saved=read('saved');
    render();
  });

function pad(n) { return String(n).padStart(2, "0"); }

/* "2026-10-23 05:49 UTC" → "10 月 23 日 13:49 · 22 小时前"（北京时间） */
function formatUpdated(raw) {
  var m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})\s*UTC$/i.exec(String(raw || "").trim());
  if (!m) return raw || "";
  var utc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  var bj = new Date(utc + 8 * 3600 * 1000);
  var label = (bj.getUTCMonth() + 1) + " 月 " + bj.getUTCDate() + " 日 " +
    pad(bj.getUTCHours()) + ":" + pad(bj.getUTCMinutes());
  var diff = Date.now() - utc;
  var rel;
  if (diff < 3600 * 1000) rel = "刚刚";
  else if (diff < 24 * 3600 * 1000) rel = Math.floor(diff / 3600000) + " 小时前";
  else if (diff < 48 * 3600 * 1000) rel = "昨天";
  else rel = Math.floor(diff / 86400000) + " 天前";
  return label + " · " + rel;
}

function dateAttrs(d) {
  var s = String(d || "");
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? ' datetime="' + esc(s) + '"' : "";
}

  const topicRules = [
    ['人工智能',/人工智能|人工智慧|大模型|生成式|\bAI\b|OpenAI|GPT[-\d]|Gemini|Claude|Anthropic|DeepSeek/i],
    ['芯片',/芯片|晶片|半导体|半導體|英伟达|輝達|台积电|台積電|\b(GPU|Nvidia|AMD|TSMC)\b/i],
    ['比特币',/比特[币幣]|\b(BTC|bitcoin)\b/i],
    ['以太坊',/以太坊|以太幣|\b(ETH|ethereum)\b/i],
    ['稳定币',/稳定币|穩定幣|\b(USDC|USDT|Tether|stablecoins?)\b/i],
    ['利率',/利率|降息|加息|美联储|聯準會|\bFed\b|interest rates?/i],
    ['黄金',/黄金|黃金|金价|金價|\bgold\b/i],
    ['汽车',/汽车|汽車|电动车|特斯拉|无人驾驶|自动驾驶|\bTesla\b/i],
    ['网络安全',/漏洞|黑客|資安|网络安全|数据泄露|勒索软件|cybersecurity/i],
    ['机器人',/机器人|機器人|robotics?/i],
    ['手机',/手机|手機|iPhone|Android|智能机/i],
  ];
  let selectedTopic='';
  $('track-topic').onclick=()=>{
    if(!selectedTopic) return;
    follow=follow.includes(selectedTopic)?follow.filter(w=>w!==selectedTopic):[...follow,selectedTopic];
    $('follow').value=follow.join('，');
    save('follow',follow);
    render();
  };
  $('compare').onclick=()=>{
    const open=$('grid').classList.toggle('expanded');
    $('compare').setAttribute('aria-pressed',String(open));
    $('compare').textContent=open?'收起摘要':'展开摘要对照';
  };
  const byDate=(a,b)=>(b.date||'').localeCompare(a.date||'');
  function groupTopics(items){
    const groups=new Map();
    for(const item of items){
      const tags=new Set();
      for(const [label,re] of topicRules) if(re.test(item.title)) tags.add(label);
      // 自动发现标题中反复出现的英文专名，另纳入读者关注的词。
      for(const word of item.title.match(/[a-zA-Z][a-zA-Z0-9.-]{2,}/g)||[]){
        if(!/^(the|for|with|this|and|from|what|how|new|why|are|that|has|its|will|more|than)$/i.test(word))
          tags.add(word.toLowerCase().replace(/[.-]+$/,''));
      }
      for(const word of follow) if(item.title.toLowerCase().includes(word)) tags.add(word);
      for(const tag of tags){
        if(!groups.has(tag)) groups.set(tag,[]);
        groups.get(tag).push(item);
      }
    }
    return [...groups].map(([label,articles])=>({
      label,articles,count:new Set(articles.map(a=>a.source)).size
    })).filter(g=>g.count>=2).sort((a,b)=>b.count-a.count||b.articles.length-a.articles.length);
  }

  function curate(items){
    const isTopics=state.view==='topics', picks=state.view==='picks';
    $('insights').hidden=!isTopics&&!picks;
    $('timeline').hidden=!isTopics;
    $('topics').replaceChildren();
    $('topic-actions').hidden=true;
    if(!isTopics){
      $('grid').classList.remove('expanded');
      $('compare').textContent='展开摘要对照';
      $('compare').setAttribute('aria-pressed','false');
    }
    if(!isTopics&&!picks) return items;
    const groups=groupTopics(items);
    if(isTopics){
      $('basis').textContent='按标题中的主题或关键词聚合，数字为不同来源数。相关报道可能涉及不同事件。';
      const current=groups.find(g=>g.label===selectedTopic)||groups[0];
      if(current){
        selectedTopic=current.label;
        $('topic-actions').hidden=false;
        $('track-topic').textContent=follow.includes(selectedTopic)?'取消关注该主题':'关注该主题';
      }
      for(const group of groups){
        const button=document.createElement('button');
        button.textContent=group.label+' · '+group.count+' 家';
        button.classList.toggle('active',group===current);
        button.setAttribute('aria-pressed',String(group===current));
        button.onclick=()=>{selectedTopic=group.label;render()};
        $('topics').append(button);
      }
      return current?current.articles.sort(byDate):[];
    }
    $('basis').textContent='从当前简报中优先选取关注词命中和多家报道的主题，同等条件下按日期排序。每家最多一条，共选至多八条。';
    const coverage=new Map();
    for(const g of groups) for(const item of g.articles){
      if(!coverage.has(item)) coverage.set(item,g.count);
    }
    items.sort((a,b)=>Number(matches(b,follow))-Number(matches(a,follow))||
      (coverage.get(b)||1)-(coverage.get(a)||1)||byDate(a,b));
    const outlets=new Set(),titles=new Set(),chosen=[];
    for(const item of items){
      if(outlets.has(item.source)||titles.has(item.title)) continue;
      outlets.add(item.source);
      titles.add(item.title);
      chosen.push(item);
      if(chosen.length===8) break;
    }
    return chosen;
  }

  function render() {
    var grid = $("grid");
    var empty = $("empty");
    var meta = $("meta");
    var items = curate(filterItems());


    visible=items;
    $('history').hidden=state.view!=='history'||!history.length;
    const stamp=source()?.updated;
    const prefix=state.view==='saved'?'本机收藏':stamp?'更新于 '+formatUpdated(stamp):DATA?'暂无简报':'加载中…';
    const stale=state.view!=='history' && state.view!=='saved' && stamp &&
      Date.now()-Date.parse(stamp.replace(' ','T').replace(' UTC','Z'))>86400000;
    meta.textContent=prefix+' · '+items.length+' 条'+(stale?' · 内容已超过一天未更新':'');
    $('why').textContent=state.view==='saved'&&!saved.length?'点击新闻下方的收藏，稍后即可在这里阅读。':
      state.view==='follow'&&!follow.length?'请先展开关注与屏蔽设置，添加关注词。':'暂无匹配内容。';
    if(state.view==='topics'&&!items.length) $('why').textContent='当前范围内没有两家以上来源报道的共同主题。请放宽筛选或加入本机历史。';
    if (!items.length) {
      grid.innerHTML = "";
      empty.hidden = false;
      return;
    }
    empty.hidden = true;

    var bjNow = new Date(Date.now() + 8 * 3600 * 1000);
    var todayStr = bjNow.getUTCFullYear() + "-" + pad(bjNow.getUTCMonth() + 1) + "-" + pad(bjNow.getUTCDate());
    var html = "";
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      var catClass = "cat-" + esc(it.category);
      var rLabel = regionLabel(it.region);
      var rClass = it.region === "cn" ? "cn" : (it.region === "en" ? "en" : "");
      var url = safeUrl(it.url);
      var rel = (url === "#") ? "" : ' target="_blank" rel="noopener"';
      var isNew = it.date === todayStr;
      var cardCls = it.summary ? "dcard" : "dcard dcard-compact";
      html +=
        '<article data-index="'+i+'" class="' + cardCls + (seen.has(it.url)?' seen':'')+'">' +
          '<div class="dcard-top">' +
            '<span class="tag ' + catClass + '">' + esc(it.source) + '</span>' +
            (rLabel ? '<span class="region-badge ' + rClass + '">' + rLabel + '</span>' : '') +
            (matches(it,follow)?'<span class="followed">关注</span>':'') +
            (isNew ? '<span class="badge-new">新</span>' : '') +
          '</div>' +
          '<h3><a href="' + esc(url) + '"' + rel + '>' + esc(it.title) + '</a></h3>' +
          (it.summary ? '<p class="sum">' + esc(it.summary) + '</p>' : '') +
          '<div class="date"><time' + dateAttrs(it.date) + '>' + esc(it.date) + '</time>' +
          '<button data-action="read">'+(seen.has(it.url)?'标为未读':'标为已读')+'</button>'+
          '<button data-action="save" aria-pressed="'+saved.some(s=>s.url===it.url)+'">'+(saved.some(s=>s.url===it.url)?'★ 已收藏':'☆ 收藏')+'</button></div>' +
        '</article>';
    }
    grid.innerHTML = html;
  }

  function bindSeg(segId, key, after) {
    var seg = $(segId);
    if (!seg) return;
    seg.addEventListener("click", function (e) {
      var btn = e.target.closest("button");
      if (!btn) return;
      var btns = seg.querySelectorAll("button");
      for (var i = 0; i < btns.length; i++) btns[i].classList.remove("active");
      btn.classList.add("active");
      state[key] = btn.getAttribute("data-" + key);
      if (after) after();
      render();
    });
  }

  function load() {
    fetch(DATA_URL, { cache: "no-store" })
      .then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      })
      .then(function (json) {
        DATA = json;
        snapshot(json);
        render();
      })
      .catch(function (err) {
        console.warn("digest.json 加载失败：", err);
        DATA=history[0]||{};
        if(history.length) snapshot(DATA);
        $('notice').textContent='无法读取最新简报。'+(history.length?'暂时展示本机历史。':'仍可查看本机收藏。');
        render();
      });
  }

  // 导航高亮当前类别（URL ?cat= 支持深链）
  (function initFromQuery() {
    var p = new URLSearchParams(location.search);
    var c = p.get("cat");
    if (["全部","投资","科研","科技","web3"].includes(c)) {
      var btn = document.querySelector('#catSeg button[data-cat="' + c + '"]');
      if (btn) {
        var btns = document.querySelectorAll("#catSeg button");
        for (var i = 0; i < btns.length; i++) btns[i].classList.remove("active");
        btn.classList.add("active");
        state.cat = c;
      }
    }
  })();

  bindSeg("viewSeg","view");
  bindSeg("catSeg", "cat");
  bindSeg("regionSeg", "region");
  var q = $("q");
  var qClear = $("qClear");
  function syncClear() {
    if (qClear && q) qClear.hidden = !q.value;
  }
  if (q) {
    q.addEventListener("input", function () {
      state.q = q.value;
      syncClear();
      render();
    });
  }
  if (qClear && q) {
    qClear.addEventListener("click", function () {
      q.value = "";
      state.q = "";
      syncClear();
      q.focus();
      render();
    });
  }
  document.addEventListener("keydown", function (e) {
    if (!q) return;
    if (e.key === "/" && document.activeElement !== q && !/INPUT|TEXTAREA/.test((document.activeElement || {}).tagName || "")) {
      e.preventDefault();
      q.focus();
    } else if (e.key === "Escape" && document.activeElement === q) {
      if (q.value) {
        q.value = "";
        state.q = "";
        syncClear();
        render();
      } else {
        q.blur();
      }
    }
  });
  var resetBtn = $("resetFilters");
  if (resetBtn) {
    resetBtn.addEventListener("click", function () {
      if(state.view==='topics') $('past').checked=false;
      selectedTopic='';
      state.cat = "全部";
      $('sourceFilter').value='';
      state.region = "全部";
      state.q = "";
      if (q) q.value = "";
      syncClear();
      ["#catSeg", "#regionSeg"].forEach(function (sel) {
        var btns = document.querySelectorAll(sel + " button");
        for (var i = 0; i < btns.length; i++) {
          btns[i].classList.toggle("active", i === 0);
        }
      });
      render();
    });
  }

  var y = $("year"); if (y) y.textContent = new Date().getFullYear();

  var toTop = $("toTop");
  if (toTop) {
    window.addEventListener("scroll", function () {
      toTop.hidden = window.scrollY < 420;
    }, { passive: true });
    toTop.addEventListener("click", function () {
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
  }

  load();
})();
