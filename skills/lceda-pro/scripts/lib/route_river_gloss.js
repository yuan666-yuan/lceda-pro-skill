// lceda-pro skill / route_river_gloss.js (v5.8 stage 9 lower)
// River routing（总线河道成组候选）+ push-and-shove / gloss（布后收光）。
//
// 硬边界：
// - 不调官方 autoLayout/autoRouting，不调 eda.*；只产/改候选 routes，
//   落线仍须 pcb_route dryRun:true + 人工确认。
// - 河道组多为高速总线（关键网）：调用方只在显式 allowRiverRouting:true
//   时才调用本模块；默认关门禁在 pcb_route_solve 钩子层。
// - 推挤不许违反间距/禁布：被推段以 45° 凸包让位，推前推后都过同一套
//   clearance 校验；过不了就放弃该次收光，保持原候选，不硬挤。
// - 收光不许改变连通性：端点、网名、层、线宽、route 条数全部不变，
//   报告给出收光前后端点多重集哈希供独立复核。
// - 离线/合成结果不是实机验证，evidence 标 UNMEASURED（实机）。
'use strict';

const G = require('./route_geom.js');
const { num, round2, round3 } = G;

function ptOf(p) {
  if (!p) return null;
  if (Array.isArray(p)) return isFinite(p[0]) && isFinite(p[1]) ? [Number(p[0]), Number(p[1])] : null;
  return isFinite(p.x) && isFinite(p.y) ? [Number(p.x), Number(p.y)] : null;
}

