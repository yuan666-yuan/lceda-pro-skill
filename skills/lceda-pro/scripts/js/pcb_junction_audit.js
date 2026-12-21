// lceda-pro skill / pcb_junction_audit.js (v5.4) — 同网弱接头、残尾/悬空枝、回头线与孤立过孔离线审计（零依赖 Node）
//
// 为什么需要它（独立于官方 DRC）：
//   1) 同网弱接头（weakJunction）：同层同网两条走线（或走线接焊盘/过孔）中心线未对齐，仅靠圆端帽擦边重叠，
//      官方 DRC 与飞线都会判“连通通过”，但实际铜颈极细，过流会发热烧断或制板蚀刻断线。
//   2) 整板残尾/悬空枝/回头线（danglingStub）：改线、移件或新旧线自动合并后遗留的短残尾、重叠回头线，DRC 不报。
//   3) 疑似无用过孔提示（isolatedVia，仅候选）：仅在过孔无连接走线且未落在焊盘上时提醒人工核实（绝不盲删散热/缝合/测试孔）。
//
// 输入支持（自动识别单位）：
//   - mil 模式（默认，兼容 pcb_route_plan routeContext / pcb_route routes / pcb_review 几何）：
//       { units?: "mil", lines: [{id?,net,layer,x1,y1,x2,y2,width}], pads?: [{id?,net,layer?,layerIds?,x,y,width,height,rotation?,shape?}], vias?: [{id?,net,x,y,diameter,layers?}] }
//   - mm 归一化模式：
//       { units: "mm", objects: [{id,type:"line"|"via"|"pad",net,layers:[...], ...}] }
//
// 用法：
//   node scripts/js/pcb_junction_audit.js input.json [--output report.json]
'use strict';

const fs = require('fs');
const MM_PER_MIL = 0.0254;
const round = (v, p) => Math.round(v * 10 ** (p || 4)) / 10 ** (p || 4);

function isFiniteNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function dist2D(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

function pointOnSeg(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  let t = l2 > 1e-30 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2 : 0;
  if (t < 0) t = 0; else if (t > 1) t = 1;
  return [a[0] + t * dx, a[1] + t * dy];
}

function segSegDist(a, b, c, d) {
  const ux = b[0] - a[0], uy = b[1] - a[1];
  const vx = d[0] - c[0], vy = d[1] - c[1];
  const wx = c[0] - a[0], wy = c[1] - a[1];
  const den = ux * vy - uy * vx;
  if (Math.abs(den) > 1e-15) {
    const t = (wx * vy - wy * vx) / den;
    const u = (wx * uy - wy * ux) / den;
    if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return 0;
  }
  return Math.min(
    dist2D(a, pointOnSeg(a, c, d)),
    dist2D(b, pointOnSeg(b, c, d)),
    dist2D(c, pointOnSeg(c, a, b)),
    dist2D(d, pointOnSeg(d, a, b))
  );
}

function closestLinePoints(p, q) {
  const cands = [
    [p.a, pointOnSeg(p.a, q.a, q.b)],
    [p.b, pointOnSeg(p.b, q.a, q.b)],
    [pointOnSeg(q.a, p.a, p.b), q.a],
    [pointOnSeg(q.b, p.a, p.b), q.b],
  ];
  let best = cands[0], bestD = dist2D(best[0], best[1]);
  for (let i = 1; i < cands.length; i++) {
    const d = dist2D(cands[i][0], cands[i][1]);
    if (d < bestD) { best = cands[i]; bestD = d; }
  }
  return best;
}

function padLocal(pad, pt) {
  const rad = ((pad.rotationDeg || 0) * Math.PI) / 180;
  const x = pt[0] - pad.center[0], y = pt[1] - pad.center[1];
  const c = Math.cos(rad), s = Math.sin(rad);
  return [x * c + y * s, -x * s + y * c];
}

// 线段到旋转焊盘（circle / oval / rect）的精确距离（支持内缩 inset）
function padSegDist(pad, a, b, inset) {
  const ins = inset || 0;
  const la = padLocal(pad, a), lb = padLocal(pad, b);
  const w = Math.max(1e-6, pad.size[0] - 2 * ins);
  const h = Math.max(1e-6, pad.size[1] - 2 * ins);
  if (pad.shape === 'circle') {
    return Math.max(0, dist2D([0, 0], pointOnSeg([0, 0], la, lb)) - w / 2);
  }
  if (pad.shape === 'oval') {
    const c = w < h ? [0, -(h - w) / 2] : [-(w - h) / 2, 0];
    const d = w < h ? [0, (h - w) / 2] : [(w - h) / 2, 0];
    return Math.max(0, segSegDist(la, lb, c, d) - Math.min(w, h) / 2);
  }
  if ((Math.abs(la[0]) <= w / 2 && Math.abs(la[1]) <= h / 2) ||
      (Math.abs(lb[0]) <= w / 2 && Math.abs(lb[1]) <= h / 2)) return 0;
  const corners = [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]];
  let best = Infinity;
  for (let i = 0; i < 4; i++) {
    const d = segSegDist(la, lb, corners[i], corners[(i + 1) % 4]);
    if (d < best) best = d;
  }
  return best;
}

