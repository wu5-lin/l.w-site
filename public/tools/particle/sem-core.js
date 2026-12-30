// Shared by the dedicated worker and the compatibility path. No DOM dependencies.
function createSemEngine(cv) {
/* ---------- 颜色: 按直径排名着色 (青->紫) ---------- */
function colorForRank(t) {
  // t in [0,1]; hue 180(cyan) -> 300(magenta)
  const hue = 180 + t * 120;
  return hslToScalar(hue, 0.85, 0.6);
}
function hslToScalar(h, s, l) {
  // h:0-360 -> Canvas RGBA，显式写入不透明的 Alpha 通道
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0, g = 0, b = 0;
  if (h < 60) { r = c; g = x; }
  else if (h < 120) { r = x; g = c; }
  else if (h < 180) { g = c; b = x; }
  else if (h < 240) { g = x; b = c; }
  else if (h < 300) { r = x; b = c; }
  else { r = c; b = x; }
  return new cv.Scalar((r + m) * 255, (g + m) * 255, (b + m) * 255, 255);
}

/* 多色区分: 黄金角色相, 同一图中每颗颗粒颜色各不相同 (五彩标注) */
function colorForIndex(i) {
  const hue = (i * 137.508) % 360;
  return hslToScalar(hue, 0.72, 0.62);
}

/* ---------- 分水岭分离重叠/团聚颗粒 (提升准确度) ----------
 * 用距离变换找种子, 再 watershed 把相互接触的颗粒切开, 返回分离后的二值掩膜。 */
async function watershedSplit(gray, thresh, src, peakK = 7, minPeak = 1.5) {
  // 距离变换: 每个前景像素到最近背景的距离 (输出 32F)
  const dist = new cv.Mat();
  cv.distanceTransform(thresh, dist, cv.DIST_L2, 3);

  // 种子 = 距离变换的形态学局部极大 (等价于 peak_local_max)。
  // 旧实现用 maxD * 0.4 的全局阈值取种子, 这在大小颗粒共存时是不公平的:
  // 小颗粒的峰本来就低, 永远够不到全局最大值的 40%, 于是拿不到种子、
  // 被并进邻近的大颗粒。合成基准实测欠分割 41%。局部极大是逐点判定的,
  // 与整体尺度无关, 同一张图里任何尺寸的颗粒都能拿到自己的种子。
  const pkKernel = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(peakK, peakK));
  const distDil = new cv.Mat();
  cv.dilate(dist, distDil, pkKernel);                           // 32F 可用形态学
  const isPeak = new cv.Mat();
  cv.compare(dist, distDil, isPeak, cv.CMP_GE);                 // 8U: 不小于邻域者=255
  const aboveMin = new cv.Mat();
  cv.threshold(dist, aboveMin, minPeak, 255, cv.THRESH_BINARY); // 32F: 0/255
  const sureFg8 = new cv.Mat();
  aboveMin.convertTo(sureFg8, cv.CV_8U);                        // 32F -> 8U
  cv.bitwise_and(isPeak, sureFg8, sureFg8);                     // 峰点掩膜

  // 标记前景种子 (1..K)
  const markers = new cv.Mat(thresh.rows, thresh.cols, cv.CV_32SC1, new cv.Scalar(0));
  const nSeeds = cv.connectedComponents(sureFg8, markers);

  // 原图背景区域标记为单独标签, 防止分水岭把背景淹没成颗粒
  const bgLabel = nSeeds + 1;
  const bgMask = new cv.Mat();
  cv.threshold(thresh, bgMask, 1, 255, cv.THRESH_BINARY_INV); // 原背景=255 (8U)
  markers.setTo(new cv.Scalar(bgLabel), bgMask);

  // watershed 需要 3 通道
  const src3 = new cv.Mat();
  cv.cvtColor(src, src3, cv.COLOR_RGBA2BGR);
  cv.watershed(src3, markers);

  // 仅保留颗粒区域(标签 1..K), 排除背景(bgLabel)与边界(-1)
  // 注意: markers 为 CV_32S, cv.threshold 不支持 32S; 先转 32F 再 threshold
  const markersF = new cv.Mat();
  markers.convertTo(markersF, cv.CV_32F);
  const mask1 = new cv.Mat();
  cv.threshold(markersF, mask1, 0, 255, cv.THRESH_BINARY);              // 32F: >0 -> 255
  const mask1u = new cv.Mat();
  mask1.convertTo(mask1u, cv.CV_8U);
  const mask2 = new cv.Mat();
  cv.threshold(markersF, mask2, bgLabel - 1, 255, cv.THRESH_BINARY_INV); // 32F: <=K -> 255
  const mask2u = new cv.Mat();
  mask2.convertTo(mask2u, cv.CV_8U);
  const regionMask = new cv.Mat();
  cv.bitwise_and(mask1u, mask2u, regionMask);

  dist.delete();
  distDil.delete(); pkKernel.delete(); isPeak.delete(); aboveMin.delete();
  sureFg8.delete(); bgMask.delete(); src3.delete();
  markersF.delete(); mask1.delete(); mask1u.delete(); mask2.delete(); mask2u.delete();
  return { markers, regionMask, bgLabel };
}