// ---------- River routing ----------
// group: {id, nets:[{net,from,to,widthMil?}] 或 netNames + ctx.pads,
//         pitchMil, layer, direction?('east'|...|[dx,dy]), fanLengthMil?, targetDeltaMil?}
function riverRoute(group, ctx, opts) {
  const o = opts || {};
  const clearance = num(group.clearanceMil, num(o.clearanceMil, 6));
  const id = group.id || 'river';
  const fail = (code, reason, extra) => Object.assign({ ok: false, id, code, reason, routes: [], vias: [] }, extra || {});
  const pads = (ctx && ctx.pads) || [];
  let items = [];
  if (Array.isArray(group.nets) && group.nets.length && typeof group.nets[0] === 'object') {
    items = group.nets.map((n) => ({ net: String(n.net || ''), from: ptOf(n.from), to: ptOf(n.to), widthMil: n.widthMil }));
  } else {
    const names = (group.nets || group.netNames || []).map(String);
    items = names.map((net) => ({ net, from: null, to: null }));
  }
  for (const it of items) {
    if (!it.from || !it.to) {
      const own = pads.filter((p) => p.net === it.net);
      if (own.length === 2) {
        const sorted = own.slice().sort((a, b) => (a.x + a.y) - (b.x + b.y));
        it.from = it.from || [sorted[0].x, sorted[0].y];
        it.to = it.to || [sorted[1].x, sorted[1].y];
      }
    }
  }
  if (items.length < 2) return fail('RIVER_TOO_FEW_NETS', 'river 组至少 2 根网');
  if (items.some((it) => !it.net || !it.from || !it.to)) {
    return fail('RIVER_ENDPOINTS_MISSING', 'river 每网需要 from/to，或 routeContext 中每网恰好 2 个焊盘',
      { nets: items.filter((it) => !it.from || !it.to).map((it) => it.net) });
  }
  const widthMil = num(group.widthMil, num(items[0].widthMil, num(o.defaultWidthMil, 6)));
  const pitchMil = num(group.pitchMil, num(o.riverPitchMil, widthMil + clearance + 6));
  if (pitchMil < widthMil + clearance - 1e-9) {
    return fail('RIVER_PITCH_TOO_SMALL', '河道组内中心距 ' + pitchMil + 'mil < 线宽+净距 ' + (widthMil + clearance) + 'mil，拒绝生成');
  }
  const layer = num(group.layer, num(o.layer, 1));
  // 主方向：显式 direction 或平均 from->to 吸附到 8 方向
  let u = null;
  const dirMap = { east: [1, 0], west: [-1, 0], north: [0, -1], south: [0, 1],
    northeast: [1, -1], northwest: [-1, -1], southeast: [1, 1], southwest: [-1, 1] };
  if (typeof group.direction === 'string' && dirMap[group.direction]) u = dirMap[group.direction];
  else if (Array.isArray(group.direction)) u = group.direction;
  if (!u) {
    let dx = 0, dy = 0;
    for (const it of items) { dx += it.to[0] - it.from[0]; dy += it.to[1] - it.from[1]; }
    const k = G.dirIndex8(dx, dy);
    const snapped = k >= 0 ? k : Math.round(Math.atan2(dy, dx) / (Math.PI / 4));
    u = [Math.cos(snapped * Math.PI / 4), Math.sin(snapped * Math.PI / 4)];
  }
  const ul = Math.hypot(u[0], u[1]) || 1;
  u = [u[0] / ul, u[1] / ul];
  const v = [-u[1], u[0]]; // 法向
  const proj = (p) => ({ axis: p[0] * u[0] + p[1] * u[1], perp: p[0] * v[0] + p[1] * v[1] });
  const unproj = (axis, perp) => [u[0] * axis + v[0] * perp, u[1] * axis + v[1] * perp];
  for (const it of items) {
    it.src = proj(it.from); it.dst = proj(it.to);
    if (it.dst.axis <= it.src.axis + 1e-9) {
      return fail('RIVER_DIRECTION_MISMATCH', '网 ' + it.net + ' 的 to 不在河道主方向前方，整组拒绝（不逆流硬布）');
    }
  }
  // 河道顺序 = 源端法向顺序；目标端顺序必须一致，否则扇出必然交叉
  const ordered = items.slice().sort((a, b) => (a.src.perp - b.src.perp) || a.net.localeCompare(b.net));
  for (let i = 1; i < ordered.length; i++) {
    if (ordered[i].dst.perp < ordered[i - 1].dst.perp - 1e-9) {
      return fail('RIVER_ORDER_CONFLICT',
        '源/目标端顺序不一致（' + ordered[i - 1].net + ' 与 ' + ordered[i].net + ' 目标端反序），河道扇出必然交叉，整组拒绝；请改引脚分配或手工布线',
        { order: ordered.map((it) => it.net) });
    }
  }
  const maxSrcAxis = Math.max(...items.map((it) => it.src.axis));
  const minDstAxis = Math.min(...items.map((it) => it.dst.axis));
  const available = minDstAxis - maxSrcAxis;
  if (available <= pitchMil) {
    return fail('RIVER_NO_TRUNK_ROOM', '源/目标之间轴向净空 ' + round2(available) + 'mil 不足以形成河道主干，整组拒绝');
  }
  const centerPerp = (items.reduce((s, it) => s + it.src.perp, 0) + items.reduce((s, it) => s + it.dst.perp, 0)) / (2 * items.length);
  // 扇入/扇出轴向长度必须覆盖最大法向位移，否则扇段出现与邻网重叠的法向直段；
  // 自动扩展扇长（报告 trunk.fanLengthMil 为实际值），空间不足时校验会整组拒绝。
  let requiredFan = 0;
  ordered.forEach((it, i) => {
    const chanPerp = centerPerp + (i - (ordered.length - 1) / 2) * pitchMil;
    requiredFan = Math.max(requiredFan, Math.abs(chanPerp - it.src.perp), Math.abs(chanPerp - it.dst.perp));
  });
  const fan = Math.min(Math.max(num(group.fanLengthMil, pitchMil * 3), requiredFan), available * 0.45);
  const equalize = group.equalizeLength === true || o.equalizeLength === true;
  // 等长开启且源/目标间距大于河道节距时，在源端扇入前预留直段走廊，给短线插 45° 微蛇形补长；
  // 默认 equalizeLength=false，保持原有几何与散布报告不变。
  const srcMinGap = ordered.reduce((m, it, idx) => idx === 0 ? m : Math.min(m, Math.abs(it.src.perp - ordered[idx - 1].src.perp)), Infinity);
  const dstMinGap = ordered.reduce((m, it, idx) => idx === 0 ? m : Math.min(m, Math.abs(it.dst.perp - ordered[idx - 1].dst.perp)), Infinity);
  const leadRoom = Math.max(0, available - 2 * fan - pitchMil * 4);
  const srcLead = (equalize && srcMinGap > widthMil + clearance + 4 && leadRoom > 40) ? Math.min(leadRoom * 0.5, available * 0.3) : 0;
  const dstLead = (equalize && dstMinGap > widthMil + clearance + 4 && leadRoom > 40) ? Math.min(leadRoom * 0.5, available * 0.3) : 0;
  const trunkStart = maxSrcAxis + srcLead + fan;
  const trunkEnd = minDstAxis - dstLead - fan;
  const obstacles = {
    pads, lines: (ctx && ctx.lines) || [], vias: (ctx && ctx.vias) || [],
    keepouts: (ctx && ctx.keepouts) || [], boardBox: ctx && ctx.boardBox, routes: (o.routes || []).slice(),
  };
  const checkOpts = { clearanceMil: clearance, boardMarginMil: num(o.boardMarginMil, 0) };
  const routes = [], lengths = [];
  const rawFrameList = [];
  for (let i = 0; i < ordered.length; i++) {
    const it = ordered[i];
    const chanPerp = centerPerp + (i - (ordered.length - 1) / 2) * pitchMil;
    // 帧内折线：源 -> (可选直段) -> (trunkStart, chan) -> (trunkEnd, chan) -> (可选直段) -> 目标
    const framePts = [[it.src.axis, it.src.perp]];
    const fanInStart = srcLead > 0 ? [maxSrcAxis + srcLead, it.src.perp] : framePts[0];
    if (srcLead > 0) framePts.push(fanInStart);
    framePts.push(...G.octileConnector(fanInStart, [trunkStart, chanPerp], 0), [trunkStart, chanPerp], [trunkEnd, chanPerp]);
    const fanOutEnd = dstLead > 0 ? [minDstAxis - dstLead, it.dst.perp] : [it.dst.axis, it.dst.perp];
    framePts.push(...G.octileConnector([trunkEnd, chanPerp], fanOutEnd, 0));
    if (dstLead > 0) framePts.push(fanOutEnd);
    framePts.push([it.dst.axis, it.dst.perp]);
    const pts = G.simplifyCollinear(framePts.map(([a, p]) => unproj(a, p)));
    const w = num(it.widthMil, widthMil);
    const violations = G.polylineViolations(pts, { net: it.net, layer, widthMil: w }, obstacles, checkOpts);
    if (violations.length) {
      return fail('RIVER_CLEARANCE_VIOLATION', '网 ' + it.net + ' 河道候选未通过 clearance/角度校验，整组拒绝（不放宽间距、不留半组）',
        { net: it.net, violations: violations.slice(0, 4) });
    }
    const route = { net: it.net, layer, widthMil: w, points: pts.map((p) => [round3(p[0]), round3(p[1])]), riverGroup: id };
    routes.push(route);
    obstacles.routes.push(route);
    lengths.push({ net: it.net, lengthMil: round3(G.polylineLength(pts)) });
    rawFrameList.push({ it, chanPerp, fanInStart, fanOutEnd, w });
  }
  const deltaBeforeEq = round3(Math.max(...lengths.map((l) => l.lengthMil)) - Math.min(...lengths.map((l) => l.lengthMil)));
  let eqBumpsTotal = 0;
  if (equalize && (srcLead > 0 || dstLead > 0)) {
    const targetLen = Math.max(...lengths.map((l) => l.lengthMil));
    const targetTol = group.targetDeltaMil != null ? num(group.targetDeltaMil, 10) : 10;
    // 在预留直段内插 45° 梯形微蛇形：振幅严格受限 <= (localGap - w - clearance)/2 - 0.5，
    // 且逐网经 G.polylineViolations 复查（含全部异网候选 route），不过即回退。
    const addMeanderOnLead = (aStart, aEnd, perpVal, ampMax, needMil) => {
      if (ampMax < 2 || needMil <= 0.5) return { pts: [], added: 0, bumps: 0 };
      const span = aEnd - aStart - 12;
      if (span < 16) return { pts: [], added: 0, bumps: 0 };
      const flat = 4;
      let rem = needMil, cursor = aStart + 6, sign = 1, bumps = 0, added = 0;
      const mid = [];
      while (rem > 0.5) {
        const ampNeed = rem / (2 * (Math.SQRT2 - 1));
        const amp = Math.min(ampMax, ampNeed);
        const stepLen = 2 * amp + flat;
        if (cursor + stepLen > aEnd - 6) break;
        mid.push([cursor, perpVal], [cursor + amp, perpVal + sign * amp],
          [cursor + amp + flat, perpVal + sign * amp], [cursor + stepLen, perpVal]);
        const gain = 2 * amp * (Math.SQRT2 - 1);
        added += gain; rem -= gain; cursor += stepLen + 4; sign = -sign; bumps++;
      }
      return { pts: mid, added, bumps };
    };
    const baseObsLen = (o.routes || []).length;
    for (let i = 0; i < ordered.length; i++) {
      const curLen = lengths[i].lengthMil;
      let need = targetLen - curLen;
      if (need <= targetTol * 0.25) continue;
      const { it, chanPerp, fanInStart, fanOutEnd, w } = rawFrameList[i];
      const srcAmpMax = srcLead > 0 ? Math.max(0, (srcMinGap - w - clearance) / 2 - 0.5) : 0;
      const dstAmpMax = dstLead > 0 ? Math.max(0, (dstMinGap - w - clearance) / 2 - 0.5) : 0;
      const mSrc = addMeanderOnLead(it.src.axis, maxSrcAxis + srcLead, it.src.perp, srcAmpMax, need);
      const mDst = addMeanderOnLead(minDstAxis - dstLead, it.dst.axis, it.dst.perp, dstAmpMax, Math.max(0, need - mSrc.added));
      if (!mSrc.bumps && !mDst.bumps) continue;
      const framePts = [[it.src.axis, it.src.perp]];
      if (mSrc.pts.length) framePts.push(...mSrc.pts);
      if (srcLead > 0) framePts.push(fanInStart);
      framePts.push(...G.octileConnector(fanInStart, [trunkStart, chanPerp], 0), [trunkStart, chanPerp], [trunkEnd, chanPerp]);
      framePts.push(...G.octileConnector([trunkEnd, chanPerp], fanOutEnd, 0));
      if (dstLead > 0) framePts.push(fanOutEnd);
      if (mDst.pts.length) framePts.push(...mDst.pts);
      framePts.push([it.dst.axis, it.dst.perp]);
      const pts = G.simplifyCollinear(framePts.map(([a, p]) => unproj(a, p)));
      const trialObs = Object.assign({}, obstacles, { routes: obstacles.routes.filter((_, idx) => idx !== baseObsLen + i) });
      if (G.polylineViolations(pts, { net: it.net, layer, widthMil: w }, trialObs, checkOpts).length === 0) {
        routes[i].points = pts.map((p) => [round3(p[0]), round3(p[1])]);
        obstacles.routes[baseObsLen + i] = routes[i];
        lengths[i].lengthMil = round3(G.polylineLength(pts));
        eqBumpsTotal += mSrc.bumps + mDst.bumps;
      }
    }
  }
  const lens = lengths.map((l) => l.lengthMil);
  const mean = lens.reduce((s, x) => s + x, 0) / lens.length;
  const spread = {
    lengths, minMil: round3(Math.min(...lens)), maxMil: round3(Math.max(...lens)),
    deltaMil: round3(Math.max(...lens) - Math.min(...lens)), meanMil: round3(mean),
    stddevMil: round3(Math.sqrt(lens.reduce((s, x) => s + (x - mean) * (x - mean), 0) / lens.length)),
  };
  if (group.targetDeltaMil != null) {
    spread.targetDeltaMil = num(group.targetDeltaMil, 0);
    spread.withinTarget = spread.deltaMil <= spread.targetDeltaMil + 1e-9;
  }
  const report = {
    id, layer, widthMil, pitchMil: round3(pitchMil),
    direction: [round3(u[0]), round3(u[1])],
    order: ordered.map((it) => it.net),
    trunk: { startAxisMil: round3(trunkStart), endAxisMil: round3(trunkEnd), lengthMil: round3(trunkEnd - trunkStart), fanLengthMil: round3(fan) },
    lengthSpread: spread,
    equalization: {
      enabled: equalize,
      bumpsInserted: eqBumpsTotal,
      deltaBeforeMil: deltaBeforeEq,
      deltaAfterMil: spread.deltaMil,
    },
    evidence: 'UNMEASURED',
    note: equalize
      ? '河道已启用可选等长微蛇形（equalizeLength:true），实测散布见 lengthSpread；实机/官方 DRC UNMEASURED，须 pcb_route dryRun + 人工确认'
      : '河道候选默认不做等长（可传 equalizeLength:true 在预留直段内做微蛇形补长，或走 busGroups/手工）；实机/官方 DRC UNMEASURED，须 pcb_route dryRun + 人工确认',
  };
  return { ok: true, id, routes, vias: [], report };
}

