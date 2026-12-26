// lceda-pro skill / route_river_kit.js (v5.9.2)
// 融合 v3.3（96.5% 顶层 / 0.80 孔/信号网 / 组间 28-30mil 铺铜隔离带 / 孤立 GND 搜索）与
// v5.1（4.4% 微段率 / 三面主排针 0 过孔平行河道 / 跨电源整排错位短跳线 / 0.01mil 连续几何校验）
// 的零依赖离线几何河道与接地逃逸工具库。
//
// 重要边界（用户硬规则）：
// - 绝不调用嘉立创官方 autoLayout / autoRouting / startAutoRouting / ULTRA_FAST，不碰 eda.* 画布 API；
// - 纯数学/几何计算，只产出显式 45° routes/vias JSON，落线仍须经 pcb_route(dryRun:true) + 人工确认。
'use strict';

const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

function snap(v, decimals = 2) {
  const f = 10 ** decimals;
  return Math.round(v * f) / f;
}

function cleanPoints(pts, minDist = 0.05) {
  const dedup = [];
  for (const p of pts || []) {
    if (!p) continue;
    const x = Array.isArray(p) ? Number(p[0]) : Number(p.x);
    const y = Array.isArray(p) ? Number(p[1]) : Number(p.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const q = [snap(x, 2), snap(y, 2)];
    const prev = dedup[dedup.length - 1];
    if (!prev || Math.hypot(q[0] - prev[0], q[1] - prev[1]) >= minDist) dedup.push(q);
  }
  if (dedup.length <= 2) return dedup;
  const out = [dedup[0]];
  for (let i = 1; i < dedup.length - 1; i++) {
    const a = out[out.length - 1], b = dedup[i], c = dedup[i + 1];
    const ux = b[0] - a[0], uy = b[1] - a[1];
    const vx = c[0] - b[0], vy = c[1] - b[1];
    const cross = ux * vy - uy * vx;
    const dot = ux * vx + uy * vy;
    const scale = Math.max(1, Math.hypot(ux, uy) * Math.hypot(vx, vy));
    if (Math.abs(cross) <= 1e-4 * scale && dot > 0) continue;
    out.push(b);
  }
  out.push(dedup[dedup.length - 1]);
  return out;
}

// 水平出线 -> 45° 斜段 -> 水平入线（<1.5mil 微差直接拉直免碎段）
function doglegH(ax, ay, bx, by, leadA = 0, alignTolMil = 1.0) {
  const dx = bx - ax, dy = by - ay;
  const adx = Math.abs(dx), ady = Math.abs(dy);
  if (ady < alignTolMil) return cleanPoints([[ax, ay], [bx, ay]]);
  if (adx < 0.05 || Math.abs(adx - ady) < 0.05) return cleanPoints([[ax, ay], [bx, by]]);
  const sx = dx >= 0 ? 1 : -1;
  const sy = dy >= 0 ? 1 : -1;
  if (adx > ady) {
    const maxLead = Math.max(0, adx - ady);
    const l = Math.max(0, Math.min(leadA, maxLead));
    const x1 = ax + sx * l;
    const x2 = x1 + sx * ady;
    return cleanPoints([[ax, ay], [x1, ay], [x2, by], [bx, by]]);
  }
  const y1 = ay + sy * adx;
  return cleanPoints([[ax, ay], [bx, y1], [bx, by]]);
}

// 垂直出线 -> 45° 斜段 -> 垂直入线
function doglegV(ax, ay, bx, by, leadA = 0, alignTolMil = 1.0) {
  const dx = bx - ax, dy = by - ay;
  const adx = Math.abs(dx), ady = Math.abs(dy);
  if (adx < alignTolMil) return cleanPoints([[ax, ay], [ax, by]]);
  if (ady < 0.05 || Math.abs(adx - ady) < 0.05) return cleanPoints([[ax, ay], [bx, by]]);
  const sx = dx >= 0 ? 1 : -1;
  const sy = dy >= 0 ? 1 : -1;
  if (ady > adx) {
    const maxLead = Math.max(0, ady - adx);
    const l = Math.max(0, Math.min(leadA, maxLead));
    const y1 = ay + sy * l;
    const y2 = y1 + sy * adx;
    return cleanPoints([[ax, ay], [ax, y1], [bx, y2], [bx, by]]);
  }
  const x1 = ax + sx * ady;
  return cleanPoints([[ax, ay], [x1, by], [bx, by]]);
}

// 严格 135° 钝角倒角 L 弯（先水平后垂直，绝不出 90° 直角）
function chamferHV(ax, ay, bx, by, chamfer = 35) {
  const dx = bx - ax, dy = by - ay;
  const adx = Math.abs(dx), ady = Math.abs(dy);
  if (adx < 0.05 || ady < 0.05) return cleanPoints([[ax, ay], [bx, by]]);
  const ch = Math.min(Math.max(0, chamfer), adx, ady);
  const sx = dx >= 0 ? 1 : -1, sy = dy >= 0 ? 1 : -1;
  return cleanPoints([[ax, ay], [bx - sx * ch, ay], [bx, ay + sy * ch], [bx, by]]);
}

// 严格 135° 钝角倒角 L 弯（先垂直后水平，绝不出 90° 直角）
function chamferVH(ax, ay, bx, by, chamfer = 35) {
  const dx = bx - ax, dy = by - ay;
  const adx = Math.abs(dx), ady = Math.abs(dy);
  if (adx < 0.05 || ady < 0.05) return cleanPoints([[ax, ay], [bx, by]]);
  const ch = Math.min(Math.max(0, chamfer), adx, ady);
  const sx = dx >= 0 ? 1 : -1, sy = dy >= 0 ? 1 : -1;
  return cleanPoints([[ax, ay], [ax, by - sy * ch], [ax + sx * ch, by], [bx, by]]);
}

// ---------- 连续几何精确距离（0.01mil 精度，与 v3.3 / v5.1 离线校验一致） ----------
function ptSegDist(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy;
  if (l2 < 1e-9) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / l2));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function ptBoxDist(px, py, b) {
  const dx = Math.max(b.minX - px, 0, px - b.maxX);
  const dy = Math.max(b.minY - py, 0, py - b.maxY);
  return Math.hypot(dx, dy);
}

