/* ============================================================
 * SEM 颗粒粒径分析 —— 浏览器端核心逻辑 (OpenCV.js / wasm)
 * 流程: 灰度 -> 阈值分割 -> 形态学去噪 -> 连通域 -> 粒径统计
 * 图像全程在本地处理，不上传服务器。
 * 借鉴思路: Microsphere Size Analyzer (传统CV), ParticleAnalyzer (统计指标)
 * ============================================================ */

const $ = (id) => document.getElementById(id);

let srcCanvas = $("src");
let dstCanvas = $("dst");
// 每次预览/分析都要把源画布整块读回内存交给 OpenCV，声明 willReadFrequently
// 让浏览器把画布放在 CPU 内存里，省掉 GPU->CPU 的来回拷贝。
// 注意: 同一画布的 2D 上下文属性只在第一次 getContext 时生效, 所以要在这里先取。
const srcCtx = srcCanvas.getContext("2d", { willReadFrequently: true });
let imgLoaded = false;
let isSample = false;
let srcScale = 1;                 // 工作分辨率 / 原图分辨率
let srcOrigSize = null;           // { w, h } 原图尺寸
let lastResults = null; // { diameters:[], unit, rows:[], stats:{}, fit:{} }

/* ---------- 标尺画线状态 ---------- */
let scaleMode = false;     // 是否处于"画标尺线"模式
let drawing = false;       // 正在拖动画线
let scaleLine = null;      // {x1,y1,x2,y2} (canvas 像素坐标)
let drawEnd = null;        // 绘制中的临时终点

/* ---------- 实时预览状态 ---------- */
let previewTimer = null;
let previewRunning = false;
let previewPending = false;

/* ---------- 等待 OpenCV.js wasm 就绪 ----------
 * 注意: @techstark/opencv-js 的 module.exports 是一个 Promise,
 * 解析后才是真正的 cv 命名空间; 经典 opencv.js 则 window.cv 直接是命名空间。
 * 这里先解析 Promise, 再轮询 cv.imread 是否就绪。 */
async function waitMainCv(timeout = 150000) {
  window.startCv();
  const t0 = Date.now();
  const sleep = () => new Promise((r) => setTimeout(r, 100));
  // 1) 先等 opencv.js 脚本执行完, window.cv 出现 (可能还在下载 13MB wasm)
  while (!window.cv) {
    if(window.__cvState==="error") throw new Error("OpenCV 加载失败，请检查网络后重试。");
    if (Date.now() - t0 > timeout) {
      throw new Error("OpenCV 加载超时，请检查网络后强制刷新（Ctrl+F5）重试");
    }
    await sleep();
  }
  // 2) @techstark 构建 module.exports 是 Promise, 解析出真正的 cv 命名空间
  if (typeof window.cv.then === "function") {
    window.cv = await window.cv;
  }
  // 3) 再等 wasm 运行时就绪 (imread 挂载)
  while (typeof window.cv.imread !== "function") {
    if (Date.now() - t0 > timeout) {
      throw new Error("OpenCV 加载超时，请强制刷新（Ctrl+F5）后重试");
    }
    await sleep();
  }
}

let engine, imageReady, pendingMeasurement, imageVersion = 0, analysisId = 0;
function backgroundEngine() {
  const worker = new Worker('/tools/particle/sem-worker.js?v=1');
  const calls = new Map();
  let serial = 0;
  let closed = false, preparing = false;
  function stop() {
    if (closed) return;
    closed = true;
    worker.terminate();
    $("cancelAnalysis").hidden = true;
    for (const call of calls.values()) call.reject(Error("后台引擎已停止"));
    calls.clear();
    engine = null;
    if (!preparing) imageReady = null;
  }
  worker.onerror = worker.onmessageerror = stop;
  worker.onmessage = ({data:{id,result,error}}) => {
    const call = calls.get(id);
    if (!call) return;
    calls.delete(id);
    $("cancelAnalysis").hidden = !calls.size;
    if (error) call.reject(Error(error));
    else call.resolve(result);
  };
  function send(action,args,transfer = []) {
    return new Promise((resolve,reject) => {
      const id = ++serial;
      if (closed) return reject(Error("引擎未启动"));
      calls.set(id,{resolve,reject});
      $("cancelAnalysis").hidden = false;
      try { worker.postMessage({id,action,args},transfer); }
      catch { stop(); }
    });
  }
  return {
    async prepare(image,sample) {
      preparing = true;
      try { return await send("prepare",[image,sample],[image.data.buffer]); }
      finally { preparing = false; }
    },
    measure: (...args) => send("measure",args),
    stop,
  };
}

function startAnalysisImage() {
  const version = ++imageVersion;
  const pixels = () => srcCtx.getImageData(0,0,srcCanvas.width,srcCanvas.height);
  imageReady = (async () => {
    let panels;
    try {
      engine ??= backgroundEngine();
      const timeout = engine.stop && setTimeout(engine.stop, 30000);
      try { panels = await engine.prepare(pixels(),isSample); }
      finally { clearTimeout(timeout); }
    } catch {
      if (version !== imageVersion) return;
      engine?.stop?.();
      window.__cvLoaded = false;
      await waitMainCv();
      if (version !== imageVersion) return;
      engine = createSemEngine(window.cv);
      panels = engine.prepare(pixels(),isSample);
    }
    if (version !== imageVersion) return;
    if (engine.stop && !window.__cvLoaded) {
      window.__cvLoaded = true;
      window.dispatchEvent(new CustomEvent("lw:cv-state",{detail:{state:"ready"}}));
    }
    if (panels && !figurePanels) {
      figurePanels = panels;
      panelIndex = 0;
      renderPanelChips();
      syncOverlay();
      updateScaleInfo();
    }
  })();
  // Loading starts before the debounced preview attaches its own error handler.
  imageReady.catch(()=>{
    if (version === imageVersion) imageReady = null;
  });
  return imageReady;
}

function measureCurrent(p,rect) {
  const key = previewKey(p,rect);
  if (pendingMeasurement?.key === key) return pendingMeasurement.promise;
  const promise = engine.measure(p,rect,true).finally(()=>{
    if (pendingMeasurement?.promise === promise) pendingMeasurement = null;
  });
  pendingMeasurement = {key,promise};
  return promise;
}

function showOverlay(image) {
  dstCanvas.width = image.width;
  dstCanvas.height = image.height;
  dstCanvas.getContext('2d').putImageData(image,0,0);
}


/* ---------- 把图片画到 src canvas (等比缩放, 最长边 1200) ---------- */
/* ---------- 图像载入到工作画布 ----------
 * 工作分辨率上限。
 * 曾经硬编码 MAX=1200，导致 2048×1536 / 4096×3072 这类常见 SEM 图被静默降采样：
 * 3px 晶界被双线性模糊成 1.2px，晶粒内部连通域面积从 ~3000px² 掉到 ~480px²，
 * 而 grainMinSeed 是固定像素阈值，于是半数晶粒被当作"过小种子"丢弃
 * （实测 3000×2250 图：真值 2250 颗，只检出 1075 颗 = 47.8%，界面却显示"分析完成"）。
 * 全分辨率下同一张图检出 2249/2250 = 100%，耗时仅从 224ms 涨到 748ms，
 * 所以这里放宽上限，超大图才按总像素封顶，并且必须把缩放比显式告诉用户。 */
const MAX_DIM = 4000;      // 单边上限 px
const MAX_PIXELS = 12e6;   // 总像素上限（约 12MP，再大则按比例缩）

function drawToSrc(img) {
  const ow = img.naturalWidth || img.width;
  const oh = img.naturalHeight || img.height;
  let r = Math.min(1, MAX_DIM / Math.max(ow, oh));
  if (ow * oh * r * r > MAX_PIXELS) r = Math.sqrt(MAX_PIXELS / (ow * oh));
  const w = Math.max(1, Math.round(ow * r));
  const h = Math.max(1, Math.round(oh * r));
  srcCanvas.width = w;
  srcCanvas.height = h;
  dstCanvas.width = w;
  dstCanvas.height = h;
  const ctx = srcCtx;
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  imgLoaded = true;
  srcScale = r;
  srcOrigSize = { w: ow, h: oh };
  $("imgMeta").classList.remove("meta-warn");
  if (r >= 0.999) {
    $("imgMeta").textContent = `原图 ${ow} × ${oh} px → 分析分辨率 ${w} × ${h} px（未降采样）`;
  } else {
    $("imgMeta").textContent = `原图 ${ow} × ${oh} px → 分析分辨率 ${w} × ${h} px`
      + `（已降采样至 ${(r * 100).toFixed(0)}%；晶界很细的样品建议先裁剪 ROI 再分析，否则可能漏检小晶粒）`;
    $("imgMeta").classList.add("meta-warn");
  }
  resetWorkspace(false);
}

function step(id){
  document.querySelectorAll("[data-step]").forEach(btn=>{
    const active = btn.dataset.step === id;
    btn.setAttribute("aria-pressed",String(active));
    $(btn.dataset.step).hidden = !active;
  });
  document.querySelector(".step-body").scrollTop=0;
  if(id!=="scaleStep" && scaleMode) toggleScale();
}

function clearBatch(){
  lastBatch=null;
  $("batchBlock").hidden=true;
}

// Retain plain pixel measurements only. OpenCV Mats are always freed after rendering.
let previewData = null;
let revision = 0;
function previewKey(p, rect) {
  return JSON.stringify([revision, imageRequest, rect, p]);
}

function invalidate(keepPreview = false){
  if (!keepPreview) {
    ++revision;
    previewData = null;
  }
  if(lastResults) $("status").textContent="参数或子图已更改，请重新分析。";
  lastResults=null;
  for(const id of ["stats","chartBlock","fitInfo","tableBlock","labLinks","previewBadge"]) $(id).hidden=true;
  $("annotated").disabled=$("compare").disabled=true;
  if(imgLoaded && !keepPreview) dstCanvas.getContext("2d").clearRect(0,0,dstCanvas.width,dstCanvas.height);
}

