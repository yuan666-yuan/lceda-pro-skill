// lceda-pro skill / route_coupled_escape.js (v5.8 stage 9 upper)
// 真·差分耦合布线候选 + BGA 多排逃逸候选（离线纯函数）。
//
// 硬边界：
// - 不调官方 autoLayout/autoRouting，不调 eda.*；只产候选 routes/vias，
//   落线仍须 pcb_route dryRun:true + 人工确认。
// - 差分对是关键网：调用方（pcb_route_solve）只在显式 allowCoupledDiff:true
//   时才调用本模块出候选；默认关的门禁在求解器钩子层，本模块不自行放开。
// - 盘中孔（via-in-pad）默认关；显式开启时必须报工艺成本警告，且仍优先
//   dog-bone 偏移孔，盘中孔只作兜底候选。
// - clearance/角度/转角校验不过就整对/整脚拒绝并报原因，不放宽、不硬挤。
// - 合成板/离线结果不是实机验证；报告 evidence 一律标 UNMEASURED（实机）。
'use strict';

const G = require('./route_geom.js');
const jlcBridge = require('./jlc_impedance_bridge.js');
const { num, round2, round3 } = G;

const VIA_IN_PAD_WARNING = '盘中孔（via-in-pad）已显式开启：需树脂塞孔+电镀填平/盖帽（filled & capped）工艺，' +
  '制造成本与周期上升，且须与板厂确认工艺能力与最小孔径；本包未与具体板厂核实，工艺可行性 UNMEASURED。';

function ptOf(p) {
  if (!p) return null;
  if (Array.isArray(p)) return isFinite(p[0]) && isFinite(p[1]) ? [Number(p[0]), Number(p[1])] : null;
  return isFinite(p.x) && isFinite(p.y) ? [Number(p.x), Number(p.y)] : null;
}
function layerOf(p, dflt) {
  if (!p || Array.isArray(p)) return dflt;
  return p.layer != null ? Number(p.layer) : dflt;
}

// ---------- 差分耦合 ----------

// 中心线按法向偏移 d（带符号）：段偏移线求交得拐点（miter），端点沿首/末段法向偏移。
function offsetPolyline(center, d) {
  const segs = [];
  for (let i = 1; i < center.length; i++) {
    const dx = center[i][0] - center[i - 1][0], dy = center[i][1] - center[i - 1][1];
    const len = Math.hypot(dx, dy);
    if (len < 1e-9) return null;
    const ux = dx / len, uy = dy / len;
    segs.push({ a: center[i - 1], ux, uy, nx: -uy, ny: ux });
  }
  const pts = [];
  const s0 = segs[0];
  pts.push([center[0][0] + s0.nx * d, center[0][1] + s0.ny * d]);
  for (let i = 1; i < segs.length; i++) {
    const s = segs[i - 1], t = segs[i];
    // 解 s.a + s.n*d + α*s.u = t.a + t.n*d + β*t.u
    const px = s.a[0] + s.nx * d, py = s.a[1] + s.ny * d;
    const qx = t.a[0] + t.nx * d, qy = t.a[1] + t.ny * d;
    const det = s.ux * (-t.uy) - s.uy * (-t.ux);
    if (Math.abs(det) < 1e-9) {
      pts.push([center[i][0] + s.nx * d, center[i][1] + s.ny * d]);
    } else {
      const alpha = ((qx - px) * (-t.uy) - (qy - py) * (-t.ux)) / det;
      pts.push([px + s.ux * alpha, py + s.uy * alpha]);
    }
  }
  const sl = segs[segs.length - 1];
  const end = center[center.length - 1];
  pts.push([end[0] + sl.nx * d, end[1] + sl.ny * d]);
  return pts;
}

// 耦合段间距实测：沿 P 耦合折线采样（避开拐点邻域，miter 角部点到对线距离
// 本就不是法向间距），量到 N 耦合折线的最短距离。扇出/相位凸包段不计入，
// 调用方必须在报告里标注 measuredOn，不许拿这个数冒充全程间距。
function measureCoupledSpacing(pPts, nPts, pitchMil) {
  const samples = [];
  for (let i = 1; i < pPts.length; i++) {
    const a = pPts[i - 1], b = pPts[i];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 1e-9) continue;
    const trim = Math.min(pitchMil * 0.6, len * 0.3);
    const usable = len - 2 * trim;
    const steps = Math.max(1, Math.ceil(Math.max(usable, 0) / 2));
    for (let k = 0; k <= steps; k++) {
      const t = usable > 0 ? (trim + usable * k / steps) / len : 0.5;
      const x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t;
      let d = Infinity;
      for (let j = 1; j < nPts.length; j++) {
        d = Math.min(d, G.distPtSeg(x, y, nPts[j - 1][0], nPts[j - 1][1], nPts[j][0], nPts[j][1]));
      }
      samples.push(d);
    }
  }
  if (!samples.length) return null;
  const mn = Math.min(...samples), mx = Math.max(...samples);
  const mean = samples.reduce((s, v) => s + v, 0) / samples.length;
  const maxDev = Math.max(Math.abs(mn - pitchMil), Math.abs(mx - pitchMil)) / pitchMil * 100;
  return {
    targetPitchMil: round3(pitchMil), minMil: round3(mn), maxMil: round3(mx),
    meanMil: round3(mean), maxDeviationPct: round2(maxDev), samples: samples.length,
    measuredOn: 'coupledSegmentsExcludingFanoutAndPhaseBump',
  };
}

