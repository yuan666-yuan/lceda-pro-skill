// lceda-pro skill / route_geom.js (v5.8 stage 9) — 布线候选几何与 clearance 纯函数
//
// 边界：离线纯计算，不调 eda.*，不调官方 autoLayout/autoRouting。只为
// route_coupled_escape.js / route_river_gloss.js 提供共享的段几何、45°
// 方向判定与异网 clearance 校验；校验不通过时上层必须拒绝候选，不许放宽。
'use strict';

const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
const round2 = (v) => Math.round(v * 100) / 100;
const round3 = (v) => Math.round(v * 1000) / 1000;
const EPS = 1e-9;

function distPtSeg(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy;
  let t = l2 ? ((px - x1) * dx + (py - y1) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}
function orient(ax, ay, bx, by, cx, cy) {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}
function segIntersect(a, b, c, d) {
  const o1 = orient(a[0], a[1], b[0], b[1], c[0], c[1]);
  const o2 = orient(a[0], a[1], b[0], b[1], d[0], d[1]);
  const o3 = orient(c[0], c[1], d[0], d[1], a[0], a[1]);
  const o4 = orient(c[0], c[1], d[0], d[1], b[0], b[1]);
  if (((o1 > EPS && o2 < -EPS) || (o1 < -EPS && o2 > EPS)) &&
      ((o3 > EPS && o4 < -EPS) || (o3 < -EPS && o4 > EPS))) return true;
  const on = (p, q, r) => Math.abs(orient(p[0], p[1], q[0], q[1], r[0], r[1])) <= 1e-7 &&
    r[0] >= Math.min(p[0], q[0]) - 1e-7 && r[0] <= Math.max(p[0], q[0]) + 1e-7 &&
    r[1] >= Math.min(p[1], q[1]) - 1e-7 && r[1] <= Math.max(p[1], q[1]) + 1e-7;
  return on(a, b, c) || on(a, b, d) || on(c, d, a) || on(c, d, b);
}
function segSegDist(a, b, c, d) {
  if (segIntersect(a, b, c, d)) return 0;
  return Math.min(
    distPtSeg(a[0], a[1], c[0], c[1], d[0], d[1]),
    distPtSeg(b[0], b[1], c[0], c[1], d[0], d[1]),
    distPtSeg(c[0], c[1], a[0], a[1], b[0], b[1]),
    distPtSeg(d[0], d[1], a[0], a[1], b[0], b[1]));
}
function polylineLength(pts) {
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return s;
}
// 方向序号 0=E,1=NE,2=N,3=NW,4=W,5=SW,6=S,7=SE；非 45° 倍数返回 -2，零长 -1
function dirIndex8(dx, dy) {
  if (Math.hypot(dx, dy) < 1e-9) return -1;
  const a = Math.atan2(dy, dx) * 180 / Math.PI;
  const k = Math.round(a / 45);
  if (Math.abs(a - k * 45) > 0.25) return -2;
  return ((k % 8) + 8) % 8;
}
function turnSteps(a, b) {
  const d = Math.abs(a - b) % 8;
  return d > 4 ? 8 - d : d;
}
function simplifyCollinear(points) {
  const dedup = [];
  for (const p of points || []) {
    const q = dedup[dedup.length - 1];
    if (!q || Math.abs(p[0] - q[0]) > 1e-9 || Math.abs(p[1] - q[1]) > 1e-9) dedup.push([p[0], p[1]]);
  }
  if (dedup.length <= 2) return dedup;
  const out = [dedup[0]];
  for (let i = 1; i < dedup.length - 1; i++) {
    const a = out[out.length - 1], b = dedup[i], c = dedup[i + 1];
    const ux = b[0] - a[0], uy = b[1] - a[1], vx = c[0] - b[0], vy = c[1] - b[1];
    const cross = ux * vy - uy * vx;
    const scale = Math.max(1, Math.hypot(ux, uy) * Math.hypot(vx, vy));
    if (Math.abs(cross) <= 1e-9 * scale && ux * vx + uy * vy > 0) continue;
    out.push(b);
  }
  out.push(dedup[dedup.length - 1]);
  return out;
}
// a->b 的 45° 小连接中间点（不含 a、含 b 之前的拐点）；variant 0 斜先行，1 直先行
function octileConnector(a, b, variant) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const ax = Math.abs(dx), ay = Math.abs(dy);
  if (ax < 1e-9 || ay < 1e-9 || Math.abs(ax - ay) < 1e-9) return [];
  const sx = Math.sign(dx), sy = Math.sign(dy);
  if (variant === 1) {
    // 直先行：先走长轴的剩余量，再斜
    if (ax > ay) return [[b[0] - sx * ay, a[1]]];
    return [[a[0], b[1] - sy * ax]];
  }
  if (ax > ay) return [[a[0] + sx * ay, b[1]]];
  return [[b[0], a[1] + sy * ax]];
}
function padLayers(p) {
  if (Array.isArray(p.layerIds) && p.layerIds.length) return p.layerIds.map(Number);
  if (Number(p.layer) === 12) return [1, 2];
  return [Number(p.layer) || 1];
}
function rectOf(o) {
  const minX = num(o.minX, num(o.x1, NaN)), maxX = num(o.maxX, num(o.x2, NaN));
  const minY = num(o.minY, num(o.y1, NaN)), maxY = num(o.maxY, num(o.y2, NaN));
  if (![minX, minY, maxX, maxY].every(isFinite)) return null;
  return { minX: Math.min(minX, maxX), minY: Math.min(minY, maxY), maxX: Math.max(minX, maxX), maxY: Math.max(minY, maxY) };
}
function segRectDist(a, b, r) {
  const inside = (p) => p[0] >= r.minX && p[0] <= r.maxX && p[1] >= r.minY && p[1] <= r.maxY;
  if (inside(a) || inside(b)) return 0;
  const corners = [[r.minX, r.minY], [r.maxX, r.minY], [r.maxX, r.maxY], [r.minX, r.maxY]];
  let d = Infinity;
  for (let i = 0; i < 4; i++) d = Math.min(d, segSegDist(a, b, corners[i], corners[(i + 1) % 4]));
  return d;
}
function ptRectDist(x, y, r) {
  const dx = Math.max(r.minX - x, 0, x - r.maxX);
  const dy = Math.max(r.minY - y, 0, y - r.maxY);
  return Math.hypot(dx, dy);
}

