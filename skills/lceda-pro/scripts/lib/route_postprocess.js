// lceda-pro skill / route_postprocess.js (v5.9 阶段 2)
// 求解器后处理与输出门禁：
//   1) 同网合并/去重/收光（duplicateOverlap 消除、T/Y 交点切分、135° 回折/锐角汇接改顺、weakJunction 改实接）
//   2) 严格 45° 角度校验与拦截（杜绝 132.61° 等非 0/45/90/135° 漏网段；检出即修，修不掉标 failed）
//   3) 端点微短桩（<1mil，如 0.28/0.3mil）吸附/消除，吸附后复查连通性与间距不变
// 零依赖纯函数，不调用任何 eda.* API 或官方自动布线。
'use strict';

const RG = require('./route_geom.js');
const { num, round2, round3, distPtSeg, segSegDist, polylineLength, padLayers, segmentViolations } = RG;

const ANGLE_TOL_DEG = 0.25;
const MICRO_STUB_DEFAULT_MIL = 1.0;
const COLLINEAR_TOL_MIL = 0.05;
const VERTEX_EPS = 1e-4;
const WEAK_NEAR_GAP_MIL = 0.4; // ~0.01mm，对齐 pcb_junction_audit nearGapMm=0.01
const WEAK_LOCAL_RADIUS_MIL = 25.6; // ~0.65mm，对齐 pcb_junction_audit localRadiusMm=0.65

function ptDist(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

function ptKey(x, y) {
  return Math.round(x * 1000) + ',' + Math.round(y * 1000);
}

// 严格 45° 方向判定：返回 0..7，零长返回 -1，非 0/45/90/135° 返回 -2
function dirIndexStrict(dx, dy, tolDeg) {
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return -1;
  const tol = tolDeg == null ? ANGLE_TOL_DEG : tolDeg;
  const a = Math.atan2(dy, dx) * 180 / Math.PI;
  const k = Math.round(a / 45);
  if (Math.abs(a - k * 45) > tol) return -2;
  return ((k % 8) + 8) % 8;
}

function turnSteps(a, b) {
  const d = Math.abs(a - b) % 8;
  return d > 4 ? 8 - d : d;
}

function unitVecOfDir(d) {
  const c = Math.SQRT1_2;
  const table = [[1, 0], [c, c], [0, 1], [-c, c], [-1, 0], [-c, -c], [0, -1], [c, -c]];
  return table[((d % 8) + 8) % 8];
}

// 精确 45° 坐标对齐连接器：保证每段严格满足 |dx|=0 或 |dy|=0 或 |dx|===|dy|（避免 round3 引入 132.61°）
function exact45Connectors(a, b) {
  const ax = round3(a[0]), ay = round3(a[1]);
  const bx = round3(b[0]), by = round3(b[1]);
  const dx = round3(bx - ax), dy = round3(by - ay);
  const absX = Math.abs(dx), absY = Math.abs(dy);
  if (absX < 1e-6 && absY < 1e-6) return [];
  if (absX < 1e-6 || absY < 1e-6 || Math.abs(absX - absY) < 1e-6) {
    return [[[ax, ay], [bx, by]]];
  }
  const sx = dx > 0 ? 1 : -1;
  const sy = dy > 0 ? 1 : -1;
  const out = [];
  if (absX > absY) {
    // 变体 1：斜先行 -> 水平
    out.push([[ax, ay], [round3(ax + sx * absY), by], [bx, by]]);
    // 变体 2：水平 -> 斜
    out.push([[ax, ay], [round3(bx - sx * absY), ay], [bx, by]]);
  } else {
    // 变体 1：斜先行 -> 垂直
    out.push([[ax, ay], [bx, round3(ay + sy * absX)], [bx, by]]);
    // 变体 2：垂直 -> 斜
    out.push([[ax, ay], [ax, round3(by - sy * absX)], [bx, by]]);
  }
  return out;
}

// 两直线交点：p1 + t*u1 与 p2 + s*u2
function lineIntersect(p1, u1, p2, u2) {
  const det = u1[0] * u2[1] - u1[1] * u2[0];
  if (Math.abs(det) < 1e-9) return null;
  const dx = p2[0] - p1[0], dy = p2[1] - p1[1];
  const t = (dx * u2[1] - dy * u2[0]) / det;
  return [round3(p1[0] + t * u1[0]), round3(p1[1] + t * u1[1])];
}

// 简化共线点（严格校验角度，不把近共线非 45° 合并成非法角）
function simplifyCollinearStrict(points) {
  const dedup = [];
  for (const p of points || []) {
    const q = dedup[dedup.length - 1];
    if (!q || ptDist(p, q) > 1e-6) dedup.push([round3(p[0]), round3(p[1])]);
  }
  if (dedup.length <= 2) return dedup;
  const out = [dedup[0]];
  for (let i = 1; i < dedup.length - 1; i++) {
    const a = out[out.length - 1], b = dedup[i], c = dedup[i + 1];
    const d1 = dirIndexStrict(b[0] - a[0], b[1] - a[1]);
    const d2 = dirIndexStrict(c[0] - b[0], c[1] - b[1]);
    const dAll = dirIndexStrict(c[0] - a[0], c[1] - a[1]);
    if (d1 >= 0 && d1 === d2 && dAll === d1) continue;
    out.push(b);
  }
  out.push(dedup[dedup.length - 1]);
  return out;
}

// 检查一条折线对异网障碍是否干净（仅用于本网修复候选验证）
function candidateSegmentsClear(points, net, layer, widthMil, obstacles, opts) {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    if (ptDist(a, b) < 1e-6) return false;
    if (dirIndexStrict(b[0] - a[0], b[1] - a[1]) < 0) return false;
    const vs = segmentViolations({ net, layer, widthMil, a, b }, obstacles, opts);
    if (vs.length > 0) return false;
  }
  return true;
}

function pointInsidePad(pt, pad, layer, margin) {
  if (!pad || typeof pad.x !== 'number' || typeof pad.y !== 'number') return false;
  if (layer != null && !padLayers(pad).includes(Number(layer))) return false;
  const m = margin || 0;
  const hw = Math.max(0.5, num(pad.width, num(pad.w, 20)) / 2 - m);
  const hh = Math.max(0.5, num(pad.height, num(pad.h, 20)) / 2 - m);
  return Math.abs(pt[0] - pad.x) <= hw + 0.01 && Math.abs(pt[1] - pad.y) <= hh + 0.01;
}

function pointOnVia(pt, via, margin) {
  if (!via || typeof via.x !== 'number' || typeof via.y !== 'number') return false;
  const r = Math.max(0.5, num(via.diameterMil, num(via.diameter, 20)) / 2 - (margin || 0));
  return Math.hypot(pt[0] - via.x, pt[1] - via.y) <= r + 0.01;
}