function segSegDist(x1, y1, x2, y2, x3, y3, x4, y4) {
  const d1 = (x2 - x1) * (y3 - y1) - (y2 - y1) * (x3 - x1);
  const d2 = (x2 - x1) * (y4 - y1) - (y2 - y1) * (x4 - x1);
  const d3 = (x4 - x3) * (y1 - y3) - (y4 - y3) * (x1 - x3);
  const d4 = (x4 - x3) * (y2 - y3) - (y4 - y3) * (x2 - x3);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return 0;
  return Math.min(
    ptSegDist(x1, y1, x3, y3, x4, y4),
    ptSegDist(x2, y2, x3, y3, x4, y4),
    ptSegDist(x3, y3, x1, y1, x2, y2),
    ptSegDist(x4, y4, x1, y1, x2, y2)
  );
}

function segBoxDist(x1, y1, x2, y2, b) {
  if (ptBoxDist(x1, y1, b) === 0 || ptBoxDist(x2, y2, b) === 0) return 0;
  return Math.min(
    segSegDist(x1, y1, x2, y2, b.minX, b.minY, b.maxX, b.minY),
    segSegDist(x1, y1, x2, y2, b.maxX, b.minY, b.maxX, b.maxY),
    segSegDist(x1, y1, x2, y2, b.maxX, b.maxY, b.minX, b.maxY),
    segSegDist(x1, y1, x2, y2, b.minX, b.maxY, b.minX, b.minY)
  );
}

function normalizePad(p) {
  const x = num(p.x, 0), y = num(p.y, 0);
  const w = num(p.width, num(p.w, p.box ? (p.box.maxX - p.box.minX) : 20));
  const h = num(p.height, num(p.h, p.box ? (p.box.maxY - p.box.minY) : 20));
  const box = p.box || { minX: x - w / 2, maxX: x + w / 2, minY: y - h / 2, maxY: y + h / 2 };
  const rawLayers = Array.isArray(p.layerIds) && p.layerIds.length ? p.layerIds.map(Number) : [num(p.layer, 1)];
  const isThroughHole = p.isThroughHole === true || rawLayers.includes(12) || num(p.hole, num(p.holeDiameter, 0)) > 0 || rawLayers.length > 1;
  const layerIds = isThroughHole ? [1, 2] : rawLayers;
  const holeDia = num(p.hole, num(p.holeDiameter, isThroughHole ? Math.min(w, h) * 0.55 : 0));
  return {
    id: p.id || p.primitiveId || null,
    des: String(p.des || p.designator || p.comp || ''),
    pad: String(p.pad || p.padNumber || p.number || ''),
    net: String(p.net || ''),
    x, y, w, h, box, layerIds, isThroughHole, holeDia,
  };
}

