// lceda-pro skill / gerber_lvs.js (v5.9 阶段 7)
// Gerber 轻量 LVS：对导出 Gerber RS-274X 铜层与 Excellon 钻孔做真实铜皮几何连通域提取，
// 并与网表逐焊盘对照输出断铜（opens）/ 短铜（shorts）/ 未落铜焊盘（unmappedPads）清单。
//
// 定位声明：
// - 本模块是零依赖轻量铜皮连通性校验，用于投板前捕获 Gerber 导出断线/连锡/漏铜；
// - 不冒充商业完整 LVS（不支持负片层、热风焊盘细桥载流、蚀刻补偿、盲埋孔子集规则等）。
'use strict';

const RG = require('./route_geom.js');
const routeDrc = require('./route_drc.js');

const MIL_PER_MM = 39.3700787;
const round2 = (v) => Math.round(v * 100) / 100;

// 解析单个 Gerber RS-274X 铜层文件，提取圆形/矩形/椭圆焊盘（D03）、铜线（D01）与铜区多边形（G36/G37），统一输出单位 mil
function parseGerberCopper(text, layerId) {
  const lines = String(text || '').split(/\r?\n/);
  let unit = 'inch'; // %MOIN* = inch, %MOMM* = mm
  let xInt = 2, xDec = 4, yInt = 2, yDec = 4;
  const apertures = new Map();
  let curAperture = null;
  let curX = 0, curY = 0;
  let inRegion = false;
  let regionPts = [];
  const primitives = [];

  const toMil = (val) => (unit === 'mm' ? val * MIL_PER_MM : val * 1000);
  const parseCoord = (raw, dec) => {
    const s = String(raw);
    const sign = s.startsWith('-') ? -1 : 1;
    const digits = s.replace(/^[+-]/, '');
    return sign * (parseInt(digits, 10) / Math.pow(10, dec));
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('%MOIN')) { unit = 'inch'; continue; }
    if (line.startsWith('%MOMM')) { unit = 'mm'; continue; }
    const fsM = line.match(/^%FS[LT][AI]X(\d)(\d)Y(\d)(\d)\*%$/);
    if (fsM) { xInt = +fsM[1]; xDec = +fsM[2]; yInt = +fsM[3]; yDec = +fsM[4]; continue; }
    const adM = line.match(/^%ADD(\d+)([CRO]),([0-9.X]+)\*%$/);
    if (adM) {
      const code = Number(adM[1]), shape = adM[2];
      const dims = adM[3].split('X').map(Number);
      if (shape === 'C') apertures.set(code, { shape: 'C', d: toMil(dims[0]), w: toMil(dims[0]), h: toMil(dims[0]) });
      else apertures.set(code, { shape, d: toMil(Math.max(dims[0], dims[1] || dims[0])), w: toMil(dims[0]), h: toMil(dims[1] || dims[0]) });
      continue;
    }
    if (line.startsWith('%')) continue;

    // 拆解同行的多个 * 结尾指令
    const cmds = line.split('*').map((s) => s.trim()).filter(Boolean);
    for (const cmd of cmds) {
      if (cmd === 'G36') { inRegion = true; regionPts = []; continue; }
      if (cmd === 'G37') {
        inRegion = false;
        if (regionPts.length >= 3) {
          let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
          for (const p of regionPts) {
            if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0];
            if (p[1] < minY) minY = p[1]; if (p[1] > maxY) maxY = p[1];
          }
          primitives.push({ kind: 'region', layer: layerId, points: regionPts.slice(), minX, maxX, minY, maxY });
        }
        regionPts = [];
        continue;
      }
      const apSel = cmd.match(/^(?:G54)?D(\d+)$/);
      if (apSel && Number(apSel[1]) >= 10) { curAperture = apertures.get(Number(apSel[1])) || null; continue; }
      if (cmd === 'M02') break;

      const xM = cmd.match(/X([+-]?\d+)/);
      const yM = cmd.match(/Y([+-]?\d+)/);
      const dM = cmd.match(/D0([123])$/);
      const nx = xM ? toMil(parseCoord(xM[1], xDec)) : curX;
      const ny = yM ? toMil(parseCoord(yM[1], yDec)) : curY;
      const op = dM ? Number(dM[1]) : null;

      if (inRegion) {
        if (op === 2 || op === 1) regionPts.push([round2(nx), round2(ny)]);
      } else if (op === 1 && curAperture) {
        const w = Math.max(0.1, curAperture.d || curAperture.w || 6);
        primitives.push({
          kind: 'track', layer: layerId,
          a: [round2(curX), round2(curY)], b: [round2(nx), round2(ny)], widthMil: round2(w),
          minX: Math.min(curX, nx) - w / 2, maxX: Math.max(curX, nx) + w / 2,
          minY: Math.min(curY, ny) - w / 2, maxY: Math.max(curY, ny) + w / 2,
        });
      } else if (op === 3 && curAperture) {
        const w = Math.max(0.1, curAperture.w || curAperture.d || 10);
        const h = Math.max(0.1, curAperture.h || curAperture.d || 10);
        primitives.push({
          kind: 'flash', layer: layerId, shape: curAperture.shape,
          x: round2(nx), y: round2(ny), w: round2(w), h: round2(h),
          minX: nx - w / 2, maxX: nx + w / 2, minY: ny - h / 2, maxY: ny + h / 2,
        });
      }
      curX = nx; curY = ny;
    }
  }
  return { layer: layerId, unit, apertureCount: apertures.size, primitives };
}

