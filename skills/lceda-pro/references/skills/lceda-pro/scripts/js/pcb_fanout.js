// lceda-pro skill / pcb_fanout.js (v6.0.0) — 多层板 SMD 电源/地自动扇出与 EPAD 散热孔阵列工具
// 目的：根治 4 层/6 层板大量 SMD GND / 主电源焊盘（如 150~230 脚）每次手写扇出脚本的重复迭代。
// 核心纪律：
//   1) 绝不调用官方自动布局/自动布线（autoLayout/autoRouting/startAutoRouting/ULTRA_FAST）；
//   2) 严格沿焊盘长轴正交出线，起步过孔中心距焊盘中心 >= halfLong + viaRadius + clearance（杜绝 viaOnPad）；
//   3) 自动读取实机 Safe Spacing 矩阵，支持首选过孔（如 12/20mil）+ 密脚回退过孔（如 8/16mil）；
//   4) 原生支持 clipPolygons / excludeZones 严格避开隔离沟，支持 EPAD 散热过孔阵列；
//   5) 默认 dryRun:true 输出标准 pcb_route 兼容 routes/vias 载荷；传 confirmed:true, dryRun:false 经命令组守卫落盘并刷新过孔连通性。
const TOOL = 'pcb_fanout';
const A = (typeof __CLI__ === 'object' && __CLI__ && __CLI__.args) || {};
const T0 = Date.now();
const W = [];
const now = () => Date.now();
const sleep = (ms) => new Promise((r) => eda.sys_Timer.setTimeoutTimer('lceda_fanout_' + Math.random().toString(36).slice(2), ms, r));
const msgOf = (e) => String((e && (e.message || (e.error && e.error.message))) || e);
const codeOf = (e) => (e && (e.code || (e.error && e.error.code))) || 'EXECUTION_ERROR';
const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
const round = (v, p) => Math.round(v * 10 ** (p || 2)) / 10 ** (p || 2);
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

function loadSharedLib(fileName, globalKey) {
  if (typeof globalThis !== 'undefined' && globalThis[globalKey]) return globalThis[globalKey];
  if (typeof require === 'function') { try { return require('../lib/' + fileName); } catch (e) {} }
  if (typeof process === 'object' && process) {
    const mod = typeof process.getBuiltinModule === 'function' ? process.getBuiltinModule('module') : null;
    const fs = typeof process.getBuiltinModule === 'function' ? process.getBuiltinModule('fs') : null;
    const path = typeof process.getBuiltinModule === 'function' ? process.getBuiltinModule('path') : null;
    if (mod && fs && path) {
      const seeds = [process.argv && process.argv[1] ? path.dirname(path.resolve(process.argv[1])) : null, process.cwd()].filter(Boolean);
      for (const s of seeds) {
        let dir = s;
        for (let i = 0; i < 6; i += 1) {
          for (const rel of ['scripts/lib/' + fileName, 'lib/' + fileName, '../lib/' + fileName]) {
            const cand = path.resolve(dir, rel);
            if (fs.existsSync(cand)) return mod.createRequire(cand)(cand);
          }
          const parent = path.dirname(dir);
          if (parent === dir) break;
          dir = parent;
        }
      }
    }
  }
  return null;
}

const padGeomLib = loadSharedLib('pad_geometry.js', '__LCEDA_PAD_GEOMETRY__');
const routeDrc = loadSharedLib('route_drc.js', '__LCEDA_ROUTE_DRC__');
const cmdGuard = loadSharedLib('command_group_guard.js', '__LCEDA_COMMAND_GROUP_GUARD__');
const mutOutcome = loadSharedLib('mutation_outcome.js', '__LCEDA_MUTATION_OUTCOME__');