// ---------- Push-and-shove / Gloss ----------

function terminalsOf(routes) {
  return routes.map((rt) => {
    const a = rt.points[0], b = rt.points[rt.points.length - 1];
    const ka = round3(a[0]) + ',' + round3(a[1]), kb = round3(b[0]) + ',' + round3(b[1]);
    return rt.net + '@' + rt.layer + ':' + (ka < kb ? ka + '|' + kb : kb + '|' + ka);
  }).sort();
}
function hashList(list) {
  let h = 5381;
  const s = list.join(';');
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(16).padStart(8, '0');
}

// 电气连通图签名：对每条网以所有锚点（route 端点、同网焊盘、同网过孔、同网 T 形支点）
// 为顶点，同层折线段和跨层过孔为边求连通分量。可抓出「端点哈希未变但中间过孔/T 支点/焊盘
// 已脱离走线」的断连反例。
function electricalConnectivityOf(routes, ctx) {
  const pads = (ctx && ctx.pads) || [];
  const vias = (ctx && ctx.vias) || [];
  const lines = (ctx && ctx.lines) || [];
  const nets = new Set();
  for (const rt of routes || []) if (rt && rt.net) nets.add(rt.net);
  const signatures = [];
  const disconnectedAnchors = [];
  const ptKey = (x, y) => round2(x) + ',' + round2(y);

  for (const net of Array.from(nets).sort()) {
    const netRoutes = (routes || []).filter((r) => r && r.net === net);
    const netPads = pads.filter((p) => p && p.net === net && typeof p.x === 'number' && typeof p.y === 'number');
    const netVias = vias.filter((v) => v && v.net === net && typeof v.x === 'number' && typeof v.y === 'number');
    const netLines = lines.filter((l) => l && l.net === net && typeof l.x1 === 'number');
    const anchors = []; // { id, x, y, layers:number[], kind }
    const seen = new Set();
    const addAnchor = (kind, x, y, layers) => {
      const id = kind + ':' + ptKey(x, y) + '@' + layers.slice().sort((a, b) => a - b).join('+');
      if (seen.has(id)) return;
      seen.add(id);
      anchors.push({ id, x, y, layers, kind });
    };
    for (const rt of netRoutes) {
      const ly = Number(rt.layer);
      const a = rt.points[0], b = rt.points[rt.points.length - 1];
      addAnchor('end', a[0], a[1], [ly]);
      addAnchor('end', b[0], b[1], [ly]);
    }
    for (const p of netPads) addAnchor('pad', p.x, p.y, G.padLayers(p));
    for (const v of netVias) addAnchor('via', v.x, v.y, [1, 2, 3, 4, 5, 6]);
    for (const l of netLines) {
      addAnchor('line', l.x1, l.y1, [Number(l.layer)]);
      addAnchor('line', l.x2, l.y2, [Number(l.layer)]);
    }
    const parent = anchors.map((_, i) => i);
    const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
    const union = (i, j) => { const ri = find(i), rj = find(j); if (ri !== rj) parent[ri] = rj; };
    const layersOverlap = (a, b) => a.some((l) => b.includes(l));
    // 1) 同位置且层重叠的锚点合并（如 route 端点落在 pad/via 上，或两 route 交于 T 点）
    for (let i = 0; i < anchors.length; i++) {
      for (let j = i + 1; j < anchors.length; j++) {
        if (!layersOverlap(anchors[i].layers, anchors[j].layers)) continue;
        const tol = (anchors[i].kind === 'pad' || anchors[j].kind === 'pad') ? 10 : 0.5;
        if (Math.hypot(anchors[i].x - anchors[j].x, anchors[i].y - anchors[j].y) <= tol) union(i, j);
      }
    }
    // 2) 每条 route 连接所有落在其任意段上的同层锚点（包含中间经过的 via/pad/T 支点）
    for (const rt of netRoutes) {
      const ly = Number(rt.layer);
      const touched = [];
      for (let i = 0; i < anchors.length; i++) {
        if (!anchors[i].layers.includes(ly)) continue;
        const tol = anchors[i].kind === 'pad' ? 10 : 0.5;
        for (let s = 1; s < rt.points.length; s++) {
          const d = G.distPtSeg(anchors[i].x, anchors[i].y, rt.points[s - 1][0], rt.points[s - 1][1], rt.points[s][0], rt.points[s][1]);
          if (d <= tol) { touched.push(i); break; }
        }
      }
      for (let k = 1; k < touched.length; k++) union(touched[0], touched[k]);
    }
    const comps = new Map();
    for (let i = 0; i < anchors.length; i++) {
      const r = find(i);
      if (!comps.has(r)) comps.set(r, []);
      comps.get(r).push(anchors[i].id);
    }
    const compList = Array.from(comps.values()).map((c) => c.sort().join('&')).sort();
    signatures.push(net + '={' + compList.join('|') + '}');
    // 孤立 via/pad 检测（仅作诊断信息；是否断连由前后图签名严格比对裁决）
    for (const c of comps.values()) {
      if (c.length === 1 && (c[0].startsWith('via:') || c[0].startsWith('pad:'))) {
        disconnectedAnchors.push({ net, anchor: c[0] });
      }
    }
  }
  return { signatures, hash: hashList(signatures), disconnectedAnchors };
}