function resetWorkspace(sample){
  ++analysisId;
  isSample=sample;
  figurePanels=null;
  clearBatch();
  invalidate();
  if(scaleMode) toggleScale();
  scaleLine=drawEnd=null;
  drawing=false;
  $("calLen").value=$("calpx").value=$("barUm").value="";
  $("figureBlock").hidden=true;
  $("blankStage").hidden=true;
  $("frames").hidden=false;
  $("run").disabled=false;
  $("status").textContent=sample?"模拟图仅用于测试操作。":"";
  startAnalysisImage();
  step(sample?"tuneStep":"scaleStep");
  updateScaleInfo();
  syncOverlay();
  schedulePreview();
}

const PANEL_NAMES = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"];

function renderPanelChips() {
  const box = $("panelChips");
  box.innerHTML = "";
  figurePanels.forEach((r, i) => {
    const b = document.createElement("button");
    b.className = "panel-chip" + (i === panelIndex ? " active" : "");
    b.textContent = `子图 ${PANEL_NAMES[i] || (i + 1)}`;
    b.addEventListener("click", () => { selectPanel(i); });
    box.appendChild(b);
  });
  const found = figurePanels.filter((r) => r.bar);
  let info = `识别到 ${figurePanels.length} 个子图，尺寸约 ${figurePanels[0].w}×${figurePanels[0].h} px。`;
  if (found.length === figurePanels.length) {
    const ws = found.map((r) => r.bar.widthPx);
    const mean = ws.reduce((s, v) => s + v, 0) / ws.length;
    const sd = Math.sqrt(ws.reduce((s, v) => s + (v - mean) ** 2, 0) / ws.length);
    info += ` ${figurePanels.length} 个子图都找到了比例尺白板，平均 ${mean.toFixed(1)} px`
      + `（子图间离散 ${(100 * sd / mean).toFixed(1)}% ，请对照原图核实）。`;
  } else {
    info += ` 仅在 ${found.length} 个子图里找到比例尺白板，未找到的子图需要手动标定。`;
  }
  info += " 顶部文字带与检出的右下角标尺已屏蔽，不参与分割。";
  $("figureInfo").textContent = info;
  $("figureBlock").hidden = false;
}

function selectPanel(i) {
  if(i===panelIndex) return;
  panelIndex = i;
  $("calpx").value=$("calLen").value="";
  scaleLine=drawEnd=null;
  renderPanelChips();
  drawScaleOverlay();
  updateScaleInfo();
  $("previewBadge").hidden = true;
  schedulePreviewImmediate(true);
}


/* ---------- 载入本地图片 ---------- */
let imageRequest=0;
function loadFile(file) {
  if(!file) return;
  const id=++imageRequest;
  const img=new Image();
  const url=URL.createObjectURL(file);
  img.onload=()=>{
    URL.revokeObjectURL(url);
    if(id===imageRequest) drawToSrc(img);
  };
  img.onerror=()=>{
    URL.revokeObjectURL(url);
    if(id===imageRequest) $("status").textContent="图像无法解码，请更换文件。工作区未改变。";
  };
  img.src=url;
}

/* ---------- 生成示例图（无需准备图片即可体验） ----------
 * 两张，分别对应两种分割方式：
 *   loadSampleGrain()   致密烧结晶粒（晶粒紧贴、暗晶界）→ 晶粒模式（默认）
 *   loadSamplePowder()  分散粉末（颗粒之间有背景）    → 阈值模式
 * 之前只有一个"分散粉末"示例，而默认模式已改成晶粒模式，
 * 用户点示例会得到与默认模式不匹配的结果。 */
function ctxImageData(w, h) {
  return srcCtx.createImageData(w, h);
}

/* 载入自绘示例图到工作画布 */
function drawSampleCanvas(w, h, paint, note) {
  srcCanvas.width = w; srcCanvas.height = h;
  dstCanvas.width = w; dstCanvas.height = h;
  const ctx = srcCtx;
  ctx.clearRect(0, 0, w, h);
  paint(ctx);
  imgLoaded = true;
  srcScale = 1;
  srcOrigSize = { w, h };
  $("imgMeta").classList.remove("meta-warn");
  $("imgMeta").textContent = `示例图像 ${w} × ${h} px（${note}）`;
  resetWorkspace(true);
}

/* 固定种子的伪随机：保证每次载入的示例图完全一致，便于对照与复现 */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* 致密烧结晶粒：Voronoi 多边形 + 取向衬度 + 暗晶界，贴近抛光热腐蚀后的 SEM 断面 */
function loadSampleGrain() {
  const w = 720, h = 480, n = 150;
  const rnd = mulberry32(20261003);
  const sx = [], sy = [];
  for (let i = 0; i < n; i++) { sx.push(rnd() * w); sy.push(rnd() * h); }

  // 逐像素取最近种子 -> Voronoi 标号图
  const lab = new Int32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let best = 0, bd = Infinity;
      for (let i = 0; i < n; i++) {
        const dx = x - sx[i], dy = y - sy[i];
        const d = dx * dx + dy * dy;
        if (d < bd) { bd = d; best = i; }
      }
      lab[y * w + x] = best;
    }
  }

  // 每个晶粒一个取向衬度灰度（SEM 中不同取向的背散射强度不同）
  const tone = new Float32Array(n), gx = new Float32Array(n), gy = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    tone[i] = 118 + rnd() * 92;
    gx[i] = rnd() * 2 - 1;
    gy[i] = rnd() * 2 - 1;
  }

  const img = ctxImageData(w, h);
  const d = img.data;
  const B = 2;   // 晶界半宽（px）——真实 SEM 晶界是有宽度的暗线，不是 1px 硬边
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = lab[y * w + x];
      // 晶粒内部轻微亮度梯度（取向衬度起伏）
      let v = tone[i] + gx[i] * (x / w - 0.5) * 16 + gy[i] * (y / h - 0.5) * 16;
      // 晶界：与 2px 内的邻居标号不同 -> 压暗
      let isEdge = false;
      for (let k = 1; k <= B && !isEdge; k++) {
        if ((x + k < w && lab[y * w + x + k] !== i)
          || (x - k >= 0 && lab[y * w + x - k] !== i)
          || (y + k < h && lab[(y + k) * w + x] !== i)
          || (y - k >= 0 && lab[(y - k) * w + x] !== i)) isEdge = true;
      }
      if (isEdge) v = 62 + rnd() * 16;
      v += (rnd() - 0.5) * 11;   // 高频噪声
      const p = (y * w + x) * 4;
      const g = v < 0 ? 0 : v > 255 ? 255 : v | 0;
      d[p] = g; d[p + 1] = g; d[p + 2] = g; d[p + 3] = 255;
    }
  }
  drawSampleCanvas(w, h, (ctx) => ctx.putImageData(img, 0, 0), "模拟致密烧结陶瓷 SEM，晶粒紧贴");
}

/* 分散粉末：颗粒之间有背景，适用阈值模式。
 * 颗粒数与半径经过标定：先前 120 颗 / 半径上限 38 px 会让颗粒大量粘连
 * （Otsu + 连通域只剩 57 块，其中大半因圆度不足被正确剔除，只剩 20 颗），
 * 演示效果很差。现取 72 颗、半径 5~21 px，保证绝大多数颗粒彼此分离。 */
function loadSamplePowder() {
  const w = 640, h = 420, n = 72;
  const rnd = mulberry32(20261004);
  const img = ctxImageData(w, h);
  const d = img.data;
  for (let i = 0; i < w * h; i++) {          // 暗背景 + 噪声
    const g = 12 + rnd() * 10;
    const p = i * 4;
    d[p] = g; d[p + 1] = g; d[p + 2] = g + 4; d[p + 3] = 255;
  }
  const placed = [];                          // 拒绝采样，保证颗粒互不粘连
  let guard = 0;
  while (placed.length < n && guard++ < 4000) {
    const rad = 5 + Math.pow(rnd(), 2.0) * 16;
    const cx = rad + rnd() * (w - 2 * rad);
    const cy = rad + rnd() * (h - 2 * rad);
    let ok = true;
    for (const q of placed) {
      const dx = q.x - cx, dy = q.y - cy;
      if (dx * dx + dy * dy < (q.r + rad + 3) * (q.r + rad + 3)) { ok = false; break; }
    }
    if (!ok) continue;
    placed.push({ x: cx, y: cy, r: rad, g: 185 + rnd() * 60 });
  }
  for (const c of placed) {
    const x0 = Math.max(0, Math.floor(c.x - c.r)), x1 = Math.min(w - 1, Math.ceil(c.x + c.r));
    const y0 = Math.max(0, Math.floor(c.y - c.r)), y1 = Math.min(h - 1, Math.ceil(c.y + c.r));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = x - c.x, dy = y - c.y;
        if (dx * dx + dy * dy > c.r * c.r) continue;
        const p = (y * w + x) * 4;
        const g = Math.min(255, c.g + (rnd() - 0.5) * 14) | 0;
        d[p] = g; d[p + 1] = Math.max(0, g - 20); d[p + 2] = Math.max(0, g - 60);
      }
    }
  }
  drawSampleCanvas(w, h, (ctx) => ctx.putImageData(img, 0, 0),
    `模拟分散粉末 SEM，颗粒间有背景（实际绘出 ${placed.length} 颗）`);
}



/* ---------- 分位数 (线性插值) ---------- */
function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx), hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

/* ---------- 对数正态拟合 (微波介电陶瓷粒径分布标准) ---------- */
function lognormalFit(values) {
  const ln = values.map(Math.log);
  const mu = ln.reduce((a, b) => a + b, 0) / ln.length;
  const variance = ln.reduce((a, b) => a + (b - mu) ** 2, 0) / ln.length;
  let sigma = Math.sqrt(variance);
  if (sigma < 1e-3) sigma = 1e-3; // 退化情况(单值)，避免除零
  return { mu, sigma, dg: Math.exp(mu), sg: Math.exp(sigma), degenerate: variance < 1e-6 };
}
function lnpdf(d, mu, sigma) {
  if (d <= 0 || sigma <= 0) return 0;
  const z = (Math.log(d) - mu) / sigma;
  return Math.exp(-0.5 * z * z) / (d * sigma * Math.sqrt(2 * Math.PI));
}