const fail = (code, message, project, data) => ({ ok: false, tool: TOOL, code, message, project: project || null, data: data || null, warnings: W, elapsedMs: now() - T0 });
const ok = (project, data, message) => ({ ok: true, tool: TOOL, code: 'OK', message: message || 'ok', project, data: data || null, warnings: W, elapsedMs: now() - T0 });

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
function segSegDist(ax1, ay1, ax2, ay2, bx1, by1, bx2, by2) {
  const ccw = (p1x, p1y, p2x, p2y, p3x, p3y) => (p3y - p1y) * (p2x - p1x) - (p2y - p1y) * (p3x - p1x);
  const d1 = ccw(ax1, ay1, ax2, ay2, bx1, by1), d2 = ccw(ax1, ay1, ax2, ay2, bx2, by2);
  const d3 = ccw(bx1, by1, bx2, by2, ax1, ay1), d4 = ccw(bx1, by1, bx2, by2, ax2, ay2);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return 0;
  return Math.min(
    ptSegDist(ax1, ay1, bx1, by1, bx2, by2), ptSegDist(ax2, ay2, bx1, by1, bx2, by2),
    ptSegDist(bx1, by1, ax1, ay1, ax2, ay2), ptSegDist(bx2, by2, ax1, ay1, ax2, ay2)
  );
}
function segBoxDist(x1, y1, x2, y2, b) {
  if ((x1 >= b.minX && x1 <= b.maxX && y1 >= b.minY && y1 <= b.maxY) ||
      (x2 >= b.minX && x2 <= b.maxX && y2 >= b.minY && y2 <= b.maxY)) return 0;
  return Math.min(
    segSegDist(x1, y1, x2, y2, b.minX, b.minY, b.maxX, b.minY),
    segSegDist(x1, y1, x2, y2, b.maxX, b.minY, b.maxX, b.maxY),
    segSegDist(x1, y1, x2, y2, b.maxX, b.maxY, b.minX, b.maxY),
    segSegDist(x1, y1, x2, y2, b.minX, b.maxY, b.minX, b.minY)
  );
}
function normPolyList(rawList) {
  const out = [];
  if (!Array.isArray(rawList)) return out;
  for (const item of rawList) {
    if (!item) continue;
    if (Array.isArray(item) && item.length >= 3 && Array.isArray(item[0])) {
      const pts = item.map((p) => ({ x: Number(p[0]), y: Number(p[1]) })).filter((p) => isFinite(p.x) && isFinite(p.y));
      if (pts.length >= 3) out.push({ pts, margin: 0 });
    } else if (Array.isArray(item) && item.length >= 4 && typeof item[0] === 'number') {
      const rx1 = Math.min(item[0], item[2]), rx2 = Math.max(item[0], item[2]);
      const ry1 = Math.min(item[1], item[3]), ry2 = Math.max(item[1], item[3]);
      out.push({ pts: [{ x: rx1, y: ry1 }, { x: rx2, y: ry1 }, { x: rx2, y: ry2 }, { x: rx1, y: ry2 }], margin: 0 });
    } else if (isObj(item)) {
      const m = Math.max(0, num(item.marginMil, 0));
      if (Array.isArray(item.rect) && item.rect.length >= 4) {
        const rx1 = Math.min(item.rect[0], item.rect[2]), rx2 = Math.max(item.rect[0], item.rect[2]);
        const ry1 = Math.min(item.rect[1], item.rect[3]), ry2 = Math.max(item.rect[1], item.rect[3]);
        out.push({ pts: [{ x: rx1, y: ry1 }, { x: rx2, y: ry1 }, { x: rx2, y: ry2 }, { x: rx1, y: ry2 }], margin: m });
      } else if (isFinite(item.minX) && isFinite(item.maxX) && isFinite(item.minY) && isFinite(item.maxY)) {
        out.push({ pts: [{ x: item.minX, y: item.minY }, { x: item.maxX, y: item.minY }, { x: item.maxX, y: item.maxY }, { x: item.minX, y: item.maxY }], margin: m });
      } else if (Array.isArray(item.points)) {
        const pts = item.points.map((p) => Array.isArray(p) ? { x: Number(p[0]), y: Number(p[1]) } : { x: Number(p.x), y: Number(p.y) }).filter((p) => isFinite(p.x) && isFinite(p.y));
        if (pts.length >= 3) out.push({ pts, margin: m });
      }
    }
  }
  return out;
}
function ptInPoly(x, y, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i, i += 1) {
    const a = pts[i], b = pts[j];
    if (((a.y > y) !== (b.y > y)) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
function ptPolyBoundaryDist(x, y, pts) {
  let best = Infinity;
  for (let i = 0; i < pts.length; i += 1) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const d = ptSegDist(x, y, a.x, a.y, b.x, b.y);
    if (d < best) best = d;
  }
  return best;
}

async function snapshot() {
  try {
    const p = await eda.dmt_Project.getCurrentProjectInfo();
    if (!p) return { open: false };
    const boards = (await eda.dmt_Board.getAllBoardsInfo().catch(() => [])) || [];
    return { open: true, uuid: p.uuid, friendlyName: p.friendlyName, boards: boards.map((b) => ({ name: b.name, pcb: b.pcb && b.pcb.uuid })) };
  } catch (e) { return { open: false }; }
}
async function waitProject(timeoutMs) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      const p = await eda.dmt_Project.getCurrentProjectInfo();
      if (p) {
        const b = await eda.dmt_Board.getAllBoardsInfo();
        if (Array.isArray(b) && b.length) return p;
      }
    } catch (e) { /* loading */ }
    await sleep(600);
  }
  try { return await eda.dmt_Project.getCurrentProjectInfo(); } catch (e) { return null; }
}
async function openAndActivate(uuid) {
  try {
    if (eda.dmt_EditorControl && typeof eda.dmt_EditorControl.getCurrentDocumentInfo === 'function') {
      const cur = await eda.dmt_EditorControl.getCurrentDocumentInfo().catch(() => null);
      if (cur && (cur.uuid === uuid || cur.documentUuid === uuid)) return;
    }
  } catch (e) {}
  const tab = await eda.dmt_EditorControl.openDocument(uuid);
  if (!tab) throw Object.assign(new Error('打开 PCB 失败（openDocument 返回 undefined）'), { code: 'OPEN_DOC_FAILED' });
  if ((await eda.dmt_EditorControl.activateDocument(tab)) !== true) throw Object.assign(new Error('激活 PCB 失败'), { code: 'OPEN_DOC_FAILED' });
  await sleep(300);
}