// 判定某条 route 的某顶点是否被电气锚点钉住（同网 via/pad/已有线端点/其它同网 route），
// 钉住的顶点在收光与推挤时严禁删除或平移，防止断开过孔、焊盘或 T 形分支。
function isPinnedVertex(pt, rt, selfIdx, routes, ctx) {
  const ly = Number(rt.layer);
  for (const v of (ctx && ctx.vias) || []) {
    if (v && v.net === rt.net && typeof v.x === 'number' && Math.hypot(pt[0] - v.x, pt[1] - v.y) <= 0.5) return true;
  }
  for (const p of (ctx && ctx.pads) || []) {
    if (!p || p.net !== rt.net || typeof p.x !== 'number') continue;
    if (!G.padLayers(p).includes(ly)) continue;
    const hw = num(p.width, num(p.w, 20)) / 2, hh = num(p.height, num(p.h, 20)) / 2;
    if (Math.abs(pt[0] - p.x) <= hw + 0.5 && Math.abs(pt[1] - p.y) <= hh + 0.5) return true;
  }
  for (const l of (ctx && ctx.lines) || []) {
    if (!l || l.net !== rt.net || Number(l.layer) !== ly) continue;
    if (Math.hypot(pt[0] - l.x1, pt[1] - l.y1) <= 0.5 || Math.hypot(pt[0] - l.x2, pt[1] - l.y2) <= 0.5) return true;
  }
  for (let i = 0; i < routes.length; i++) {
    if (i === selfIdx) continue;
    const o = routes[i];
    if (!o || o.net !== rt.net || Number(o.layer) !== ly) continue;
    for (const q of o.points || []) {
      if (Math.hypot(pt[0] - q[0], pt[1] - q[1]) <= 0.5) return true;
    }
  }
  return false;
}
function totalLength(routes) {
  return routes.reduce((s, rt) => s + G.polylineLength(rt.points), 0);
}
// 全部候选 route 的 clearance 违规段计数（对障碍 + 异网候选互查，只数一次）
function countClearanceViolations(routes, obstacles, clearance) {
  let count = 0;
  const obs = Object.assign({}, obstacles, { routes: [] });
  for (let ri = 0; ri < routes.length; ri++) {
    const rt = routes[ri];
    for (let i = 1; i < rt.points.length; i++) {
      const seg = { net: rt.net, layer: rt.layer, widthMil: rt.widthMil, a: rt.points[i - 1], b: rt.points[i] };
      count += G.segmentViolations(seg, obs, { clearanceMil: clearance }).length;
      for (let rj = ri + 1; rj < routes.length; rj++) {
        const other = routes[rj];
        if (other.net === rt.net || Number(other.layer) !== Number(rt.layer)) continue;
        for (let j = 1; j < other.points.length; j++) {
          const d = G.segSegDist(seg.a, seg.b, other.points[j - 1], other.points[j]);
          if (d < (num(rt.widthMil, 6) + num(other.widthMil, 6)) / 2 + clearance - 0.01) count++;
        }
      }
    }
  }
  return count;
}