/* ---------- 读取当前参数 ---------- */
function readParams() {
  const mode = $("mode").value;
  const thr = +$("thr").value;
  const thrPct = $("thrPct") ? +$("thrPct").value : 65;
  const block = +$("blk").value;
  const kern = +$("kern").value;
  const minArea = +$("minarea").value;
  const minCirc = +$("circ").value;
  const polar = document.querySelector('input[name="polar"]:checked').value; // bright | dark
  const calPx = +$("calpx").value;
  const calLen = +$("calLen").value;
  const calUnit = $("calUnit").value;
  // 拼图模式: 若当前子图找到了比例尺白板, 直接用自动标定的比例, 优先于手动输入
  const autoUm = panelUmPerPx();
  const useAuto = autoUm !== null;
  const effPx = useAuto ? 1 : calPx;
  const effLen = useAuto ? autoUm : calLen;
  const effUnit = useAuto ? "um" : calUnit;
  const calOkay = effPx > 0 && effLen > 0 && !Number.isNaN(effLen);
  const calibrated = effUnit !== "px" && calOkay;
  const unitPerPx = calibrated ? (effLen / effPx) : 1;
  const unitLabel = calibrated ? effUnit : "px";
  const ws = $("ws") ? $("ws").checked : false;
  const colorMode = $("colorMode") ? $("colorMode").value : "gradient";
  const blur = $("blur") ? $("blur").checked : false;
  const fill = $("fill") ? $("fill").checked : false;
  const keepEdge = $("keepEdge") ? $("keepEdge").checked : false;

  // 晶粒模式参数
  const isGrain = mode === "grain";
  const grainBlur = $("grainBlur") ? +$("grainBlur").value : 1.0;
  const edgePct = $("edgePct") ? +$("edgePct").value : 80;
  const dilateW = $("dilateW") ? +$("dilateW").value : 5;
  const gradK = $("gradK") ? +$("gradK").value : 3;
  const closeW = $("closeW") ? +$("closeW").value : 5;
  const grainMinSeed = $("grainMinSeed") ? +$("grainMinSeed").value : 200;
  const wsPeakK = $("wsPeakK") ? +$("wsPeakK").value : 7;

  // 晶粒模式不启用圆度过滤: 晶粒是多边形, 且分水岭边界沿像素网格走,
  // cv.arcLength 会系统性低估圆度(实测中位仅 0.64, 17% 的真实晶粒低于 0.25)。
  // 若照搬阈值模式的圆度门槛, 会误杀约 17% 的真晶粒。碎片已由
  // 最小面积 + 种子最小面积( grainMinSeed )过滤, 形状质量请看「实心度」列。
  const effMinCirc = isGrain ? 0 : minCirc;

  return {
    mode, thr, thrPct, block, kern, minArea, minCirc, effMinCirc, polar,
    calPx, calLen, calUnit, calibrated, unitPerPx, unitLabel,
    ws, colorMode, blur, fill, keepEdge, isGrain,
    grainBlur, edgePct, dilateW, gradK, closeW, grainMinSeed, wsPeakK,
  };
}

let figurePanels = null;   // [{x,y,w,h,bar}] 或 null(非拼图)
let panelIndex = 0;
let lastBatch = null;      // [{i,name,barPx,umPerPx,stats,...}]

function currentPanel() {
  return figurePanels ? figurePanels[panelIndex] : null;
}

/* 当前视图的标定比例(µm/px); 非拼图或未检出标尺时返回 null */
function panelUmPerPx() {
  const rect = currentPanel();
  if (!rect || !rect.bar) return null;
  const barUm = +$("barUm").value;
  if (!(barUm > 0)) return null;
  return barUm / rect.bar.widthPx;
}

/* ---------- 统计指标计算 (纯函数, 供分析与实时重算复用) ---------- */
/* ---------- 统计量 ----------
 * 除 D10/D50/D90、Cu/Cc/Span 外，补上论文常用的离散度与置信区间：
 *   σ  = 样本标准差 (n-1)
 *   CV = 变异系数 σ/mean×100%
 *   CI95 = 均值的 95% 置信区间半宽 t(0.975,n-1)·σ/√n
 * 陶瓷文献报告晶粒尺寸惯例为 "x ± y µm"，直接用这里的 σ；样本量小时用 CI95 更有说服力。 */
// Student t density with t = sqrt(df) tan(theta) is proportional to cos(theta)^(df-1).
// Integrate by reduction and invert the central mass. Cache the last df for recalibration.
let lastDf = 0, lastCritical = 0;
function tCrit975(df) {
  if (!Number.isSafeInteger(df) || df < 1) return NaN;
  if (lastDf === df) return lastCritical;
  function integral(theta) {
    const sin = Math.sin(theta), cos = Math.cos(theta);
    const odd = (df - 1) % 2;
    let value = odd ? sin : theta;
    let term = odd ? sin * cos * cos : sin * cos;
    for (let k = odd + 2; k < df; k += 2) {
      value = ((k - 1) * value + term) / k;
      term *= cos * cos;
    }
    return value;
  }
  const root = Math.sqrt(df), target = integral(Math.PI / 2) * 0.95;
  let lo = 0, hi = 13;
  for (let i = 0; i < 48; i++) {
    const mid = (lo + hi) / 2;
    if (integral(Math.atan(mid / root)) < target) lo = mid;
    else hi = mid;
  }
  lastDf = df;
  return lastCritical = (lo + hi) / 2;
}

function computeStats(diameters) {
  const n = diameters.length;
  if (n === 0) return null;
  const sorted = diameters.slice().sort((a, b) => a - b);
  const mean = diameters.reduce((s, v) => s + v, 0) / n;
  const d10 = percentile(sorted, 0.1);
  const d30 = percentile(sorted, 0.3);
  const d50 = percentile(sorted, 0.5);
  const d60 = percentile(sorted, 0.6);
  const d90 = percentile(sorted, 0.9);
  const cu = d10 > 0 ? d60 / d10 : 0;
  const cc = (d10 > 0 && d60 > 0) ? (d30 * d30) / (d10 * d60) : 0;
  const span = d50 > 0 ? (d90 - d10) / d50 : 0;
  // 样本标准差与均值置信区间
  let std = 0, cv = 0, ci95 = 0;
  if (n >= 2) {
    const ss = diameters.reduce((s, v) => s + (v - mean) ** 2, 0);
    std = Math.sqrt(ss / (n - 1));
    cv = mean > 0 ? (std / mean) * 100 : 0;
    ci95 = tCrit975(n - 1) * std / Math.sqrt(n);
  }
  return { n, mean, median: d50, d10, d30, d50, d60, d90, cu, cc, span, std, cv, ci95 };
}
function renderStats(stats, unit) {
  const fmt = (v) => (v >= 100 ? v.toFixed(0) : v.toFixed(2));
  $("sCount").textContent = stats.n;
  $("sMean").textContent = `${fmt(stats.mean)} ${unit}`;
  $("sMedian").textContent = `${fmt(stats.median)} ${unit}`;
  $("sD10").textContent = `${fmt(stats.d10)} ${unit}`;
  $("sD50").textContent = `${fmt(stats.d50)} ${unit}`;
  $("sD90").textContent = `${fmt(stats.d90)} ${unit}`;
  $("sCu").textContent = stats.cu ? stats.cu.toFixed(2) : "–";
  $("sCc").textContent = stats.cc ? stats.cc.toFixed(2) : "–";
  $("sSpan").textContent = stats.span.toFixed(2);
  $("sStd").textContent = stats.n >= 2 ? `${fmt(stats.std)} ${unit}` : "–";
  $("sCv").textContent = stats.n >= 2 ? `${stats.cv.toFixed(1)} %` : "–";
  $("sCi").textContent = stats.n >= 2 ? `± ${fmt(stats.ci95)} ${unit}` : "–";
  $("stats").hidden = false;
}