// 单段 clearance 校验。seg={net,layer,widthMil,a:[x,y],b:[x,y]}
// obstacles={pads,lines,vias,keepouts,boardBox,routes} routes 为候选 route 数组
// opts={clearanceMil, boardMarginMil, ignoreRouteIndexes:Set, ownRouteIndex}
// 返回 violations[]（空=通过）。同网铜跳过；候选 route 同网非相邻段由调用方另查。
function segmentViolations(seg, obstacles, opts) {
  const o = opts || {};
  const clearance = num(o.clearanceMil, 6);
  const obs = obstacles || {};
  const w = num(seg.widthMil, 6);
  const out = [];
  const need = (extra) => w / 2 + extra + clearance - 0.01;
  if (obs.boardBox) {
    const m = num(o.boardMarginMil, 0);
    const bb = obs.boardBox;
    for (const p of [seg.a, seg.b]) {
      if (p[0] < bb.minX + m - 1e-9 || p[0] > bb.maxX - m + 1e-9 ||
          p[1] < bb.minY + m - 1e-9 || p[1] > bb.maxY - m + 1e-9) {
        out.push({ kind: 'boardBox', net: seg.net, point: [round3(p[0]), round3(p[1])] });
        break;
      }
    }
  }
  for (const p of obs.pads || []) {
    if (!p || p.net === seg.net || typeof p.x !== 'number' || typeof p.y !== 'number') continue;
    if (!padLayers(p).includes(Number(seg.layer))) continue;
    const hw = num(p.width, num(p.w, 20)) / 2, hh = num(p.height, num(p.h, 20)) / 2;
    const d = segRectDist(seg.a, seg.b, { minX: p.x - hw, minY: p.y - hh, maxX: p.x + hw, maxY: p.y + hh });
    if (d < need(0)) out.push({ kind: 'pad', net: seg.net, otherNet: p.net || null, designator: p.designator || null, distanceMil: round3(d), requiredMil: round3(need(0)) });
  }
  for (const ln of obs.lines || []) {
    if (!ln || ln.net === seg.net || Number(ln.layer) !== Number(seg.layer)) continue;
    const d = segSegDist(seg.a, seg.b, [ln.x1, ln.y1], [ln.x2, ln.y2]);
    const req = need(num(ln.width, num(ln.widthMil, 6)) / 2);
    if (d < req) out.push({ kind: 'line', net: seg.net, otherNet: ln.net || null, distanceMil: round3(d), requiredMil: round3(req) });
  }
  for (const v of obs.vias || []) {
    if (!v || v.net === seg.net || typeof v.x !== 'number') continue;
    const d = distPtSeg(v.x, v.y, seg.a[0], seg.a[1], seg.b[0], seg.b[1]);
    const req = need(num(v.diameterMil, num(v.diameter, 20)) / 2);
    if (d < req) out.push({ kind: 'via', net: seg.net, otherNet: v.net || null, distanceMil: round3(d), requiredMil: round3(req) });
  }
  for (const k of obs.keepouts || []) {
    if (!k) continue;
    const layers = Array.isArray(k.layers) ? k.layers.map(Number) : (k.layer != null ? [Number(k.layer)] : null);
    if (layers && !layers.includes(Number(seg.layer))) continue;
    const r = rectOf(k);
    if (!r) continue;
    const d = segRectDist(seg.a, seg.b, r);
    if (d < need(0)) out.push({ kind: 'keepout', net: seg.net, distanceMil: round3(d), requiredMil: round3(need(0)) });
  }
  const routes = obs.routes || [];
  for (let ri = 0; ri < routes.length; ri++) {
    if (o.ignoreRouteIndexes && o.ignoreRouteIndexes.has(ri)) continue;
    const rt = routes[ri];
    if (!rt || rt.net === seg.net || Number(rt.layer) !== Number(seg.layer)) continue;
    for (let i = 1; i < rt.points.length; i++) {
      const d = segSegDist(seg.a, seg.b, rt.points[i - 1], rt.points[i]);
      const req = need(num(rt.widthMil, 6) / 2);
      if (d < req) out.push({ kind: 'route', net: seg.net, otherNet: rt.net, routeIndex: ri, segmentIndex: i - 1, distanceMil: round3(d), requiredMil: round3(req) });
    }
  }
  return out;
}