// ---------- 参数化单调平行河道生成器（v3.3 + v5.1 融合） ----------
// 适用场景：MCU 四边到排针等严格单调不交叉总线（禁止丢给离散网格 A*）。
// 支持：
//   - 统一等距河道（pitchMil，默认 >=18mil；高速线 widthMil>=8 自动抬升至 highSpeedPitchMil>=26mil 满足 3W）
//   - 组间顶层铺铜隔离带（gndChannelMil，默认 28mil，在 item.groupBreakAfter===true 或每 bundleSize 根后自动留缝）
//   - 统一 45° 倒角（chamferMil，默认 35mil，全 135° 钝角无 90° 拐角）
//   - 可选整排错位短底层跳线（staggeredJump：跨垂直电源主干时整排并排切 L2 <=200mil，相邻孔错位 >=22mil 防孔距违规）
function buildParallelRiver(spec) {
  const s = spec || {};
  const items = Array.isArray(s.items) ? s.items : [];
  if (!items.length) return { ok: false, code: 'EMPTY_ITEMS', routes: [], vias: [], lanes: [] };

  const orientation = s.orientation === 'horizontal' ? 'horizontal' : 'vertical';
  const layer = num(s.layer, 1);
  const jumpLayer = num(s.jumpLayer, layer === 1 ? 2 : 1);
  const defaultWidth = num(s.widthMil, 6);
  const basePitch = num(s.pitchMil, 18.5);
  const hsPitch = num(s.highSpeedPitchMil, 26);
  const gndChannelMil = num(s.gndChannelMil, 28);
  const bundleSize = num(s.bundleSize, 0);
  const chamfer = num(s.chamferMil, 35);
  const laneStepDir = num(s.laneStepDir, 1) >= 0 ? 1 : -1;
  const laneStart = num(s.laneStart, 0);

  // 计算每条网的河道中心坐标（自动注入高速 3W 间距与组间铺铜隔离带）
  const lanes = [];
  let cursor = laneStart;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const w = num(it.widthMil, defaultWidth);
    if (i > 0) {
      const prev = items[i - 1];
      const prevW = num(prev.widthMil, defaultWidth);
      const isHsAdj = w >= 8 || prevW >= 8 || it.highSpeed === true || prev.highSpeed === true;
      const isBreak = prev.groupBreakAfter === true || (bundleSize > 0 && i % bundleSize === 0);
      let step = isHsAdj ? Math.max(basePitch, hsPitch) : basePitch;
      if (isBreak) step = Math.max(step, gndChannelMil);
      cursor += laneStepDir * step;
    }
    lanes.push({ index: i, net: String(it.net), widthMil: w, laneCoord: snap(cursor, 2) });
  }

  const routes = [];
  const vias = [];
  const jump = s.staggeredJump || null;
  const padPt = (p) => (Array.isArray(p) ? [num(p[0], 0), num(p[1], 0)] : [num(p.x, 0), num(p.y, 0)]);
  const fromPts = items.map((it) => padPt(it.from));
  const toPts = items.map((it) => padPt(it.to));
  const spanOf = (pts) => ({
    dx: Math.max(...pts.map((p) => p[0])) - Math.min(...pts.map((p) => p[0])),
    dy: Math.max(...pts.map((p) => p[1])) - Math.min(...pts.map((p) => p[1])),
  });
  const fromSpan = spanOf(fromPts), toSpan = spanOf(toPts);
  // 自动识别引脚排布方向：同 Y 不同 X 为横排排针（应垂直进/出焊盘），同 X 不同 Y 为竖排引脚（应水平进/出焊盘）
  const fromEdge = s.fromEdge || (fromSpan.dx > fromSpan.dy * 2 + 10 ? 'vertical' : 'horizontal');
  const toEdge = s.toEdge || (toSpan.dx > toSpan.dy * 2 + 10 ? 'vertical' : 'horizontal');
  const entryLeadDefault = num(s.entryLeadMil, 50);
  const exitLeadDefault = num(s.exitLeadMil, 50);

  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const net = String(it.net);
    const w = lanes[i].widthMil;
    const lane = lanes[i].laneCoord;
    const from = fromPts[i];
    const to = toPts[i];
    const exitLead = num(it.exitLeadMil, exitLeadDefault);
    const entryLead = num(it.entryLeadMil, entryLeadDefault);

    let fullPts;
    if (orientation === 'vertical') {
      // 垂直河道（X = lane）
      const x1 = from[0], y1 = from[1], x2 = to[0], y2 = to[1];
      const dyDir = y2 >= y1 ? 1 : -1;
      const dx1 = lane - x1, dx2 = x2 - lane;
      const pts = [[x1, y1]];
      if (fromEdge === 'vertical') {
        // 源端为横排焊盘（同 Y 不同 X）：先垂直直出 exitLead，再 45° 斜线并入 lane
        const yStart = y1 + dyDir * exitLead;
        pts.push([x1, yStart]);
        if (Math.abs(dx1) > 0.5) pts.push([lane, yStart + dyDir * Math.abs(dx1)]);
      } else if (Math.abs(dx1) > 0.5) {
        // 源端为竖排焊盘（同 X 不同 Y）：水平直出至 lane - ch，再 45° 倒角拐入 lane
        const ch1 = Math.min(chamfer, Math.abs(dx1));
        const xTurn = lane - Math.sign(dx1) * ch1;
        if (Math.sign(xTurn - x1) === Math.sign(dx1) && Math.abs(xTurn - x1) >= 0.5) pts.push([xTurn, y1]);
        pts.push([lane, y1 + dyDir * ch1]);
      } else {
        pts.push([lane, y1 + dyDir * exitLead]);
      }

      if (toEdge === 'vertical') {
        // 目标端为横排排针（如底部/顶部 J1/J2）：沿 lane 走到 yKnee，再单段 45° 斜入 (x2, yEntry)，最后垂直直入焊盘（零碰邻脚！）
        const yEntry = y2 - dyDir * entryLead;
        const yKnee = yEntry - dyDir * Math.abs(dx2);
        pts.push([lane, yKnee]);
        if (Math.abs(dx2) > 0.5) pts.push([x2, yEntry]);
        pts.push([x2, y2]);
      } else if (Math.abs(dx2) > 0.5) {
        // 目标端为竖排排针（如右侧 J3）：45° 倒角后水平直入焊盘
        const ch2 = Math.min(chamfer, Math.abs(dx2));
        pts.push([lane, y2 - dyDir * ch2]);
        const xAfter = lane + Math.sign(dx2) * ch2;
        if (Math.abs(x2 - xAfter) >= 0.5) pts.push([xAfter, y2]);
        pts.push([x2, y2]);
      } else {
        pts.push([lane, y2 - dyDir * entryLead], [x2, y2]);
      }
      fullPts = cleanPoints(pts);
    } else {
      // 水平河道（Y = lane）
      const x1 = from[0], y1 = from[1], x2 = to[0], y2 = to[1];
      const dxDir = x2 >= x1 ? 1 : -1;
      const dy1 = lane - y1, dy2 = y2 - lane;
      const pts = [[x1, y1]];
      if (fromEdge === 'horizontal') {
        const xStart = x1 + dxDir * exitLead;
        pts.push([xStart, y1]);
        if (Math.abs(dy1) > 0.5) pts.push([xStart + dxDir * Math.abs(dy1), lane]);
      } else if (Math.abs(dy1) > 0.5) {
        const ch1 = Math.min(chamfer, Math.abs(dy1));
        const yTurn = lane - Math.sign(dy1) * ch1;
        if (Math.sign(yTurn - y1) === Math.sign(dy1) && Math.abs(yTurn - y1) >= 0.5) pts.push([x1, yTurn]);
        pts.push([x1 + dxDir * ch1, lane]);
      } else {
        pts.push([x1 + dxDir * exitLead, lane]);
      }

      if (toEdge === 'horizontal') {
        const xEntry = x2 - dxDir * entryLead;
        const xKnee = xEntry - dxDir * Math.abs(dy2);
        pts.push([xKnee, lane]);
        if (Math.abs(dy2) > 0.5) pts.push([xEntry, y2]);
        pts.push([x2, y2]);
      } else if (Math.abs(dy2) > 0.5) {
        const ch2 = Math.min(chamfer, Math.abs(dy2));
        pts.push([x2 - dxDir * ch2, lane]);
        const yAfter = lane + Math.sign(dy2) * ch2;
        if (Math.abs(y2 - yAfter) >= 0.5) pts.push([x2, yAfter]);
        pts.push([x2, y2]);
      } else {
        pts.push([x2 - dxDir * entryLead, lane], [x2, y2]);
      }
      fullPts = cleanPoints(pts);
    }

    // 若指定跨电源短跳线（staggeredJump），在主干直线段上自动切出错位过孔 + 底层短桥
    if (jump && isFinite(jump.axisStart) && isFinite(jump.axisEnd)) {
      const stag = (i % 2 === 0 ? 0 : num(jump.staggerMil, 22));
      const a0 = snap(jump.axisStart - stag, 2);
      const a1 = snap(jump.axisEnd + stag, 2);
      const holeMil = num(jump.holeMil, 12);
      const diameterMil = num(jump.diameterMil, 22);
      const splitAxis = orientation === 'vertical' ? 1 : 0; // 垂直河道沿 Y 切，水平河道沿 X 切
      const pStart = fullPts[0][splitAxis], pEnd = fullPts[fullPts.length - 1][splitAxis];
      const dirSign = pEnd >= pStart ? 1 : -1;
      const jEnter = dirSign > 0 ? Math.min(a0, a1) : Math.max(a0, a1);
      const jExit = dirSign > 0 ? Math.max(a0, a1) : Math.min(a0, a1);
      const ptEnter = orientation === 'vertical' ? [lane, jEnter] : [jEnter, lane];
      const ptExit = orientation === 'vertical' ? [lane, jExit] : [jExit, lane];
      const beforePts = [];
      const afterPts = [];
      for (const p of fullPts) {
        if ((p[splitAxis] - jEnter) * dirSign < -0.1) beforePts.push(p);
        if ((p[splitAxis] - jExit) * dirSign > 0.1) afterPts.push(p);
      }
      beforePts.push(ptEnter);
      afterPts.unshift(ptExit);
      routes.push({ net, layer, widthMil: w, points: cleanPoints(beforePts) });
      routes.push({ net, layer: jumpLayer, widthMil: w, points: cleanPoints([ptEnter, ptExit]) });
      routes.push({ net, layer, widthMil: w, points: cleanPoints(afterPts) });
      vias.push({ net, x: ptEnter[0], y: ptEnter[1], holeMil, diameterMil });
      vias.push({ net, x: ptExit[0], y: ptExit[1], holeMil, diameterMil });
    } else {
      routes.push({ net, layer, widthMil: w, points: fullPts });
    }
  }

  return { ok: true, routes, vias, lanes };
}