/* ---------- 主分析 ---------- */
async function analyze() {
  if (!imgLoaded || $("run").disabled) return;
  const token=revision, id=++analysisId;
  clearTimeout(previewTimer);
  invalidate(true);
  $("run").disabled=true;
  const status = $("status");
  status.style.color = "var(--warn)";
  status.textContent = "正在准备分析…";
  $("previewBadge").hidden = true;
  try {
    await (imageReady || startAnalysisImage());
  } catch (e) {
    if (id !== analysisId) return;
    if (token !== revision) { $("run").disabled = false; return; }
    status.style.color = "var(--bad)";
    status.textContent = e.message;
    $("run").disabled=false;
    return;
  }
  if (id !== analysisId || token !== revision) {
    if (id === analysisId && $("run").disabled) {
      $("run").disabled = false;
      schedulePreviewImmediate(true);
    }
    return;
  }
  status.textContent = engine?.stop ? "后台分析中…" : "分析中…";
  const p = readParams();
  let s = null;
  // 拼图模式: 只分析当前选中的子图, 并套用该子图的标注屏蔽
  const rect = currentPanel();
  try {
    const reusable = previewData?.key === previewKey(p, rect);
    if (reusable) {
      s = previewData;
    } else {
      s = await measureCurrent(p, rect);
      if (token !== revision || id !== analysisId) {
        if (id === analysisId && $("run").disabled) {
          status.textContent = "参数已更改，请重新分析。";
          schedulePreviewImmediate(true);
        }
        return;
      }
      Object.assign(p, readParams()); // calibration may change while the worker is busy
    }
    const noun = p.isGrain ? "晶粒" : "颗粒";
    if (s.diametersPx.length === 0) {
      status.style.color = "var(--bad)";
      status.textContent = p.isGrain
        ? "未检测到晶粒，请调低晶界灵敏度或最小晶粒面积；若图中确无晶界衬度，请改回阈值模式。"
        : "未检测到颗粒，请调低最小面积/圆度，或切换颗粒明暗。";
      return;
    }

    if (!reusable) {
      showOverlay(s.overlay);
      previewData = { key: previewKey(p, rect), diametersPx: s.diametersPx, rows: s.rows };
    }

    const diameters = s.diametersPx.map((d) => d * p.unitPerPx);
    const rowsUnit = s.rows.map((row) => ({
      d: row.dPx * p.unitPerPx,
      area: row.areaPx * p.unitPerPx * p.unitPerPx,
      circ: row.circ,
      cx: row.cx,
      cy: row.cy,
      minFeret: (row.minFeretPx || 0) * p.unitPerPx,
      maxFeret: (row.maxFeretPx || 0) * p.unitPerPx,
      solidity: (typeof row.solidity === "number") ? row.solidity : null,
      edgeGrain: !!row.edgeGrain,
    }));

    // 统计指标
    const stats = computeStats(diameters);
    if (!stats) {
      status.style.color = "var(--bad)";
      status.textContent = `未检测到${noun}，请调整分割参数后重试。`;
      return;
    }
    renderStats(stats, p.unitLabel);
    // 文案随分割方式走: 晶粒模式下说"晶粒"而非"颗粒", 避免语义混乱
    if ($("sCountLabel")) $("sCountLabel").textContent = p.isGrain ? "晶粒数" : "颗粒数";
    if ($("histTitle")) $("histTitle").textContent = p.isGrain ? "晶粒尺寸分布直方图" : "粒径分布直方图";
    if ($("tableTitle")) $("tableTitle").textContent = p.isGrain ? "晶粒明细" : "颗粒明细";

    const fit = lognormalFit(diameters);
    lastResults = {
      px: s.diametersPx.slice(),
      rowsPx: s.rows.map((r) => ({ ...r })),
      diameters, unit: p.unitLabel, rows: rowsUnit, stats, fit,
      isGrain: p.isGrain, keepEdge: p.keepEdge,
    };

    $("chartBlock").hidden = false;
    renderHistogram($("hist"), { values: diameters, unit: p.unitLabel, marks: { d10: stats.d10, d50: stats.d50, d90: stats.d90 }, fit });
    renderHistogramFitInfo(fit, p.unitLabel);
    renderTable(rowsUnit, p.unitLabel);

    status.style.color = "var(--good)";
    $("compare").disabled=$("annotated").disabled=false;
    $("previewBadge").hidden=true;
    $("labLinks").hidden=false;
    if(matchMedia("(max-width: 980px)").matches) $("frames").scrollIntoView({block:"start"});
    const edgeN = s.rows.filter((r) => r.edgeGrain).length;
    status.textContent = p.keepEdge
      ? `分析完成：共 ${stats.n} 个${noun}（含 ${edgeN} 个接触边界，其尺寸不完整）`
      : `分析完成：共 ${stats.n} 个${noun}（未保留接触边界的对象）`;
  } catch (e) {
    if (token !== revision || id !== analysisId) return;
    status.style.color = "var(--bad)";
    const msg = (e && e.message) ? e.message : String(e);
    invalidate();
    status.textContent = "分析出错：" + msg;
  } finally {
    if (id === analysisId) $("run").disabled=false;
  }
}

/* ---------- 绘制粒径分布直方图 (对数正态拟合 + SCI 规范) ----------
 * opts: { values, unit, marks:{d10,d50,d90}, fit:{mu,sigma,dg,sg,degenerate}, width, height, fontScale } */
function renderHistogram(canvas, o) {
  const { values, unit, marks, fit } = o;
  const fontScale = o.fontScale || 1;
  const cssW = o.width || canvas.clientWidth || 600;
  const cssH = o.height || 220;
  canvas.width = cssW;
  canvas.height = cssH;
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, cssW, cssH);
  if(o.print){ctx.fillStyle="white";ctx.fillRect(0,0,cssW,cssH)}

  const padL = 52 * fontScale, padR = 16 * fontScale, padT = 16 * fontScale, padB = 42 * fontScale;
  const plotW = cssW - padL - padR;
  const plotH = cssH - padT - padB;

  const max = Math.max(...values);
  const min = Math.min(...values);
  const range = (max - min) || 1;
  const bins = Math.min(28, Math.max(8, Math.round(Math.sqrt(values.length))));
  const binW = range / bins;
  const counts = new Array(bins).fill(0);
  const centers = [];
  for (let i = 0; i < bins; i++) centers.push(min + (i + 0.5) * binW);
  for (const v of values) {
    let b = Math.floor((v - min) / binW);
    if (b >= bins) b = bins - 1;
    if (b < 0) b = 0;
    counts[b]++;
  }
  const n = values.length;
  const freq = counts.map((c) => (c / n) * 100); // 频率 %
  const maxFreq = Math.max(...freq, 1e-6);

  // 对数正态拟合曲线 (预期每 bin 频率 %)
  let curve = null;
  if (fit && fit.sigma > 0 && !fit.degenerate) {
    curve = centers.map((d) => lnpdf(d, fit.mu, fit.sigma) * binW * 100);
  }
  const maxCurve = curve ? Math.max(...curve, 1e-6) : 0;
  const yMax = Math.max(maxFreq, curve ? maxCurve : 0) * 1.12;

  // 坐标轴线 (L 形)
  ctx.strokeStyle = "#2a3340";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(padL, padT); ctx.lineTo(padL, padT + plotH); ctx.lineTo(padL + plotW, padT + plotH);
  ctx.stroke();

  // 柱 (频率 %)
  const bw = plotW / bins;
  for (let i = 0; i < bins; i++) {
    const h = (freq[i] / yMax) * plotH;
    const x = padL + i * bw;
    const y = padT + plotH - h;
    const grad = ctx.createLinearGradient(0, y, 0, padT + plotH);
    grad.addColorStop(0, "#4dbbd5");
    grad.addColorStop(1, "#7c8fc0");
    ctx.fillStyle = grad;
    ctx.fillRect(x + 1, y, bw - 2, h);
  }

  // 拟合曲线
  if (curve) {
    ctx.strokeStyle = "#ff7847";
    ctx.lineWidth = 2 * fontScale;
    ctx.beginPath();
    for (let i = 0; i < bins; i++) {
      const x = padL + (i + 0.5) * bw;
      const y = padT + plotH - (curve[i] / yMax) * plotH;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  // 刻度 + 标签 (Arial, 内向刻度)
  ctx.fillStyle = o.print?"#263349":"#b0b9c6";
  ctx.font = `${11 * fontScale}px Arial, sans-serif`;
  ctx.strokeStyle = "#38414f";
  ctx.textAlign = "center"; ctx.textBaseline = "top";
  for (let i = 0; i <= 4; i++) {
    const val = min + (range * i) / 4;
    const x = padL + (plotW * i) / 4;
    ctx.beginPath(); ctx.moveTo(x, padT + plotH); ctx.lineTo(x, padT + plotH - 4 * fontScale); ctx.stroke(); // 内向
    ctx.fillText(val.toFixed(val >= 100 ? 0 : 1), x, padT + plotH + 7 * fontScale);
  }
  ctx.textAlign = "right"; ctx.textBaseline = "middle";
  for (let i = 0; i <= 4; i++) {
    const val = (yMax * i) / 4;
    const y = padT + plotH - (plotH * i) / 4;
    ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + 4 * fontScale, y); ctx.stroke(); // 内向
    ctx.fillText(val.toFixed(0) + "%", padL - 7 * fontScale, y);
  }

  // 轴标题
  ctx.fillStyle = o.print?"#263349":"#c7d0e0";
  ctx.textAlign = "center"; ctx.textBaseline = "alphabetic";
  ctx.font = `${12 * fontScale}px Arial, sans-serif`;
  ctx.fillText(`Diameter (${unit})`, padL + plotW / 2, cssH - 3 * fontScale);
  ctx.save();
  ctx.translate(13 * fontScale, padT + plotH / 2); ctx.rotate(-Math.PI / 2);
  ctx.fillText("Frequency (%)", 0, 0);
  ctx.restore();

  // D10/D50/D90 标记线
  const mark = (val, color, label) => {
    if (val < min || val > max) return;
    const x = padL + ((val - min) / range) * plotW;
    ctx.strokeStyle = color;
    ctx.setLineDash([4 * fontScale, 3 * fontScale]);
    ctx.lineWidth = 1 * fontScale;
    ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, padT + plotH); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = color;
    ctx.font = `${10 * fontScale}px Arial`;
    ctx.textAlign = "center"; ctx.textBaseline = "alphabetic";
    ctx.fillText(label, x, padT + 10 * fontScale);
  };
  mark(marks.d10, o.print?"#087b45":"#4ade80", "D10");
  mark(marks.d50, o.print?"#9d570d":"#d7a24a", "D50");
  mark(marks.d90, o.print?"#a62d45":"#d4736f", "D90");

  // 图例
  if (curve) {
    ctx.fillStyle = "#ff7847";
    ctx.font = `${11 * fontScale}px Arial`;
    ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
    ctx.fillText("— Log-normal fit", padL + 8 * fontScale, padT + plotH - 8 * fontScale);
  }

  canvas.hidden = false;
}

function renderHistogramFitInfo(fit, unit) {
  const el = $("fitInfo");
  if (!fit || fit.degenerate) { el.hidden = true; return; }
  const fmt = (v) => (v >= 100 ? v.toFixed(0) : v.toFixed(2));
  el.textContent = `Log-normal fit: d_g (几何平均) = ${fmt(fit.dg)} ${unit}, σ_g (几何标准差) = ${fit.sg.toFixed(2)}`;
  el.hidden = false;
}