/* ---------- 工具: 单通道 8U Mat 的百分位阈值 ----------
 * 梯度直方图是单峰偏态的, Otsu 在上面表现不稳; 用百分位更可控也更直观。 */
function matPercentile(mat, pct) {
  const d = mat.data;
  const n = mat.rows * mat.cols;
  const hist = new Int32Array(256);
  for (let i = 0; i < n; i++) hist[d[i]]++;
  const target = (n * pct) / 100;
  let acc = 0;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= target) return v;
  }
  return 255;
}

/* ---------- 工具: 凸包法 Feret 直径 ----------
 * maxFeret = 凸包上最远两点距离; minFeret = 最小宽度(各边法向最大垂距的最小值)。
 * 刻意不用 cv.minAreaRect: 其返回结构随 opencv.js 版本而异, 且外接矩形的长边
 * 并不严格等于最远点距。凸包法无 API 依赖, 也是粒径分析的标准定义。
 * 一并返回凸包面积, 供 solidity(实心度) 复用, 避免重复算凸包。 */
function feretMetrics(contour) {
  const hull = new cv.Mat();
  cv.convexHull(contour, hull);
  const n = hull.rows;
  const hd = hull.data32S;
  const hullArea = n >= 3 ? cv.contourArea(hull) : 0;
  if (n < 3) { hull.delete(); return { minFeret: 0, maxFeret: 0, hullArea: 0 }; }
  const px = new Float64Array(n), py = new Float64Array(n);
  for (let i = 0; i < n; i++) { px[i] = hd[i * 2]; py[i] = hd[i * 2 + 1]; }
  let maxD2 = 0;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const dx = px[j] - px[i], dy = py[j] - py[i];
      const d2 = dx * dx + dy * dy;
      if (d2 > maxD2) maxD2 = d2;
    }
  }
  let minW = Infinity;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    let ex = px[j] - px[i], ey = py[j] - py[i];
    const len = Math.hypot(ex, ey);
    if (len < 1e-9) continue;
    ex /= len; ey /= len;
    let far = 0;
    for (let k = 0; k < n; k++) {
      const perp = Math.abs((px[k] - px[i]) * (-ey) + (py[k] - py[i]) * ex);
      if (perp > far) far = perp;
    }
    if (far < minW) minW = far;
  }
  hull.delete();
  return {
    minFeret: minW === Infinity ? 0 : minW,
    maxFeret: Math.sqrt(maxD2),
    hullArea,
  };
}

/* ---------- 工具: 把标签图中的 0 / -1 像素并入邻域标签 ----------
 * OpenCV 的形态学操作不支持 CV_32S 标签图(报 Unsupported data type = 4),
 * 与 cv.threshold 不接受 CV_32S 同源。所以这里只能用纯 JS 邻域填充, 不能改成 cv.dilate。 */