// ---------- 严格 0/45/90/135° 角度与钝角转弯检验 ----------
function verify45Angles(routes, tolDeg = 0.25) {
  const errors = [];
  for (let ri = 0; ri < (routes || []).length; ri++) {
    const r = routes[ri];
    const pts = r.points || [];
    let prevDir = null;
    for (let i = 1; i < pts.length; i++) {
      const x1 = pts[i - 1][0], y1 = pts[i - 1][1], x2 = pts[i][0], y2 = pts[i][1];
      const len = Math.hypot(x2 - x1, y2 - y1);
      if (len < 0.05) {
        errors.push({ type: 'zero-length', net: r.net, routeIndex: ri, segIndex: i - 1 });
        continue;
      }
      const ang = ((Math.atan2(y2 - y1, x2 - x1) * 180 / Math.PI) % 360 + 360) % 360;
      const k = Math.round(ang / 45);
      const rem = Math.abs(ang - k * 45);
      if (rem > tolDeg) {
        errors.push({ type: 'illegal-angle', net: r.net, routeIndex: ri, segIndex: i - 1, angleDeg: snap(ang, 2) });
      }
      const dir = ((k % 8) + 8) % 8;
      if (prevDir != null) {
        let diff = Math.abs(dir - prevDir) % 8;
        if (diff > 4) diff = 8 - diff;
        if (diff > 1) {
          errors.push({ type: 'sharp-turn', net: r.net, routeIndex: ri, vertexIndex: i - 1, turnDeg: diff * 45 });
        }
      }
      prevDir = dir;
    }
  }
  return errors;
}