// 计算单网电气连通性快照（覆及全部路由端点、过孔、同网焊盘）
function netConnectivitySnapshot(net, netRoutes, netVias, netPads, layers) {
  const parent = new Map();
  const find = (k) => {
    while (parent.get(k) !== k) { parent.set(k, parent.get(parent.get(k))); k = parent.get(k); }
    return k;
  };
  const add = (k) => { if (!parent.has(k)) parent.set(k, k); };
  const union = (a, b) => { add(a); add(b); parent.set(find(a), find(b)); };

  const segsByLayer = new Map();
  for (const r of netRoutes || []) {
    const lyr = Number(r.layer);
    if (!segsByLayer.has(lyr)) segsByLayer.set(lyr, []);
    const pts = r.points || [];
    for (let i = 0; i < pts.length; i++) {
      const k = ptKey(pts[i][0], pts[i][1]) + '@' + lyr;
      add(k);
      if (i > 0) {
        const prev = ptKey(pts[i - 1][0], pts[i - 1][1]) + '@' + lyr;
        union(prev, k);
        segsByLayer.get(lyr).push({ a: pts[i - 1], b: pts[i], ka: prev, kb: k });
      }
    }
  }
  // T 形交点也连通（点落在同层另一线段上，容差 0.05mil）
  for (const [lyr, segs] of segsByLayer.entries()) {
    for (let i = 0; i < segs.length; i++) {
      for (let j = i + 1; j < segs.length; j++) {
        if (segSegDist(segs[i].a, segs[i].b, segs[j].a, segs[j].b) <= COLLINEAR_TOL_MIL) {
          union(segs[i].ka, segs[j].ka);
        }
      }
    }
  }
  const allLyrs = Array.isArray(layers) && layers.length ? layers.map(Number) : [1, 2];
  for (const v of netVias || []) {
    const baseK = ptKey(v.x, v.y) + '@' + allLyrs[0];
    add(baseK);
    for (let i = 1; i < allLyrs.length; i++) {
      const lk = ptKey(v.x, v.y) + '@' + allLyrs[i];
      union(baseK, lk);
    }
    for (const [lyr, segs] of segsByLayer.entries()) {
      const lk = ptKey(v.x, v.y) + '@' + lyr;
      for (const s of segs) {
        if (distPtSeg(v.x, v.y, s.a[0], s.a[1], s.b[0], s.b[1]) <= num(v.diameterMil, num(v.diameter, 20)) / 2 + 0.05) {
          union(lk, s.ka);
        }
      }
    }
  }
  const padCovered = [];
  const padRoots = new Set();
  for (let pi = 0; pi < (netPads || []).length; pi++) {
    const p = netPads[pi];
    const pLyrs = padLayers(p);
    let hitRoot = null;
    for (const r of netRoutes || []) {
      if (!pLyrs.includes(Number(r.layer))) continue;
      for (const pt of r.points || []) {
        if (pointInsidePad(pt, p, r.layer, 0)) {
          hitRoot = find(ptKey(pt[0], pt[1]) + '@' + Number(r.layer));
          break;
        }
      }
      if (hitRoot) break;
    }
    if (!hitRoot) {
      for (const v of netVias || []) {
        if (pointInsidePad([v.x, v.y], p, null, 0)) {
          hitRoot = find(ptKey(v.x, v.y) + '@' + allLyrs[0]);
          break;
        }
      }
    }
    padCovered.push(!!hitRoot);
    if (hitRoot) padRoots.add(hitRoot);
  }
  const roots = new Set();
  for (const k of parent.keys()) roots.add(find(k));
  return {
    componentCount: roots.size,
    coveredPadCount: padCovered.filter(Boolean).length,
    totalPads: (netPads || []).length,
    padCovered,
    allPadsInOneComponent: padRoots.size <= 1 && padCovered.every(Boolean),
  };
}

// ---------- 1) 严格 45° 修复 ----------
function repairIllegalAngles(net, netRoutes, obstacles, opts) {
  let repaired = 0;
  for (const r of netRoutes) {
    const pts = r.points || [];
    if (pts.length < 2) continue;
    let changed = false;
    const out = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
      const a = out[out.length - 1], b = pts[i];
      if (ptDist(a, b) < 1e-6) { changed = true; continue; }
      const d = dirIndexStrict(b[0] - a[0], b[1] - a[1]);
      if (d >= 0) { out.push(b); continue; }
      // 非法角度段（例如 132.61°）：尝试精确 45° 折线替代
      const cands = exact45Connectors(a, b);
      let picked = null;
      const prevDir = out.length >= 2 ? dirIndexStrict(a[0] - out[out.length - 2][0], a[1] - out[out.length - 2][1]) : -1;
      const nextDir = i + 1 < pts.length ? dirIndexStrict(pts[i + 1][0] - b[0], pts[i + 1][1] - b[1]) : -1;
      for (const cand of cands) {
        if (!candidateSegmentsClear(cand, net, r.layer, r.widthMil, obstacles, opts)) continue;
        // 校验转角合法性（优先无 >45° 转角）
        let turnOk = true;
        const cDirs = [];
        for (let k = 1; k < cand.length; k++) cDirs.push(dirIndexStrict(cand[k][0] - cand[k - 1][0], cand[k][1] - cand[k - 1][1]));
        if (prevDir >= 0 && turnSteps(prevDir, cDirs[0]) > 1) turnOk = false;
        for (let k = 1; k < cDirs.length; k++) if (turnSteps(cDirs[k - 1], cDirs[k]) > 1) turnOk = false;
        if (nextDir >= 0 && turnSteps(cDirs[cDirs.length - 1], nextDir) > 1) turnOk = false;
        if (turnOk) { picked = cand; break; }
        if (!picked) picked = cand;
      }
      if (picked) {
        for (let k = 1; k < picked.length; k++) out.push(picked[k]);
        repaired++;
        changed = true;
      } else {
        out.push(b); // 保留给最终门禁报错拦截
      }
    }
    if (changed) r.points = simplifyCollinearStrict(out);
  }
  return repaired;
}