function fillLabelZeros(mat, iters) {
  const rows = mat.rows, cols = mat.cols;
  const d = mat.data32S;
  const n = rows * cols;
  // 只处理"空洞"像素(<=0), 避免每轮都全图扫描+整块拷贝。
  // 6.75MP 图上原实现要 3 次全图扫描, 这里降为只扫空洞(晶界像素约占 3~5%)。
  const holes = [];
  for (let i = 0; i < n; i++) if (d[i] <= 0) holes.push(i);
  // Stage changes until the whole round is read, preserving simultaneous updates.
  const values = new Int32Array(holes.length);
  for (let it = 0; it < iters && holes.length; it++) {
    let pos = 0;
    for (const i of holes) {
      const y = (i / cols) | 0, x = i - y * cols;
      const y0 = y > 0 ? y - 1 : 0, y1 = y < rows - 1 ? y + 1 : rows - 1;
      const x0 = x > 0 ? x - 1 : 0, x1 = x < cols - 1 ? x + 1 : cols - 1;
      let best = 0;
      for (let yy = y0; yy <= y1; yy++) {
        const r2 = yy * cols;
        for (let xx = x0; xx <= x1; xx++) {
          const v = d[r2 + xx];
          if (v > best) best = v;
        }
      }
      values[pos++] = best;
    }
    let remaining = 0;
    for (let j = 0; j < holes.length; j++) {
      if (values[j] > 0) d[holes[j]] = values[j];
      else holes[remaining++] = holes[j];
    }
    if (remaining === holes.length) break;
    holes.length = remaining;
  }
}

/* ---------- 晶粒模式: 面向致密烧结组织 ----------
 * 致密烧结陶瓷里晶粒彼此紧贴、整幅图没有"背景", 所以靠前景/背景灰度阈值
 * 从原理上就切不开它。但晶界是一圈高梯度线, 于是换一条路:
 *   形态学梯度 → 百分位阈值取晶界 → 闭运算连接断续晶界 → 膨胀加宽
 *   → 余下区域即晶粒核心 → 连通域作种子 → 分水岭把晶界像素按中线平分给相邻晶粒
 *
 * 最后一步是关键: 若把晶界像素直接丢掉, 测得的直径会系统性偏小(实测 -17%);
 * 用分水岭平分后面积守恒, 系统偏差降到 -0.6%。这一步也让算法不再关心
 * 晶界是亮是暗 —— 阈值法在亮晶界图上会 100% 失效, 梯度法不受影响。 */
function grainSegment(p, gray, W, H) {
  const smooth = new cv.Mat();
  cv.GaussianBlur(gray, smooth, new cv.Size(0, 0), p.grainBlur);

  const gk = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(p.gradK, p.gradK));
  const grad = new cv.Mat();
  cv.morphologyEx(smooth, grad, cv.MORPH_GRADIENT, gk);

  const t = matPercentile(grad, p.edgePct);
  const edge = new cv.Mat();
  cv.threshold(grad, edge, t, 255, cv.THRESH_BINARY);

  const ck = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(p.closeW, p.closeW));
  cv.morphologyEx(edge, edge, cv.MORPH_CLOSE, ck);

  const dk = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(p.dilateW, p.dilateW));
  cv.dilate(edge, edge, dk);

  const core = new cv.Mat();
  cv.bitwise_not(edge, core);

  const labels = new cv.Mat();
  const nComp = cv.connectedComponents(core, labels, 4, cv.CV_32S);

  // 过小的连通域不作为种子, 否则会污染分水岭
  const markers = new cv.Mat(H, W, cv.CV_32SC1, new cv.Scalar(0));
  const lb = labels.data32S, mk = markers.data32S;
  const area = new Int32Array(nComp);
  for (let i = 0, n = W * H; i < n; i++) { const v = lb[i]; if (v > 0) area[v]++; }
  const keep = new Uint8Array(nComp);
  for (let i = 1; i < nComp; i++) if (area[i] >= p.grainMinSeed) keep[i] = 1;
  for (let i = 0, n = W * H; i < n; i++) {
    const v = lb[i];
    if (v > 0 && keep[v]) mk[i] = v;
  }

  const topo = new cv.Mat();
  cv.cvtColor(grad, topo, cv.COLOR_GRAY2BGR);
  cv.watershed(topo, markers);        // 晶界像素按中线分给相邻晶粒
  fillLabelZeros(markers, 3);         // 收编 watershed 留下的 -1 分界线

  smooth.delete(); gk.delete(); grad.delete();
  ck.delete(); dk.delete(); labels.delete(); topo.delete();
  return { edge, core, markers };
}

/* ---------- 轮廓测量与筛选(两条路径共用) ----------
 * 返回 null 表示该轮廓被筛掉。 */