// 整条折线校验：45° 段、转角 ≤45°、零长、逐段 clearance。
function polylineViolations(points, meta, obstacles, opts) {
  const out = [];
  const dirs = [];
  for (let i = 1; i < points.length; i++) {
    const dx = points[i][0] - points[i - 1][0], dy = points[i][1] - points[i - 1][1];
    const d = dirIndex8(dx, dy);
    if (d === -1) out.push({ kind: 'zeroLength', net: meta.net, segmentIndex: i - 1 });
    else if (d === -2) out.push({ kind: 'angle', net: meta.net, segmentIndex: i - 1, angleDeg: round2(Math.atan2(dy, dx) * 180 / Math.PI) });
    dirs.push(d);
  }
  for (let i = 1; i < dirs.length; i++) {
    if (dirs[i] >= 0 && dirs[i - 1] >= 0 && turnSteps(dirs[i - 1], dirs[i]) > 1) {
      out.push({ kind: 'turn', net: meta.net, vertexIndex: i, turnDeg: turnSteps(dirs[i - 1], dirs[i]) * 45 });
    }
  }
  for (let i = 1; i < points.length; i++) {
    const seg = { net: meta.net, layer: meta.layer, widthMil: meta.widthMil, a: points[i - 1], b: points[i] };
    for (const v of segmentViolations(seg, obstacles, opts)) out.push(Object.assign({ segmentIndex: i - 1 }, v));
  }
  return out;
}