// ---------- 2) 微短桩（<1mil）吸附/消除 ----------
function snapMicroStubs(net, netRoutes, netVias, netPads, obstacles, opts) {
  const threshold = Math.max(0.1, num(opts && opts.microStubThresholdMil, MICRO_STUB_DEFAULT_MIL));
  let snapped = 0;

  // 统计哪些点被其它同层同网折线或过孔共享（共享点不能随意删除）
  function isPinnedEndpoint(pt, layer, selfRouteIdx) {
    for (const v of netVias || []) {
      if (Math.hypot(pt[0] - v.x, pt[1] - v.y) <= 0.05) return true;
    }
    for (let ri = 0; ri < netRoutes.length; ri++) {
      if (ri === selfRouteIdx || Number(netRoutes[ri].layer) !== Number(layer)) continue;
      for (const q of netRoutes[ri].points || []) {
        if (ptDist(pt, q) <= 0.05) return true;
      }
    }
    return false;
  }

  function validPolyline(pts, layer, widthMil) {
    if (pts.length < 2) return false;
    const dirs = [];
    for (let i = 1; i < pts.length; i++) {
      const len = ptDist(pts[i - 1], pts[i]);
      if (len < threshold - 1e-6) return false;
      const d = dirIndexStrict(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      if (d < 0) return false;
      dirs.push(d);
    }
    for (let i = 1; i < dirs.length; i++) {
      if (turnSteps(dirs[i - 1], dirs[i]) > 1) return false;
    }
    return candidateSegmentsClear(pts, net, layer, widthMil, obstacles, opts);
  }

  function tryFixStubAtEnd(pts, atStart, routeIdx, layer, widthMil) {
    const arr = atStart ? pts.slice().reverse() : pts.slice();
    const n = arr.length;
    if (n < 3) return null;
    const E = arr[n - 1], P1 = arr[n - 2], P2 = arr[n - 3];
    const stubLen = ptDist(P1, E);
    if (stubLen >= threshold - 1e-6) return null;

    // 策略 1：平移倒数第二段（P2->P1），使其穿过精确终点 E，交于倒数第三段（P3->P2）
    if (n >= 4) {
      const P3 = arr[n - 4];
      const dPrev = dirIndexStrict(P1[0] - P2[0], P1[1] - P2[1]);
      const dBefore = dirIndexStrict(P2[0] - P3[0], P2[1] - P3[1]);
      if (dPrev >= 0 && dBefore >= 0 && dPrev !== dBefore && ((dPrev + 4) & 7) !== dBefore) {
        const inter = lineIntersect(E, unitVecOfDir(dPrev), P3, unitVecOfDir(dBefore));
        if (inter && ptDist(inter, P2) <= threshold * 2.5) {
          const cand = arr.slice(0, n - 3).concat([inter, E]);
          const simp = simplifyCollinearStrict(cand);
          if (validPolyline(simp, layer, widthMil)) {
            return atStart ? simp.reverse() : simp;
          }
        }
      }
    }

    // 策略 2：终点 E 落在同网焊盘/过孔内，且前一点 P1 也稳妥落在同一焊盘/过孔铜区内（且非必须精确对齐的共享点），直接吸附删除短桩
    const pinned = isPinnedEndpoint(E, layer, routeIdx);
    if (!pinned) {
      const padHit = (netPads || []).find((p) => pointInsidePad(E, p, layer, 0) && pointInsidePad(P1, p, layer, 0.25));
      if (padHit) {
        const cand = simplifyCollinearStrict(arr.slice(0, n - 1));
        if (validPolyline(cand, layer, widthMil)) {
          return atStart ? cand.reverse() : cand;
        }
      }
    }

    // 策略 3：仅两段（P2 -> P1 -> E），用 ≥1.5mil 幅度的 45° S-jog 保持精确终点 E 且无短桩
    const d1 = dirIndexStrict(P1[0] - P2[0], P1[1] - P2[1]);
    if (d1 >= 0 && ptDist(P2, P1) >= 6) {
      const u = unitVecOfDir(d1);
      const perp = [-u[1], u[0]];
      const dx = E[0] - P2[0], dy = E[1] - P2[1];
      const along = dx * u[0] + dy * u[1];
      const across = dx * perp[0] + dy * perp[1];
      if (Math.abs(across) > 1e-6 && along > 6) {
        const sign = across >= 0 ? 1 : -1;
        for (const h of [1.5, 2.0, 2.5, 3.0]) {
          const dUp = h;
          const dDown = h - Math.abs(across);
          if (dDown < 1.0) continue;
          const leg1 = dUp; // 45° 斜段在 u 方向投影 = dUp，长 = dUp * sqrt(2) >= 2.12mil
          const leg2 = dDown;
          const midLen = along - leg1 - leg2;
          if (midLen < 1.0) continue;
          const q1 = [round3(P2[0] + u[0] * leg1 + perp[0] * sign * dUp), round3(P2[1] + u[1] * leg1 + perp[1] * sign * dUp)];
          const q2 = [round3(P2[0] + u[0] * (leg1 + midLen) + perp[0] * sign * dUp), round3(P2[1] + u[1] * (leg1 + midLen) + perp[1] * sign * dUp)];
          // 仅在 d1 为轴向（0/2/4/6）时，u+perp 是标准 45°；若 d1 为斜向，直接跳过
          if ((d1 & 1) === 0) {
            const cand = simplifyCollinearStrict(arr.slice(0, n - 2).concat([q1, q2, E]));
            if (validPolyline(cand, layer, widthMil)) {
              return atStart ? cand.reverse() : cand;
            }
          }
        }
      }
    }

    // 策略 4：最后兜底——如果 P1 与 E 同在一个焊盘内（宽松边界，无额外内缩），删除短桩并保留焊盘连通
    if (!pinned) {
      const padHitLoose = (netPads || []).find((p) => pointInsidePad(E, p, layer, 0) && pointInsidePad(P1, p, layer, 0));
      if (padHitLoose) {
        const cand = simplifyCollinearStrict(arr.slice(0, n - 1));
        if (validPolyline(cand, layer, widthMil)) {
          return atStart ? cand.reverse() : cand;
        }
      }
    }

    return null;
  }

  // v5.9.2：多焊盘分数坐标 T 接切分后可能残留两端全落在同一焊盘/过孔内的 2 点微短桩（<1mil），
  // 若它不承担任何跨分支桥梁作用（或另一条同层折线已落在同一焊盘/过孔铜区内），直接安全剔除。
  const dropIndices = new Set();
  for (let ri = 0; ri < netRoutes.length; ri++) {
    const r = netRoutes[ri];
    if (!r || !r.points || r.points.length !== 2) continue;
    const p0 = r.points[0], p1 = r.points[1];
    if (ptDist(p0, p1) >= threshold - 1e-6) continue;
    const samePad = (netPads || []).some((p) => pointInsidePad(p0, p, r.layer, 0) && pointInsidePad(p1, p, r.layer, 0));
    const sameVia = (netVias || []).some((v) => pointOnVia(p0, v, 0) && pointOnVia(p1, v, 0));
    if (samePad || sameVia) {
      const otherHitsSameAnchor = netRoutes.some((other, oi) => {
        if (oi === ri || dropIndices.has(oi) || Number(other.layer) !== Number(r.layer)) return false;
        return (other.points || []).some((q) => ptDist(q, p0) <= 0.05 || ptDist(q, p1) <= 0.05);
      });
      if (otherHitsSameAnchor) {
        dropIndices.add(ri);
        snapped++;
      }
    }
  }
  if (dropIndices.size) {
    for (let ri = netRoutes.length - 1; ri >= 0; ri--) {
      if (dropIndices.has(ri)) netRoutes.splice(ri, 1);
    }
  }

  for (let ri = 0; ri < netRoutes.length; ri++) {
    const r = netRoutes[ri];
    let guard = 0;
    while (guard++ < 6 && r.points && r.points.length >= 3) {
      let fixed = false;
      if (ptDist(r.points[0], r.points[1]) < threshold - 1e-6) {
        const next = tryFixStubAtEnd(r.points, true, ri, r.layer, r.widthMil);
        if (next) { r.points = next; snapped++; fixed = true; }
      }
      if (!fixed && ptDist(r.points[r.points.length - 2], r.points[r.points.length - 1]) < threshold - 1e-6) {
        const next = tryFixStubAtEnd(r.points, false, ri, r.layer, r.widthMil);
        if (next) { r.points = next; snapped++; fixed = true; }
      }
      // 中间微短段（例如两点之间出现 <1mil 阶梯或极短 45° 倒角）
      if (!fixed && r.points.length >= 4) {
        for (let i = 1; i < r.points.length - 2; i++) {
          if (ptDist(r.points[i], r.points[i + 1]) >= threshold - 1e-6) continue;
          const dBefore = dirIndexStrict(r.points[i][0] - r.points[i - 1][0], r.points[i][1] - r.points[i - 1][1]);
          const dStub = dirIndexStrict(r.points[i + 1][0] - r.points[i][0], r.points[i + 1][1] - r.points[i][1]);
          const dAfter = dirIndexStrict(r.points[i + 2][0] - r.points[i + 1][0], r.points[i + 2][1] - r.points[i + 1][1]);
          // 策略 M1：两相邻段交点直接消去短段（适用于消去后转角仍 ≤45°）
          if (dBefore >= 0 && dAfter >= 0 && dBefore !== dAfter && ((dBefore + 4) & 7) !== dAfter) {
            const inter = lineIntersect(r.points[i - 1], unitVecOfDir(dBefore), r.points[i + 2], unitVecOfDir(dAfter));
            if (inter && ptDist(inter, r.points[i]) <= threshold * 2.5) {
              const cand = simplifyCollinearStrict(r.points.slice(0, i).concat([inter], r.points.slice(i + 2)));
              if (validPolyline(cand, r.layer, r.widthMil)) {
                r.points = cand; snapped++; fixed = true; break;
              }
            }
          }
          // 策略 M2：微小倒角段（如 NE -> 0.02mil N -> NW）沿前后段等量退让拓宽至 ≥1.5mil，保 45° 转角且端点不变
          if (dBefore >= 0 && dStub >= 0 && dAfter >= 0 &&
              turnSteps(dBefore, dStub) === 1 && turnSteps(dStub, dAfter) === 1 && turnSteps(dBefore, dAfter) === 2) {
            const lenBefore = ptDist(r.points[i - 1], r.points[i]);
            const lenAfter = ptDist(r.points[i + 1], r.points[i + 2]);
            const uB = unitVecOfDir(dBefore), uA = unitVecOfDir(dAfter);
            const scaleB = (dBefore & 1) ? Math.SQRT2 : 1;
            const scaleA = (dAfter & 1) ? Math.SQRT2 : 1;
            for (const step of [1.0, 1.5, 2.0, 0.75]) {
              const dB = step * scaleB, dA = step * scaleA;
              if (lenBefore - dB < threshold || lenAfter - dA < threshold) continue;
              const pNew1 = [round3(r.points[i][0] - uB[0] * dB), round3(r.points[i][1] - uB[1] * dB)];
              const pNew2 = [round3(r.points[i + 1][0] + uA[0] * dA), round3(r.points[i + 1][1] + uA[1] * dA)];
              const cand = simplifyCollinearStrict(r.points.slice(0, i).concat([pNew1, pNew2], r.points.slice(i + 2)));
              if (validPolyline(cand, r.layer, r.widthMil)) {
                r.points = cand; snapped++; fixed = true; break;
              }
            }
            if (fixed) break;
          }
          // 策略 M3（v5.9.1）：平行微错位台阶（dBefore === dAfter 且中间夹 <1mil 45° 短段，常见于 0.5mm=19.685mil 密脚与 5mil 网格对齐）
          if (dBefore >= 0 && dStub >= 0 && dBefore === dAfter && turnSteps(dBefore, dStub) === 1) {
            const u = unitVecOfDir(dBefore);
            const perp = [-u[1], u[0]];
            // M3a：前段或后段外侧还有非平行转折段时，平移单侧平行段直接拉直消除微错位（同步减少 2 个拐弯）
            if (!fixed && i >= 2) {
              const dPrev2 = dirIndexStrict(r.points[i - 1][0] - r.points[i - 2][0], r.points[i - 1][1] - r.points[i - 2][1]);
              if (dPrev2 >= 0 && dPrev2 !== dBefore && ((dPrev2 + 4) & 7) !== dBefore && !isPinnedEndpoint(r.points[i - 1], r.layer, ri)) {
                const inter = lineIntersect(r.points[i + 1], u, r.points[i - 2], unitVecOfDir(dPrev2));
                if (inter && ptDist(inter, r.points[i - 1]) <= threshold * 2.5) {
                  const cand = simplifyCollinearStrict(r.points.slice(0, i - 1).concat([inter], r.points.slice(i + 2)));
                  if (validPolyline(cand, r.layer, r.widthMil)) {
                    r.points = cand; snapped++; fixed = true; break;
                  }
                }
              }
            }
            if (!fixed && i + 3 < r.points.length) {
              const dNext2 = dirIndexStrict(r.points[i + 3][0] - r.points[i + 2][0], r.points[i + 3][1] - r.points[i + 2][1]);
              if (dNext2 >= 0 && dNext2 !== dAfter && ((dNext2 + 4) & 7) !== dAfter && !isPinnedEndpoint(r.points[i + 2], r.layer, ri)) {
                const inter = lineIntersect(r.points[i], u, r.points[i + 3], unitVecOfDir(dNext2));
                if (inter && ptDist(inter, r.points[i + 2]) <= threshold * 2.5) {
                  const cand = simplifyCollinearStrict(r.points.slice(0, i).concat([inter], r.points.slice(i + 3)));
                  if (validPolyline(cand, r.layer, r.widthMil)) {
                    r.points = cand; snapped++; fixed = true; break;
                  }
                }
              }
            }
            // M3b：微错位紧邻未锁定的焊盘终点/起点时，若直线投影落点仍稳妥位于同一焊盘安全内区，直接直线入盘（更工整）
            const safePadMargin = Math.max(0.5, num(r.widthMil, 6) * 0.5);
            if (!fixed && i + 2 === r.points.length - 1) {
              const endPt = r.points[i + 2];
              if (!isPinnedEndpoint(endPt, r.layer, ri)) {
                const projT = (endPt[0] - r.points[i - 1][0]) * u[0] + (endPt[1] - r.points[i - 1][1]) * u[1];
                const projPt = [round3(r.points[i - 1][0] + u[0] * projT), round3(r.points[i - 1][1] + u[1] * projT)];
                const padHit = (netPads || []).find((p) => pointInsidePad(endPt, p, r.layer, 0) && pointInsidePad(projPt, p, r.layer, safePadMargin));
                if (padHit && ptDist(r.points[i - 1], projPt) >= threshold) {
                  const cand = simplifyCollinearStrict(r.points.slice(0, i).concat([projPt]));
                  if (validPolyline(cand, r.layer, r.widthMil)) {
                    r.points = cand; snapped++; fixed = true; break;
                  }
                }
              }
            }
            if (!fixed && i === 1) {
              const startPt = r.points[0];
              if (!isPinnedEndpoint(startPt, r.layer, ri)) {
                const projT = (startPt[0] - r.points[i + 2][0]) * u[0] + (startPt[1] - r.points[i + 2][1]) * u[1];
                const projPt = [round3(r.points[i + 2][0] + u[0] * projT), round3(r.points[i + 2][1] + u[1] * projT)];
                const padHit = (netPads || []).find((p) => pointInsidePad(startPt, p, r.layer, 0) && pointInsidePad(projPt, p, r.layer, safePadMargin));
                if (padHit && ptDist(projPt, r.points[i + 2]) >= threshold) {
                  const cand = simplifyCollinearStrict([projPt].concat(r.points.slice(i + 2)));
                  if (validPolyline(cand, r.layer, r.widthMil)) {
                    r.points = cand; snapped++; fixed = true; break;
                  }
                }
              }
            }
            // M3c：两端点均需精确保留（过孔/窄焊盘/支点）时，将微 45° 台阶拓宽为 ≥1.5mil 规范 45° S-jog
            if (!fixed && (dBefore & 1) === 0) {
              const P0 = r.points[i - 1], P3 = r.points[i + 2];
              const dx = P3[0] - P0[0], dy = P3[1] - P0[1];
              const along = dx * u[0] + dy * u[1];
              const across = dx * perp[0] + dy * perp[1];
              const absAcross = Math.abs(across);
              if (absAcross > 1e-6 && along >= 4 * threshold + 2) {
                const sign = across >= 0 ? 1 : -1;
                for (const h of [1.5, 2.0, 2.5, 3.0]) {
                  const dUp = h;
                  const dDown = h - absAcross;
                  if (dDown * Math.SQRT2 < threshold + 0.05) continue;
                  const midLen = Math.max(threshold + 0.5, 2.0);
                  const remain = along - dUp - midLen - dDown;
                  if (remain < 2 * threshold + 0.4) continue;
                  const preTarget = ptDist(P0, r.points[i]) - dUp - midLen * 0.5;
                  const preLen = round3(Math.max(threshold + 0.2, Math.min(preTarget, remain - threshold - 0.2)));
                  const postLen = round3(remain - preLen);
                  if (preLen < threshold || postLen < threshold) continue;
                  const q0 = [round3(P0[0] + u[0] * preLen), round3(P0[1] + u[1] * preLen)];
                  const q1 = [round3(q0[0] + u[0] * dUp + perp[0] * sign * dUp), round3(q0[1] + u[1] * dUp + perp[1] * sign * dUp)];
                  const q2 = [round3(q1[0] + u[0] * midLen), round3(q1[1] + u[1] * midLen)];
                  const q3 = [round3(q2[0] + u[0] * dDown - perp[0] * sign * dDown), round3(q2[1] + u[1] * dDown - perp[1] * sign * dDown)];
                  const cand = simplifyCollinearStrict(r.points.slice(0, i).concat([q0, q1, q2, q3], r.points.slice(i + 2)));
                  if (validPolyline(cand, r.layer, r.widthMil)) {
                    r.points = cand; snapped++; fixed = true; break;
                  }
                }
                if (fixed) break;
              }
            }
          }
        }
      }
      if (!fixed) break;
    }
  }
  return snapped;
}

// ---------- 3) 同网合并、去重（duplicateOverlap）、135° 汇接改顺、弱接头修复 ----------

// 将同层所有折线拆为原子段，合并同线重叠段（消除 duplicateOverlap），并在 T/X 交点切分
function mergeSameNetLayerSegments(layerRoutes, net, layer) {
  const rawSegs = [];
  for (const r of layerRoutes) {
    const pts = r.points || [];
    const w = num(r.widthMil, 6);
    for (let i = 1; i < pts.length; i++) {
      const a = [round3(pts[i - 1][0]), round3(pts[i - 1][1])];
      const b = [round3(pts[i][0]), round3(pts[i][1])];
      if (ptDist(a, b) < 1e-6) continue;
      rawSegs.push({ a, b, widthMil: w, neckDown: !!r.neckDown });
    }
  }
  if (!rawSegs.length) return { segs: [], mergedCount: 0 };

  // 3a) 共线区间合并：按（方向 0..3，法向截距）分组；保留不同线宽的 neckDown 不误并
  let mergedCount = 0;
  const groups = new Map();
  const non45 = [];
  for (const s of rawSegs) {
    const d = dirIndexStrict(s.b[0] - s.a[0], s.b[1] - s.a[1]);
    if (d < 0) { non45.push(s); continue; }
    const canonD = d % 4; // 0=E/W, 1=NE/SW, 2=N/S, 3=NW/SE
    const u = unitVecOfDir(canonD);
    const n = [-u[1], u[0]];
    const offset = s.a[0] * n[0] + s.a[1] * n[1];
    const t0 = s.a[0] * u[0] + s.a[1] * u[1];
    const t1 = s.b[0] * u[0] + s.b[1] * u[1];
    const key = canonD + ':' + Math.round(offset / COLLINEAR_TOL_MIL) + ':' + (s.neckDown ? 'N' + s.widthMil : 'M');
    if (!groups.has(key)) groups.set(key, { canonD, u, n, offset, items: [] });
    groups.get(key).items.push({ tMin: Math.min(t0, t1), tMax: Math.max(t0, t1), widthMil: s.widthMil, neckDown: s.neckDown, orig: s });
  }

  let segs = non45.slice();
  for (const g of groups.values()) {
    g.items.sort((x, y) => x.tMin - y.tMin || x.tMax - y.tMax);
    const merged = [];
    for (const it of g.items) {
      const prev = merged[merged.length - 1];
      if (prev && it.tMin <= prev.tMax + 1e-3 && Math.abs(it.widthMil - prev.widthMil) < 0.01) {
        if (it.tMin < prev.tMax - 1e-3) mergedCount++;
        prev.tMax = Math.max(prev.tMax, it.tMax);
      } else {
        merged.push({ tMin: it.tMin, tMax: it.tMax, widthMil: it.widthMil, neckDown: it.neckDown });
      }
    }
    for (const m of merged) {
      const a = [round3(g.u[0] * m.tMin + g.n[0] * g.offset), round3(g.u[1] * m.tMin + g.n[1] * g.offset)];
      const b = [round3(g.u[0] * m.tMax + g.n[0] * g.offset), round3(g.u[1] * m.tMax + g.n[1] * g.offset)];
      if (ptDist(a, b) > 1e-6) segs.push({ a, b, widthMil: m.widthMil, neckDown: m.neckDown });
    }
  }

  // 3b) 在所有 T 形 / 交叉交点处切分，使多端网分支共享精确顶点
  const splitPts = segs.map(() => []);
  for (let i = 0; i < segs.length; i++) {
    const s1 = segs[i];
    const d1x = s1.b[0] - s1.a[0], d1y = s1.b[1] - s1.a[1], l1sq = d1x * d1x + d1y * d1y;
    for (let j = i + 1; j < segs.length; j++) {
      const s2 = segs[j];
      // 端点落在另一段内部
      for (const ep of [s2.a, s2.b]) {
        if (ptDist(ep, s1.a) > VERTEX_EPS && ptDist(ep, s1.b) > VERTEX_EPS && distPtSeg(ep[0], ep[1], s1.a[0], s1.a[1], s1.b[0], s1.b[1]) <= COLLINEAR_TOL_MIL) {
          const t = ((ep[0] - s1.a[0]) * d1x + (ep[1] - s1.a[1]) * d1y) / l1sq;
          if (t > 1e-5 && t < 1 - 1e-5) splitPts[i].push([round3(s1.a[0] + t * d1x), round3(s1.a[1] + t * d1y)]);
        }
      }
      const d2x = s2.b[0] - s2.a[0], d2y = s2.b[1] - s2.a[1], l2sq = d2x * d2x + d2y * d2y;
      for (const ep of [s1.a, s1.b]) {
        if (ptDist(ep, s2.a) > VERTEX_EPS && ptDist(ep, s2.b) > VERTEX_EPS && distPtSeg(ep[0], ep[1], s2.a[0], s2.a[1], s2.b[0], s2.b[1]) <= COLLINEAR_TOL_MIL) {
          const t = ((ep[0] - s2.a[0]) * d2x + (ep[1] - s2.a[1]) * d2y) / l2sq;
          if (t > 1e-5 && t < 1 - 1e-5) splitPts[j].push([round3(s2.a[0] + t * d2x), round3(s2.a[1] + t * d2y)]);
        }
      }
      // 真正交叉
      const det = d1x * d2y - d1y * d2x;
      if (Math.abs(det) > 1e-9) {
        const wx = s2.a[0] - s1.a[0], wy = s2.a[1] - s1.a[1];
        const t = (wx * d2y - wy * d2x) / det;
        const u = (wx * d1y - wy * d1x) / det;
        if (t > 1e-5 && t < 1 - 1e-5 && u > 1e-5 && u < 1 - 1e-5) {
          const ix = [round3(s1.a[0] + t * d1x), round3(s1.a[1] + t * d1y)];
          splitPts[i].push(ix);
          splitPts[j].push(ix);
        }
      }
    }
  }
  const finalSegs = [];
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    if (!splitPts[i].length) { finalSegs.push(s); continue; }
    const dx = s.b[0] - s.a[0], dy = s.b[1] - s.a[1], l2 = dx * dx + dy * dy;
    const pts = [s.a].concat(splitPts[i]).concat([s.b]);
    pts.sort((p, q) => (((p[0] - s.a[0]) * dx + (p[1] - s.a[1]) * dy) / l2) - (((q[0] - s.a[0]) * dx + (q[1] - s.a[1]) * dy) / l2));
    for (let k = 1; k < pts.length; k++) {
      if (ptDist(pts[k - 1], pts[k]) > 1e-4) {
        finalSegs.push({ a: pts[k - 1], b: pts[k], widthMil: s.widthMil, neckDown: s.neckDown });
      }
    }
  }
  return { segs: finalSegs, mergedCount };
}