/* ---------- 渲染颗粒明细表 ---------- */
function renderTable(rowsUnit, unit) {
  const tbody = $("tbl").querySelector("tbody");
  tbody.innerHTML = "";
  const fmt = (v) => (v >= 100 ? v.toFixed(0) : v.toFixed(2));
  const sorted = rowsUnit.slice().sort((a, b) => b.d - a.d);
  const limit = Math.min(sorted.length, 500);
  for (let i = 0; i < limit; i++) {
    const r = sorted[i];
    const tr = document.createElement("tr");
    const fer = (r.minFeret && r.maxFeret)
      ? `${fmt(r.minFeret)}–${fmt(r.maxFeret)}` : "–";
    const sol = (typeof r.solidity === "number") ? r.solidity.toFixed(2) : "–";
    tr.innerHTML = `<td>${i + 1}</td><td>${fmt(r.d)} ${unit}</td>`
      + `<td>${fmt(r.area)} ${unit}²</td><td>${r.circ.toFixed(2)}</td>`
      + `<td>${fer}</td><td>${sol}</td>`;
    tbody.appendChild(tr);
  }
  if (sorted.length > limit) {
    const tr = document.createElement("tr");
    tr.innerHTML = `<td colspan="6" style="color:var(--text-dim)">…仅显示前 ${limit} 条，完整数据见 CSV 导出</td>`;
    tbody.appendChild(tr);
  }
  $("tableBlock").hidden = false;
}

/* ---------- 导出 CSV ---------- */
function exportCsv() {
  if (!lastResults) return;
  const { diameters, unit, rows, stats, fit, isGrain } = lastResults;
  const noun = isGrain ? "晶粒" : "颗粒";
  const fmt = (v) => (v >= 100 ? v.toFixed(1) : v.toFixed(3));
  let csv = "SEM 颗粒粒径分析结果\n";
  const params=readParams();
  csv += "指标,值\n";
  csv += `图像来源,${isSample?"内置模拟图":"本地导入"}\n`;
  csv += `原图分辨率(px),${srcOrigSize.w} × ${srcOrigSize.h}\n`;
  csv += `分析分辨率(px),${srcCanvas.width} × ${srcCanvas.height}\n`;
  csv += `子图,${currentPanel()?PANEL_NAMES[panelIndex]||panelIndex+1:"整图"}\n`;
  csv += `标定方式,${panelUmPerPx()?"共用标尺":params.calibrated?"手动":"未换算"}\n`;
  csv += `每像素长度(${unit}),${params.unitPerPx}\n`;
  for(const key of ["mode","minArea","keepEdge","blur","colorMode","fill",...(params.isGrain ?
    ["edgePct","dilateW","grainMinSeed","grainBlur","gradK","closeW"] :
    ["polar","minCirc","kern","ws",...({manual:["thr"],percentile:["thrPct"],adaptive:["block"]}[params.mode]||[])])]){
    csv += key+","+params[key]+"\n";
  }
  csv += `${noun}数,${stats.n}\n`;
  csv += `平均直径(${unit}),${fmt(stats.mean)}\n`;
  csv += `中位直径(${unit}),${fmt(stats.median)}\n`;
  csv += `D10(${unit}),${fmt(stats.d10)}\n`;
  csv += `D30(${unit}),${fmt(stats.d30)}\n`;
  csv += `D50(${unit}),${fmt(stats.d50)}\n`;
  csv += `D60(${unit}),${fmt(stats.d60)}\n`;
  csv += `D90(${unit}),${fmt(stats.d90)}\n`;
  csv += `不均匀度Cu,${stats.cu.toFixed(3)}\n`;
  csv += `曲率Cc,${stats.cc.toFixed(3)}\n`;
  csv += `跨度,${stats.span.toFixed(3)}\n`;
  if (stats.n >= 2) {
    csv += `标准差σ(${unit}),${fmt(stats.std)}\n`;
    csv += `变异系数CV,${stats.cv.toFixed(2)}%\n`;
    csv += `均值95%置信区间半宽(${unit}),${fmt(stats.ci95)}\n`;
  }
  if (fit && !fit.degenerate) {
    csv += `几何平均dg(${unit}),${fmt(fit.dg)}\n`;
    csv += `几何标准差sg,${fit.sg.toFixed(3)}\n`;
  }
  csv += `\n${noun}明细\n序号,直径(${unit}),面积(${unit}^2),圆度,`
    + `最小Feret(${unit}),最大Feret(${unit}),实心度,质心X,质心Y,接触边界\n`;
  const sorted = rows.slice().sort((a, b) => b.d - a.d);
  sorted.forEach((r, i) => {
    const mn = (typeof r.minFeret === "number") ? fmt(r.minFeret) : "";
    const mx = (typeof r.maxFeret === "number") ? fmt(r.maxFeret) : "";
    const sol = (typeof r.solidity === "number") ? r.solidity.toFixed(3) : "";
    csv += `${i + 1},${fmt(r.d)},${fmt(r.area)},${r.circ.toFixed(3)},`
      + `${mn},${mx},${sol},${r.cx},${r.cy},${r.edgeGrain ? "是" : ""}\n`;
  });
  const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = isSample?"sample_particle_size_result.csv":"particle_size_result.csv";
  a.click();
  URL.revokeObjectURL(url);
  if (window.__ding) {
    window.__ding.success("已导出 CSV 数据", { description: "particle_size_result.csv", duration: 2400 });
  }
}

/* ---------- 论文插图模式: 批量测量所有子图 ---------- */
async function runBatch() {
  if (!figurePanels) return;
  const status = $("status");
  status.style.color = "var(--warn)";
  if ($("batchRun").disabled) return;
  const barUm = +$("barUm").value;
  if (!(barUm > 0)) { status.textContent = "请先填写比例尺代表的真实长度。"; return; }
  if(figurePanels.some(r=>!r.bar)){
    status.textContent="有子图未检出标尺，请逐张手动标定分析，避免混用像素和物理单位。";
    return;
  }
  clearBatch();
  const token = revision, panels = figurePanels;
  $("batchRun").disabled = true;
  const out = [];
  try {
    await (imageReady || startAnalysisImage());
    if (token !== revision || panels !== figurePanels) return;
    for (let i = 0; i < panels.length; i++) {
      const rect = panels[i];
      status.textContent = `正在测量子图 ${PANEL_NAMES[i] || (i + 1)} / ${figurePanels.length}…`;
      const p = { ...readParams(), unitPerPx: barUm / rect.bar.widthPx, unitLabel: "um" };
      const s = await engine.measure(p, rect, false);
      if (token !== revision || panels !== figurePanels || barUm !== +$("barUm").value) {
        if (panels === figurePanels) status.textContent = "参数已更改，已停止批量测量。";
        return;
      }
      const diam = s.diametersPx.map((d) => d * p.unitPerPx);
      const stats = computeStats(diam);
      const sol = s.rows.map((r) => r.solidity).filter((v) => typeof v === "number");
      out.push({
        name: PANEL_NAMES[i] || String(i + 1),
        barPx: rect.bar ? rect.bar.widthPx : null,
        umPerPx: p.unitPerPx,
        unit: p.unitLabel,
        n: s.diametersPx.length,
        stats,
        solidity: sol.length ? sol.reduce((a, b) => a + b, 0) / sol.length : null,
      });
    }
  } catch(e){
    if (token !== revision) return;
    status.textContent="批量分析失败，请核对子图。";
    return;
  } finally { $("batchRun").disabled = false; }
  lastBatch = out;
  renderBatchTable(out);
  $("batchBlock").hidden = false;
  $("batchBlock").scrollIntoView({block:"start"});
  status.style.color = "var(--good)";
  status.textContent = `批量测量完成：${out.length} 个子图。`;
}

function renderBatchTable(out) {
  const tb = $("batchTbl").querySelector("tbody");
  tb.innerHTML = "";
  const unit = out[0] ? out[0].unit : "µm";
  for (const r of out) {
    const st = r.stats;
    const f = (v, n = 2) => (typeof v === "number" && isFinite(v) ? v.toFixed(n) : "–");
    const tr = document.createElement("tr");
    tr.innerHTML = `<td>${r.name}</td><td>${r.barPx ? r.barPx.toFixed(1) : "–"}</td>`
      + `<td>${st ? st.n : 0}</td>`
      + `<td>${st ? f(st.mean) : "–"}</td><td>${st ? f(st.std) : "–"}</td>`
      + `<td>${st ? f(st.d10) : "–"}</td><td>${st ? f(st.d50) : "–"}</td><td>${st ? f(st.d90) : "–"}</td>`
      + `<td>${st ? f(st.cv, 1) + "%" : "–"}</td>`
      + `<td>${f(r.solidity, 3)}</td>`;
    tb.appendChild(tr);
  }
  $("batchTitle").textContent = `多子图对比（单位：${unit}）`;
  $("batchNote").textContent = "标尺像素数为各子图自动测得的半高插值宽度；σ、CV、D10/D50/D90 由各子图全部晶粒统计；"
    + "「实心度」明显偏低（<0.9）说明该子图存在较多未分开的粘连体，横向比较时需留意。";
}

function exportBatchCsv() {
  if (!lastBatch) return;
  const unit = lastBatch[0] ? lastBatch[0].unit : "um";
  const f = (v, n = 3) => (typeof v === "number" && isFinite(v) ? v.toFixed(n) : "");
  let csv = "论文插图多子图测量结果\n";
  csv += `单位,${unit}\n`;
  csv += `子图,标尺px,计数n,平均,标准差,D10,D50,D90,变异系数CV%,平均实心度\n`;
  for (const r of lastBatch) {
    const st = r.stats || {};
    csv += `${r.name},${f(r.barPx, 1)},${st.n || 0},${f(st.mean)},${f(st.std)},`
      + `${f(st.d10)},${f(st.d50)},${f(st.d90)},${f(st.cv, 2)},${f(r.solidity, 4)}\n`;
  }
  const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "figure_panels_result.csv";
  a.click();
  URL.revokeObjectURL(url);
  if (window.__ding) {
    window.__ding.success("已导出 CSV 数据", { description: "particle_size_result.csv", duration: 2400 });
  }
}