// 解析 Excellon 钻孔文件（PTH 贯通孔），统一返回 mil 坐标与孔径
function parseExcellonDrill(text) {
  const lines = String(text || '').split(/\r?\n/);
  let unit = 'inch';
  let dec = 4;
  const tools = new Map();
  let curTool = null;
  const holes = [];
  const toMil = (v) => (unit === 'mm' ? v * MIL_PER_MM : v * 1000);
  const parseNum = (s) => {
    if (s.includes('.')) return Number(s);
    const sign = s.startsWith('-') ? -1 : 1;
    return sign * (parseInt(s.replace(/^[+-]/, ''), 10) / Math.pow(10, dec));
  };

  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith(';')) continue;
    if (/^METRIC/i.test(line)) { unit = 'mm'; dec = 3; continue; }
    if (/^INCH/i.test(line)) { unit = 'inch'; dec = 4; continue; }
    const tDef = line.match(/^T(\d+)C([0-9.]+)/i);
    if (tDef) { tools.set(Number(tDef[1]), toMil(Number(tDef[2]))); continue; }
    const tSel = line.match(/^T(\d+)$/i);
    if (tSel) { curTool = Number(tSel[1]); continue; }
    const xy = line.match(/^X([+-]?[0-9.]+)Y([+-]?[0-9.]+)$/);
    if (xy) {
      const d = tools.get(curTool) || 12;
      holes.push({ x: round2(toMil(parseNum(xy[1]))), y: round2(toMil(parseNum(xy[2]))), diameterMil: round2(d) });
    }
  }
  return holes;
}

function bboxDisjoint(a, b, tol) {
  return a.maxX + tol < b.minX || b.maxX + tol < a.minX || a.maxY + tol < b.minY || b.maxY + tol < a.minY;
}