// 过孔落点校验：异网焊盘/线/孔/候选 route/禁布/板框。同网跳过。
function viaViolations(via, obstacles, opts) {
  const o = opts || {};
  const clearance = num(o.clearanceMil, 6);
  const obs = obstacles || {};
  const r = num(via.diameterMil, num(via.diameter, 20)) / 2;
  const out = [];
  if (obs.boardBox) {
    const bb = obs.boardBox;
    if (via.x - r < bb.minX - 1e-9 || via.x + r > bb.maxX + 1e-9 || via.y - r < bb.minY - 1e-9 || via.y + r > bb.maxY + 1e-9) {
      out.push({ kind: 'boardBox', net: via.net });
    }
  }
  for (const p of obs.pads || []) {
    if (!p || p.net === via.net || typeof p.x !== 'number') continue;
    const hw = num(p.width, num(p.w, 20)) / 2, hh = num(p.height, num(p.h, 20)) / 2;
    const d = ptRectDist(via.x, via.y, { minX: p.x - hw, minY: p.y - hh, maxX: p.x + hw, maxY: p.y + hh });
    if (d < r + clearance - 0.01) out.push({ kind: 'pad', net: via.net, otherNet: p.net || null, designator: p.designator || null, distanceMil: round3(d), requiredMil: round3(r + clearance) });
  }
  for (const ln of obs.lines || []) {
    if (!ln || ln.net === via.net) continue;
    const d = distPtSeg(via.x, via.y, ln.x1, ln.y1, ln.x2, ln.y2);
    const req = r + num(ln.width, num(ln.widthMil, 6)) / 2 + clearance - 0.01;
    if (d < req) out.push({ kind: 'line', net: via.net, otherNet: ln.net || null, distanceMil: round3(d), requiredMil: round3(req) });
  }
  for (const v of obs.vias || []) {
    if (!v || v.net === via.net || typeof v.x !== 'number') continue;
    const d = Math.hypot(via.x - v.x, via.y - v.y);
    const req = r + num(v.diameterMil, num(v.diameter, 20)) / 2 + clearance - 0.01;
    if (d < req) out.push({ kind: 'via', net: via.net, otherNet: v.net || null, distanceMil: round3(d), requiredMil: round3(req) });
  }
  for (const k of obs.keepouts || []) {
    if (!k) continue;
    const rect = rectOf(k);
    if (!rect) continue;
    const d = ptRectDist(via.x, via.y, rect);
    if (d < r + clearance - 0.01) out.push({ kind: 'keepout', net: via.net, distanceMil: round3(d), requiredMil: round3(r + clearance) });
  }
  for (const rt of obs.routes || []) {
    if (!rt || rt.net === via.net) continue;
    for (let i = 1; i < rt.points.length; i++) {
      const d = distPtSeg(via.x, via.y, rt.points[i - 1][0], rt.points[i - 1][1], rt.points[i][0], rt.points[i][1]);
      const req = r + num(rt.widthMil, 6) / 2 + clearance - 0.01;
      if (d < req) out.push({ kind: 'route', net: via.net, otherNet: rt.net, distanceMil: round3(d), requiredMil: round3(req) });
    }
  }
  return out;
}

module.exports = {
  num, round2, round3, distPtSeg, segIntersect, segSegDist, polylineLength,
  dirIndex8, turnSteps, simplifyCollinear, octileConnector, padLayers,
  rectOf, segRectDist, ptRectDist, segmentViolations, polylineViolations, viaViolations,
};