function commonLayer(p, q) {
  for (let i = 0; i < p.layers.length; i++) {
    if (q.layers.indexOf(p.layers[i]) >= 0) return true;
  }
  return false;
}

// 将多种输入统一归一化为 mm 内部对象列表
function normalizeInput(raw) {
  const data = (raw && raw.value) ? raw.value : (raw && raw.data ? raw.data : raw);
  if (!data || typeof data !== 'object') throw new Error('输入必须是 JSON 对象');
  const objects = [];
  const skipped = [];
  const ids = new Set();
  const addId = (id) => {
    let k = String(id || ('obj_' + (objects.length + skipped.length + 1)));
    while (ids.has(k)) k += '_' + (objects.length + 1);
    ids.add(k);
    return k;
  };

  // 格式 A：标准 mm objects 数组
  if (Array.isArray(data.objects)) {
    const scale = data.units === 'mil' ? MM_PER_MIL : 1;
    for (const o of data.objects) {
      if (!o || typeof o !== 'object') continue;
      const id = addId(o.id);
      const t = o.type;
      if (t !== 'line' && t !== 'via' && t !== 'pad') {
        skipped.push({ id, reason: '暂不支持的图元类型：' + t });
        continue;
      }
      if (t === 'pad' && !['circle', 'rect', 'oval'].includes(o.shape || 'rect')) {
        skipped.push({ id, reason: '自定义异形焊盘请人工复核：' + o.shape });
        continue;
      }
      const net = String(o.net || '');
      const layers = (Array.isArray(o.layers) && o.layers.length ? o.layers : ['L1']).map(String);
      if (t === 'line') {
        const a = [Number(o.a[0]) * scale, Number(o.a[1]) * scale];
        const b = [Number(o.b[0]) * scale, Number(o.b[1]) * scale];
        const width = Number(o.width) * scale;
        if (!isFiniteNum(a[0]) || !isFiniteNum(b[0]) || !(width > 0) || dist2D(a, b) < 1e-9) continue;
        objects.push({ id, type: 'line', net, layers: [layers[0]], a, b, width });
      } else if (t === 'via') {
        const center = [Number(o.center[0]) * scale, Number(o.center[1]) * scale];
        const diameter = Number(o.diameter) * scale;
        if (!isFiniteNum(center[0]) || !(diameter > 0)) continue;
        objects.push({ id, type: 'via', net, layers, center, diameter });
      } else {
        const center = [Number(o.center[0]) * scale, Number(o.center[1]) * scale];
        const size = [Number(o.size[0]) * scale, Number(o.size[1]) * scale];
        const rotationDeg = Number(o.rotation_deg != null ? o.rotation_deg : (o.rotationDeg || 0));
        if (!isFiniteNum(center[0]) || !(size[0] > 0) || !(size[1] > 0)) continue;
        objects.push({ id, type: 'pad', net, layers, center, size, shape: o.shape || 'rect', rotationDeg });
      }
    }
    return { objects, skipped, sourceUnits: data.units || 'mm' };
  }

  // 格式 B：lceda-pro routeContext / pcb_route / pcb_review（默认 mil）
  const rc = data.routeContext || data;
  const isMm = data.units === 'mm' || data.unit === 'mm';
  const scale = isMm ? 1 : MM_PER_MIL;
  const copperLayers = (Array.isArray(data.layers) && data.layers.length ? data.layers : [1, 2]).map((l) => 'L' + Number(l));

  const rawLines = Array.isArray(rc.lines) ? rc.lines : [];
  for (let i = 0; i < rawLines.length; i++) {
    const l = rawLines[i];
    if (!l) continue;
    let a, b, width;
    if (Array.isArray(l.start_mm) && Array.isArray(l.end_mm)) {
      a = [Number(l.start_mm[0]), Number(l.start_mm[1])];
      b = [Number(l.end_mm[0]), Number(l.end_mm[1])];
      width = Number(l.width_mm || 0.1524);
    } else {
      a = [Number(l.x1) * scale, Number(l.y1) * scale];
      b = [Number(l.x2) * scale, Number(l.y2) * scale];
      width = Number(l.width != null ? l.width : (l.widthMil || 6)) * scale;
    }
    if (!isFiniteNum(a[0]) || !isFiniteNum(b[0]) || !(width > 0) || dist2D(a, b) < 1e-9) continue;
    objects.push({ id: addId(l.id || l.pid || ('line_' + i)), type: 'line', net: String(l.net || ''), layers: ['L' + Number(l.layer || 1)], a, b, width });
  }
  if (Array.isArray(data.routes)) {
    for (let ri = 0; ri < data.routes.length; ri++) {
      const r = data.routes[ri];
      if (!r || !Array.isArray(r.points)) continue;
      const width = Number(r.widthMil || r.width || 6) * scale;
      for (let k = 1; k < r.points.length; k++) {
        const p0 = Array.isArray(r.points[k - 1]) ? r.points[k - 1] : [r.points[k - 1].x, r.points[k - 1].y];
        const p1 = Array.isArray(r.points[k]) ? r.points[k] : [r.points[k].x, r.points[k].y];
        const a = [Number(p0[0]) * scale, Number(p0[1]) * scale];
        const b = [Number(p1[0]) * scale, Number(p1[1]) * scale];
        if (dist2D(a, b) < 1e-9) continue;
        objects.push({ id: addId('rt_' + ri + '_' + k), type: 'line', net: String(r.net || ''), layers: ['L' + Number(r.layer || 1)], a, b, width });
      }
    }
  }
  const rawVias = Array.isArray(rc.vias) ? rc.vias : [];
  for (let i = 0; i < rawVias.length; i++) {
    const v = rawVias[i];
    if (!v) continue;
    const center = [Number(v.x) * scale, Number(v.y) * scale];
    const diameter = Number(v.diameter != null ? v.diameter : (v.diameterMil || 20)) * scale;
    if (!isFiniteNum(center[0]) || !(diameter > 0)) continue;
    const vLayers = Array.isArray(v.layers) && v.layers.length ? v.layers.map((l) => 'L' + Number(l)) : copperLayers;
    objects.push({ id: addId(v.id || v.pid || ('via_' + i)), type: 'via', net: String(v.net || ''), layers: vLayers, center, diameter });
  }
  const rawPads = Array.isArray(rc.pads) ? rc.pads : [];
  for (let i = 0; i < rawPads.length; i++) {
    const p = rawPads[i];
    if (!p) continue;
    const center = [Number(p.x) * scale, Number(p.y) * scale];
    let pw = p.width != null ? Number(p.width) : (p.w != null ? Number(p.w) : (p.box ? p.box.maxX - p.box.minX : 20));
    let ph = p.height != null ? Number(p.height) : (p.h != null ? Number(p.h) : (p.box ? p.box.maxY - p.box.minY : 20));
    pw *= scale; ph *= scale;
    if (!isFiniteNum(center[0]) || !(pw > 0) || !(ph > 0)) continue;
    const pLayers = Array.isArray(p.layerIds) && p.layerIds.length
      ? p.layerIds.map((l) => 'L' + Number(l))
      : (Number(p.layer) === 12 ? copperLayers : ['L' + Number(p.layer || 1)]);
    const shape = p.shape === 'circle' || p.shape === 'oval' ? p.shape : 'rect';
    objects.push({
      id: addId(p.id || ((p.comp || p.designator || 'P') + '.' + (p.pad || p.padNumber || i))),
      type: 'pad', net: String(p.net || ''), layers: pLayers,
      center, size: [pw, ph], shape, rotationDeg: Number(p.rotation || p.rotationDeg || 0),
    });
  }
  return { objects, skipped, sourceUnits: isMm ? 'mm' : 'mil' };
}