function primsTouchSameLayer(a, b, tol) {
  if (a.layer !== b.layer || bboxDisjoint(a, b, tol)) return false;
  if (a.kind === 'track' && b.kind === 'track') {
    return RG.segSegDist(a.a, a.b, b.a, b.b) <= (a.widthMil + b.widthMil) / 2 + tol;
  }
  if (a.kind === 'flash' && b.kind === 'flash') {
    if (a.shape === 'C' && b.shape === 'C') return Math.hypot(a.x - b.x, a.y - b.y) <= (a.w + b.w) / 2 + tol;
    const dx = Math.max(0, Math.abs(a.x - b.x) - (a.w + b.w) / 2);
    const dy = Math.max(0, Math.abs(a.y - b.y) - (a.h + b.h) / 2);
    return Math.hypot(dx, dy) <= tol;
  }
  if ((a.kind === 'track' && b.kind === 'flash') || (a.kind === 'flash' && b.kind === 'track')) {
    const tr = a.kind === 'track' ? a : b;
    const fl = a.kind === 'flash' ? a : b;
    if (fl.shape === 'C') return RG.distPtSeg(fl.x, fl.y, tr.a[0], tr.a[1], tr.b[0], tr.b[1]) <= tr.widthMil / 2 + fl.w / 2 + tol;
    return RG.segRectDist(tr.a, tr.b, { minX: fl.minX, maxX: fl.maxX, minY: fl.minY, maxY: fl.maxY }) <= tr.widthMil / 2 + tol;
  }
  if (a.kind === 'region' || b.kind === 'region') {
    const reg = a.kind === 'region' ? a : b;
    const oth = a.kind === 'region' ? b : a;
    if (oth.kind === 'track') return routeDrc.segToPolygonDist(oth.a[0], oth.a[1], oth.b[0], oth.b[1], reg.points) <= oth.widthMil / 2 + tol;
    if (oth.kind === 'flash') return routeDrc.pointToPolygonDist(oth.x, oth.y, reg.points) <= Math.max(oth.w, oth.h) / 2 + tol;
    // region vs region
    for (const p of oth.points) if (routeDrc.pointToPolygonDist(p[0], p[1], reg.points) <= tol) return true;
    for (const p of reg.points) if (routeDrc.pointToPolygonDist(p[0], p[1], oth.points) <= tol) return true;
  }
  return false;
}

function pointTouchesPrim(x, y, layer, prim, tol) {
  if (layer != null && prim.layer !== layer) return false;
  if (x < prim.minX - tol || x > prim.maxX + tol || y < prim.minY - tol || y > prim.maxY + tol) return false;
  if (prim.kind === 'track') return RG.distPtSeg(x, y, prim.a[0], prim.a[1], prim.b[0], prim.b[1]) <= prim.widthMil / 2 + tol;
  if (prim.kind === 'flash') {
    if (prim.shape === 'C') return Math.hypot(x - prim.x, y - prim.y) <= prim.w / 2 + tol;
    return x >= prim.minX - tol && x <= prim.maxX + tol && y >= prim.minY - tol && y <= prim.maxY + tol;
  }
  if (prim.kind === 'region') return routeDrc.pointToPolygonDist(x, y, prim.points) <= tol;
  return false;
}