function measureContour(c, p, W, H) {
  const area = cv.contourArea(c);
  if (area < p.minArea) return null;
  const peri = cv.arcLength(c, true);
  const circ = peri > 0 ? (4 * Math.PI * area) / (peri * peri) : 0;
  if (circ < p.effMinCirc) return null;
  const r = cv.boundingRect(c);
  const touchesEdge = (r.x <= 0 || r.y <= 0
    || r.x + r.width >= W - 1 || r.y + r.height >= H - 1);
  if (touchesEdge && !p.keepEdge) return null;
  const fer = feretMetrics(c);
  const solidity = fer.hullArea > 0 ? area / fer.hullArea : 1;
  const mom = cv.moments(c);
  const cx = mom.m00 ? mom.m10 / mom.m00 : r.x + r.width / 2;
  const cy = mom.m00 ? mom.m01 / mom.m00 : r.y + r.height / 2;
  return {
    area, circ, touchesEdge, solidity, cx, cy,
    dPx: Math.sqrt((4 * area) / Math.PI),
    minFeretPx: fer.minFeret, maxFeretPx: fer.maxFeret,
  };
}

/* ---------- 从晶粒标签图逐个提取轮廓 ----------
 * 逐个在各自 bbox 内二值化再 findContours: 分水岭后的区域彼此紧邻,
 * 若整图一次性求外轮廓, 相邻晶粒会被连成一整片。 */
function extractByLabel(labelMat, p, W, H, out, skipLabel) {
  let mk = labelMat.data32S;
  const n = W * H;
  let maxLab = 0;
  for (let i = 0; i < n; i++) { const v = mk[i]; if (v > maxLab) maxLab = v; }
  const area = new Int32Array(maxLab + 1);
  const minX = new Int32Array(maxLab + 1).fill(W);
  const maxX = new Int32Array(maxLab + 1).fill(-1);
  const minY = new Int32Array(maxLab + 1).fill(H);
  const maxY = new Int32Array(maxLab + 1).fill(-1);
  for (let y = 0; y < H; y++) {
    const row = y * W;
    for (let x = 0; x < W; x++) {
      const v = mk[row + x];
      if (v <= 0) continue;
      area[v]++;
      if (x < minX[v]) minX[v] = x;
      if (x > maxX[v]) maxX[v] = x;
      if (y < minY[v]) minY[v] = y;
      if (y > maxY[v]) maxY[v] = y;
    }
  }
  for (let v = 1; v <= maxLab; v++) {
    if (v === skipLabel) continue;                 // 背景标签不是颗粒
    if (area[v] < p.minArea || maxX[v] < 0) continue;
    const bw = maxX[v] - minX[v] + 1, bh = maxY[v] - minY[v] + 1;
    const mask = new cv.Mat(bh, bw, cv.CV_8UC1, new cv.Scalar(0));
    // Allocating a Mat may grow the WASM heap and detach earlier views.
    mk = labelMat.data32S;
    const md = mask.data;
    for (let y = 0; y < bh; y++) {
      const srow = (minY[v] + y) * W + minX[v];
      const drow = y * bw;
      for (let x = 0; x < bw; x++) if (mk[srow + x] === v) md[drow + x] = 255;
    }
    const sub = new cv.MatVector();
    const subH = new cv.Mat();
    cv.findContours(mask, sub, subH, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);
    const cnts = [];
    for (let k = 0; k < sub.size(); k++) cnts.push(sub.get(k));
    let best = -1, bestA = -1;
    for (let k = 0; k < cnts.length; k++) {
      const a = cv.contourArea(cnts[k]);
      if (a > bestA) { bestA = a; best = k; }
    }
    if (best >= 0) {
      const c = cnts[best];
      const cd = c.data32S;
      for (let k = 0; k < c.rows; k++) { cd[k * 2] += minX[v]; cd[k * 2 + 1] += minY[v]; }
      const m = measureContour(c, p, W, H);
      if (m) {
        out.contours.push_back(c);
        out.keptIdx.push(out.contours.size() - 1);
        out.diametersPx.push(m.dPx);
        out.rows.push({
          dPx: m.dPx, areaPx: m.area, circ: m.circ,
          cx: Math.round(m.cx), cy: Math.round(m.cy),
          minFeretPx: m.minFeretPx, maxFeretPx: m.maxFeretPx,
          solidity: m.solidity, edgeGrain: m.touchesEdge,
        });
        out.labels.push(v);
        if (m.dPx < out.dMin) out.dMin = m.dPx;
        if (m.dPx > out.dMax) out.dMax = m.dPx;
      }
    }
    for (const cc of cnts) { try { cc.delete(); } catch (_) {} }
    sub.delete(); subH.delete(); mask.delete();
  }
}