/* ---------- 导出 300 DPI 出版级直方图 PNG ---------- */
function exportHistPng() {
  if (!lastResults || !lastResults.fit) return;
  const off = document.createElement("canvas");
  renderHistogram(off, {
    values: lastResults.diameters,
    unit: lastResults.unit,
    marks: { d10: lastResults.stats.d10, d50: lastResults.stats.d50, d90: lastResults.stats.d90 },
    fit: lastResults.fit,
    print: true,
    width: 2100,   // 7 inch @ 300 DPI
    height: 900,   // 3 inch @ 300 DPI
    fontScale: 2.6,
  });
  const url = off.toDataURL("image/png");
  const a = document.createElement("a");
  a.href = url;
  a.download = "particle_size_distribution.png";
  a.click();
}

/* ---------- 打印 / 导出 PDF 报告 ---------- */
function exportReport() {
  if (!lastResults || !lastResults.fit) return;
  const { diameters, unit, rows, stats, fit, isGrain } = lastResults;
  const noun = isGrain ? "晶粒" : "颗粒";
  const fmt = (v) => (v >= 100 ? v.toFixed(1) : v.toFixed(3));
  const chart = document.createElement("canvas");
  renderHistogram(chart,{values:diameters,unit,marks:stats,fit,width:1500,height:630,fontScale:1.9,print:true});
  const histData=chart.toDataURL("image/png");
  const p = readParams();
  const now = new Date().toLocaleString();
  const rowsSorted = rows.slice().sort((a, b) => b.d - a.d).slice(0, 50);
  const tblRows = rowsSorted.map((r, i) =>
    `<tr><td>${i + 1}</td><td>${fmt(r.d)} ${unit}</td><td>${fmt(r.area)} ${unit}²</td>`
    + `<td>${r.circ.toFixed(3)}</td>`
    + `<td>${(typeof r.minFeret === "number") ? fmt(r.minFeret) : "–"}</td>`
    + `<td>${(typeof r.maxFeret === "number") ? fmt(r.maxFeret) : "–"}</td>`
    + `<td>${(typeof r.solidity === "number") ? r.solidity.toFixed(3) : "–"}</td></tr>`
  ).join("");
  const w = window.open("", "_blank");
  if (!w) { alert("请允许弹出窗口以生成报告。"); return; }
  w.document.write(`<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"/>
<title>SEM 颗粒粒径分析报告</title>
<style>
  * { box-sizing: border-box; }
  body { font-family: Arial, "Microsoft YaHei", sans-serif; color:#111; margin:32px; }
  h1 { font-size:20px; margin:0 0 4px; }
  .sub { color:#666; font-size:12px; margin-bottom:18px; }
  .card { border:1px solid #ddd; border-radius:10px; padding:16px 18px; margin-bottom:18px; }
  .kv { display:grid; grid-template-columns:repeat(4,1fr); gap:10px 18px; }
  .kv div { font-size:13px; }
  .kv b { display:block; color:#0a7; font-size:15px; font-weight:600; }
  .sec-title { font-size:14px; font-weight:600; margin:0 0 10px; }
  table { width:100%; border-collapse:collapse; font-size:12px; }
  th,td { border:1px solid #e2e2e2; padding:5px 8px; text-align:right; }
  th { background:#f5f5f5; }
  img.hist { width:100%; max-width:560px; border:1px solid #e2e2e2; border-radius:8px; }
  @media print { body { margin:12mm; } .noprint { display:none; } }
  .btn { margin-top:10px; padding:8px 16px; border:1px solid #0a7; background:#0a7; color:#fff; border-radius:8px; cursor:pointer; }
</style></head>
<body>
  <h1>${isGrain ? "SEM 晶粒尺寸分析报告" : "SEM 颗粒粒径分析报告"}</h1>
  <div class="sub">${isSample?"内置模拟图 · 仅供演示 ｜ ":""}生成时间：${now} ｜ ${noun}数：${stats.n} ｜ 单位：${unit} ｜ 分割方式：${isGrain ? "晶粒模式(梯度晶界+分水岭)" : "阈值分割"} ｜ 标尺校准：${p.calibrated ? "已标定" : "未标定(像素)"} ｜ 分析分辨率：${srcOrigSize ? srcCanvas.width + "×" + srcCanvas.height + (srcScale < 0.999 ? "（已降采样至 " + (srcScale * 100).toFixed(0) + "%）" : "（未降采样）") : "–"}</div>
  <div class="card">
    <p class="sec-title">统计汇总</p>
    <div class="kv">
      <div>平均直径<b>${fmt(stats.mean)} ${unit}</b></div>
      <div>中位 D50<b>${fmt(stats.median)} ${unit}</b></div>
      <div>D10<b>${fmt(stats.d10)} ${unit}</b></div>
      <div>D90<b>${fmt(stats.d90)} ${unit}</b></div>
      <div>不均匀度 Cu<b>${stats.cu.toFixed(3)}</b></div>
      <div>曲率 Cc<b>${stats.cc.toFixed(3)}</b></div>
      <div>跨度 Span<b>${stats.span.toFixed(3)}</b></div>
      <div>几何均值 dg<b>${fmt(fit.dg)} ${unit}</b></div>
      ${stats.n >= 2 ? `
      <div>标准差 σ<b>${fmt(stats.std)} ${unit}</b></div>
      <div>变异系数 CV<b>${stats.cv.toFixed(1)} %</b></div>
      <div>均值 95% CI<b>± ${fmt(stats.ci95)} ${unit}</b></div>` : ""}
    </div>
  </div>
  <div class="card">
    <p class="sec-title">粒径分布（对数正态拟合）</p>
    <img class="hist" src="${histData}" />
    <p style="font-size:12px;color:#555">${fit.degenerate ? "（单值分布，拟合不适用）" : `Log-normal fit: d_g=${fmt(fit.dg)} ${unit}, σ_g=${fit.sg.toFixed(2)}`}</p>
  </div>
  <div class="card">
    <p class="sec-title">${noun}明细（前 50 条，完整见 CSV）</p>
    <table><thead><tr><th>#</th><th>直径</th><th>面积</th><th>圆度</th><th>最小Feret</th><th>最大Feret</th><th>实心度</th></tr></thead><tbody>${tblRows}</tbody></table>
  </div>
  <button class="btn noprint" onclick="window.print()">打印 / 另存为 PDF</button>
</body></html>`);
  w.document.close();
}

/* ---------- 把粒径分布发送到图表生成器（两工具数据互通） ---------- */
function sendToChart() {
  if (!lastResults || !lastResults.diameters || !lastResults.diameters.length) {
    alert("请先完成一次分析，再发送到图表生成器。");
    return;
  }
  const unit = lastResults.unit;
  const values = lastResults.diameters;
  const n = values.length;
  const min = Math.min(...values), max = Math.max(...values);
  const range = (max - min) || 1;
  const bins = Math.min(28, Math.max(8, Math.round(Math.sqrt(n))));
  const binW = range / bins;
  const counts = new Array(bins).fill(0);
  const centers = [];
  for (let i = 0; i < bins; i++) centers.push(min + (i + 0.5) * binW);
  for (const v of values) {
    let b = Math.floor((v - min) / binW);
    if (b >= bins) b = bins - 1;
    if (b < 0) b = 0;
    counts[b]++;
  }
  let text = `# 粒径分布（来自 SEM 颗粒粒径分析，单位 ${unit}）\n`;
  text += `Distribution, Diameter(${unit}), Frequency(%)\n`;
  for (let i = 0; i < bins; i++) {
    const f = (counts[i] / n) * 100;
    text += `Distribution, ${centers[i].toFixed(3)}, ${f.toFixed(2)}\n`;
  }
  try {
    localStorage.setItem("lw_chart_seed", JSON.stringify({
      text, type: "line", xTitle: `Diameter (${unit})`, yTitle: "Frequency (%)"
    }));
  } catch (e) { /* ignore */ }
  /* 科研图表生成器已下线，不再跳转。 */
}

/* ---------- 实时预览 (拖动参数时彩色高亮被选中晶粒) ---------- */
function schedulePreview() {
  if (!imgLoaded) return;
  invalidate();
  clearBatch();
  if (previewTimer) clearTimeout(previewTimer);
  previewTimer = setTimeout(runPreview, 160);
}
function schedulePreviewImmediate(onlyPanel) {
  if (!imgLoaded) return;
  invalidate();
  if(onlyPanel!==true) clearBatch();
  if (previewTimer) clearTimeout(previewTimer);
  previewTimer = setTimeout(runPreview, 0);
}
async function runPreview() {
  if (lastResults || $("run").disabled) return;
  if (previewRunning) { previewPending = true; return; }
  previewRunning = true;
  const token = revision;
  $("previewBadge").textContent = engine?.stop ? "后台分割中…" : "预览更新中…";
  $("previewBadge").hidden = false;
  let s = null;
  try {
    await (imageReady || startAnalysisImage());
    if(token!==revision || lastResults || $("run").disabled) return;

    const p = readParams();
    const rect = currentPanel();
    s = await measureCurrent(p, rect);
    if(token!==revision || lastResults || $("run").disabled) return;
    if (s.diametersPx.length > 0) {
      showOverlay(s.overlay);
      previewData = { key: previewKey(p, rect), diametersPx: s.diametersPx, rows: s.rows };
      $("compare").disabled=false;
      $("previewBadge").textContent = `预览 ${s.diametersPx.length} 颗`;
      $("previewBadge").hidden = false;
    } else {
      // 无颗粒时也要刷新画面，避免旧图/旧 badge 误导
      showOverlay(s.overlay);
      const ctx = dstCanvas.getContext("2d");
      ctx.fillStyle = "rgba(10,13,20,0.55)";
      ctx.fillRect(0, 0, dstCanvas.width, dstCanvas.height);
      const fs = Math.max(14, Math.floor(dstCanvas.width / 30));
      ctx.fillStyle = "#d4736f";
      ctx.font = `${fs}px Arial, sans-serif`;
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText("未检测到颗粒", dstCanvas.width / 2, dstCanvas.height / 2 - fs * 0.6);
      ctx.fillStyle = "#b0b9c6";
      ctx.font = `${Math.max(12, Math.floor(fs * 0.75))}px Arial, sans-serif`;
      ctx.fillText("请调低 最小颗粒面积 / 最小圆度，或切换颗粒明暗", dstCanvas.width / 2, dstCanvas.height / 2 + fs * 0.8);
      previewData = null;
      $("previewBadge").textContent = "未检测到";
      $("previewBadge").hidden = false;
    }
  } catch (e) {
    if (token !== revision) return;
    $("previewBadge").textContent="预览失败，请重新分析";
    // 预览失败不影响主流程，但记录日志便于排查
    // eslint-disable-next-line no-console
    console.error("Preview error:", e && e.message ? e.message : e);
  } finally {
    previewRunning = false;
    if (previewPending) { previewPending = false; runPreview(); }
  }
}