// 3c) 检测同层同网 135° 回折 / 锐角汇接（任意两相连段夹角 < 89.5°）并改顺为 90° T 接 + 45°
function findAcuteJunctions(segs) {
  const adj = new Map();
  const ptOf = new Map();
  const addEdge = (k, pt, segIdx, otherPt) => {
    if (!adj.has(k)) adj.set(k, []);
    ptOf.set(k, pt);
    adj.get(k).push({ segIdx, otherPt });
  };
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    addEdge(ptKey(s.a[0], s.a[1]), s.a, i, s.b);
    addEdge(ptKey(s.b[0], s.b[1]), s.b, i, s.a);
  }
  const acutes = [];
  for (const [k, list] of adj.entries()) {
    if (list.length < 2) continue;
    const v = ptOf.get(k);
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const u1x = list[i].otherPt[0] - v[0], u1y = list[i].otherPt[1] - v[1];
        const u2x = list[j].otherPt[0] - v[0], u2y = list[j].otherPt[1] - v[1];
        const l1 = Math.hypot(u1x, u1y), l2 = Math.hypot(u2x, u2y);
        if (l1 < 1e-6 || l2 < 1e-6) continue;
        const cos = (u1x * u2x + u1y * u2y) / (l1 * l2);
        const angleDeg = Math.acos(Math.max(-1, Math.min(1, cos))) * 180 / Math.PI;
        if (angleDeg < 89.5) {
          acutes.push({ vertexKey: k, vertex: v, segA: list[i].segIdx, segB: list[j].segIdx, otherA: list[i].otherPt, otherB: list[j].otherPt, angleDeg: round2(angleDeg) });
        }
      }
    }
  }
  return acutes;
}