/* ---------- 分割 + 提取轮廓 (供 分析 / 实时预览 复用) ---------- */
/* ---------- 论文插图模式: 多子图拆分 + 标尺自动识别 + 文字屏蔽 ----------
 * 论文里的 SEM 拼图通常是 2×2 / 1×N 版式, 子图之间有白色分隔条,
 * 每张子图左上角有 "(a)"、右上角有 "S.T=xxx℃", 右下角有比例尺白板与 "20μm"。
 * 这些都是后期叠加的标注, 不属于显微组织, 直接参与分割会污染结果, 所以要:
 *   ① 按分隔条拆出子图   ② 定位并屏蔽标注区   ③ 亚像素测出标尺像素宽度 -> 自动标定
 * 其中标尺必须用"半高插值"而不是阈值法: 标尺白板是饱和平台(灰度 241~255),
 * 阈值法会把边缘的 JPEG 振铃算进去, 四个子图之间能差出 10%。 */
let figureGray = null;      // 整图灰度 Mat(缓存)
function longestSpan(arr, n) {
  let best = null, cur = -1;
  for (let i = 0; i <= n; i++) {
    if (i < n && arr[i]) { if (cur < 0) cur = i; }
    else if (cur >= 0) { if (!best || i - 1 - cur > best[1] - best[0]) best = [cur, i - 1]; cur = -1; }
  }
  return best;
}

function detectFigurePanels(gray) {
  const H = gray.rows, W = gray.cols, d = gray.data;
  const rowHit = new Uint8Array(H), colHit = new Uint8Array(W);
  for (let y = 0; y < H; y++) {
    const off = y * W; let c = 0;
    for (let x = 0; x < W; x++) if (d[off + x] > 235) c++;
    if (c / W > 0.5) rowHit[y] = 1;
  }
  for (let x = 0; x < W; x++) {
    let c = 0;
    for (let y = 0; y < H; y++) if (d[y * W + x] > 235) c++;
    if (c / H > 0.5) colHit[x] = 1;
  }
  const rs = longestSpan(rowHit, H), cs = longestSpan(colHit, W);
  if (!rs && !cs) return null;
  const yBands = rs ? [[0, rs[0]], [rs[1] + 1, H]] : [[0, H]];
  const xBands = cs ? [[0, cs[0]], [cs[1] + 1, W]] : [[0, W]];
  const rects = [];
  for (const [y0, y1] of yBands) {
    for (const [x0, x1] of xBands) {
      if (y1 - y0 < 120 || x1 - x0 < 120) continue;
      rects.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
    }
  }
  return rects.length >= 2 ? rects : null;
}