try {
  const p = await waitProject(30000);
  if (!p) return fail('NO_PROJECT', '当前没有打开的工程', null);
  const boards = (await eda.dmt_Board.getAllBoardsInfo()) || [];
  if (!boards.length) return fail('NO_BOARD', '工程内没有 Board', await snapshot());
  let board = boards[0];
  if (A.board) { board = boards.find((b) => b.name === A.board); if (!board) return fail('NO_BOARD', '找不到 Board: ' + A.board, await snapshot()); }
  const pcbUuid = board.pcb && board.pcb.uuid;
  if (!pcbUuid) return fail('NO_PCB', 'Board ' + board.name + ' 没有关联 PCB', await snapshot());
  await openAndActivate(pcbUuid);

  const dryRun = A.dryRun !== false;
  const confirmed = A.confirmed === true;
  if (!dryRun && !confirmed) {
    return fail('NEED_CONFIRMATION', 'pcb_fanout 落盘修改 PCB 须传 confirmed:true；先用 dryRun:true 预览扇出候选', await snapshot(), { requiresConfirmation: true });
  }

  // 读取板框
  let boardBox = null;
  try {
    const page = await eda.pcb_Primitive.findPrimitives({ layers: [11], limit: 500 });
    const ids = ((page && page.items) || []).map((it) => it.primitiveId).filter(Boolean);
    if (ids.length) {
      const b = await eda.pcb_Primitive.getPrimitivesBBox(ids);
      if (b) boardBox = { minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY };
    }
  } catch (e) { W.push('读取板框失败：' + msgOf(e)); }
  if (!boardBox) boardBox = { minX: -1e6, minY: -1e6, maxX: 1e6, maxY: 1e6 };

  // 读取 Safe Spacing
  let clrTT = 4.5, clrTP = 6.2, clrTV = 6.2, clrVP = 6.2, clrVV = 6.2, holeToHoleFloor = 11.9;
  const parseSs = routeDrc && (routeDrc.parseSafeSpacingMatrix || routeDrc.readDrcSafeSpacing);
  if (typeof parseSs === 'function' && eda.pcb_Drc && typeof eda.pcb_Drc.getCurrentRuleConfiguration === 'function') {
    try {
      const cfg = await eda.pcb_Drc.getCurrentRuleConfiguration();
      const ss = parseSs(cfg);
      if (ss && ss.aligned && ss.values && typeof routeDrc.requiredClearance === 'function') {
        const margin = num(A.safetyMarginMil, 0.35);
        const tt = routeDrc.requiredClearance(ss, 'track', 'track');
        const tp = routeDrc.requiredClearance(ss, 'track', 'pad');
        const tv = routeDrc.requiredClearance(ss, 'track', 'via');
        const vp = routeDrc.requiredClearance(ss, 'via', 'pad');
        const vv = routeDrc.requiredClearance(ss, 'via', 'via');
        if (tt > 0) clrTT = tt + margin;
        if (tp > 0) clrTP = tp + margin;
        if (tv > 0) clrTV = tv + margin;
        if (vp > 0) clrVP = vp + margin;
        if (vv > 0) clrVV = vv + margin;
      }
    } catch (e) {}
  }
  clrTT = Math.max(clrTT, num(A.trackToTrackMil, 0));
  clrTP = Math.max(clrTP, num(A.trackToPadMil, 0));
  clrVP = Math.max(clrVP, num(A.viaToPadMil, 0));
  clrVV = Math.max(clrVV, num(A.viaToViaMil, 0));
  holeToHoleFloor = Math.max(holeToHoleFloor, num(A.holeToHoleMil, 11.9));
  const edgeMargin = Math.max(12, num(A.edgeMarginMil, 16));

  const targetNets = Array.isArray(A.nets) && A.nets.length
    ? A.nets.map((n) => String(n).trim()).filter(Boolean)
    : ['GND', '3V3', 'VCC_3V3', '+3V3'];
  const targetNetSet = new Set(targetNets);
  const clipPolygons = normPolyList(A.clipPolygons || (A.clipPolygon ? [A.clipPolygon] : null));
  const excludeZones = normPolyList(A.excludeZones || (A.excludePolygons ? A.excludePolygons : null));
  const onlyDesignators = Array.isArray(A.designators) && A.designators.length ? new Set(A.designators.map(String)) : null;

  const prefVia = { holeMil: num(A.viaPreferred && A.viaPreferred.holeMil, num(A.viaHoleMil, 12)), diameterMil: num(A.viaPreferred && A.viaPreferred.diameterMil, num(A.viaDiameterMil, 20)) };
  const fbVia = A.viaFallback === false ? null : { holeMil: num(A.viaFallback && A.viaFallback.holeMil, 8), diameterMil: num(A.viaFallback && A.viaFallback.diameterMil, 16) };
  const stubWidthDefault = num(A.stubWidthMil, 10);
  const stubWidthFine = num(A.fineStubWidthMil, 6);
  const viaType = num(A.viaType, 0);

  // 收集全板焊盘、走线、圆弧、过孔、实心填充、禁布区
  const allPads = [], targetPads = [];
  const compCenters = new Map();
  const rawComps = (await eda.pcb_PrimitiveComponent.getAll().catch(() => [])) || [];
  for (const c of rawComps) {
    const cid = c.getState_PrimitiveId && c.getState_PrimitiveId();
    const des = String((c.getState_Designator && c.getState_Designator()) || '');
    const cLayer = num(c.getState_Layer && c.getState_Layer(), 1);
    let cbox = null;
    if (cid && eda.pcb_Primitive && typeof eda.pcb_Primitive.getPrimitivesBBox === 'function') {
      cbox = await eda.pcb_Primitive.getPrimitivesBBox([cid]).catch(() => null);
    }
    const cx = cbox ? (cbox.minX + cbox.maxX) / 2 : num(c.getState_X && c.getState_X(), 0);
    const cy = cbox ? (cbox.minY + cbox.maxY) / 2 : num(c.getState_Y && c.getState_Y(), 0);
    compCenters.set(des, { x: cx, y: cy, box: cbox });
    const pins = (await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(cid).catch(() => [])) || [];
    for (const pin of pins) {
      const pid = pin.getState_PrimitiveId && pin.getState_PrimitiveId();
      const padNum = String((pin.getState_PadNumber && pin.getState_PadNumber()) || '');
      const net = String((pin.getState_Net && pin.getState_Net()) || '');
      let pg = padGeomLib ? padGeomLib.padGeometry(pin, { fallbackLayer: cLayer }) : null;
      if (pg && !pg.valid && pid && eda.pcb_Primitive && typeof eda.pcb_Primitive.getPrimitivesBBox === 'function') {
        const fb = await eda.pcb_Primitive.getPrimitivesBBox([pid]).catch(() => null);
        if (fb) pg = padGeomLib.padGeometry(pin, { fallbackLayer: cLayer, fallbackBBox: fb });
      }
      if (!pg || !pg.valid) continue;
      const rec = {
        id: pid, comp: des, pad: padNum, key: des + '.' + padNum, net,
        x: pg.x, y: pg.y, w: pg.width, h: pg.height, box: pg.bbox,
        layer: (pg.layerIds && pg.layerIds[0]) || cLayer,
        layerIds: pg.layerIds || [cLayer],
        isThroughHole: !!pg.isThroughHole,
        holeR: pg.isThroughHole ? Math.min(pg.width, pg.height) * 0.35 : 0,
      };
      allPads.push(rec);
      if (!rec.isThroughHole && targetNetSet.has(net) && (!onlyDesignators || onlyDesignators.has(des))) {
        targetPads.push(rec);
      }
    }
  }
  // 独立孔加入障碍
  if (eda.pcb_PrimitiveHole && typeof eda.pcb_PrimitiveHole.getAll === 'function') {
    const holes = (await eda.pcb_PrimitiveHole.getAll().catch(() => [])) || [];
    for (const h of holes) {
      const hx = num(h.getState_X && h.getState_X(), NaN), hy = num(h.getState_Y && h.getState_Y(), NaN);
      const hd = num((h.getState_Diameter && h.getState_Diameter()) || (h.getState_HoleDiameter && h.getState_HoleDiameter()), 0);
      if (!isFinite(hx) || !isFinite(hy) || !(hd > 0)) continue;
      const hr = hd / 2;
      allPads.push({ id: h.getState_PrimitiveId && h.getState_PrimitiveId(), comp: '(hole)', pad: 'NPTH', net: '', x: hx, y: hy, w: hd, h: hd, box: { minX: hx - hr, minY: hy - hr, maxX: hx + hr, maxY: hy + hr }, layer: 12, layerIds: [1, 2, 15, 16], isThroughHole: true, holeR: hr });
    }
  }

  const segs = [];
  const rawLines = (await eda.pcb_PrimitiveLine.getAll().catch(() => [])) || [];
  for (const l of rawLines) {
    const x1 = num(l.getState_StartX(), NaN), y1 = num(l.getState_StartY(), NaN), x2 = num(l.getState_EndX(), NaN), y2 = num(l.getState_EndY(), NaN);
    if (![x1, y1, x2, y2].every(isFinite)) continue;
    segs.push({ net: String((l.getState_Net && l.getState_Net()) || ''), layer: num(l.getState_Layer && l.getState_Layer(), 1), x1, y1, x2, y2, hw: num(l.getState_LineWidth && l.getState_LineWidth(), 6) / 2 });
  }
  if (eda.pcb_PrimitiveArc && typeof eda.pcb_PrimitiveArc.getAll === 'function') {
    const rawArcs = (await eda.pcb_PrimitiveArc.getAll().catch(() => [])) || [];
    for (const a of rawArcs) {
      const sx = num(a.getState_StartX && a.getState_StartX(), NaN), sy = num(a.getState_StartY && a.getState_StartY(), NaN);
      const ex = num(a.getState_EndX && a.getState_EndX(), NaN), ey = num(a.getState_EndY && a.getState_EndY(), NaN);
      const sweep = num(a.getState_ArcAngle && a.getState_ArcAngle(), 0);
      if (![sx, sy, ex, ey].every(isFinite)) continue;
      const lyr = num(a.getState_Layer && a.getState_Layer(), 1);
      const anet = String((a.getState_Net && a.getState_Net()) || '');
      const hw = num(a.getState_LineWidth && a.getState_LineWidth(), 6) / 2;
      const dx = ex - sx, dy = ey - sy, chord = Math.hypot(dx, dy);
      if (chord < 1e-4 || Math.abs(sweep) < 0.5) {
        segs.push({ net: anet, layer: lyr, x1: sx, y1: sy, x2: ex, y2: ey, hw });
      } else {
        const rad = sweep * Math.PI / 180, half = Math.abs(rad) / 2, sinH = Math.sin(half);
        const r = chord / (2 * Math.max(1e-6, sinH));
        const mx = (sx + ex) / 2, my = (sy + ey) / 2;
        const hh = Math.sqrt(Math.max(0, r * r - (chord / 2) * (chord / 2)));
        const side = Math.abs(sweep) > 180 ? -(rad > 0 ? 1 : -1) : (rad > 0 ? 1 : -1);
        const cx = mx + side * hh * (-dy / chord), cy = my + side * hh * (dx / chord);
        const a0 = Math.atan2(sy - cy, sx - cx);
        const steps = Math.max(2, Math.min(20, Math.ceil(Math.abs(sweep) / 18)));
        let px = sx, py = sy;
        for (let k = 1; k <= steps; k += 1) {
          const ang = a0 + rad * (k / steps);
          const nx = k === steps ? ex : cx + r * Math.cos(ang);
          const ny = k === steps ? ey : cy + r * Math.sin(ang);
          segs.push({ net: anet, layer: lyr, x1: px, y1: py, x2: nx, y2: ny, hw });
          px = nx; py = ny;
        }
      }
    }
  }

  const vias = [];
  const rawVias = (await eda.pcb_PrimitiveVia.getAll().catch(() => [])) || [];
  for (const v of rawVias) {
    const vx = num(v.getState_X(), NaN), vy = num(v.getState_Y(), NaN);
    if (!isFinite(vx) || !isFinite(vy)) continue;
    vias.push({ net: String((v.getState_Net && v.getState_Net()) || ''), x: vx, y: vy, r: num(v.getState_Diameter(), 20) / 2, holeR: num(v.getState_HoleDiameter && v.getState_HoleDiameter(), 12) / 2 });
  }

  const keepoutBoxes = [];
  for (const api of [eda.pcb_PrimitiveRegion, eda.pcb_PrimitiveProhibitedRegion]) {
    if (!api || typeof api.getAll !== 'function') continue;
    const regs = (await api.getAll().catch(() => [])) || [];
    for (const r of regs) {
      const rid = r.getState_PrimitiveId && r.getState_PrimitiveId();
      if (!rid) continue;
      const b = await eda.pcb_Primitive.getPrimitivesBBox([rid]).catch(() => null);
      if (b) keepoutBoxes.push({ layer: num(r.getState_Layer && r.getState_Layer(), 0), minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY });
    }
  }
  const fillBoxes = [];
  if (eda.pcb_PrimitiveFill && typeof eda.pcb_PrimitiveFill.getAll === 'function') {
    const fillsAll = (await eda.pcb_PrimitiveFill.getAll().catch(() => [])) || [];
    for (const f of fillsAll) {
      const fid = f.getState_PrimitiveId && f.getState_PrimitiveId();
      if (!fid) continue;
      const b = await eda.pcb_Primitive.getPrimitivesBBox([fid]).catch(() => null);
      if (b) fillBoxes.push({ net: String((f.getState_Net && f.getState_Net()) || ''), layer: num(f.getState_Layer && f.getState_Layer(), 1), minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY });
    }
  }

  function inAllowedZone(x, y, rVia) {
    if (x < boardBox.minX + edgeMargin + rVia || x > boardBox.maxX - edgeMargin - rVia ||
        y < boardBox.minY + edgeMargin + rVia || y > boardBox.maxY - edgeMargin - rVia) return false;
    if (clipPolygons.length) {
      const okClip = clipPolygons.some((cp) => ptInPoly(x, y, cp.pts) && ptPolyBoundaryDist(x, y, cp.pts) >= Math.max(rVia + 6, cp.margin));
      if (!okClip) return false;
    }
    for (const ez of excludeZones) {
      if (ptInPoly(x, y, ez.pts) || ptPolyBoundaryDist(x, y, ez.pts) < Math.max(rVia + clrVP, ez.margin)) return false;
    }
    return true;
  }

  function viaClear(x, y, net, viaSpec, allowInsidePad) {
    const r = viaSpec.diameterMil / 2;
    const hR = viaSpec.holeMil / 2;
    if (!inAllowedZone(x, y, r)) return false;
    for (const ko of keepoutBoxes) {
      if (ptBoxDist(x, y, ko) < r + clrVP) return false;
    }
    for (const fb of fillBoxes) {
      if (fb.net === net) continue;
      if (ptBoxDist(x, y, fb) < r + clrVP) return false;
    }
    for (const pd of allPads) {
      if (allowInsidePad && pd === allowInsidePad) continue;
      if (pd.net === net) {
        // 严禁 via-on-pad（除显式 EPAD 盘中散热孔外）
        if (ptBoxDist(x, y, pd.box) < r + 2.0) return false;
        continue;
      }
      if (ptBoxDist(x, y, pd.box) < r + clrVP) return false;
      if (pd.isThroughHole && Math.hypot(x - pd.x, y - pd.y) < pd.holeR + hR + holeToHoleFloor) return false;
    }
    for (const v of vias) {
      const dc = Math.hypot(x - v.x, y - v.y);
      const minC = v.net === net ? Math.max(r + v.r + 4, hR + v.holeR + holeToHoleFloor) : Math.max(r + v.r + clrVV, hR + v.holeR + holeToHoleFloor);
      if (dc < minC) return false;
    }
    for (const s of segs) {
      if (s.net === net) continue;
      if (ptSegDist(x, y, s.x1, s.y1, s.x2, s.y2) < r + s.hw + clrTV) return false;
    }
    return true;
  }

  function stubClear(x1, y1, x2, y2, w, net, layer, ownPad) {
    const hw = w / 2;
    for (const ko of keepoutBoxes) {
      if (ko.layer && ko.layer !== layer) continue;
      if (segBoxDist(x1, y1, x2, y2, ko) < hw + clrTP) return false;
    }
    for (const fb of fillBoxes) {
      if (fb.layer !== layer || fb.net === net) continue;
      if (segBoxDist(x1, y1, x2, y2, fb) < hw + clrTP) return false;
    }
    for (const pd of allPads) {
      if (pd === ownPad || pd.net === net) continue;
      if (!pd.isThroughHole && !pd.layerIds.includes(layer)) continue;
      if (segBoxDist(x1, y1, x2, y2, pd.box) < hw + clrTP) return false;
    }
    for (const v of vias) {
      if (v.net === net) continue;
      if (ptSegDist(v.x, v.y, x1, y1, x2, y2) < hw + v.r + clrTV) return false;
    }
    for (const s of segs) {
      if (s.layer !== layer || s.net === net) continue;
      if (segSegDist(x1, y1, x2, y2, s.x1, s.y1, s.x2, s.y2) < hw + s.hw + clrTT) return false;
    }
    return true;
  }

  // 检查焊盘是否已就近连到同网过孔（默认跳过已扇出焊盘）
  const skipAlreadyFannedOut = A.skipAlreadyFannedOut !== false;
  const maxReuseDist = num(A.existingViaReuseDistMil, 55);
  function hasNearbySameNetVia(pd) {
    return vias.some((v) => v.net === pd.net && Math.hypot(v.x - pd.x, v.y - pd.y) <= Math.max(pd.w, pd.h) / 2 + maxReuseDist);
  }

  const routes = [];
  const plannedVias = [];
  const epadVias = [];
  const skippedPads = [];
  const failedPads = [];

  // 1) EPAD 散热过孔阵列：支持显式 epads[] 与 epadThermalVias:true 自动识别（>=100×100mil 或 EP* 焊盘）
  const epadHandledKeys = new Set();
  const epadSpecs = Array.isArray(A.epads) ? A.epads.slice() : [];
  if (A.epadThermalVias === true) {
    const autoPitch = Math.max(24, num(A.epadPitchMil, 48));
    for (const pd of targetPads) {
      const isEpad = (pd.w >= 100 && pd.h >= 100) || /^EP/i.test(String(pd.pad || ''));
      if (!isEpad) continue;
      if (epadSpecs.some((e) => e && String(e.designator) === pd.comp && (e.pad == null || String(e.pad) === pd.pad))) continue;
      const cols = Math.max(2, Math.floor((pd.w - 32) / autoPitch) + 1);
      const rows = Math.max(2, Math.floor((pd.h - 32) / autoPitch) + 1);
      epadSpecs.push({ designator: pd.comp, pad: pd.pad, cols, rows, pitchMil: autoPitch, holeMil: num(A.epadHoleMil, 12), diameterMil: num(A.epadDiameterMil, 22) });
    }
  }
  for (const ep of epadSpecs) {
    if (!ep || !ep.designator) continue;
    const pd = allPads.find((x) => x.comp === String(ep.designator) && (ep.pad == null || x.pad === String(ep.pad)));
    if (!pd || !pd.net) {
      W.push('EPAD 未找到或无网络：' + ep.designator + (ep.pad != null ? '.' + ep.pad : ''));
      continue;
    }
    epadHandledKeys.add(pd.key);
    const cols = Math.max(1, Math.floor(num(ep.cols, 2)));
    const rows = Math.max(1, Math.floor(num(ep.rows, 2)));
    const pitch = Math.max(24, num(ep.pitchMil, 40));
    const viaSpec = { holeMil: num(ep.holeMil, 12), diameterMil: num(ep.diameterMil, 22) };
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        const vx = round(pd.x + (c - (cols - 1) / 2) * pitch, 2);
        const vy = round(pd.y + (r - (rows - 1) / 2) * pitch, 2);
        if (vx < pd.box.minX + viaSpec.diameterMil / 2 + 2 || vx > pd.box.maxX - viaSpec.diameterMil / 2 - 2 ||
            vy < pd.box.minY + viaSpec.diameterMil / 2 + 2 || vy > pd.box.maxY - viaSpec.diameterMil / 2 - 2) continue;
        if (!viaClear(vx, vy, pd.net, viaSpec, pd)) continue;
        const vObj = { net: pd.net, x: vx, y: vy, holeMil: viaSpec.holeMil, diameterMil: viaSpec.diameterMil, mode: 'epadThermal', targetPad: pd.key };
        plannedVias.push(vObj);
        epadVias.push(vObj);
        vias.push({ net: pd.net, x: vx, y: vy, r: viaSpec.diameterMil / 2, holeR: viaSpec.holeMil / 2 });
      }
    }
  }

  // 2) 为全部目标 SMD 焊盘规划无碰撞正交扇出 + 过孔（跳过已按 EPAD 散热阵处理的散热焊盘）
  const viaTierList = fbVia ? [prefVia, fbVia] : [prefVia];
  for (const pd of targetPads) {
    if (epadHandledKeys.has(pd.key)) continue;
    if (skipAlreadyFannedOut && hasNearbySameNetVia(pd)) {
      skippedPads.push({ pad: pd.key, net: pd.net, reason: 'already-near-via' });
      continue;
    }
    const isFine = Math.min(pd.w, pd.h) <= 14;
    const stubW = isFine ? stubWidthFine : Math.min(stubWidthDefault, Math.max(6, Math.min(pd.w, pd.h) * 0.65));
    const cc = compCenters.get(pd.comp) || { x: pd.x, y: pd.y };
    const outX = pd.x - cc.x, outY = pd.y - cc.y;
    // 优先沿焊盘长轴方向（避免横切密脚相邻焊盘），先外后内，再试垂直轴与 45° 错阶
    let dirs;
    if (pd.w > pd.h * 1.25) {
      const sx = outX >= 0 ? 1 : -1;
      dirs = [[sx, 0], [-sx, 0], [0, outY >= 0 ? 1 : -1], [0, outY >= 0 ? -1 : 1]];
    } else if (pd.h > pd.w * 1.25) {
      const sy = outY >= 0 ? 1 : -1;
      dirs = [[0, sy], [0, -sy], [outX >= 0 ? 1 : -1, 0], [outX >= 0 ? -1 : 1, 0]];
    } else {
      const sx = outX >= 0 ? 1 : -1, sy = outY >= 0 ? 1 : -1;
      dirs = Math.abs(outX) >= Math.abs(outY)
        ? [[sx, 0], [0, sy], [0, -sy], [-sx, 0]]
        : [[0, sy], [sx, 0], [-sx, 0], [0, -sy]];
    }

    let placed = null;
    for (const vs of viaTierList) {
      if (placed) break;
      const vr = vs.diameterMil / 2;
      // 策略 A：单段正交直出（起步严格越过焊盘边界 + viaRadius + 3mil，杜绝 viaOnPad）
      for (const [ux, uy] of dirs) {
        if (placed) break;
        const halfAxis = ux !== 0 ? pd.w / 2 : pd.h / 2;
        const startD = Math.ceil(halfAxis + vr + 3.5);
        for (let d = startD; d <= startD + 75; d += 5) {
          const vx = round(pd.x + ux * d, 2), vy = round(pd.y + uy * d, 2);
          if (viaClear(vx, vy, pd.net, vs, null) && stubClear(pd.x, pd.y, vx, vy, stubW, pd.net, pd.layer, pd)) {
            placed = { vs, pts: [[round(pd.x, 2), round(pd.y, 2)], [vx, vy]], vx, vy, stubW, style: 'straight' };
            break;
          }
        }
      }
      // 策略 B：长轴直出后 45° 错阶折线（解救高密 QFP/QFN 相邻同网/异网脚拥塞）
      if (!placed) {
        for (const [ux, uy] of dirs.slice(0, 2)) {
          if (placed) break;
          const halfAxis = ux !== 0 ? pd.w / 2 : pd.h / 2;
          const p0d = Math.ceil(halfAxis + 6);
          const tx = -uy, ty = ux;
          for (const leg1 of [p0d, p0d + 12, p0d + 24, p0d + 38]) {
            if (placed) break;
            const mx = round(pd.x + ux * leg1, 2), my = round(pd.y + uy * leg1, 2);
            if (!stubClear(pd.x, pd.y, mx, my, stubW, pd.net, pd.layer, pd)) continue;
            for (const sgn of [1, -1]) {
              if (placed) break;
              for (const diag of [16, 26, 36, 48]) {
                const vx = round(mx + (ux + sgn * tx) * diag, 2);
                const vy = round(my + (uy + sgn * ty) * diag, 2);
                if (viaClear(vx, vy, pd.net, vs, null) && stubClear(mx, my, vx, vy, stubW, pd.net, pd.layer, pd)) {
                  placed = { vs, pts: [[round(pd.x, 2), round(pd.y, 2)], [mx, my], [vx, vy]], vx, vy, stubW, style: 'stagger45' };
                  break;
                }
              }
            }
          }
        }
      }
    }

    if (placed) {
      routes.push({ net: pd.net, layer: pd.layer, widthMil: round(placed.stubW, 2), points: placed.pts, targetPad: pd.key, style: placed.style });
      plannedVias.push({ net: pd.net, x: placed.vx, y: placed.vy, holeMil: placed.vs.holeMil, diameterMil: placed.vs.diameterMil, targetPad: pd.key, style: placed.style });
      vias.push({ net: pd.net, x: placed.vx, y: placed.vy, r: placed.vs.diameterMil / 2, holeR: placed.vs.holeMil / 2 });
      for (let i = 0; i + 1 < placed.pts.length; i += 1) {
        segs.push({ net: pd.net, layer: pd.layer, x1: placed.pts[i][0], y1: placed.pts[i][1], x2: placed.pts[i + 1][0], y2: placed.pts[i + 1][1], hw: placed.stubW / 2 });
      }
    } else {
      failedPads.push({ pad: pd.key, net: pd.net, x: round(pd.x, 2), y: round(pd.y, 2), layer: pd.layer, reason: 'no-collision-free-via-slot' });
    }
  }

  let applied = { lines: 0, vias: 0, viasRefreshed: 0 };
  let saved = null;
  if (!dryRun && (routes.length || plannedVias.length)) {
    let groupId = null;
    if (cmdGuard && typeof cmdGuard.beginGuardedCommandGroup === 'function') {
      const cg = await cmdGuard.beginGuardedCommandGroup(eda, 'pcb_fanout', { warnings: W, recoverCommandGroup: A.recoverCommandGroup });
      if (!cg.ok) {
        return fail(cg.code || 'COMMAND_GROUP_CONFLICT', cg.message, await snapshot(), {
          dryRun: false, writePerformed: false, leakedGroupId: cg.leakedGroupId || null,
          planned: { routes: routes.length, vias: plannedVias.length },
        });
      }
      groupId = cg.groupId;
    }
    const createdViaRefs = [];
    try {
      for (const r of routes) {
        for (let i = 0; i + 1 < r.points.length; i += 1) {
          const ln = await eda.pcb_PrimitiveLine.create(r.net, r.layer, r.points[i][0], r.points[i][1], r.points[i + 1][0], r.points[i + 1][1], r.widthMil);
          if (!ln) throw new Error('pcb_PrimitiveLine.create 返回空（net=' + r.net + '）');
          applied.lines += 1;
        }
      }
      for (const v of plannedVias) {
        const cv = await eda.pcb_PrimitiveVia.create(v.net, v.x, v.y, v.holeMil, v.diameterMil, viaType, null, null, false);
        if (!cv) throw new Error('pcb_PrimitiveVia.create 返回空（net=' + v.net + '）');
        applied.vias += 1;
        const vid = cv.getState_PrimitiveId && cv.getState_PrimitiveId();
        if (vid) createdViaRefs.push({ id: vid, x: v.x, y: v.y });
      }
      if (groupId && cmdGuard && typeof cmdGuard.commitGuardedCommandGroup === 'function') {
        const cm = await cmdGuard.commitGuardedCommandGroup(eda, groupId);
        if (!cm.ok) {
          const adj = mutOutcome ? mutOutcome.resolveMutationOutcome({ writeAttempted: true, readbackStatus: 'UNMEASURED' }) : { outcome: 'unknown', retryAllowed: false };
          return fail(cm.code || 'COMMAND_GROUP_COMMIT_FAILED', cm.message, await snapshot(), Object.assign({ applied, groupId }, adj));
        }
      }
    } catch (e) {
      if (groupId && cmdGuard && typeof cmdGuard.rollbackGuardedCommandGroup === 'function') {
        await cmdGuard.rollbackGuardedCommandGroup(eda, groupId, { warnings: W });
      }
      return fail(codeOf(e), '扇出落盘失败：' + msgOf(e), await snapshot(), { applied, outcome: 'unknown', retryAllowed: false });
    }
    if (A.refreshVias !== false && eda.pcb_PrimitiveVia && typeof eda.pcb_PrimitiveVia.modify === 'function') {
      for (const rv of createdViaRefs) {
        try { await eda.pcb_PrimitiveVia.modify(rv.id, { x: rv.x, y: rv.y }); applied.viasRefreshed += 1; } catch (e) {}
      }
    }
    if (A.save !== false && eda.pcb_Document && typeof eda.pcb_Document.save === 'function') {
      try { saved = await eda.pcb_Document.save(); } catch (e) { W.push('保存 PCB 失败：' + msgOf(e)); }
    }
  }

  return ok(await snapshot(), {
    dryRun,
    pcb: { board: board.name, uuid: pcbUuid },
    nets: targetNets,
    clearancesMil: { trackToTrack: round(clrTT, 2), trackToPad: round(clrTP, 2), viaToPad: round(clrVP, 2), viaToVia: round(clrVV, 2), holeToHole: round(holeToHoleFloor, 2) },
    summary: {
      candidatePads: targetPads.length,
      fannedOut: routes.length,
      epadVias: epadVias.length,
      skippedAlreadyConnected: skippedPads.length,
      failed: failedPads.length,
      totalVias: plannedVias.length,
    },
    routes,
    vias: plannedVias,
    failedPads: failedPads.slice(0, 60),
    skippedPads: skippedPads.slice(0, 60),
    applied: dryRun ? null : applied,
    saved,
  }, (dryRun ? '扇出预演完成' : '扇出落盘完成') + '：成功 ' + routes.length + ' 焊盘 + ' + epadVias.length + ' EPAD 孔，跳过 ' + skippedPads.length + '，失败 ' + failedPads.length);
} catch (e) {
  return fail(codeOf(e), msgOf(e), await snapshot());
}