function smoothAcuteJunctions(segs, net, layer, obstacles, opts) {
  let fixedCount = 0;
  for (let iter = 0; iter < 12; iter++) {
    const acutes = findAcuteJunctions(segs);
    if (!acutes.length) break;
    let changed = false;
    for (const ac of acutes) {
      const sA = segs[ac.segA], sB = segs[ac.segB];
      if (!sA || !sB) continue;
      const dA = dirIndexStrict(ac.otherA[0] - ac.vertex[0], ac.otherA[1] - ac.vertex[1]);
      const dB = dirIndexStrict(ac.otherB[0] - ac.vertex[0], ac.otherB[1] - ac.vertex[1]);
      if (dA < 0 || dB < 0) continue;
      // 优先把斜向段（奇数方向）改为从轴向段（偶数方向）90° T 接引出 + 45° 接回原端点
      let trunkIdx = ac.segA, branchIdx = ac.segB, trunkEnd = ac.otherA, branchEnd = ac.otherB, dTrunk = dA, dBranch = dB;
      if ((dA & 1) === 1 && (dB & 1) === 0) {
        trunkIdx = ac.segB; branchIdx = ac.segA; trunkEnd = ac.otherB; branchEnd = ac.otherA; dTrunk = dB; dBranch = dA;
      }
      if ((dTrunk & 1) === 0 && (dBranch & 1) === 1 && turnSteps(dTrunk, dBranch) === 1) {
        const uT = unitVecOfDir(dTrunk);
        const V = ac.vertex;
        const bx = branchEnd[0] - V[0], by = branchEnd[1] - V[1];
        const lProj = bx * uT[0] + by * uT[1]; // 正值
        const trunkLen = ptDist(V, trunkEnd);
        const uP = [(bx - lProj * uT[0]) / Math.max(1e-9, Math.abs(lProj)), (by - lProj * uT[1]) / Math.max(1e-9, Math.abs(lProj))];
        const wB = segs[branchIdx].widthMil;
        const cands = [];
        // 方案 1：若主干够长，直接沿主干前移 lProj 到 Q，再 90° 垂直连到 branchEnd（零折点、全 90°）
        if (trunkLen >= lProj - 1e-4 && lProj >= 1.0) {
          const Q = [round3(V[0] + lProj * uT[0]), round3(V[1] + lProj * uT[1])];
          cands.push({ Q, poly: [Q, branchEnd] });
        }
        // 方案 2：主干不够长或方案 1 碰障碍，在主干上前移 d 处 90° 垂直走 d 再 45° 接回 branchEnd
        const maxD = Math.min(trunkLen - 1.0, lProj - 1.0);
        for (const frac of [0.5, 0.35, 0.7, 0.25]) {
          const d = round3(Math.max(1.5, Math.min(maxD, lProj * frac)));
          if (d >= 1.2 && d <= maxD + 1e-6 && (lProj - d) * Math.SQRT2 >= 1.0) {
            const Q = [round3(V[0] + d * uT[0]), round3(V[1] + d * uT[1])];
            const R = [round3(Q[0] + d * uP[0]), round3(Q[1] + d * uP[1])];
            cands.push({ Q, poly: [Q, R, branchEnd] });
          }
        }
        for (const c of cands) {
          if (!candidateSegmentsClear(c.poly, net, layer, wB, obstacles, opts)) continue;
          // 替换 branch 段，并在 Q 处切分 trunk 段（若 Q 落在 trunk 内部）
          const trunkSeg = segs[trunkIdx];
          const newSegs = [];
          for (let i = 0; i < segs.length; i++) {
            if (i === branchIdx) continue;
            if (i === trunkIdx && ptDist(c.Q, V) > 1e-4 && ptDist(c.Q, trunkEnd) > 1e-4) {
              newSegs.push({ a: V, b: c.Q, widthMil: trunkSeg.widthMil, neckDown: trunkSeg.neckDown });
              newSegs.push({ a: c.Q, b: trunkEnd, widthMil: trunkSeg.widthMil, neckDown: trunkSeg.neckDown });
            } else {
              newSegs.push(segs[i]);
            }
          }
          for (let k = 1; k < c.poly.length; k++) {
            if (ptDist(c.poly[k - 1], c.poly[k]) > 1e-4) {
              newSegs.push({ a: c.poly[k - 1], b: c.poly[k], widthMil: wB, neckDown: false });
            }
          }
          segs = newSegs;
          fixedCount++;
          changed = true;
          break;
        }
        if (changed) break;
      }
    }
    if (!changed) break;
  }
  return { segs, fixedCount };
}