// 在折线的耦合段（索引范围 [segStart, segEnd)）最长段上插入向外梯形凸包补长。
// 凸包：沿段走 d 斜出 a、平行 b、斜回 a；净增 = 2a(√2-1)。返回新折线或 null。
function insertPhaseBump(points, segStart, segEnd, outwardSign, needMil) {
  let best = -1, bestLen = 0;
  for (let i = Math.max(1, segStart + 1); i <= Math.min(segEnd, points.length - 1); i++) {
    const len = Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
    if (len > bestLen) { bestLen = len; best = i; }
  }
  if (best < 0 || bestLen < 30) return null;
  const a0 = points[best - 1], b0 = points[best];
  const ux = (b0[0] - a0[0]) / bestLen, uy = (b0[1] - a0[1]) / bestLen;
  const nx = -uy * outwardSign, ny = ux * outwardSign;
  let amp = needMil / (2 * (Math.SQRT2 - 1));
  const flat = Math.max(5, Math.min(20, bestLen * 0.15));
  const maxAmp = (bestLen - flat - 10) / 2;
  if (maxAmp <= 1) return null;
  amp = Math.min(amp, maxAmp);
  const startOff = (bestLen - (2 * amp + flat)) / 2;
  const at = (along, out) => [a0[0] + ux * along + nx * out, a0[1] + uy * along + ny * out];
  const bump = [at(startOff, 0), at(startOff + amp, amp), at(startOff + amp + flat, amp), at(startOff + 2 * amp + flat, 0)];
  const pts = points.slice(0, best).concat(bump, points.slice(best));
  return { points: G.simplifyCollinear(pts), addedMil: 2 * amp * (Math.SQRT2 - 1), amplitudeMil: amp, segmentIndex: best - 1 };
}

function centerlineVariants(ms, me, waypoints, pitchMil, obstacles, layer, marginMil) {
  const variants = [];
  const seen = new Set();
  const push = (pts, name) => {
    const clean = G.simplifyCollinear(pts);
    if (clean.length < 2) return;
    const key = clean.map((p) => round2(p[0]) + ',' + round2(p[1])).join('|');
    if (seen.has(key)) return;
    seen.add(key);
    variants.push({ points: clean, name });
  };
  if (waypoints && waypoints.length) {
    push([ms].concat(waypoints, [me]), 'waypoints');
    return variants;
  }
  for (const variant of [0, 1]) {
    push([ms].concat(G.octileConnector(ms, me, variant), [me]), variant === 0 ? 'diagFirst' : 'straightFirst');
  }
  // 绕障变体：中点沿法向多尺度偏移（先保持原 4*pitch 顺序，再扩展到更宽障碍）
  const dx = me[0] - ms[0], dy = me[1] - ms[1];
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len, ny = dx / len;
  for (const mult of [4, 2, 6, 9, 13, 18, 24]) {
    for (const s of [1, -1]) {
      const mid = [(ms[0] + me[0]) / 2 + nx * s * pitchMil * mult, (ms[1] + me[1]) / 2 + ny * s * pitchMil * mult];
      for (const v of [0, 1]) {
        const c1 = G.octileConnector(ms, mid, v), c2 = G.octileConnector(mid, me, v);
        push([ms].concat(c1, [mid], c2, [me]), (s > 0 ? 'detourPlus' : 'detourMinus') + (mult === 4 && v === 0 ? '' : '_' + mult + '_' + v));
      }
    }
  }
  // 障碍包围盒绕行变体：对挡住 ms->me 直连的禁布区，沿盒上下/左右留足余量做 45° 绕行
  const keepouts = (obstacles && obstacles.keepouts) || [];
  const m = num(marginMil, pitchMil * 2);
  for (const k of keepouts) {
    if (!k) continue;
    const layers = Array.isArray(k.layers) ? k.layers.map(Number) : (k.layer != null ? [Number(k.layer)] : null);
    if (layers && !layers.includes(Number(layer))) continue;
    const r = G.rectOf(k);
    if (!r) continue;
    if (G.segRectDist(ms, me, r) > m) continue;
    const x1 = r.minX - m, x2 = r.maxX + m, y1 = r.minY - m, y2 = r.maxY + m;
    const horiz = Math.abs(dx) >= Math.abs(dy);
    const detours = horiz
      ? [[[x1, y1], [x2, y1]], [[x1, y2], [x2, y2]]]
      : [[[x1, y1], [x1, y2]], [[x2, y1], [x2, y2]]];
    for (let di = 0; di < detours.length; di++) {
      const [w1, w2] = detours[di];
      const p1 = (Math.hypot(ms[0] - w1[0], ms[1] - w1[1]) <= Math.hypot(ms[0] - w2[0], ms[1] - w2[1])) ? w1 : w2;
      const p2 = p1 === w1 ? w2 : w1;
      const c1 = G.octileConnector(ms, p1, 0), c2 = G.octileConnector(p2, me, 1);
      push([ms].concat(c1, [p1, p2], c2, [me]), 'boxDetour_' + di);
    }
  }
  return variants;
}