// ---------- 0.01mil 精确连续几何批量 DRC 校验器（v3.3 + v5.1 同源） ----------
function verifyBatchGeometry(board, routes, vias, opts = {}) {
  const minGap = num(opts.minGapMil, 6.0);
  const holeToHoleMil = num(opts.holeToHoleMil, 12.0);
  const edgeGap = num(opts.edgeGapMil, 12.0);
  const bottomMaxJumperMil = num(opts.bottomMaxJumperMil, 220);
  const signalMaxVias = num(opts.signalMaxViasPerNet, 2);

  const pads = ((board && board.pads) || []).map(normalizePad);
  const existLines = (board && board.lines) || [];
  const existVias = (board && board.vias) || [];
  const keepouts = (board && board.keepouts) || [];
  const box = (board && board.boardBox) || null;

  const errors = [];
  const warnings = [];

  for (const ae of verify45Angles(routes)) errors.push(ae);

  const newSegs = [];
  const botLenByNet = {};
  for (let ri = 0; ri < (routes || []).length; ri++) {
    const r = routes[ri];
    const pts = r.points || [];
    const w = num(r.widthMil, 6);
    const lyr = num(r.layer, 1);
    for (let i = 1; i < pts.length; i++) {
      const s = { net: String(r.net), layer: lyr, w, x1: pts[i - 1][0], y1: pts[i - 1][1], x2: pts[i][0], y2: pts[i][1], ri };
      newSegs.push(s);
      if (lyr === 2) {
        const len = Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
        botLenByNet[s.net] = (botLenByNet[s.net] || 0) + len;
      }
      if (box) {
        const dEdge = Math.min(
          Math.min(s.x1, s.x2) - box.minX,
          box.maxX - Math.max(s.x1, s.x2),
          Math.min(s.y1, s.y2) - box.minY,
          box.maxY - Math.max(s.y1, s.y2)
        ) - w / 2;
        if (dEdge < edgeGap - 0.01) {
          errors.push({ type: 'board-edge', net: s.net, layer: lyr, gapMil: snap(dEdge, 2), requiredMil: edgeGap });
        }
      }
      for (const ko of keepouts) {
        const kLayers = Array.isArray(ko.layers) ? ko.layers : (ko.layer != null ? [ko.layer] : [1, 2]);
        if (!kLayers.includes(lyr)) continue;
        const kb = { minX: num(ko.minX, ko.x1), maxX: num(ko.maxX, ko.x2), minY: num(ko.minY, ko.y1), maxY: num(ko.maxY, ko.y2) };
        const d = segBoxDist(s.x1, s.y1, s.x2, s.y2, kb) - w / 2;
        if (d < 0.01) errors.push({ type: 'keepout', net: s.net, layer: lyr, keepout: ko.name || 'KEEPOUT', gapMil: snap(d, 2) });
      }
      for (const p of pads) {
        if (p.net === s.net) continue;
        if (!p.isThroughHole && !p.layerIds.includes(lyr)) continue;
        const d = segBoxDist(s.x1, s.y1, s.x2, s.y2, p.box) - w / 2;
        if (d < minGap - 0.01) {
          errors.push({ type: 'seg-pad', net: s.net, other: p.des + '.' + p.pad + '(' + p.net + ')', layer: lyr, gapMil: snap(d, 2) });
        }
      }
      for (const ex of existLines) {
        if (ex.net === s.net || num(ex.layer, 1) !== lyr) continue;
        const exW = num(ex.width, num(ex.widthMil, 6));
        const d = segSegDist(s.x1, s.y1, s.x2, s.y2, ex.x1, ex.y1, ex.x2, ex.y2) - (w + exW) / 2;
        if (d < minGap - 0.01) {
          errors.push({ type: 'seg-exist-seg', net: s.net, other: ex.net, layer: lyr, gapMil: snap(d, 2) });
        }
      }
      for (const ev of existVias) {
        if (ev.net === s.net) continue;
        const evD = num(ev.diameter, num(ev.diameterMil, 20));
        const d = ptSegDist(ev.x, ev.y, s.x1, s.y1, s.x2, s.y2) - (w + evD) / 2;
        if (d < minGap - 0.01) {
          errors.push({ type: 'seg-exist-via', net: s.net, other: ev.net, layer: lyr, gapMil: snap(d, 2) });
        }
      }
    }
  }

  for (let i = 0; i < newSegs.length; i++) {
    const a = newSegs[i];
    for (let j = i + 1; j < newSegs.length; j++) {
      const b = newSegs[j];
      if (a.net === b.net || a.layer !== b.layer) continue;
      const d = segSegDist(a.x1, a.y1, a.x2, a.y2, b.x1, b.y1, b.x2, b.y2) - (a.w + b.w) / 2;
      if (d < minGap - 0.01) {
        errors.push({ type: 'seg-seg', net: a.net, other: b.net, layer: a.layer, gapMil: snap(d, 2) });
      }
    }
  }

  const viasByNet = {};
  const newVias = (vias || []).map((v) => ({
    net: String(v.net), x: num(v.x, 0), y: num(v.y, 0),
    hole: num(v.holeMil, num(v.hole, 12)), dia: num(v.diameterMil, num(v.diameter, 20)),
  }));
  for (let i = 0; i < newVias.length; i++) {
    const v = newVias[i];
    viasByNet[v.net] = (viasByNet[v.net] || 0) + 1;
    const vr = v.dia / 2, hr = v.hole / 2;
    for (const p of pads) {
      if (p.net === v.net) continue;
      const d = ptBoxDist(v.x, v.y, p.box) - vr;
      if (d < minGap - 0.01) errors.push({ type: 'via-pad', net: v.net, other: p.des + '.' + p.pad, gapMil: snap(d, 2) });
      if (p.isThroughHole && p.holeDia > 0) {
        const h2h = Math.hypot(v.x - p.x, v.y - p.y) - hr - p.holeDia / 2;
        if (h2h < holeToHoleMil - 0.01) errors.push({ type: 'via-pad-hole', net: v.net, other: p.des + '.' + p.pad, gapMil: snap(h2h, 2) });
      }
    }
    for (const s of newSegs) {
      if (s.net === v.net) continue;
      const d = ptSegDist(v.x, v.y, s.x1, s.y1, s.x2, s.y2) - vr - s.w / 2;
      if (d < minGap - 0.01) errors.push({ type: 'via-seg', net: v.net, other: s.net, layer: s.layer, gapMil: snap(d, 2) });
    }
    for (const ex of existLines) {
      if (ex.net === v.net) continue;
      const exW = num(ex.width, num(ex.widthMil, 6));
      const d = ptSegDist(v.x, v.y, ex.x1, ex.y1, ex.x2, ex.y2) - vr - exW / 2;
      if (d < minGap - 0.01) errors.push({ type: 'via-exist-seg', net: v.net, other: ex.net, gapMil: snap(d, 2) });
    }
    for (const ev of existVias) {
      const dc = Math.hypot(v.x - ev.x, v.y - ev.y);
      const h2h = dc - hr - num(ev.hole, num(ev.holeMil, 12)) / 2;
      if (h2h < holeToHoleMil - 0.01) errors.push({ type: 'via-exist-hole', net: v.net, other: ev.net, gapMil: snap(h2h, 2) });
      if (ev.net !== v.net) {
        const cg = dc - vr - num(ev.diameter, num(ev.diameterMil, 20)) / 2;
        if (cg < minGap - 0.01) errors.push({ type: 'via-exist-via', net: v.net, other: ev.net, gapMil: snap(cg, 2) });
      }
    }
    for (let j = i + 1; j < newVias.length; j++) {
      const o = newVias[j];
      const dc = Math.hypot(v.x - o.x, v.y - o.y);
      const h2h = dc - hr - o.hole / 2;
      if (h2h < holeToHoleMil - 0.01) errors.push({ type: 'via-via-hole', net: v.net, other: o.net, gapMil: snap(h2h, 2) });
      if (o.net !== v.net) {
        const cg = dc - vr - o.dia / 2;
        if (cg < minGap - 0.01) errors.push({ type: 'via-via', net: v.net, other: o.net, gapMil: snap(cg, 2) });
      }
    }
  }

  for (const [net, len] of Object.entries(botLenByNet)) {
    if (len > bottomMaxJumperMil) warnings.push({ type: 'bottom-jumper-long', net, lengthMil: snap(len, 1), limitMil: bottomMaxJumperMil });
  }
  for (const [net, cnt] of Object.entries(viasByNet)) {
    if (cnt > signalMaxVias && !/^(3V3|5V|VCC|VDD|GND)/i.test(net)) {
      warnings.push({ type: 'via-budget', net, vias: cnt, limit: signalMaxVias });
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    stats: {
      routes: (routes || []).length,
      segments: newSegs.length,
      vias: newVias.length,
      bottomLengthByNet: botLenByNet,
      viasByNet,
    },
  };
}

// ---------- 孤立 SMD GND 焊盘安全落孔几何搜索器（v3.3 solve_9_gnd_pads.js 固化版） ----------
// 对被顶层密脚总线合围的贴片地焊盘，按严格安全余量做局部径向 + 45° 折线搜索（绝不盲目盘中孔）。
function solveIsolatedGndPads(board, targetPads, opts = {}) {
  const gndNet = String(opts.gndNet || 'GND');
  const viaHole = num(opts.holeMil, 12);
  const viaDia = num(opts.diameterMil, 20);
  const stubW = num(opts.stubWidthMil, 16);
  const minStubW = num(opts.minStubWidthMil, 10);
  const padClr = num(opts.padClearanceMil, 6.5);
  const lineClrL1 = num(opts.lineClearanceL1Mil, 6.5);
  const lineClrL2 = num(opts.lineClearanceL2Mil, 10.0);
  const holeGap = num(opts.holeToHoleMil, 13.0);
  const maxSearchRadius = num(opts.maxSearchRadiusMil, 120);
  const edgeMargin = num(opts.edgeMarginMil, 20);

  const viaR = viaDia / 2, holeR = viaHole / 2;
  const pads = ((board && board.pads) || []).map(normalizePad);
  const existLines = ((board && board.lines) || []).map((l) => ({
    net: String(l.net || ''), layer: num(l.layer, 1), w: num(l.width, num(l.widthMil, 6)),
    x1: num(l.x1, l.sx), y1: num(l.y1, l.sy), x2: num(l.x2, l.ex), y2: num(l.y2, l.ey),
  }));
  const existVias = ((board && board.vias) || []).map((v) => ({
    net: String(v.net || ''), x: num(v.x, 0), y: num(v.y, 0),
    hole: num(v.hole, num(v.holeMil, 12)), dia: num(v.diameter, num(v.diameterMil, 20)),
  }));
  const keepouts = (board && board.keepouts) || [];
  const box = (board && board.boardBox) || null;

  const placedVias = [];
  const placedSegs = [];
  const routes = [];
  const vias = [];
  const solved = [];
  const failed = [];

  function evalVia(vx, vy, ownPad) {
    if (box && (vx < box.minX + edgeMargin || vx > box.maxX - edgeMargin || vy < box.minY + edgeMargin || vy > box.maxY - edgeMargin)) {
      return { ok: false };
    }
    for (const ko of keepouts) {
      const kb = { minX: num(ko.minX, ko.x1), maxX: num(ko.maxX, ko.x2), minY: num(ko.minY, ko.y1), maxY: num(ko.maxY, ko.y2) };
      if (ptBoxDist(vx, vy, kb) < viaR + padClr) return { ok: false };
    }
    let minClr = 999;
    for (const p of pads) {
      const dPad = ptBoxDist(vx, vy, p.box);
      if (p.net !== gndNet) {
        const c1 = dPad - viaR;
        if (c1 < padClr) return { ok: false };
        if (p.isThroughHole && p.holeDia > 0 && Math.hypot(vx - p.x, vy - p.y) - holeR - p.holeDia / 2 < holeGap) return { ok: false };
        minClr = Math.min(minClr, c1);
      } else {
        if (p.isThroughHole && Math.hypot(vx - p.x, vy - p.y) - holeR - p.holeDia / 2 < holeGap) return { ok: false };
        if (ownPad && p.des === ownPad.des && p.pad === ownPad.pad && dPad < 5.0) return { ok: false }; // 禁止盘中孔
      }
    }
    for (const v of existVias.concat(placedVias)) {
      const dc = Math.hypot(vx - v.x, vy - v.y);
      if (dc - holeR - v.hole / 2 < holeGap) return { ok: false };
      if (v.net !== gndNet) {
        const cg = dc - viaR - v.dia / 2;
        if (cg < padClr) return { ok: false };
        minClr = Math.min(minClr, cg);
      }
    }
    for (const l of existLines.concat(placedSegs)) {
      if (l.net === gndNet) continue;
      const d = ptSegDist(vx, vy, l.x1, l.y1, l.x2, l.y2) - viaR - l.w / 2;
      const req = l.layer === 2 ? lineClrL2 : lineClrL1;
      if (d < req) return { ok: false };
      minClr = Math.min(minClr, d);
    }
    return { ok: true, minClr };
  }

  function polyClear(pts, layer, w) {
    const hw = w / 2;
    for (let i = 1; i < pts.length; i++) {
      const [x1, y1] = pts[i - 1], [x2, y2] = pts[i];
      for (const p of pads) {
        if (p.net === gndNet) continue;
        if (!p.isThroughHole && !p.layerIds.includes(layer)) continue;
        if (segBoxDist(x1, y1, x2, y2, p.box) - hw < padClr) return false;
      }
      for (const l of existLines.concat(placedSegs)) {
        if (l.net === gndNet || l.layer !== layer) continue;
        if (segSegDist(x1, y1, x2, y2, l.x1, l.y1, l.x2, l.y2) - hw - l.w / 2 < lineClrL1) return false;
      }
      for (const v of existVias.concat(placedVias)) {
        if (v.net === gndNet) continue;
        if (ptSegDist(v.x, v.y, x1, y1, x2, y2) - hw - v.dia / 2 < padClr) return false;
      }
    }
    return true;
  }

  const dirs8 = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
  const widthsToTry = Array.from(new Set([stubW, Math.max(minStubW, 12), minStubW])).sort((a, b) => b - a);

  for (const rawTarget of targetPads || []) {
    const tp = normalizePad(rawTarget);
    const lyr = tp.layerIds[0] || 1;
    let best = null;
    // 1) 8 方向直线逃逸（最简、最短、无拐角）
    for (let rad = 20; rad <= maxSearchRadius; rad += 6) {
      for (const [dx, dy] of dirs8) {
        const scale = (dx !== 0 && dy !== 0) ? Math.SQRT1_2 : 1;
        const vx = snap(tp.x + dx * scale * rad, 2);
        const vy = snap(tp.y + dy * scale * rad, 2);
        const ev = evalVia(vx, vy, tp);
        if (!ev.ok) continue;
        for (const w of widthsToTry) {
          const pts = cleanPoints([[tp.x, tp.y], [vx, vy]]);
          if (!polyClear(pts, lyr, w)) continue;
          const score = rad - Math.min(ev.minClr, 25) * 0.4 - (w - minStubW) * 0.5;
          if (!best || score < best.score) best = { vx, vy, pts, w, minClr: ev.minClr, dist: rad, score };
          break;
        }
      }
      if (best && rad >= best.dist + 18) break;
    }
    // 2) 若直线被堵，尝试 2 段 45° 折线（doglegH / doglegV）绕入邻近空腔（如 QFP 腹腔）
    if (!best) {
      for (let gx = -maxSearchRadius; gx <= maxSearchRadius; gx += 12) {
        for (let gy = -maxSearchRadius; gy <= maxSearchRadius; gy += 12) {
          const dist = Math.hypot(gx, gy);
          if (dist < 24 || dist > maxSearchRadius) continue;
          const vx = snap(tp.x + gx, 2), vy = snap(tp.y + gy, 2);
          const ev = evalVia(vx, vy, tp);
          if (!ev.ok) continue;
          for (const w of widthsToTry) {
            for (const pts of [doglegH(tp.x, tp.y, vx, vy, 0), doglegV(tp.x, tp.y, vx, vy, 0)]) {
              if (!polyClear(pts, lyr, w)) continue;
              const score = dist + 15 - Math.min(ev.minClr, 25) * 0.4 - (w - minStubW) * 0.5;
              if (!best || score < best.score) best = { vx, vy, pts, w, minClr: ev.minClr, dist, score };
            }
            if (best) break;
          }
        }
      }
    }
    if (best) {
      routes.push({ net: gndNet, layer: lyr, widthMil: best.w, points: best.pts });
      vias.push({ net: gndNet, x: best.vx, y: best.vy, holeMil: viaHole, diameterMil: viaDia });
      placedVias.push({ net: gndNet, x: best.vx, y: best.vy, hole: viaHole, dia: viaDia });
      for (let i = 1; i < best.pts.length; i++) {
        placedSegs.push({ net: gndNet, layer: lyr, w: best.w, x1: best.pts[i - 1][0], y1: best.pts[i - 1][1], x2: best.pts[i][0], y2: best.pts[i][1] });
      }
      solved.push({ pad: tp.des + '.' + tp.pad, via: [best.vx, best.vy], widthMil: best.w, minClearanceMil: snap(best.minClr, 2) });
    } else {
      failed.push({ pad: tp.des + '.' + tp.pad, x: tp.x, y: tp.y, reason: 'no-collision-free-via-within-' + maxSearchRadius + 'mil' });
    }
  }

  return { ok: failed.length === 0, solved, failed, routes, vias };
}

module.exports = {
  snap,
  cleanPoints,
  doglegH,
  doglegV,
  chamferHV,
  chamferVH,
  ptSegDist,
  ptBoxDist,
  segSegDist,
  segBoxDist,
  buildParallelRiver,
  verify45Angles,
  verifyBatchGeometry,
  solveIsolatedGndPads,
};