/* 在子图内找右下角的标尺白板, 并用半高插值亚像素定边 */
function detectScaleBar(gray, rect) {
  const d = gray.data, cols = gray.cols;
  const H = rect.h, W = rect.w;
  let best = null;
  for (let y = Math.floor(H * 0.55); y < H; y++) {
    const off = (rect.y + y) * cols + rect.x;
    let run = 0, bRun = 0, bStart = 0, cStart = 0;
    for (let x = 0; x < W; x++) {
      if (d[off + x] > 232) {
        if (run === 0) cStart = x;
        run++;
        if (run > bRun) { bRun = run; bStart = cStart; }
      } else run = 0;
    }
    if (bRun >= 80 && (!best || bRun > best.len)) best = { row: y, x0: bStart, len: bRun };
  }
  if (!best) return null;
  // 取"白板 ±45px"的亮度剖面
  const xa = Math.max(0, best.x0 - 45), xb = Math.min(W, best.x0 + best.len + 45);
  const ya = Math.max(0, best.row - 3), yb = Math.min(H, best.row + 17);
  const n = xb - xa;
  if (n < 60) return null;
  const prof = new Float32Array(n);
  for (let x = 0; x < n; x++) {
    let s = 0;
    for (let y = ya; y < yb; y++) s += d[(rect.y + y) * cols + rect.x + xa + x];
    prof[x] = s / (yb - ya);
  }
  const edge = [];
  for (let x = 0; x < 25; x++) edge.push(prof[x], prof[n - 1 - x]);
  edge.sort((a, b) => a - b);
  const bg = edge[Math.floor(edge.length / 2)];
  const pa = Math.max(0, best.x0 - xa - 10), pb = Math.min(n, best.x0 - xa + best.len + 10);
  const plat = Array.from(prof.slice(pa, pb)).sort((a, b) => a - b);
  const peak = plat[Math.floor(plat.length * 0.75)];
  if (peak - bg < 40) return null;
  const half = bg + 0.5 * (peak - bg);
  let L = best.x0 - xa - 1;
  while (L > 0 && prof[L] > half) L--;
  const tL = (prof[L + 1] - half) / ((prof[L + 1] - prof[L]) || 1);
  const leftPx = L + tL;
  let R = best.x0 - xa + best.len;
  while (R < n - 1 && prof[R] > half) R++;
  const tR = (half - prof[R - 1]) / ((prof[R] - prof[R - 1]) || 1);
  const rightPx = R - 1 + tR;
  return {
    rowAbs: rect.y + best.row,
    leftAbs: rect.x + xa + leftPx,
    rightAbs: rect.x + xa + rightPx,
    widthPx: rightPx - leftPx,
  };
}

/* 标注屏蔽区: 顶部文字带 + 右下角标尺(含 "20µm" 文字) */
function buildValidMask(rect, bar) {
  const W = rect.w, H = rect.h;
  const m = new Uint8Array(W * H);
  const top = Math.floor(H * 0.16);
  for (let y = 0; y < top; y++) m.fill(1, y * W, y * W + W);
  if (bar) {
    // 注意必须取整: 标尺边界是亚像素浮点数(如 621.16), 直接拿它当 Uint8Array
    // 下标会因非整数索引而静默失效, 屏蔽区会一个像素都没盖上。
    const y0 = Math.max(0, Math.floor(bar.rowAbs - rect.y - 75));
    const y1 = Math.min(H, Math.ceil(bar.rowAbs - rect.y + 30));
    const x0 = Math.max(0, Math.floor(bar.leftAbs - rect.x - 40));
    const x1 = Math.min(W, Math.ceil(bar.rightAbs - rect.x + 40));
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) m[y * W + x] = 1;
  }
  return m;
}

/* 标注区填成有效区的平均灰, 既不制造假边界, 也不改变整体灰度分布 */
function applyValidMask(gray, mask) {
  const d = gray.data, n = gray.rows * gray.cols;
  let s = 0, c = 0;
  for (let i = 0; i < n; i++) if (!mask[i]) { s += d[i]; c++; }
  const mean = c ? s / c : 128;
  for (let i = 0; i < n; i++) if (mask[i]) d[i] = mean;
}

/* 取子图并转成 RGBA Mat(与整图 imread 同构), 供 segment 复用 */
function panelMat(rect, mask) {
  const g = new cv.Mat(rect.h, rect.w, cv.CV_8UC1);
  const src = figureGray.data, cols = figureGray.cols;
  const dst = g.data;
  for (let y = 0; y < rect.h; y++) {
    const so = (rect.y + y) * cols + rect.x;
    dst.set(src.subarray(so, so + rect.w), y * rect.w);
  }
  applyValidMask(g, mask);
  const rgba = new cv.Mat();
  cv.cvtColor(g, rgba, cv.COLOR_GRAY2RGBA);
  g.delete();
  return rgba;
}