// routes: 候选 route 数组（不改入参，返回新数组）
// opts: {clearanceMil, pushAndShove(默认 false), maxShoveMil(默认 25), maxPasses}
function glossRoutes(routesIn, ctx, opts) {
  const o = opts || {};
  const clearance = num(o.clearanceMil, 6);
  const push = o.pushAndShove === true;
  const maxShove = num(o.maxShoveMil, 25);
  const routes = (routesIn || []).map((rt) => Object.assign({}, rt, {
    points: rt.points.map((p) => [p[0], p[1]]),
  }));
  const obstacles = {
    pads: (ctx && ctx.pads) || [], lines: (ctx && ctx.lines) || [], vias: (ctx && ctx.vias) || [],
    keepouts: (ctx && ctx.keepouts) || [], boardBox: ctx && ctx.boardBox,
  };
  const terminalsBefore = terminalsOf(routes);
  const graphBefore = electricalConnectivityOf(routes, ctx);
  const lengthBefore = totalLength(routes);
  const verticesBefore = routes.reduce((s, rt) => s + rt.points.length, 0);
  const violationsBefore = countClearanceViolations(routes, obstacles, clearance);
  const shoves = [];
  let shortcuts = 0;
  let pinnedProtected = 0;

  const structuralOf = (pts) => {
    const c = { angle: 0, turn: 0, zeroLength: 0 };
    const dirs = [];
    for (let i = 1; i < pts.length; i++) {
      const d = G.dirIndex8(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      if (d === -1) c.zeroLength++; else if (d === -2) c.angle++;
      dirs.push(d);
    }
    for (let i = 1; i < dirs.length; i++) {
      if (dirs[i] >= 0 && dirs[i - 1] >= 0 && G.turnSteps(dirs[i - 1], dirs[i]) > 1) c.turn++;
    }
    return c;
  };
  const origStructural = routes.map((rt) => structuralOf(rt.points));
  // 折线合法：clearance 零违规，且角度/转角/零长不比原候选更差
  //（收光不负责修既有 90° 折，但绝不许新增结构违规）。
  const polylineLegal = (pts, rt, selfIdx) => {
    const obs = Object.assign({}, obstacles, { routes: routes.filter((_, i) => i !== selfIdx) });
    const v = G.polylineViolations(pts, { net: rt.net, layer: rt.layer, widthMil: rt.widthMil }, obs,
      { clearanceMil: clearance });
    if (v.some((x) => x.kind !== 'angle' && x.kind !== 'turn' && x.kind !== 'zeroLength')) return false;
    const st = structuralOf(pts), orig = origStructural[selfIdx];
    return st.angle <= orig.angle && st.turn <= orig.turn && st.zeroLength <= orig.zeroLength;
  };

  // 推挤：挡路段整段沿法向平移 d（两端点一起动，相邻段重连），
  // 平移后整条折线仍须 clearance 零违规且结构不更差；端点（整线两端）不动。
  const tryShove = (blocker, shortcutSeg, forNet) => {
    const rt = routes[blocker.routeIndex];
    const si = blocker.segmentIndex;
    if (si <= 0 || si >= rt.points.length - 2) return null; // 只推内段，不动整线端点段
    // 若被推段任一端点钉在同网过孔/焊盘/T 形分支上，禁止平移以免断连
    if (isPinnedVertex(rt.points[si], rt, blocker.routeIndex, routes, ctx) ||
        isPinnedVertex(rt.points[si + 1], rt, blocker.routeIndex, routes, ctx)) {
      pinnedProtected++;
      return null;
    }
    const a = rt.points[si], b = rt.points[si + 1];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 1e-9) return null;
    const required = (num(shortcutSeg.widthMil, 6) + num(rt.widthMil, 6)) / 2 + clearance;
    const current = G.segSegDist(shortcutSeg.a, shortcutSeg.b, a, b);
    const need = Math.max(1, Math.ceil(required - current + 0.5));
    const ux = (b[0] - a[0]) / len, uy = (b[1] - a[1]) / len;
    let nx = -uy, ny = ux;
    const midS = [(shortcutSeg.a[0] + shortcutSeg.b[0]) / 2, (shortcutSeg.a[1] + shortcutSeg.b[1]) / 2];
    const midB = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    if ((midB[0] - midS[0]) * nx + (midB[1] - midS[1]) * ny < 0) { nx = -nx; ny = -ny; }
    for (let d = need; d <= maxShove; d++) {
      const trial = rt.points.map((p, i) => (i === si || i === si + 1)
        ? [round3(p[0] + nx * d), round3(p[1] + ny * d)] : p);
      const dShort = G.segSegDist(shortcutSeg.a, shortcutSeg.b, trial[si], trial[si + 1]);
      if (dShort < required - 0.01) continue;
      if (polylineLegal(trial, rt, blocker.routeIndex)) {
        return { routeIndex: blocker.routeIndex, points: trial, shoveMil: d, net: rt.net, forNet };
      }
    }
    return null;
  };

  const maxPasses = Math.max(1, Math.floor(num(o.maxPasses, 20)));
  for (let pass = 0; pass < maxPasses; pass++) {
    let changed = false;
    for (let ri = 0; ri < routes.length; ri++) {
      const rt = routes[ri];
      let vi = 1;
      while (vi < rt.points.length - 1) {
        let accepted = false;
        // 消除可压缩小折线：试删连续 k 个内顶点（k=1..3），直连段须为
        // 45° 方向、更短、转角不新增违规、clearance 通过（或推挤后通过）。
        for (let k = 1; k <= 3 && vi + k < rt.points.length && !accepted; k++) {
          // 严禁删掉被同网过孔/焊盘/T 形支点钉住的中间顶点
          let hitsPinned = false;
          for (let pi = vi; pi < vi + k; pi++) {
            if (isPinnedVertex(rt.points[pi], rt, ri, routes, ctx)) { hitsPinned = true; break; }
          }
          if (hitsPinned) { pinnedProtected++; continue; }
          const prev = rt.points[vi - 1], next = rt.points[vi + k];
          const shortcutLen = Math.hypot(next[0] - prev[0], next[1] - prev[1]);
          let origLen = 0;
          for (let i = vi; i <= vi + k; i++) {
            origLen += Math.hypot(rt.points[i][0] - rt.points[i - 1][0], rt.points[i][1] - rt.points[i - 1][1]);
          }
          const dir = G.dirIndex8(next[0] - prev[0], next[1] - prev[1]);
          if (dir < 0 || shortcutLen >= origLen - 1e-9) continue;
          const trial = rt.points.slice(0, vi).concat(rt.points.slice(vi + k));
          if (polylineLegal(trial, rt, ri)) {
            rt.points = trial; accepted = true; break;
          }
          if (!push) continue;
          // 只在挡路者全部是异网候选段时尝试推挤；障碍/禁布/焊盘挡路不推
          const seg = { net: rt.net, layer: rt.layer, widthMil: rt.widthMil, a: prev, b: next };
          const obs = Object.assign({}, obstacles, { routes });
          const violations = G.segmentViolations(seg, obs,
            { clearanceMil: clearance, ignoreRouteIndexes: new Set([ri]) });
          const routeBlockers = violations.filter((x) => x.kind === 'route');
          if (!violations.length || routeBlockers.length !== violations.length) continue;
          const seen = new Set();
          for (const blocker of routeBlockers) {
            const key = blocker.routeIndex + ':' + blocker.segmentIndex;
            if (seen.has(key)) continue;
            seen.add(key);
            const shove = tryShove(blocker, seg, rt.net);
            if (!shove) continue;
            const saved = routes[shove.routeIndex].points;
            routes[shove.routeIndex].points = shove.points;
            if (polylineLegal(trial, rt, ri)) {
              rt.points = trial;
              shoves.push({ net: shove.net, forNet: rt.net, shoveMil: shove.shoveMil, segmentIndex: blocker.segmentIndex });
              accepted = true;
              break;
            }
            routes[shove.routeIndex].points = saved;
          }
        }
        if (accepted) { shortcuts++; changed = true; /* vi 不前进：新邻接继续试 */ }
        else vi++;
      }
      rt.points = G.simplifyCollinear(rt.points);
    }
    if (!changed) break;
  }

  const terminalsAfter = terminalsOf(routes);
  const graphAfter = electricalConnectivityOf(routes, ctx);
  const terminalsUnchanged = terminalsBefore.join(';') === terminalsAfter.join(';');
  const graphUnchanged = graphBefore.signatures.join(';') === graphAfter.signatures.join(';');
  const violationsAfter = countClearanceViolations(routes, obstacles, clearance);
  const report = {
    pushAndShove: push, maxShoveMil: maxShove,
    shortcuts, shoves,
    pinnedVerticesProtected: pinnedProtected,
    verticesBefore, verticesAfter: routes.reduce((s, rt) => s + rt.points.length, 0),
    lengthBeforeMil: round3(lengthBefore), lengthAfterMil: round3(totalLength(routes)),
    clearanceViolationsBefore: violationsBefore,
    clearanceViolationsAfter: violationsAfter,
    clearanceRegressed: violationsAfter > violationsBefore,
    connectivity: {
      terminalsBefore, terminalsAfter,
      hashBefore: hashList(terminalsBefore), hashAfter: hashList(terminalsAfter),
      terminalsUnchanged,
      graphHashBefore: graphBefore.hash, graphHashAfter: graphAfter.hash,
      graphUnchanged,
      disconnectedAnchorsAfter: graphAfter.disconnectedAnchors,
      unchanged: terminalsUnchanged && graphUnchanged,
      routeCountBefore: routesIn ? routesIn.length : 0, routeCountAfter: routes.length,
      note: '端点多重集与电气连通图（含同网焊盘/过孔/T 形支点/跨层过孔）双重核验；被钉住的中间顶点禁止删除或推挤',
    },
    evidence: 'UNMEASURED',
    note: '收光只改候选几何；实机/官方 DRC UNMEASURED，须 pcb_route dryRun + 人工确认',
  };
  return { routes, report };
}

module.exports = { riverRoute, glossRoutes, terminalsOf, electricalConnectivityOf };