function isStrongJoin(p, q, tolMm, marginMm) {
  if (!commonLayer(p, q)) return false;
  if (p.type === 'line' && q.type === 'line') {
    return segSegDist(p.a, p.b, q.a, q.b) <= tolMm;
  }
  if (p.type === 'line' || q.type === 'line') {
    const ln = p.type === 'line' ? p : q;
    const obj = p.type === 'line' ? q : p;
    if (obj.type === 'via') {
      const r = obj.diameter / 2, half = ln.width / 2;
      const d = dist2D(obj.center, pointOnSeg(obj.center, ln.a, ln.b));
      return d <= Math.max(tolMm, r - Math.min(r, half) - marginMm);
    }
    const inset = Math.min(marginMm, Math.min(obj.size[0], obj.size[1]) / 4);
    return padSegDist(obj, ln.a, ln.b, inset) <= tolMm;
  }
  if ((p.type === 'via' && q.type === 'pad') || (p.type === 'pad' && q.type === 'via')) {
    const via = p.type === 'via' ? p : q;
    const pad = p.type === 'pad' ? p : q;
    const inset = Math.min(marginMm, Math.min(pad.size[0], pad.size[1]) / 4);
    return padSegDist(pad, via.center, via.center, inset) <= tolMm;
  }
  return false;
}