// 运行 Gerber 轻量 LVS：
// input: {
//   gerberLayers: [{ layer: 1, text: '...' }, { layer: 2, text: '...' }],
//   drillText?: '...',
//   netlist: { pads: [{ ref?: 'R1.1', designator?, pin?, net, xMil, yMil, layer?, layers? }] },
//   opts?: { touchToleranceMil?: 0.5 }
// }
function runGerberLvs(input) {
  const inp = input || {};
  const tol = typeof (inp.opts && inp.opts.touchToleranceMil) === 'number' ? inp.opts.touchToleranceMil : 0.5;
  const parsedLayers = (inp.gerberLayers || []).map((g) => parseGerberCopper(g.text || '', Number(g.layer || 1)));
  const allPrims = [];
  for (const pl of parsedLayers) for (const pr of pl.primitives) allPrims.push(pr);
  const drills = inp.drillText ? parseExcellonDrill(inp.drillText) : [];

  // 并查集构建真实铜几何连通域（同层接触 + 金属化钻孔跨层桥接）
  const parent = new Int32Array(allPrims.length);
  for (let i = 0; i < parent.length; i++) parent[i] = i;
  const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  const union = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent[ra] = rb; };

  for (let i = 0; i < allPrims.length; i++) {
    for (let j = i + 1; j < allPrims.length; j++) {
      if (primsTouchSameLayer(allPrims[i], allPrims[j], tol)) union(i, j);
    }
  }
  for (const h of drills) {
    const r = h.diameterMil / 2 + tol;
    const hitIdx = [];
    for (let i = 0; i < allPrims.length; i++) {
      if (pointTouchesPrim(h.x, h.y, null, allPrims[i], r)) hitIdx.push(i);
    }
    for (let k = 1; k < hitIdx.length; k++) union(hitIdx[0], hitIdx[k]);
  }

  // 将网表焊盘映射到铜连通域
  const rawPads = (inp.netlist && Array.isArray(inp.netlist.pads)) ? inp.netlist.pads : [];
  const padsByNet = new Map();
  const netsByDomain = new Map();
  const unmappedPads = [];
  const mappedDomains = new Set();

  for (const p of rawPads) {
    const net = String(p.net || '');
    if (!net) continue;
    const ref = p.ref || ((p.designator || 'P') + '.' + (p.pin || p.padNumber || '?'));
    const px = Number(p.xMil != null ? p.xMil : p.x);
    const py = Number(p.yMil != null ? p.yMil : p.y);
    const pLayers = Array.isArray(p.layers) && p.layers.length ? p.layers.map(Number) : (p.layer != null ? [Number(p.layer)] : [1]);
    const domains = new Set();
    for (let i = 0; i < allPrims.length; i++) {
      if (!pLayers.includes(allPrims[i].layer)) continue;
      if (pointTouchesPrim(px, py, allPrims[i].layer, allPrims[i], tol)) domains.add(find(i));
    }
    if (!padsByNet.has(net)) padsByNet.set(net, []);
    padsByNet.get(net).push({ ref, net, xMil: px, yMil: py, layers: pLayers, domains: Array.from(domains) });
    if (!domains.size) {
      unmappedPads.push({ ref, net, xMil: px, yMil: py, layers: pLayers, reason: 'Gerber 铜层未在该焊盘坐标检出接触铜皮' });
    } else {
      for (const d of domains) {
        mappedDomains.add(d);
        if (!netsByDomain.has(d)) netsByDomain.set(d, new Set());
        netsByDomain.get(d).add(net);
      }
    }
  }

  // 检出断铜（opens）：同网焊盘未落入同一铜连通域或有未落铜焊盘
  const opens = [];
  for (const [net, list] of padsByNet.entries()) {
    if (list.length < 2) continue;
    const missing = list.filter((x) => !x.domains.length);
    const domainGroups = new Set();
    for (const x of list) if (x.domains.length) domainGroups.add(x.domains[0]);
    if (missing.length > 0 || domainGroups.size > 1) {
      opens.push({
        net,
        expectedPads: list.length,
        connectedDomains: domainGroups.size,
        unmappedPadRefs: missing.map((x) => x.ref),
        padDomains: list.map((x) => ({ ref: x.ref, domain: x.domains[0] != null ? x.domains[0] : null })),
        message: '断铜/开路：网络 ' + net + ' 的 ' + list.length + ' 个焊盘分散在 ' + domainGroups.size + ' 个铜连通域（未落铜 ' + missing.length + ' 个）',
      });
    }
  }

  // 检出短铜（shorts）：同一铜连通域同时连到 ≥2 个不同网络
  const shorts = [];
  for (const [dom, netSet] of netsByDomain.entries()) {
    if (netSet.size > 1) {
      const nets = Array.from(netSet).sort();
      shorts.push({
        domainId: dom,
        nets,
        message: '短铜/短路：铜连通域 #' + dom + ' 同时连通不同网络 [' + nets.join(', ') + ']',
      });
    }
  }

  // 统计所有铜域与孤立铜域（提示）
  const allDomainIds = new Set();
  for (let i = 0; i < allPrims.length; i++) allDomainIds.add(find(i));
  const floatingDomains = Array.from(allDomainIds).filter((d) => !mappedDomains.has(d));

  const passed = opens.length === 0 && shorts.length === 0 && unmappedPads.length === 0 && padsByNet.size > 0;
  return {
    ok: passed,
    tool: 'gerber_lvs',
    scope: 'lightweight-copper-connectivity-only',
    disclaimer: '轻量 Gerber 铜皮连通性校验（网表 vs RS-274X/Excellon 铜连通域）；不冒充完整商业 LVS（不含负片层、蚀刻补偿与热风桥宽校验）。',
    summary: {
      layersParsed: parsedLayers.length,
      copperPrimitives: allPrims.length,
      drillHoles: drills.length,
      copperDomains: allDomainIds.size,
      floatingDomains: floatingDomains.length,
      netsExpected: padsByNet.size,
      padsExpected: rawPads.length,
      opens: opens.length,
      shorts: shorts.length,
      unmappedPads: unmappedPads.length,
    },
    opens,
    shorts,
    unmappedPads,
    floatingDomains,
  };
}

module.exports = {
  parseGerberCopper,
  parseExcellonDrill,
  runGerberLvs,
};