// 沿折线首/末段推进 trimStart / trimEnd，用于非对称错位焊盘出口避免扇入回折（turn > 45°）
function trimPolylineEnds(pts, trimStart, trimEnd) {
  if (!pts || pts.length < 2) return null;
  const out = pts.map((p) => [p[0], p[1]]);
  if (trimStart > 1e-9) {
    let rem = trimStart;
    while (out.length >= 2 && rem > 1e-9) {
      const len = Math.hypot(out[1][0] - out[0][0], out[1][1] - out[0][1]);
      if (len <= rem + 1e-6) { out.shift(); rem -= len; }
      else {
        const t = rem / len;
        out[0] = [out[0][0] + (out[1][0] - out[0][0]) * t, out[0][1] + (out[1][1] - out[0][1]) * t];
        rem = 0;
      }
    }
  }
  if (trimEnd > 1e-9) {
    let rem = trimEnd;
    while (out.length >= 2 && rem > 1e-9) {
      const n = out.length;
      const len = Math.hypot(out[n - 1][0] - out[n - 2][0], out[n - 1][1] - out[n - 2][1]);
      if (len <= rem + 1e-6) { out.pop(); rem -= len; }
      else {
        const t = rem / len;
        out[n - 1] = [out[n - 1][0] + (out[n - 2][0] - out[n - 1][0]) * t, out[n - 1][1] + (out[n - 2][1] - out[n - 1][1]) * t];
        rem = 0;
      }
    }
  }
  return out.length >= 2 && G.polylineLength(out) > 1e-3 ? out : null;
}