/* ---------- 标尺线 overlay ---------- */
function syncOverlay() {
  const ov = $("srcOverlay");
  if (!srcCanvas.width) { ov.width = 300; ov.height = 200; }
  else { ov.width = srcCanvas.width; ov.height = srcCanvas.height; }
  drawScaleOverlay();
}
function drawScaleOverlay() {
  const ov = $("srcOverlay");
  const ctx = ov.getContext("2d");
  ctx.clearRect(0, 0, ov.width, ov.height);
  // 拼图模式: 把当前子图框出来, 并把被屏蔽的标注区标出来
  const rect = currentPanel();
  if (rect && figurePanels) {
    const lw = Math.max(2, ov.width / 300);
    ctx.lineWidth = lw;
    // 其他子图压暗
    ctx.fillStyle = "rgba(8,10,16,0.55)";
    ctx.beginPath();
    ctx.rect(0, 0, ov.width, ov.height);
    ctx.rect(rect.x, rect.y, rect.w, rect.h);
    ctx.fill("evenodd");
    // 当前子图边框
    ctx.strokeStyle = "#4dbbd5";
    ctx.setLineDash([]);
    ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);
    ctx.fillStyle = "#4dbbd5";
    ctx.font = `${Math.max(14, Math.round(ov.width / 45))}px Arial, sans-serif`;
    ctx.textAlign = "left"; ctx.textBaseline = "top";
    ctx.fillText(`子图 ${PANEL_NAMES[panelIndex] || panelIndex + 1}`, rect.x + 8, rect.y + 8);
    // 标注屏蔽区
    const mask = buildValidMask(rect, rect.bar);
    ctx.fillStyle = "rgba(248,113,113,0.28)";
    const W = rect.w;
    for (let y = 0; y < rect.h; y++) {
      let run = 0;
      for (let x = 0; x <= rect.w; x++) {
        const on = x < rect.w && mask[y * W + x];
        if (on) run++;
        else if (run) { ctx.fillRect(rect.x + x - run, rect.y + y, run, 1); run = 0; }
      }
    }
    // 标尺白板位置
    if (rect.bar) {
      ctx.strokeStyle = "#d7a24a";
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.moveTo(rect.bar.leftAbs, rect.bar.rowAbs);
      ctx.lineTo(rect.bar.rightAbs, rect.bar.rowAbs);
      ctx.stroke();
    }
  }
  const line = drawEnd ? { x1: scaleLine.x1, y1: scaleLine.y1, x2: drawEnd.x, y2: drawEnd.y } : scaleLine;
  if (!line) return;
  const lw = Math.max(2, ov.width / 300);
  ctx.strokeStyle = "#ffd23f";
  ctx.lineWidth = lw;
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.moveTo(line.x1, line.y1);
  ctx.lineTo(line.x2, line.y2);
  ctx.stroke();
  // 端点短刻线 (标尺样式)
  const ang = Math.atan2(line.y2 - line.y1, line.x2 - line.x1);
  const tk = 8 * (ov.width / 640);
  for (const [px, py] of [[line.x1, line.y1], [line.x2, line.y2]]) {
    ctx.beginPath();
    ctx.moveTo(px - Math.sin(ang) * tk, py + Math.cos(ang) * tk);
    ctx.lineTo(px + Math.sin(ang) * tk, py - Math.cos(ang) * tk);
    ctx.stroke();
  }
  const len = Math.hypot(line.x2 - line.x1, line.y2 - line.y1);
  const mx = (line.x1 + line.x2) / 2, my = (line.y1 + line.y2) / 2;
  ctx.fillStyle = "#ffd23f";
  ctx.font = `${Math.max(11, ov.width / 38)}px Arial`;
  ctx.textAlign = "center";
  ctx.textBaseline = "bottom";
  const calPx = +$("calpx").value, calLen = +$("calLen").value;
  let txt = `${len.toFixed(0)} px`;
  if (calPx > 0 && calLen > 0 && $("calUnit").value!=="px" && !panelUmPerPx()) {
    const real = (calLen * len) / calPx;
    txt = `${real.toFixed(2)} ${$("calUnit").value}  (${len.toFixed(0)} px)`;
  }
  ctx.fillText(txt, mx, my - tk - 2);
}
function ovPos(e) {
  const ov = $("srcOverlay");
  const rect = ov.getBoundingClientRect();
  const sx = ov.width / rect.width, sy = ov.height / rect.height;
  return { x: Math.max(0,Math.min(ov.width,(e.clientX-rect.left)*sx)), y: Math.max(0,Math.min(ov.height,(e.clientY-rect.top)*sy)) };
}
function toggleScale() {
  scaleMode = !scaleMode;
  const btn = $("drawScale");
  btn.classList.toggle("active", scaleMode);
  $("drawScale").textContent=scaleMode?"结束画线":"在原图画线";
  $("srcOverlay").style.pointerEvents = scaleMode ? "auto" : "none";
  $("srcOverlay").style.cursor = scaleMode ? "crosshair" : "default";
  if(scaleMode && matchMedia("(max-width:980px)").matches) $("frames").scrollIntoView({block:"start"});
  $("calHintLine").textContent = scaleMode
    ? "在原图上按住并拖出一条已知长度的线段，松开即自动填入像素数。"
    : "请按分析分辨率标定，换图后需重新标定。";
}
function bindScale() {
  const ov = $("srcOverlay");
  ov.addEventListener("mousedown", (e) => {
    if (!scaleMode) return;
    e.preventDefault();
    drawing = true;
    const p = ovPos(e);
    scaleLine = { x1: p.x, y1: p.y, x2: p.x, y2: p.y };
    drawEnd = p;
  });
  ov.addEventListener("mousemove", (e) => {
    if (!scaleMode || !drawing) return;
    drawEnd = ovPos(e);
    drawScaleOverlay();
  });
  window.addEventListener("mouseup", (e) => {
    if (!scaleMode || !drawing) return;
    drawing = false;
    const p = ovPos(e);
    scaleLine = { x1: scaleLine.x1, y1: scaleLine.y1, x2: p.x, y2: p.y };
    drawEnd = null;
    const len = Math.hypot(scaleLine.x2 - scaleLine.x1, scaleLine.y2 - scaleLine.y1);
    $("calpx").value=len>0?String(+len.toFixed(3)):"";
    updateScaleInfo();
    applyCalibration();
    drawScaleOverlay();
  });
  // 触摸支持
  ov.addEventListener("touchstart", (e) => {
    if (!scaleMode) return;
    e.preventDefault();
    const t = e.touches[0];
    drawing = true;
    const p = ovPos(t);
    scaleLine = { x1: p.x, y1: p.y, x2: p.x, y2: p.y };
    drawEnd = p;
  }, { passive: false });
  ov.addEventListener("touchmove", (e) => {
    if (!scaleMode || !drawing) return;
    e.preventDefault();
    drawEnd = ovPos(e.touches[0]);
    drawScaleOverlay();
  }, { passive: false });
  ov.addEventListener("touchend", (e) => {
    if (!scaleMode || !drawing) return;
    drawing = false;
    const t = e.changedTouches[0];
    const p = ovPos(t);
    scaleLine = { x1: scaleLine.x1, y1: scaleLine.y1, x2: p.x, y2: p.y };
    drawEnd = null;
    const len = Math.hypot(scaleLine.x2 - scaleLine.x1, scaleLine.y2 - scaleLine.y1);
    $("calpx").value=len>0?String(+len.toFixed(3)):"";
    updateScaleInfo();
    applyCalibration();
    drawScaleOverlay();
  });
}