// 3d) 同层同网弱接头检测（与 pcb_junction_audit 同口径：中心未相交但铜隙 <= 0.4mil 且局部无强通路）
function detectWeakJunctions(segs, netVias, netPads, layer) {
  const findings = [];
  const tol = 0.12; // ~0.003mm * 40 -> 0.12mil 中心线实接容差
  // 预建局部强接邻接
  const strongAdj = segs.map(() => []);
  for (let i = 0; i < segs.length; i++) {
    for (let j = i + 1; j < segs.length; j++) {
      if (segSegDist(segs[i].a, segs[i].b, segs[j].a, segs[j].b) <= tol) {
        strongAdj[i].push(j);
        strongAdj[j].push(i);
      }
    }
  }
  function hasLocalPath(i, j, mid) {
    const seen = new Set([i]);
    const stack = [i];
    while (stack.length) {
      const cur = stack.pop();
      for (const nxt of strongAdj[cur]) {
        if (nxt === j) return true;
        if (seen.has(nxt)) continue;
        if (distPtSeg(mid[0], mid[1], segs[nxt].a[0], segs[nxt].a[1], segs[nxt].b[0], segs[nxt].b[1]) <= WEAK_LOCAL_RADIUS_MIL) {
          seen.add(nxt);
          stack.push(nxt);
        }
      }
    }
    return false;
  }
  function closestPts(s1, s2) {
    const proj = (p, a, b) => {
      const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
      const t = l2 > 1e-12 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
      return [round3(a[0] + t * dx), round3(a[1] + t * dy)];
    };
    const cands = [
      [s1.a, proj(s1.a, s2.a, s2.b)],
      [s1.b, proj(s1.b, s2.a, s2.b)],
      [proj(s2.a, s1.a, s1.b), s2.a],
      [proj(s2.b, s1.a, s1.b), s2.b],
    ];
    let best = cands[0], bd = ptDist(best[0], best[1]);
    for (let k = 1; k < cands.length; k++) {
      const d = ptDist(cands[k][0], cands[k][1]);
      if (d < bd) { best = cands[k]; bd = d; }
    }
    return best;
  }
  for (let i = 0; i < segs.length; i++) {
    for (let j = i + 1; j < segs.length; j++) {
      const d = segSegDist(segs[i].a, segs[i].b, segs[j].a, segs[j].b);
      if (d <= tol) continue;
      const gap = d - (segs[i].widthMil + segs[j].widthMil) / 2;
      if (gap > WEAK_NEAR_GAP_MIL) continue;
      const [pa, pb] = closestPts(segs[i], segs[j]);
      const mid = [(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2];
      if (hasLocalPath(i, j, mid)) continue;
      findings.push({ kind: 'line-line', layer, i, j, pa, pb, centerlineDistMil: round3(d), copperGapMil: round3(gap) });
    }
  }
  // 走线-过孔擦边弱接头（排除已通过局部强通路正常接到该过孔中心的邻近段）
  for (let i = 0; i < segs.length; i++) {
    for (const v of netVias || []) {
      const r = num(v.diameterMil, num(v.diameter, 20)) / 2;
      const halfW = segs[i].widthMil / 2;
      const d = distPtSeg(v.x, v.y, segs[i].a[0], segs[i].a[1], segs[i].b[0], segs[i].b[1]);
      const strongThr = Math.max(tol, r - Math.min(r, halfW) - 0.8);
      if (d <= strongThr) continue;
      const gap = d - r - halfW;
      if (gap > WEAK_NEAR_GAP_MIL) continue;
      // 检查是否已有局部强通路接到落在过孔中心的同层同网段
      let locallyJoinedToVia = false;
      for (let j = 0; j < segs.length; j++) {
        const dj = distPtSeg(v.x, v.y, segs[j].a[0], segs[j].a[1], segs[j].b[0], segs[j].b[1]);
        const strongThrJ = Math.max(tol, r - Math.min(r, segs[j].widthMil / 2) - 0.8);
        if (dj <= strongThrJ && (j === i || hasLocalPath(i, j, [v.x, v.y]))) {
          locallyJoinedToVia = true;
          break;
        }
      }
      if (locallyJoinedToVia) continue;
      findings.push({ kind: 'line-via', layer, i, pa: [v.x, v.y], pb: [v.x, v.y], via: v, centerlineDistMil: round3(d), copperGapMil: round3(gap) });
    }
  }
  return findings;
}

function repairWeakJunctions(segs, net, layer, netVias, netPads, obstacles, opts) {
  let fixedCount = 0;
  for (let iter = 0; iter < 8; iter++) {
    const weaks = detectWeakJunctions(segs, netVias, netPads, layer);
    if (!weaks.length) break;
    let changed = false;
    for (const wj of weaks) {
      if (wj.kind === 'line-line') {
        const width = Math.min(segs[wj.i].widthMil, segs[wj.j].widthMil);
        // 尝试用精确 45° 实接桥将 pa 接到 pb（若 pa/pb 距大于 1mil），或把端点平移对齐
        const cands = exact45Connectors(wj.pa, wj.pb);
        for (const cand of cands) {
          if (!candidateSegmentsClear(cand, net, layer, width, obstacles, opts)) continue;
          // 检验桥接后不产生新锐角
          let ok = true;
          for (let k = 1; k < cand.length; k++) {
            if (ptDist(cand[k - 1], cand[k]) < 1e-4) ok = false;
          }
          if (!ok) continue;
          for (let k = 1; k < cand.length; k++) {
            segs.push({ a: cand[k - 1], b: cand[k], widthMil: width, neckDown: false });
          }
          const merged = mergeSameNetLayerSegments(segs.map((s) => ({ layer, widthMil: s.widthMil, neckDown: s.neckDown, points: [s.a, s.b] })), net, layer);
          segs = merged.segs;
          fixedCount++;
          changed = true;
          break;
        }
      } else if (wj.kind === 'line-via' && wj.via) {
        const s = segs[wj.i];
        const nearEnd = ptDist(s.a, [wj.via.x, wj.via.y]) <= ptDist(s.b, [wj.via.x, wj.via.y]) ? s.a : s.b;
        const cands = exact45Connectors(nearEnd, [wj.via.x, wj.via.y]);
        for (const cand of cands) {
          if (!candidateSegmentsClear(cand, net, layer, s.widthMil, obstacles, opts)) continue;
          for (let k = 1; k < cand.length; k++) segs.push({ a: cand[k - 1], b: cand[k], widthMil: s.widthMil, neckDown: false });
          const merged = mergeSameNetLayerSegments(segs.map((x) => ({ layer, widthMil: x.widthMil, neckDown: x.neckDown, points: [x.a, x.b] })), net, layer);
          segs = merged.segs;
          fixedCount++;
          changed = true;
          break;
        }
      }
      if (changed) break;
    }
    if (!changed) break;
  }
  return { segs, fixedCount };
}

// 从同层原子段重建简洁折线（度=2 且同宽同非 neckDown 的内部点串成折线，保留 T/Y 交点为共享端点）
function rebuildPolylinesFromSegments(segs, net, layer) {
  if (!segs.length) return [];
  const adj = new Map();
  for (let i = 0; i < segs.length; i++) {
    const ka = ptKey(segs[i].a[0], segs[i].a[1]);
    const kb = ptKey(segs[i].b[0], segs[i].b[1]);
    if (!adj.has(ka)) adj.set(ka, []);
    if (!adj.has(kb)) adj.set(kb, []);
    adj.get(ka).push({ idx: i, end: 'a', otherKey: kb, otherPt: segs[i].b, pt: segs[i].a });
    adj.get(kb).push({ idx: i, end: 'b', otherKey: ka, otherPt: segs[i].a, pt: segs[i].b });
  }
  const used = new Uint8Array(segs.length);
  const routes = [];

  const isJunctionOrMismatch = (k) => {
    const list = adj.get(k) || [];
    if (list.length !== 2) return true;
    const s0 = segs[list[0].idx], s1 = segs[list[1].idx];
    if (Math.abs(s0.widthMil - s1.widthMil) > 0.01 || !!s0.neckDown !== !!s1.neckDown) return true;
    // 转角 > 45° 的顶点也拆成独立折线起点，避免单条折线含 90°/135° 转角（T 接由两条合法折线构成）
    const d0 = dirIndexStrict(list[0].pt[0] - list[0].otherPt[0], list[0].pt[1] - list[0].otherPt[1]);
    const d1 = dirIndexStrict(list[1].otherPt[0] - list[1].pt[0], list[1].otherPt[1] - list[1].pt[1]);
    if (d0 >= 0 && d1 >= 0 && turnSteps(d0, d1) > 1) return true;
    return false;
  };

  function traceFrom(startKey, edge) {
    const pts = [edge.pt, edge.otherPt];
    const widthMil = segs[edge.idx].widthMil;
    const neckDown = !!segs[edge.idx].neckDown;
    used[edge.idx] = 1;
    let curKey = edge.otherKey;
    while (!isJunctionOrMismatch(curKey)) {
      const next = (adj.get(curKey) || []).find((e) => !used[e.idx]);
      if (!next) break;
      used[next.idx] = 1;
      pts.push(next.otherPt);
      curKey = next.otherKey;
    }
    const simp = simplifyCollinearStrict(pts);
    if (simp.length >= 2) {
      const rt = { net, layer: Number(layer), widthMil, points: simp };
      if (neckDown) rt.neckDown = true;
      routes.push(rt);
    }
  }

  for (const [k, list] of adj.entries()) {
    if (!isJunctionOrMismatch(k)) continue;
    for (const e of list) {
      if (!used[e.idx]) traceFrom(k, e);
    }
  }
  // 孤立环兜底
  for (let i = 0; i < segs.length; i++) {
    if (used[i]) continue;
    const ka = ptKey(segs[i].a[0], segs[i].a[1]);
    const e = adj.get(ka).find((x) => x.idx === i);
    if (e) traceFrom(ka, e);
  }
  return routes;
}

// ---------- 4) 输出前全项自检门禁 ----------
function auditNetRoutes(net, netRoutes, netVias, netPads, opts) {
  const o = opts || {};
  const threshold = Math.max(0.1, num(o.microStubThresholdMil, MICRO_STUB_DEFAULT_MIL));
  const illegalAngles = [];
  const microStubs = [];
  const duplicateOverlaps = [];
  const acuteAngles = [];
  const weakJunctions = [];

  const byLayer = new Map();
  for (let ri = 0; ri < (netRoutes || []).length; ri++) {
    const r = netRoutes[ri];
    const lyr = Number(r.layer);
    if (!byLayer.has(lyr)) byLayer.set(lyr, []);
    const pts = r.points || [];
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const len = Math.hypot(dx, dy);
      if (len < 1e-6) {
        illegalAngles.push({ layer: lyr, routeIndex: ri, segIndex: i - 1, reason: 'zeroLength', lengthMil: 0 });
        continue;
      }
      const d = dirIndexStrict(dx, dy);
      if (d < 0) {
        const ang = round2(((Math.atan2(dy, dx) * 180 / Math.PI) % 360 + 360) % 360);
        illegalAngles.push({ layer: lyr, routeIndex: ri, segIndex: i - 1, angleDeg: ang, lengthMil: round3(len) });
      }
      if (len < threshold - 1e-6) {
        microStubs.push({ layer: lyr, routeIndex: ri, segIndex: i - 1, lengthMil: round3(len), from: a, to: b });
      }
      byLayer.get(lyr).push({ a, b, widthMil: num(r.widthMil, 6), routeIndex: ri, segIndex: i - 1 });
    }
  }

  for (const [lyr, segs] of byLayer.entries()) {
    // 重复/共线重叠检测
    for (let i = 0; i < segs.length; i++) {
      const s1 = segs[i];
      const l1 = ptDist(s1.a, s1.b);
      if (l1 < 1e-6) continue;
      const u1x = (s1.b[0] - s1.a[0]) / l1, u1y = (s1.b[1] - s1.a[1]) / l1;
      for (let j = i + 1; j < segs.length; j++) {
        const s2 = segs[j];
        const l2 = ptDist(s2.a, s2.b);
        if (l2 < 1e-6) continue;
        const u2x = (s2.b[0] - s2.a[0]) / l2, u2y = (s2.b[1] - s2.a[1]) / l2;
        if (Math.abs(Math.abs(u1x * u2x + u1y * u2y) - 1) > 1e-4) continue;
        const dPerp = Math.abs((s2.a[0] - s1.a[0]) * u1y - (s2.a[1] - s1.a[1]) * u1x);
        if (dPerp > COLLINEAR_TOL_MIL) continue;
        const t0 = (s2.a[0] - s1.a[0]) * u1x + (s2.a[1] - s1.a[1]) * u1y;
        const t1 = (s2.b[0] - s1.a[0]) * u1x + (s2.b[1] - s1.a[1]) * u1y;
        const ov = Math.min(l1, Math.max(t0, t1)) - Math.max(0, Math.min(t0, t1));
        if (ov > 0.05) {
          duplicateOverlaps.push({ layer: lyr, segA: i, segB: j, overlapMil: round3(ov) });
        }
      }
    }
    for (const ac of findAcuteJunctions(segs)) acuteAngles.push(Object.assign({ layer: lyr }, ac));
    for (const wj of detectWeakJunctions(segs, netVias, netPads, lyr)) weakJunctions.push(wj);
  }

  return {
    ok: !illegalAngles.length && !microStubs.length && !duplicateOverlaps.length && !acuteAngles.length && !weakJunctions.length,
    illegalAngles, microStubs, duplicateOverlaps, acuteAngles, weakJunctions,
  };
}