// pair: {id, pNet, nNet, pFrom, pTo, nFrom, nTo, widthMil, pitchMil|centerSpacingMil,
//        layer, centerWaypoints, maxSkewMil, phaseMatch}
// ctx: {pads, lines, vias, keepouts, boardBox}; opts: {clearanceMil, boardMarginMil, routes}
function coupledDiffPair(pair, ctx, opts) {
  const o = opts || {};
  const clearance = num(o.clearanceMil, 6);
  const pNet = String(pair.pNet || (pair.nets && pair.nets[0]) || '');
  const nNet = String(pair.nNet || (pair.nets && pair.nets[1]) || '');
  const id = pair.id || (pNet + '/' + nNet);
  const fail = (code, reason, extra) => Object.assign({ ok: false, id, pNet, nNet, code, reason }, extra || {});
  if (!pNet || !nNet || pNet === nNet) return fail('COUPLED_INVALID_PAIR', '差分对必须给出两个不同网络 pNet/nNet');
  const pads = (ctx && ctx.pads) || [];
  const endpointsFromPads = (net) => {
    const own = pads.filter((p) => p.net === net);
    if (own.length !== 2) return null;
    const sorted = own.slice().sort((a, b) => (a.x + a.y) - (b.x + b.y));
    return [[sorted[0].x, sorted[0].y], [sorted[1].x, sorted[1].y]];
  };
  let pFrom = ptOf(pair.pFrom || pair.fromP), pTo = ptOf(pair.pTo || pair.toP);
  let nFrom = ptOf(pair.nFrom || pair.fromN), nTo = ptOf(pair.nTo || pair.toN);
  if (!pFrom || !pTo) { const e = endpointsFromPads(pNet); if (e) { pFrom = pFrom || e[0]; pTo = pTo || e[1]; } }
  if (!nFrom || !nTo) { const e = endpointsFromPads(nNet); if (e) { nFrom = nFrom || e[0]; nTo = nTo || e[1]; } }
  if (!pFrom || !pTo || !nFrom || !nTo) {
    return fail('COUPLED_ENDPOINTS_MISSING', '差分耦合需要 pFrom/pTo/nFrom/nTo，或 routeContext 中每网恰好 2 个焊盘');
  }
  const layer = num(pair.layer, num(o.layer, 1));
  const bridgeRecord = pair.impedanceBridge || o.impedanceBridge || null;
  let bridgeUsed = null;
  if (bridgeRecord) {
    const wantOhm = num(pair.targetDiffOhm, num(o.targetDiffOhm, 90));
    const bRes = jlcBridge.resolveImpedanceTarget(bridgeRecord, { kind: 'differential', targetOhm: wantOhm, layer });
    if (!bRes.ok) {
      return fail('COUPLED_IMPEDANCE_BRIDGE_INVALID',
        '嘉立创官方阻抗桥接回填校验失败：' + bRes.errors.join('；'), { bridgeErrors: bRes.errors });
    }
    bridgeUsed = {
      status: bRes.status,
      stackupCode: bRes.stackupCode,
      fetchedDate: bRes.fetchedDate,
      sourceUrl: bRes.sourceUrl,
      targetOhm: bRes.target.targetOhm,
      traceWidthMil: bRes.target.traceWidthMil,
      gapMil: bRes.target.gapMil,
      pitchMil: bRes.target.pitchMil,
    };
  }
  const widthMil = num(pair.widthMil, bridgeUsed ? bridgeUsed.traceWidthMil : num(o.defaultWidthMil, 6));
  const pitchMil = num(pair.pitchMil, num(pair.centerSpacingMil,
    pair.spacingMil != null ? num(pair.spacingMil, 0) + widthMil : (bridgeUsed ? bridgeUsed.pitchMil : 0)));
  if (!(pitchMil > 0)) return fail('COUPLED_PITCH_MISSING', '差分耦合必须给出 pitchMil（中心距）、spacingMil（边距）或有效 impedanceBridge');
  if (pitchMil < widthMil + clearance - 1e-9) {
    return fail('COUPLED_PITCH_TOO_SMALL',
      '中心距 ' + pitchMil + 'mil < 线宽+净距 ' + (widthMil + clearance) + 'mil，耦合对自身即违规，拒绝生成');
  }
  const endLayers = [layerOf(pair.pFrom || pair.fromP, layer), layerOf(pair.pTo || pair.toP, layer),
    layerOf(pair.nFrom || pair.fromN, layer), layerOf(pair.nTo || pair.toN, layer)];
  if (endLayers.some((l) => l !== layer)) {
    return fail('COUPLED_LAYER_MISMATCH', '本段耦合布线只做同层对称（四端点同层）；跨层差分请手工或分段骨架引导，标 UNMEASURED');
  }
  const maxSkewMil = num(pair.maxSkewMil, num(o.diffPairMaxSkewMil, 20));
  const waypoints = (pair.centerWaypoints || pair.waypoints || []).map(ptOf).filter(Boolean);
  const ms = [(pFrom[0] + nFrom[0]) / 2, (pFrom[1] + nFrom[1]) / 2];
  const me = [(pTo[0] + nTo[0]) / 2, (pTo[1] + nTo[1]) / 2];
  const obstacles = {
    pads, lines: (ctx && ctx.lines) || [], vias: (ctx && ctx.vias) || [],
    keepouts: (ctx && ctx.keepouts) || [], boardBox: ctx && ctx.boardBox,
    routes: o.routes || [],
  };
  const checkOpts = { clearanceMil: clearance, boardMarginMil: num(o.boardMarginMil, 0) };
  const attempts = [];

  for (const variant of centerlineVariants(ms, me, waypoints, pitchMil, obstacles, layer, pitchMil + widthMil + clearance + 10)) {
    const center = variant.points;
    // P 在中心线哪一侧：以起点相对位置判定；两侧都试（端点交叉时另一侧可能合法）
    const d0x = center[1][0] - center[0][0], d0y = center[1][1] - center[0][1];
    const l0 = Math.hypot(d0x, d0y) || 1;
    const u0 = [d0x / l0, d0y / l0];
    const n0 = [-d0y / l0, d0x / l0];
    const d1x = center[center.length - 1][0] - center[center.length - 2][0];
    const d1y = center[center.length - 1][1] - center[center.length - 2][1];
    const l1 = Math.hypot(d1x, d1y) || 1;
    const u1 = [d1x / l1, d1y / l1];
    // 非对称错位焊盘所需的前推/后退裁剪量：保证两个焊盘都在耦合起点之后方/终点之前方
    const staggerStart = Math.max(0,
      (pFrom[0] - ms[0]) * u0[0] + (pFrom[1] - ms[1]) * u0[1],
      (nFrom[0] - ms[0]) * u0[0] + (nFrom[1] - ms[1]) * u0[1]);
    const staggerEnd = Math.max(0,
      (me[0] - pTo[0]) * u1[0] + (me[1] - pTo[1]) * u1[1],
      (me[0] - nTo[0]) * u1[0] + (me[1] - nTo[1]) * u1[1]);
    const trimPlans = [[0, 0]];
    if (staggerStart > 1 || staggerEnd > 1) {
      const sBase = staggerStart > 1 ? staggerStart + Math.max(pitchMil, Math.hypot(pFrom[0] - nFrom[0], pFrom[1] - nFrom[1])) : 0;
      const eBase = staggerEnd > 1 ? staggerEnd + Math.max(pitchMil, Math.hypot(pTo[0] - nTo[0], pTo[1] - nTo[1])) : 0;
      trimPlans.push([sBase, eBase], [sBase + pitchMil * 2, eBase + pitchMil * 2]);
    }
    const preferred = ((pFrom[0] - ms[0]) * n0[0] + (pFrom[1] - ms[1]) * n0[1]) >= 0 ? 1 : -1;
    for (const sideP of [preferred, -preferred]) {
      let built = null;
      let usedPCoupled = null, usedNCoupled = null;
      trimLoop:
      for (const [tStart, tEnd] of trimPlans) {
        const cUse = (tStart > 0 || tEnd > 0) ? trimPolylineEnds(center, tStart, tEnd) : center;
        if (!cUse) continue;
        const pCoupled = offsetPolyline(cUse, sideP * pitchMil / 2);
        const nCoupled = offsetPolyline(cUse, -sideP * pitchMil / 2);
        if (!pCoupled || !nCoupled) continue;
        // 扇出：端点 -> 耦合起点 / 耦合终点 -> 端点，45° 小连接（先试同向 0/1，错位时试独立变体）
        const fanCombos = [[0, 0, 0, 0], [1, 1, 1, 1]];
        if (tStart > 0 || tEnd > 0) {
          fanCombos.push([0, 1, 1, 0], [1, 0, 0, 1], [0, 0, 1, 1], [1, 1, 0, 0]);
        }
        for (const [fsP, feP, fsN, feN] of fanCombos) {
          const join = (from, coupled, to, sv, ev) => {
            const head = [from].concat(G.octileConnector(from, coupled[0], sv), coupled);
            return G.simplifyCollinear(head.concat(G.octileConnector(coupled[coupled.length - 1], to, ev), [to]));
          };
          const pPts = join(pFrom, pCoupled, pTo, fsP, feP);
          const nPts = join(nFrom, nCoupled, nTo, fsN, feN);
          // 耦合段在整线中的索引范围（扇出段数随 simplify 变化，用坐标定位）
          const coupledRange = (pts, coupled) => {
            const find = (q) => pts.findIndex((p) => Math.abs(p[0] - q[0]) < 1e-6 && Math.abs(p[1] - q[1]) < 1e-6);
            const a = find(coupled[0]), b = find(coupled[coupled.length - 1]);
            return a >= 0 && b > a ? [a, b] : [0, pts.length - 1];
          };
          built = { pPts, nPts, pRange: coupledRange(pPts, pCoupled), nRange: coupledRange(nPts, nCoupled) };
          usedPCoupled = pCoupled; usedNCoupled = nCoupled;
          const vP = G.polylineViolations(pPts, { net: pNet, layer, widthMil }, obstacles, checkOpts);
          const vN = G.polylineViolations(nPts, { net: nNet, layer, widthMil }, obstacles, checkOpts);
          // 对内互查：P 对 N 折线、N 对 P 折线（中心距已保证耦合段，扇出段要实查）
          const pairObs = Object.assign({}, obstacles, {
            routes: (obstacles.routes || []).concat([{ net: nNet, layer, widthMil, points: nPts }]),
          });
          const vPair = [];
          for (let i = 1; i < pPts.length; i++) {
            vPair.push(...G.segmentViolations({ net: pNet, layer, widthMil, a: pPts[i - 1], b: pPts[i] }, pairObs, checkOpts)
              .filter((v) => v.kind === 'route'));
          }
          built.violations = vP.concat(vN, vPair);
          if (!built.violations.length) break trimLoop;
        }
      }
      if (!built || built.violations.length) {
        attempts.push({ variant: variant.name, sideP, violations: (built ? built.violations : []).slice(0, 4) });
        continue;
      }
      const pCoupled = usedPCoupled, nCoupled = usedNCoupled;
      let { pPts, nPts } = built;
      const pLen0 = G.polylineLength(pPts), nLen0 = G.polylineLength(nPts);
      const skew0 = Math.abs(pLen0 - nLen0);
      // 相位匹配：短线向外梯形凸包补长（同层、对称弯折后残余 skew 才补）
      const phase = { applied: false, bumps: 0, addedMil: 0, beforeSkewMil: round3(skew0), afterSkewMil: round3(skew0),
        spacingNote: '相位凸包段局部间距大于中心距，不计入耦合段间距统计；扇出段同样不计入，均已标注 measuredOn' };
      if (pair.phaseMatch !== false && o.phaseMatch !== false && skew0 > maxSkewMil + 1e-9) {
        for (let iter = 0; iter < 4; iter++) {
          const pLen = G.polylineLength(pPts), nLen = G.polylineLength(nPts);
          const skew = Math.abs(pLen - nLen);
          if (skew <= maxSkewMil + 1e-9) break;
          const shorterIsP = pLen < nLen;
          const range = shorterIsP ? built.pRange : built.nRange;
          const res = insertPhaseBump(shorterIsP ? pPts : nPts, range[0], range[1],
            shorterIsP ? sideP : -sideP, skew);
          if (!res) break;
          const trialP = shorterIsP ? res.points : pPts;
          const trialN = shorterIsP ? nPts : res.points;
          const v = G.polylineViolations(shorterIsP ? trialP : trialN,
            { net: shorterIsP ? pNet : nNet, layer, widthMil }, obstacles, checkOpts);
          // 凸包向外，仍须查对内间距下限（不许贴近对线）
          const other = shorterIsP ? trialN : trialP;
          const vPair = [];
          const mine = shorterIsP ? trialP : trialN;
          for (let i = 1; i < mine.length; i++) {
            for (let j = 1; j < other.length; j++) {
              const d = G.segSegDist(mine[i - 1], mine[i], other[j - 1], other[j]);
              if (d < widthMil + clearance - 0.01) vPair.push({ kind: 'pairSpacing', distanceMil: round3(d) });
            }
          }
          if (v.length || vPair.length) break; // 补不下就停，skew 如实报告，不硬补
          pPts = trialP; nPts = trialN;
          phase.applied = true; phase.bumps++; phase.addedMil = round3(phase.addedMil + res.addedMil);
        }
        phase.afterSkewMil = round3(Math.abs(G.polylineLength(pPts) - G.polylineLength(nPts)));
      }
      const pLen = G.polylineLength(pPts), nLen = G.polylineLength(nPts);
      const skew = Math.abs(pLen - nLen);
      const spacing = measureCoupledSpacing(pCoupled, nCoupled, pitchMil);
      if (spacing) {
        const coupledLen = (G.polylineLength(pCoupled) + G.polylineLength(nCoupled)) / 2;
        const avgTotal = (pLen + nLen) / 2 || 1;
        spacing.coupledCoveragePct = round2(Math.min(100, (coupledLen / avgTotal) * 100));
        let fullMin = Infinity;
        for (let i = 1; i < pPts.length; i++) {
          for (let j = 1; j < nPts.length; j++) {
            fullMin = Math.min(fullMin, G.segSegDist(pPts[i - 1], pPts[i], nPts[j - 1], nPts[j]));
          }
        }
        spacing.fullPairMinSpacingMil = isFinite(fullMin) ? round3(fullMin) : null;
      }
      const report = {
        id, pNet, nNet, layer, widthMil, pitchMil: round3(pitchMil),
        variant: variant.name, sameLayer: true, viaCount: 0,
        pLengthMil: round3(pLen), nLengthMil: round3(nLen),
        skewMil: round3(skew), maxSkewMil, withinSkew: skew <= maxSkewMil + 1e-9,
        spacing, phaseMatch: phase,
        impedanceBridge: bridgeUsed,
        evidence: 'UNMEASURED',
        note: '离线候选（合成/给定几何口径）；实机落线、官方 DRC 与阻抗均 UNMEASURED，须 pcb_route dryRun + 人工确认',
      };
      return {
        ok: true, id, report,
        routes: [
          { net: pNet, layer, widthMil, points: pPts.map((p) => [round3(p[0]), round3(p[1])]), coupledDiff: id },
          { net: nNet, layer, widthMil, points: nPts.map((p) => [round3(p[0]), round3(p[1])]), coupledDiff: id },
        ],
        vias: [],
      };
    }
  }
  return fail('COUPLED_NO_LEGAL_PATH', '耦合中心线各变体均未通过 clearance/角度校验，拒绝生成候选（不放宽间距）', { attempts });
}