/* ---------- 事件绑定 ---------- */
function bindUI() {
  $("pick").addEventListener("click", () => $("file").click());
  $("file").addEventListener("change", (e) => {loadFile(e.target.files[0]);e.target.value="";});
  $("openImage").onclick=()=>$("file").click();
  $("blankStage").ondragover=e=>e.preventDefault();
  $("blankStage").ondrop=e=>{e.preventDefault();loadFile(e.dataTransfer.files[0])};
  document.querySelectorAll("[data-step],[data-to]").forEach(b=>b.onclick=()=>step(b.dataset.step||b.dataset.to));
  document.addEventListener("paste",e=>{
    if(document.querySelector("dialog[open]") || e.target.closest?.("input,textarea,[contenteditable]")) return;
    const file=Array.from(e.clipboardData?.files||[]).find(f=>f.type.startsWith("image/"));
    if(file){e.preventDefault();loadFile(file)}
  });
  bindCompare();
  for(const [id,mode,paint] of [["sample","grain",loadSampleGrain],["samplePowder","otsu",loadSamplePowder]]){
    $(id).onclick=()=>{
      imageRequest++;
      $("mode").value=mode;
      $("mode").dispatchEvent(new Event("change"));
      paint();
    };
  }
  $("run").addEventListener("click", analyze);
  $("cancelAnalysis").onclick = () => {
    ++imageVersion;
    ++analysisId;
    clearTimeout(previewTimer);
    previewPending = false;
    pendingMeasurement = null;
    engine?.stop?.();
    imageReady = null;
    invalidate();
    $("run").disabled = false;
    $("status").textContent = "已停止计算。原图与设置已保留。";
  };
  $("expCsv").addEventListener("click", exportCsv);
  $("expPng").addEventListener("click", exportHistPng);
  $("expPdf").addEventListener("click", exportReport);
  const sendChartBtn = $("sendChart");
  if (sendChartBtn) sendChartBtn.addEventListener("click", sendToChart);
  $("batchRun").addEventListener("click", runBatch);
  $("batchCsv").addEventListener("click", exportBatchCsv);
  $("barUm").addEventListener("input", () => {
    clearBatch();
    drawScaleOverlay();
    updateScaleInfo();
    applyCalibration();
  });
  $("drawScale").addEventListener("click", toggleScale);
  $("clearScale").addEventListener("click", () => {
    $("calpx").value=$("calLen").value=$("barUm").value="";
    scaleLine=drawEnd=null;
    clearBatch();
    updateScaleInfo();
    drawScaleOverlay();
    applyCalibration();
  });

  // 拖拽
  const dz = $("drop");
  dz.addEventListener("click", (e) => {
    if (e.target.closest("button,input")) return;
    $("file").click();
  });
  ["dragover", "dragenter"].forEach((ev) =>
    dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add("drag"); })
  );
  ["dragleave", "drop"].forEach((ev) =>
    dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.remove("drag"); })
  );
  dz.addEventListener("drop", (e) => {
    const f = e.dataTransfer.files[0];
    if (f) loadFile(f);
  });

  // 参数联动显示 + 实时预览
  // 按分割方式显隐相关参数: 晶粒模式与阈值模式的可调项完全不同,
  // 把无关控件藏起来, 免得用户去调一个对当前模式毫无影响的滑块。
  // 两种分割方式各自的参数预设。
  // 之前只在首次进入晶粒模式时把最小面积/圆度调紧, 切回阈值模式却不还原,
  // 结果用户从默认的晶粒模式切到粉末模式后, 仍然带着 minarea=150 / circ=0.30,
  // 实测 72 颗的分散粉末只剩 38 颗。改为双向生效: 用户手动调过的滑块不再被覆盖。
  const MODE_PRESETS = {
    grain: { minarea: "150", circ: "0.30" },
    otsu: { minarea: "20", circ: "0.50" },
    percentile: { minarea: "100", circ: "0.20" },
    adaptive: { minarea: "20", circ: "0.50" },
    manual: { minarea: "20", circ: "0.50" },
  };
  const PRESET_LABEL = { minarea: "minVal", circ: "cirVal", kern: "kVal", thrPct: "thrPctVal" };
  const userTouched = { minarea: false, circ: false, kern: false, thrPct: false };

  const syncModeUI = () => {
    const m = $("mode").value;
    const grain = m === "grain";
    $("manualWrap").hidden = m !== "manual";
    $("pctWrap").hidden = m !== "percentile";
    $("blockWrap").hidden = m !== "adaptive";
    if ($("grainWrap")) $("grainWrap").hidden = !grain;
    if ($("kernWrap")) $("kernWrap").hidden = grain;
    if ($("polarWrap")) $("polarWrap").hidden = grain;
    $("circWrap").hidden=grain;
    if ($("wsWrap")) $("wsWrap").hidden = grain;
    const preset = MODE_PRESETS[m];
    if (preset) {
      for (const id of Object.keys(preset)) {
        if (userTouched[id]) continue;
        const el = $(id);
        if (!el) continue;
        el.value = preset[id];
        const lab = $(PRESET_LABEL[id]);
        if (lab) lab.textContent = (id === "circ") ? (+preset[id]).toFixed(2) : preset[id];
      }
    }
  };
  $("mode").addEventListener("change", () => {
    syncModeUI();
    schedulePreviewImmediate();
  });
  syncModeUI();
  const bindRange = (id, labelId) => {
    const el = $(id);
    if (!el) return;
    el.addEventListener("input", () => {
      if (labelId && $(labelId)) $(labelId).textContent = el.value;
      schedulePreview();
    });
  };
  bindRange("edgePct", "edgeVal");
  bindRange("dilateW", "dilVal");
  bindRange("grainMinSeed", "gseedVal");
  $("thr").addEventListener("input", () => { $("thrVal").textContent = $("thr").value; schedulePreview(); });
  $("thr").addEventListener("change", schedulePreviewImmediate);
  $("thrPct").addEventListener("input", () => { userTouched.thrPct = true; $("thrPctVal").textContent = $("thrPct").value; schedulePreview(); });
  $("thrPct").addEventListener("change", schedulePreviewImmediate);
  $("blk").addEventListener("input", () => { $("blkVal").textContent = $("blk").value; schedulePreview(); });
  $("blk").addEventListener("change", schedulePreviewImmediate);
  $("kern").addEventListener("input", () => { userTouched.kern = true; $("kVal").textContent = $("kern").value; schedulePreview(); });
  $("kern").addEventListener("change", schedulePreviewImmediate);
  $("minarea").addEventListener("input", () => { userTouched.minarea = true; $("minVal").textContent = $("minarea").value; schedulePreview(); });
  $("minarea").addEventListener("change", schedulePreviewImmediate);
  $("circ").addEventListener("input", () => { userTouched.circ = true; $("cirVal").textContent = (+$("circ").value).toFixed(2); schedulePreview(); });
  $("circ").addEventListener("change", schedulePreviewImmediate);
  document.querySelectorAll('input[name="polar"]').forEach((r) =>
    r.addEventListener("change", schedulePreviewImmediate)
  );
  $("ws").addEventListener("change", schedulePreviewImmediate);
  $("colorMode").addEventListener("change", schedulePreviewImmediate);
  $("blur").addEventListener("change", schedulePreviewImmediate);
  $("fill").addEventListener("change", schedulePreviewImmediate);
  if ($("keepEdge")) $("keepEdge").addEventListener("change", schedulePreviewImmediate);

  // 标尺校准
  $("calpx").addEventListener("input", () => { scaleLine=drawEnd=null; updateScaleInfo(); drawScaleOverlay(); applyCalibration(); });
  $("calLen").addEventListener("input", () => { updateScaleInfo(); drawScaleOverlay(); applyCalibration(); });
  $("calUnit").addEventListener("change", () => { updateScaleInfo(); drawScaleOverlay(); applyCalibration(); });

  bindScale();
}

function updateScaleInfo() {
  const p=readParams();
  const auto=panelUmPerPx();
  const unit=p.unitLabel==="um"?"µm":p.unitLabel;
  const description=p.calibrated?"1 px = "+(+p.unitPerPx.toPrecision(6))+" "+unit:"未标定 · px";
  $("scaleBadge").textContent=imgLoaded?description:"未导入";
  $("scaleInfo").textContent=auto
    ? "子图标尺 "+currentPanel().bar.widthPx.toFixed(2)+" px，优先使用共用长度。"+description
    : p.calibrated?description:"仅统计像素。换算需同时填写像素数和真实长度，并选择物理单位。";
}

/* ---------- 校准变更后实时重算结果 (无需重新"分析") ---------- */
function applyCalibration() {
  if (!lastResults || !lastResults.px || lastResults.px.length === 0) return;
  const p = readParams();
  const diameters = lastResults.px.map((d) => d * p.unitPerPx);
  const rowsUnit = lastResults.rowsPx.map((r) => ({
    d: r.dPx * p.unitPerPx,
    area: r.areaPx * p.unitPerPx * p.unitPerPx,
    circ: r.circ, cx: r.cx, cy: r.cy,
    minFeret: (r.minFeretPx || 0) * p.unitPerPx,
    maxFeret: (r.maxFeretPx || 0) * p.unitPerPx,
    solidity: (typeof r.solidity === "number") ? r.solidity : null,
    edgeGrain: !!r.edgeGrain,
  }));
  const stats = computeStats(diameters);
  if (!stats) return;
  renderStats(stats, p.unitLabel);
  const fit = lognormalFit(diameters);
  lastResults = { ...lastResults, diameters, unit: p.unitLabel, rows: rowsUnit, stats, fit };
  renderHistogram($("hist"), { values: diameters, unit: p.unitLabel, marks: { d10: stats.d10, d50: stats.d50, d90: stats.d90 }, fit });
  renderHistogramFitInfo(fit, p.unitLabel);
  renderTable(rowsUnit, p.unitLabel);
  $("chartBlock").hidden = false;
  $("tableBlock").hidden = false;
}

/* ---------- 启动 ---------- */
window.addEventListener("DOMContentLoaded", () => {
  bindUI();
  updateScaleInfo();
  syncOverlay();
  $("status").textContent="选择图像后按需加载分析引擎。";
});
function bindCompare(){
  const dialog=$("inspector");
  const stage=$("compareStage");
  const slider=$("split");
  function split(value){
    slider.value=value;
    stage.style.setProperty("--split",slider.value+"%");
  }
  slider.oninput=()=>split(slider.value);
  function move(e){
    const box=stage.getBoundingClientRect();
    split(100*(e.clientX-box.left)/box.width);
  }
  stage.onpointerdown=e=>{stage.setPointerCapture(e.pointerId);move(e)};
  stage.onpointermove=e=>{if(stage.hasPointerCapture(e.pointerId)) move(e)};
  $("compare").onclick=()=>{
    const r=currentPanel()||{x:0,y:0,w:srcCanvas.width,h:srcCanvas.height};
    for(const id of ["before","after"]){
      const canvas=$(id);
      canvas.width=r.w;
      canvas.height=r.h;
      const ctx=canvas.getContext("2d");
      if(id==="before") ctx.drawImage(srcCanvas,r.x,r.y,r.w,r.h,0,0,r.w,r.h);
      else ctx.drawImage(dstCanvas,0,0);
    }
    stage.style.width="min(100%, "+(65*r.w/r.h)+"dvh)";
    split(50);
    dialog.showModal();
    slider.focus();
  };
  $("closeCompare").onclick=()=>dialog.close();
  dialog.onclose=()=>{for(const id of ["before","after"]) $(id).width=$(id).height=0};
  $("annotated").onclick=()=>{
    if(!lastResults) return;
    dstCanvas.toBlob(blob=>{
      if(!blob) return;
      const a=document.createElement("a");
      a.href=URL.createObjectURL(blob);
      a.download="segmentation.png";
      a.click();
      setTimeout(()=>URL.revokeObjectURL(a.href),60000);
    });
  };
}