// 检查 p 与 q 是否已在局部半径内通过其他强连接图元正常连通（排除附带重叠误报）
function hasLocalStrongPath(sameNetObjs, p, q, midpoint, tolMm, marginMm, radiusMm) {
  const nearby = [];
  for (const obj of sameNetObjs) {
    if (!commonLayer(p, obj)) continue;
    let d;
    if (obj.type === 'line') d = dist2D(midpoint, pointOnSeg(midpoint, obj.a, obj.b));
    else if (obj.type === 'via') d = dist2D(midpoint, obj.center) - obj.diameter / 2;
    else d = padSegDist(obj, midpoint, midpoint, 0);
    if (d <= radiusMm) nearby.push(obj);
  }
  const seen = new Set([p.id]);
  const stack = [p];
  while (stack.length) {
    const cur = stack.pop();
    for (const nxt of nearby) {
      if (seen.has(nxt.id)) continue;
      if (isStrongJoin(cur, nxt, tolMm, marginMm)) {
        if (nxt.id === q.id) return true;
        seen.add(nxt.id);
        stack.push(nxt);
      }
    }
  }
  return false;
}

function auditJunctionsAndStubs(input, opts) {
  const o = Object.assign({
    toleranceMm: 0.003,
    nearGapMm: 0.01,
    landingMarginMm: 0.02,
    localRadiusMm: 0.65,
    stubToleranceMm: 0.05,
    checkStubs: true,
    checkIsolatedVias: true,
  }, opts || {});

  const { objects, skipped, sourceUnits } = normalizeInput(input);
  const byNet = new Map();
  for (const obj of objects) {
    if (!obj.net) continue;
    if (!byNet.has(obj.net)) byNet.set(obj.net, []);
    byNet.get(obj.net).push(obj);
  }

  // 1) 同网弱接头 / 边缘擦边搭接审计
  const weakJunctions = [];
  let incidentalExcluded = 0;

  for (const [net, netObjs] of byNet.entries()) {
    const lines = netObjs.filter((x) => x.type === 'line');
    const nonLines = netObjs.filter((x) => x.type !== 'line');
    for (let i = 0; i < lines.length; i++) {
      const ln = lines[i];
      const others = lines.slice(0, i).concat(nonLines);
      for (const obj of others) {
        if (!commonLayer(ln, obj)) continue;
        if (isStrongJoin(ln, obj, o.toleranceMm, o.landingMarginMm)) continue;
        let a, b, d, gap;
        if (obj.type === 'line') {
          [a, b] = closestLinePoints(ln, obj);
          d = segSegDist(ln.a, ln.b, obj.a, obj.b);
          gap = d - (ln.width + obj.width) / 2;
        } else {
          b = obj.center;
          a = pointOnSeg(b, ln.a, ln.b);
          d = dist2D(a, b);
          gap = obj.type === 'via'
            ? (d - obj.diameter / 2 - ln.width / 2)
            : (padSegDist(obj, ln.a, ln.b, 0) - ln.width / 2);
        }
        if (gap > o.nearGapMm) continue;
        const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        if (hasLocalStrongPath(netObjs, ln, obj, mid, o.toleranceMm, o.landingMarginMm, o.localRadiusMm)) {
          incidentalExcluded += 1;
          continue;
        }
        weakJunctions.push({
          type: 'line-' + obj.type,
          net,
          layer: ln.layers[0],
          objects: [ln.id, obj.id],
          nearPointsMm: [[round(a[0], 4), round(a[1], 4)], [round(b[0], 4), round(b[1], 4)]],
          centerlineDistanceMm: round(d, 4),
          copperGapMm: round(gap, 4),
          interpretation: gap <= 0 ? 'edge_overlap' : 'near_gap',
          message: '网络 ' + net + '（' + ln.layers[0] + '）图元 ' + ln.id + ' 与 ' + obj.id + ' 仅边缘擦边/近距未对齐中心线（中心距 ' + round(d, 3) + 'mm，铜隙 ' + round(gap, 3) + 'mm），存在细颈弱接头风险',
        });
      }
    }
  }

  // 2) 整板同网同层残尾 / 悬空枝 / 重复回头线扫描
  const danglingStubs = [];
  const redundantLines = [];
  const isolatedVias = [];

  if (o.checkStubs) {
    const tol = o.stubToleranceMm;
    for (const [net, netObjs] of byNet.entries()) {
      const pads = netObjs.filter((x) => x.type === 'pad');
      const vias = netObjs.filter((x) => x.type === 'via');
      const linesByLayer = new Map();
      for (const x of netObjs) {
        if (x.type !== 'line') continue;
        const l = x.layers[0];
        if (!linesByLayer.has(l)) linesByLayer.set(l, []);
        linesByLayer.get(l).push(x);
      }
      const isTerminal = (pt, layer) => {
        for (const p of pads) {
          if (p.layers.indexOf(layer) < 0) continue;
          if (padSegDist(p, pt, pt, 0) <= tol) return true;
        }
        for (const v of vias) {
          if (v.layers.indexOf(layer) < 0) continue;
          if (dist2D(pt, v.center) <= v.diameter / 2 + tol) return true;
        }
        return false;
      };

      for (const [layer, lns] of linesByLayer.entries()) {
        // 2a) 重叠/重复回头线（两段同网同层共线高度重叠）
        for (let i = 0; i < lns.length; i++) {
          for (let j = i + 1; j < lns.length; j++) {
            const p = lns[i], q = lns[j];
            const da = Math.min(dist2D(p.a, q.a), dist2D(p.a, q.b));
            const db = Math.min(dist2D(p.b, q.a), dist2D(p.b, q.b));
            if (da <= tol && db <= tol) {
              redundantLines.push({
                net, layer, objects: [p.id, q.id],
                lengthMm: round(dist2D(p.a, p.b), 3),
                message: '网络 ' + net + '（' + layer + '）存在完全重合的重复走线段 ' + p.id + ' / ' + q.id + '（长 ' + round(dist2D(p.a, p.b), 3) + 'mm）',
              });
            }
          }
        }

        // 2b) 悬空端点（既不在任何焊盘/过孔上，也不落在其他任何同层同网线段上）
        for (let i = 0; i < lns.length; i++) {
          const ln = lns[i];
          for (const [endLabel, pt] of [['start', ln.a], ['end', ln.b]]) {
            if (isTerminal(pt, layer)) continue;
            let connected = false;
            for (let j = 0; j < lns.length; j++) {
              if (i === j) continue;
              const other = lns[j];
              if (dist2D(pt, pointOnSeg(pt, other.a, other.b)) <= tol) { connected = true; break; }
            }
            if (!connected) {
              danglingStubs.push({
                net, layer, lineId: ln.id, end: endLabel,
                pointMm: [round(pt[0], 3), round(pt[1], 3)],
                pointMil: [round(pt[0] / MM_PER_MIL, 1), round(pt[1] / MM_PER_MIL, 1)],
                lengthMm: round(dist2D(ln.a, ln.b), 3),
                message: '网络 ' + net + '（' + layer + '）走线 ' + ln.id + ' 的 ' + endLabel + ' 端 (' + round(pt[0] / MM_PER_MIL, 1) + ',' + round(pt[1] / MM_PER_MIL, 1) + ' mil) 为悬空残尾（未接焊盘/过孔/干线；若是刻意接地铜回流端或测试枝请核实保留）',
              });
            }
          }
        }
      }

      // 2c) 孤立/单层过孔候选（仅提醒核查，不代表必然无用——需核对铺铜/散热/缝合/测试用途）
      if (o.checkIsolatedVias) {
        const allLines = netObjs.filter((x) => x.type === 'line');
        const isGndLike = /^(GND|AGND|DGND|PGND|VSS|0V)/i.test(net);
        for (const v of vias) {
          if (isGndLike) continue; // 地缝合/散热过孔通常接铜区，不按孤立信号孔误报
          const touchedLayers = new Set();
          for (const ln of allLines) {
            if (dist2D(v.center, pointOnSeg(v.center, ln.a, ln.b)) <= v.diameter / 2 + tol) {
              touchedLayers.add(ln.layers[0]);
            }
          }
          for (const p of pads) {
            if (padSegDist(p, v.center, v.center, 0) <= v.diameter / 2 + tol) {
              for (const pl of p.layers) touchedLayers.add(pl);
            }
          }
          if (touchedLayers.size <= 1) {
            isolatedVias.push({
              net, viaId: v.id,
              connectedLayers: Array.from(touchedLayers),
              pointMm: [round(v.center[0], 3), round(v.center[1], 3)],
              pointMil: [round(v.center[0] / MM_PER_MIL, 1), round(v.center[1] / MM_PER_MIL, 1)],
              message: '非地网络 ' + net + ' 的过孔 ' + v.id + ' 仅在 ' + touchedLayers.size + ' 个铜层有走线/焊盘接入（请核对是否连接内电层/局部铺铜/测试点，确认无用途再清理）',
            });
          }
        }
      }
    }
  }

  const totalCandidates = weakJunctions.length + danglingStubs.length + redundantLines.length;
  return {
    ok: totalCandidates === 0,
    tool: 'pcb_junction_audit',
    code: totalCandidates === 0 ? 'OK' : 'JUNCTION_CANDIDATES',
    message: totalCandidates === 0
      ? '同网接头与残尾筛查未检出候选问题（覆盖 ' + objects.length + ' 个图元；孤立过孔提示 ' + isolatedVias.length + ' 处）'
      : '检出同网几何候选问题：弱接头 ' + weakJunctions.length + ' / 悬空残尾 ' + danglingStubs.length + ' / 重复线 ' + redundantLines.length + '（孤立过孔提示 ' + isolatedVias.length + '）',
    summary: {
      weakJunctions: weakJunctions.length,
      danglingStubs: danglingStubs.length,
      redundantLines: redundantLines.length,
      isolatedVias: isolatedVias.length,
      incidentalContactsExcluded: incidentalExcluded,
    },
    weakJunctions: weakJunctions.slice(0, 60),
    danglingStubs: danglingStubs.slice(0, 60),
    redundantLines: redundantLines.slice(0, 40),
    isolatedVias: isolatedVias.slice(0, 40),
    coverage: {
      sourceUnits,
      screenedObjects: objects.length,
      skippedObjects: skipped,
      notChecked: ['异网安全间距（由 pcb_route / pcb_review / run_drc 负责）', '铺铜热连接与自定义异形焊盘真实最小铜颈'],
    },
  };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { auditJunctionsAndStubs, normalizeInput, segSegDist, padSegDist };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  let inFile = null, outFile = null;
  const opts = {};
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--output') outFile = args[++i];
    else if (args[i] === '--tolerance-mm') opts.toleranceMm = Number(args[++i]);
    else if (args[i] === '--near-gap-mm') opts.nearGapMm = Number(args[++i]);
    else if (args[i] === '--landing-margin-mm') opts.landingMarginMm = Number(args[++i]);
    else if (args[i] === '--local-radius-mm') opts.localRadiusMm = Number(args[++i]);
    else if (args[i] === '--no-stubs') opts.checkStubs = false;
    else if (!inFile) inFile = args[i];
  }
  const raw = inFile ? fs.readFileSync(inFile, 'utf8') : fs.readFileSync(0, 'utf8');
  const res = auditJunctionsAndStubs(JSON.parse(raw), opts);
  const txt = JSON.stringify(res, null, 2) + '\n';
  if (outFile) fs.writeFileSync(outFile, txt, 'utf8');
  else process.stdout.write(txt);
  if (!res.ok) process.exit(1);
}