async function segment(p, srcIn, validMask) {
  const src = srcIn;
  let gray = new cv.Mat();
  cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
  if (validMask) applyValidMask(gray, validMask);
  if (p.blur) {
    const tmp = new cv.Mat();
    cv.GaussianBlur(gray, tmp, new cv.Size(3, 3), 0);
    gray.delete();
    gray = tmp;
  }
  const W = gray.cols, H = gray.rows;
  const contours = new cv.MatVector();
  const hierarchy = new cv.Mat();
  const keptIdx = [];
  const diametersPx = [];
  const rows = [];
  const labels = [];
  const out = { contours, keptIdx, diametersPx, rows, labels, dMin: Infinity, dMax: 0 };
  let thresh = null, kernel = null, regionMask = null, markers = null;

  if (p.mode === "grain") {
    // 致密烧结组织: 梯度晶界 + 分水岭, 与阈值无关
    const g = grainSegment(p, gray, W, H);
    thresh = g.edge;
    regionMask = g.core;
    markers = g.markers;
    extractByLabel(markers, p, W, H, out);
  } else {
    // polar 语义: "颗粒亮"= 颗粒比背景亮 -> 亮像素即前景 -> THRESH_BINARY。
    // 之前写成 BINARY_INV, 等于把"暗的那一半"当颗粒: 在暗晶界图上前景只剩
    // 18.3%(那是晶界网络本身), 实测只能检出 2 个颗粒, 而正确映射检出 111 个。
    thresh = new cv.Mat();
    if (p.mode === "adaptive") {
      const flag = p.polar === "bright" ? cv.THRESH_BINARY : cv.THRESH_BINARY_INV;
      cv.adaptiveThreshold(gray, thresh, 255, cv.ADAPTIVE_THRESH_GAUSSIAN_C, flag, p.block, 2);
    } else if (p.mode === "otsu") {
      const flag = (p.polar === "bright" ? cv.THRESH_BINARY : cv.THRESH_BINARY_INV) | cv.THRESH_OTSU;
      cv.threshold(gray, thresh, 0, 255, flag);
    } else if (p.mode === "percentile") {
      // 分位阈值: 取灰度的第 p.percentile 分位做分割。
      // 断口面 SEM 里晶粒是凸起的亮区、晶界/孔洞是暗网络, 灰度分布双峰不明显,
      // Otsu 会在四张子图之间飘(Otsu 阈值实测 85~107), 而分位阈值对整体明暗不敏感,
      // 更适合"按亮度切出凸起晶粒"这种用法。
      const t = matPercentile(gray, p.thrPct);
      const flag = p.polar === "bright" ? cv.THRESH_BINARY : cv.THRESH_BINARY_INV;
      cv.threshold(gray, thresh, t, 255, flag);
    } else {
      const flag = p.polar === "bright" ? cv.THRESH_BINARY : cv.THRESH_BINARY_INV;
      cv.threshold(gray, thresh, p.thr, 255, flag);
    }
    if (p.kern > 0) {
      kernel = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(p.kern, p.kern));
      const tmp = new cv.Mat();
      cv.morphologyEx(thresh, tmp, cv.MORPH_OPEN, kernel);
      cv.morphologyEx(tmp, thresh, cv.MORPH_CLOSE, kernel);
      tmp.delete();
    }

    // 是否用分水岭拆分重叠颗粒
    let splitByLabel = false;
    let wsBgLabel = 0;
    if (p.ws) {
      const wsRes = await watershedSplit(gray, thresh, src, p.wsPeakK);
      // 若没有有效种子(颗粒过小), 退回直接阈值掩膜, 避免漏检
      if (wsRes && wsRes.bgLabel > 1) {
        markers = wsRes.markers;
        // 分水岭把颗粒/背景的交界标成 -1, 直接丢弃会让每颗颗粒被削掉一圈:
        // 实测分散粉末 72 颗只剩 23 颗(31 颗被最小面积误杀、18 颗被圆度误杀)。
        // 晶粒模式已用 fillLabelZeros 处理同类问题, 这里照做, 面积得以守恒。
        fillLabelZeros(markers, 1);
        // 必须逐标签提取: 若对二值图求外轮廓, 相邻标签会重新连成一整片,
        // 分水岭的拆分效果就白费了。
        splitByLabel = true;
        wsBgLabel = wsRes.bgLabel;
        wsRes.regionMask.delete();
      } else {
        if (wsRes) { wsRes.markers.delete(); wsRes.regionMask.delete(); }
        regionMask = thresh;
      }
    } else {
      regionMask = thresh;
    }

    if (splitByLabel) {
      extractByLabel(markers, p, W, H, out, wsBgLabel);
    } else {
      cv.findContours(regionMask, contours, hierarchy, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);
      for (let i = 0; i < contours.size(); i++) {
        const c = contours.get(i);
        const m = measureContour(c, p, W, H);
        if (!m) { c.delete(); continue; }
        let lab = keptIdx.length + 1;
        if (markers) {
          const v = markers.intAt(Math.round(m.cy), Math.round(m.cx));
          if (v > 0) lab = v;
        }
        diametersPx.push(m.dPx);
        rows.push({
          dPx: m.dPx, areaPx: m.area, circ: m.circ,
          cx: Math.round(m.cx), cy: Math.round(m.cy),
          minFeretPx: m.minFeretPx, maxFeretPx: m.maxFeretPx,
          solidity: m.solidity, edgeGrain: m.touchesEdge,
        });
        labels.push(lab);
        c.delete();
        keptIdx.push(i);
        if (m.dPx < out.dMin) out.dMin = m.dPx;
        if (m.dPx > out.dMax) out.dMax = m.dPx;
      }
    }
  }

  return {
    src, gray, thresh, kernel, regionMask, markers, contours, hierarchy,
    keptIdx, diametersPx, rows, labels,
    dMin: out.dMin, dMax: out.dMax, W, H,
  };
}