// ---------- BGA 多排逃逸 ----------

const DIRS = {
  south: [0, 1], north: [0, -1], east: [1, 0], west: [-1, 0],
};
function dirName(v) {
  for (const [k, d] of Object.entries(DIRS)) if (d[0] === v[0] && d[1] === v[1]) return k;
  return 'custom';
}

// spec: {id, pads:[{net,x,y,row?,col?,designator?,padNumber?,width?,height?}],
//        pitchMil?, padDiameterMil?, widthMil?, clearanceMil?, topLayer?,
//        escapeLayers?, escapeDirection?('south'|...|省略=最近边), escapeMarginMil?,
//        allowViaInPad?(默认 false), viaHoleMil?, viaDiameterMil?, dogboneDirection?}
// ctx 同上。返回 {ok, routes, vias, report, warnings, failed[]}
function bgaEscape(spec, ctx, opts) {
  const o = opts || {};
  const clearance = num(spec.clearanceMil, num(o.clearanceMil, 4));
  const widthMil = num(spec.widthMil, num(o.defaultWidthMil, 5));
  const topLayer = num(spec.topLayer, 1);
  const escapeLayers = (Array.isArray(spec.escapeLayers) && spec.escapeLayers.length ? spec.escapeLayers : [2]).map(Number);
  const allowViaInPad = spec.allowViaInPad === true || o.allowViaInPad === true;
  const viaHoleMil = num(spec.viaHoleMil, num(o.viaHoleMil, 8));
  const viaDiameterMil = num(spec.viaDiameterMil, num(o.viaDiameterMil, 18));
  const warnings = [];
  if (allowViaInPad) warnings.push(VIA_IN_PAD_WARNING);
  const padsIn = (spec.pads || []).filter((p) => p && p.net && isFinite(p.x) && isFinite(p.y));
  const id = spec.id || 'bga';
  if (!padsIn.length) {
    return { ok: false, id, routes: [], vias: [], warnings, failed: [{ code: 'BGA_NO_PADS', reason: 'bgaEscapes[].pads 为空' }],
      report: { id, total: 0, escaped: 0, evidence: 'UNMEASURED' } };
  }
  // pitch 推导：最近邻距离中位数
  let pitchMil = num(spec.pitchMil, 0);
  if (!(pitchMil > 0)) {
    const near = [];
    for (const p of padsIn) {
      let best = Infinity;
      for (const q of padsIn) if (q !== p) best = Math.min(best, Math.hypot(p.x - q.x, p.y - q.y));
      if (isFinite(best)) near.push(best);
    }
    near.sort((a, b) => a - b);
    pitchMil = near.length ? near[Math.floor(near.length / 2)] : 40;
  }
  const padDiameterMil = num(spec.padDiameterMil, num(padsIn[0].width, 18));
  const xs = padsIn.map((p) => p.x), ys = padsIn.map((p) => p.y);
  const bbox = { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
  const margin = num(spec.escapeMarginMil, pitchMil);
  const forcedDir = spec.escapeDirection && DIRS[spec.escapeDirection] ? DIRS[spec.escapeDirection] : null;

  const enriched = padsIn.map((p) => {
    // 到四边的步数（以 pitch 计）：决定排深 ring 与最近边方向
    const steps = {
      west: (p.x - bbox.minX) / pitchMil, east: (bbox.maxX - p.x) / pitchMil,
      north: (p.y - bbox.minY) / pitchMil, south: (bbox.maxY - p.y) / pitchMil,
    };
    let dir, ring;
    if (forcedDir) {
      dir = forcedDir;
      ring = Math.round(steps[dirName(dir)]);
    } else {
      // 确定性 tie-break：south > north > east > west（同深先南）
      const order = ['south', 'north', 'east', 'west'];
      let bestName = order[0];
      for (const name of order) if (steps[name] < steps[bestName] - 1e-9) bestName = name;
      dir = DIRS[bestName];
      ring = Math.round(steps[bestName]);
    }
    return Object.assign({}, p, { ring, dir, dirName: dirName(dir) });
  });
  // 内排先布（最难先占通道），同排按坐标确定性排序
  const order = enriched.slice().sort((a, b) =>
    (b.ring - a.ring) || (a.y - b.y) || (a.x - b.x) || String(a.net).localeCompare(String(b.net)));

  const obstacles = {
    pads: (ctx && ctx.pads && ctx.pads.length ? ctx.pads : padsIn.map((p) => ({
      net: p.net, x: p.x, y: p.y, width: num(p.width, padDiameterMil),
      height: num(p.height, padDiameterMil), layer: topLayer, layerIds: [topLayer],
      designator: p.designator, padNumber: p.padNumber,
    }))),
    lines: (ctx && ctx.lines) || [], vias: ((ctx && ctx.vias) || []).slice(),
    keepouts: (ctx && ctx.keepouts) || [], boardBox: ctx && ctx.boardBox, routes: [],
  };
  const checkOpts = { clearanceMil: clearance, boardMarginMil: 0 };
  const routes = [], vias = [], failed = [], perPad = [];
  const trackPitch = widthMil + clearance;
  const dogbonePref = Array.isArray(spec.dogboneDirection) ? spec.dogboneDirection : [1, 1];

  const outsidePoint = (from, dir, lateralShift) => {
    // 沿 dir 走到阵列外 margin 处；lateralShift 沿法向平移整条逃逸线
    const perp = [-dir[1], dir[0]];
    let target;
    if (dir[1] === 1) target = bbox.maxY + margin;
    else if (dir[1] === -1) target = bbox.minY - margin;
    else if (dir[0] === 1) target = bbox.maxX + margin;
    else target = bbox.minX - margin;
    const along = dir[0] !== 0 ? (target - from[0]) * dir[0] : (target - from[1]) * dir[1];
    return [from[0] + dir[0] * along + perp[0] * (lateralShift || 0),
            from[1] + dir[1] * along + perp[1] * (lateralShift || 0)];
  };

  for (const pad of order) {
    const dir = pad.dir;
    const perp = [-dir[1], dir[0]];
    let placed = null;
    const tryCandidate = (candRoutes, candVias, strategy, escapeLayer) => {
      for (const rt of candRoutes) {
        const v = G.polylineViolations(rt.points, { net: rt.net, layer: rt.layer, widthMil: rt.widthMil }, obstacles, checkOpts);
        if (v.length) return null;
      }
      for (const via of candVias) {
        if (G.viaViolations(via, obstacles, checkOpts).length) return null;
      }
      return { routes: candRoutes, vias: candVias, strategy, escapeLayer };
    };

    if (pad.ring === 0) {
      // 外排：顶层直出（或 ±45° 斜出）到阵列外
      for (const lateral of [0, pitchMil, -pitchMil]) {
        const end = outsidePoint([pad.x, pad.y], dir, lateral);
        const pts = lateral === 0
          ? [[pad.x, pad.y], end]
          : G.simplifyCollinear([[pad.x, pad.y],
              [pad.x + dir[0] * Math.abs(lateral) + perp[0] * lateral, pad.y + dir[1] * Math.abs(lateral) + perp[1] * lateral],
              end]);
        placed = tryCandidate([{ net: pad.net, layer: topLayer, widthMil, points: pts, bgaEscape: id }], [], 'direct', topLayer);
        if (placed) break;
      }
    } else {
      // 内排：dog-bone 偏移孔（默认）-> 内层逃逸；盘中孔仅显式开启且作兜底
      const half = pitchMil / 2;
      const diagOffsets = [[dogbonePref[0] * half, dogbonePref[1] * half],
        [dir[0] * half + perp[0] * half, dir[1] * half + perp[1] * half],
        [dir[0] * half - perp[0] * half, dir[1] * half - perp[1] * half],
        [-dogbonePref[0] * half, -dogbonePref[1] * half],
        [dir[0] * half, dir[1] * half], [perp[0] * half, perp[1] * half], [-perp[0] * half, -perp[1] * half]];
      const seenOff = new Set();
      const viaCandidates = [];
      for (const off of diagOffsets) {
        const key = off[0].toFixed(3) + ',' + off[1].toFixed(3);
        if (seenOff.has(key)) continue;
        seenOff.add(key);
        viaCandidates.push({ x: pad.x + off[0], y: pad.y + off[1], viaInPad: false });
      }
      if (allowViaInPad) viaCandidates.push({ x: pad.x, y: pad.y, viaInPad: true });
      const layerStart = (pad.ring - 1) % escapeLayers.length;
      const layerOrder = escapeLayers.map((_, i) => escapeLayers[(layerStart + i) % escapeLayers.length]);
      outer:
      for (const vc of viaCandidates) {
        const via = { net: pad.net, x: round3(vc.x), y: round3(vc.y), holeMil: viaHoleMil, diameterMil: viaDiameterMil };
        if (vc.viaInPad) via.viaInPad = true;
        const stub = vc.viaInPad ? null
          : { net: pad.net, layer: topLayer, widthMil, points: [[pad.x, pad.y], [vc.x, vc.y]], bgaEscape: id };
        for (const layer of layerOrder) {
          // 逃逸线走孔列之间的通道（孔列 x=via 列，通道中心在相邻焊盘列线上，
          // 距孔中心 pitch/2）；同层多排共用通道时按排号奇偶错开半个 trackPitch，
          // 两线中心距恰为 trackPitch。shift 为相对孔位的法向平移量。
          const pref = ((pad.ring - 1) % 2 === 0 ? -1 : 1) * trackPitch / 2;
          // 孔列间净通道宽 = pitch - viaDiameter；若恰好只能穿 1 条线（w+2*clr <= 通道 < 2w+3*clr，
          // 如 0.8mm 密 pitch BGA），必须优先走通道正中（m=0），否则 ±trackPitch/2 偏移会侵占下一排孔位。
          const viaChannel = pitchMil - viaDiameterMil;
          const fitsOneOnly = viaChannel >= widthMil + 2 * clearance - 1e-9 &&
            viaChannel < 2 * widthMil + 3 * clearance - 1e-9;
          const mOrder = fitsOneOnly
            ? [0, pref, -pref, trackPitch, -trackPitch, 2 * trackPitch, -2 * trackPitch]
            : [pref, -pref, 0, trackPitch, -trackPitch, 2 * trackPitch, -2 * trackPitch];
          const shifts = [];
          for (const base of [half, -half, pitchMil + half, -(pitchMil + half)]) {
            for (const m of mOrder) {
              const sh = base + (base >= 0 ? m : -m);
              if (!shifts.some((x) => Math.abs(x - sh) < 1e-9)) shifts.push(sh);
            }
          }
          for (const shift of shifts) {
            const end = outsidePoint([vc.x, vc.y], dir, shift);
            let pts;
            if (Math.abs(shift) < 1e-9) pts = [[vc.x, vc.y], end];
            else {
              const jog = [vc.x + dir[0] * Math.abs(shift) + perp[0] * shift,
                           vc.y + dir[1] * Math.abs(shift) + perp[1] * shift];
              pts = G.simplifyCollinear([[vc.x, vc.y], jog, end]);
            }
            const candRoutes = (stub ? [stub] : []).concat([{ net: pad.net, layer, widthMil, points: pts, bgaEscape: id }]);
            placed = tryCandidate(candRoutes, [via], vc.viaInPad ? 'via-in-pad' : 'dogbone-via', layer);
            if (placed) break outer;
          }
        }
      }
    }

    if (!placed) {
      failed.push({ net: pad.net, ring: pad.ring, code: 'BGA_ESCAPE_FAILED',
        reason: '第 ' + pad.ring + ' 排（0=外排）无合法逃逸候选：通道/孔位 clearance 不足' +
          (allowViaInPad ? '（盘中孔已开启仍失败）' : '；盘中孔默认关，未擅自使用，如需开启须显式 allowViaInPad:true 并接受工艺成本警告') });
      perPad.push({ net: pad.net, ring: pad.ring, direction: pad.dirName, strategy: null, ok: false });
      continue;
    }
    for (const rt of placed.routes) {
      rt.points = rt.points.map((p) => [round3(p[0]), round3(p[1])]);
      routes.push(rt); obstacles.routes.push(rt);
    }
    for (const via of placed.vias) { vias.push(via); obstacles.vias.push(via); }
    perPad.push({ net: pad.net, ring: pad.ring, direction: pad.dirName, strategy: placed.strategy,
      escapeLayer: placed.escapeLayer, viaInPad: placed.strategy === 'via-in-pad', ok: true });
  }

  const byRing = {};
  for (const p of perPad) {
    const key = String(p.ring);
    byRing[key] = byRing[key] || { total: 0, escaped: 0 };
    byRing[key].total++; if (p.ok) byRing[key].escaped++;
  }
  const viaInPadUsed = perPad.filter((p) => p.viaInPad).length;
  const channelWidthMil = pitchMil - padDiameterMil;
  const byLayer = {};
  for (const p of perPad) {
    if (!p.ok) continue;
    const lk = String(p.escapeLayer);
    byLayer[lk] = (byLayer[lk] || 0) + 1;
  }
  const innerEscaped = perPad.filter((p) => p.ok && p.ring > 0).length;
  const report = {
    id, total: enriched.length, escaped: perPad.filter((p) => p.ok).length,
    failed: failed.map((f) => f.net),
    maxRing: Math.max(...enriched.map((p) => p.ring)),
    byRing, perPad,
    pitchMil: round3(pitchMil), padDiameterMil, widthMil, clearanceMil: clearance,
    channelUtilization: {
      byLayer,
      viasTotal: vias.length,
      viasPerInnerPad: innerEscaped > 0 ? round3(vias.length / innerEscaped) : 0,
    },
    channel: {
      channelWidthMil: round3(channelWidthMil),
      requiredForSameLayerPassMil: round3(widthMil + 2 * clearance),
      fitsSameLayerChannel: channelWidthMil >= widthMil + 2 * clearance - 1e-9,
      note: '同层穿行通道口径；内排默认 dog-bone 落孔后走内层，不依赖同层穿行',
    },
    viaInPad: { allowed: allowViaInPad, used: viaInPadUsed, warning: allowViaInPad ? VIA_IN_PAD_WARNING : null },
    evidence: 'UNMEASURED',
    note: '逃逸候选只到阵列外逃逸点，不是整网布通；实机落线/官方 DRC/板厂工艺均 UNMEASURED，须 pcb_route dryRun + 人工确认',
  };
  return { ok: failed.length === 0, id, routes, vias, warnings, failed, report };
}

module.exports = { coupledDiffPair, bgaEscape, measureCoupledSpacing, VIA_IN_PAD_WARNING };