// 主入口：对单网候选做三修（非 45° 修复、微短桩吸附、同网去重/135°改顺/弱接头修复）+ 终审自检
function postprocessNet(net, netRoutes, netVias, netPads, obstacles, opts) {
  const o = opts || {};
  const layers = Array.isArray(o.layers) && o.layers.length ? o.layers : [1, 2];
  const connBefore = netConnectivitySnapshot(net, netRoutes, netVias, netPads, layers);
  let workRoutes = (netRoutes || []).map((r) => Object.assign({}, r, { points: (r.points || []).map((p) => [round3(p[0]), round3(p[1])]) }));

  const actions = {
    anglesRepaired: 0,
    microStubsSnapped: 0,
    overlapsMerged: 0,
    acutesSmoothed: 0,
    weakJunctionsFixed: 0,
  };

  // 1) 修复非法角（如 132.61°）
  actions.anglesRepaired += repairIllegalAngles(net, workRoutes, obstacles, o);

  // 2) 同网同层合并/去重/135°改顺/弱接头修复（仅在存在多条同层折线或自检检出问题时执行，避免改变无问题单支线）
  const byLayer = new Map();
  for (const r of workRoutes) {
    const lyr = Number(r.layer);
    if (!byLayer.has(lyr)) byLayer.set(lyr, []);
    byLayer.get(lyr).push(r);
  }
  const preAudit = auditNetRoutes(net, workRoutes, netVias, netPads, o);
  const needsSameNetMerge = preAudit.duplicateOverlaps.length > 0 || preAudit.acuteAngles.length > 0 || preAudit.weakJunctions.length > 0 ||
    Array.from(byLayer.values()).some((list) => list.length > 1);

  if (needsSameNetMerge) {
    const rebuilt = [];
    for (const [lyr, lRoutes] of byLayer.entries()) {
      const m = mergeSameNetLayerSegments(lRoutes, net, lyr);
      actions.overlapsMerged += m.mergedCount;
      let segs = m.segs;
      const sm = smoothAcuteJunctions(segs, net, lyr, obstacles, o);
      segs = sm.segs;
      actions.acutesSmoothed += sm.fixedCount;
      const wj = repairWeakJunctions(segs, net, lyr, netVias, netPads, obstacles, o);
      segs = wj.segs;
      actions.weakJunctionsFixed += wj.fixedCount;
      // 再次平滑（弱接头桥接后可能出现 45° 锐角）
      if (wj.fixedCount > 0) {
        const sm2 = smoothAcuteJunctions(segs, net, lyr, obstacles, o);
        segs = sm2.segs;
        actions.acutesSmoothed += sm2.fixedCount;
      }
      for (const rt of rebuildPolylinesFromSegments(segs, net, lyr)) rebuilt.push(rt);
    }
    const connAfterMerge = netConnectivitySnapshot(net, rebuilt, netVias, netPads, layers);
    if (connAfterMerge.coveredPadCount >= connBefore.coveredPadCount &&
        connAfterMerge.componentCount <= Math.max(1, connBefore.componentCount)) {
      workRoutes = rebuilt;
    }
  }

  // 3) 端点微短桩（<1mil）吸附，并复查连通性不变
  const beforeSnapRoutes = workRoutes.map((r) => Object.assign({}, r, { points: r.points.map((p) => p.slice()) }));
  const snapped = snapMicroStubs(net, workRoutes, netVias, netPads, obstacles, o);
  if (snapped > 0) {
    const connAfterSnap = netConnectivitySnapshot(net, workRoutes, netVias, netPads, layers);
    const connPreserved = connAfterSnap.coveredPadCount >= connBefore.coveredPadCount &&
      connAfterSnap.componentCount <= Math.max(1, connBefore.componentCount) &&
      (!connBefore.allPadsInOneComponent || connAfterSnap.allPadsInOneComponent);
    if (connPreserved) {
      actions.microStubsSnapped += snapped;
    } else {
      workRoutes = beforeSnapRoutes;
    }
  }

  // 4) 终审自检门禁：绝不带病输出 solved
  const finalAudit = auditNetRoutes(net, workRoutes, netVias, netPads, o);
  const connAfter = netConnectivitySnapshot(net, workRoutes, netVias, netPads, layers);
  const connectivityUnchanged = connAfter.coveredPadCount >= connBefore.coveredPadCount &&
    connAfter.componentCount <= Math.max(1, connBefore.componentCount);

  let failCode = null, failReason = null;
  if (!connectivityUnchanged) {
    failCode = 'POSTPROCESS_CONNECTIVITY_LOST';
    failReason = '后处理后连通性变化，已拒绝带病输出';
  } else if (finalAudit.illegalAngles.length) {
    const first = finalAudit.illegalAngles[0];
    failCode = 'ILLEGAL_ANGLE';
    failReason = '存在非 0/45/90/135° 非法角度段（' + (first.angleDeg != null ? first.angleDeg + '°' : first.reason) + '），已拦截并标 failed';
  } else if (finalAudit.microStubs.length) {
    const first = finalAudit.microStubs[0];
    failCode = 'MICRO_STUB';
    failReason = '存在无法安全吸附的 <' + num(o.microStubThresholdMil, MICRO_STUB_DEFAULT_MIL) + 'mil 微短桩（' + first.lengthMil + 'mil），已标 failed';
  } else if (finalAudit.duplicateOverlaps.length) {
    failCode = 'DUPLICATE_OVERLAP';
    failReason = '同网同层仍有 ' + finalAudit.duplicateOverlaps.length + ' 处重叠段未能消除，已标 failed';
  } else if (finalAudit.acuteAngles.length) {
    const first = finalAudit.acuteAngles[0];
    failCode = 'ACUTE_ANGLE';
    failReason = '同网同层仍有锐角/135° 回折汇接（夹角 ' + first.angleDeg + '°），未能合法改顺，已标 failed';
  } else if (finalAudit.weakJunctions.length) {
    const first = finalAudit.weakJunctions[0];
    failCode = 'WEAK_JUNCTION';
    failReason = '同网同层仍有擦边弱接头（中心距 ' + first.centerlineDistMil + 'mil，铜隙 ' + first.copperGapMil + 'mil），未能改实接，已标 failed';
  }

  return {
    ok: !failCode,
    code: failCode,
    reason: failReason,
    routes: workRoutes,
    actions,
    audit: finalAudit,
    connectivity: { before: connBefore, after: connAfter, unchanged: connectivityUnchanged },
  };
}

module.exports = {
  dirIndexStrict,
  exact45Connectors,
  simplifyCollinearStrict,
  netConnectivitySnapshot,
  repairIllegalAngles,
  snapMicroStubs,
  mergeSameNetLayerSegments,
  findAcuteJunctions,
  smoothAcuteJunctions,
  detectWeakJunctions,
  repairWeakJunctions,
  auditNetRoutes,
  postprocessNet,
};