/* ---------- 按模式在 dst 上着色轮廓 / 填充 ----------
 * src: 原始图像（dst 通常是其克隆），fill 模式用它做 alpha 混合底图 */
function drawContoursColored(dst, contours, keptIdx, diametersPx, dMin, dMax, colorMode, labels, fill, src) {
  const span = (dMax - dMin) || 1;
  if (fill && src) {
    // 在独立 overlay 上填充颜色，再半透明叠回原始图
    const overlay = src.clone();
    for (let j = 0; j < keptIdx.length; j++) {
      const col = (colorMode === "multi")
        ? colorForIndex(labels ? labels[j] : (j + 1))
        : colorForRank((diametersPx[j] - dMin) / span);
      cv.drawContours(overlay, contours, keptIdx[j], col, -1);
    }
    cv.addWeighted(src, 0.40, overlay, 0.60, 0, dst);
    overlay.delete();
    // 再描边让边界更清晰
    for (let j = 0; j < keptIdx.length; j++) {
      const col = (colorMode === "multi")
        ? colorForIndex(labels ? labels[j] : (j + 1))
        : colorForRank((diametersPx[j] - dMin) / span);
      cv.drawContours(dst, contours, keptIdx[j], col, 1);
    }
  } else {
    for (let j = 0; j < keptIdx.length; j++) {
      const col = (colorMode === "multi")
        ? colorForIndex(labels ? labels[j] : (j + 1))
        : colorForRank((diametersPx[j] - dMin) / span);
      cv.drawContours(dst, contours, keptIdx[j], col, 2);
    }
  }
}

function disposeSegment(s,dst){
  if(!s) return;
  for(const mat of new Set([dst,s.src,s.gray,s.thresh,s.kernel,s.regionMask,s.markers,s.contours,s.hierarchy])){
    if(mat && !mat.isDeleted()) mat.delete();
  }
}


let original = null;
function prepare(image, sample) {
  original = image;
  figureGray?.delete();
  figureGray = null;
  if (sample) return null;
  const src = cv.matFromImageData(image);
  const gray = new cv.Mat();
  try {
    cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
    const panels = detectFigurePanels(gray);
    if (panels) {
      for (const rect of panels) rect.bar = detectScaleBar(gray, rect);
      figureGray = gray;
    }
    return panels;
  } finally {
    src.delete();
    if (!figureGray) gray.delete();
  }
}

async function measure(p, rect, paint) {
  const src = rect ? panelMat(rect, buildValidMask(rect, rect.bar)) : cv.matFromImageData(original);
  let s, dst;
  try {
    s = await segment(p, src, null);
    const out = { rows: s.rows, diametersPx: s.diametersPx };
    if (paint) {
      dst = src.clone();
      if (s.rows.length) drawContoursColored(dst, s.contours, s.keptIdx, s.diametersPx,
        s.dMin, s.dMax, p.colorMode, s.labels, p.fill, src);
      // Detach from the OpenCV heap before disposing Mats or transferring the bitmap.
      out.overlay = new ImageData(new Uint8ClampedArray(dst.data), dst.cols, dst.rows);
    }
    return out;
  } finally {
    if (s) disposeSegment(s, dst);
    else if (!src.isDeleted()) src.delete();
  }
}
return { prepare, measure };
}
