// lceda-pro skill / pcb_stitch.js (v5.1)
// 自动化地孔缝合与高速伴随回流地孔（默认 viaType=0 THROUGH；可通过 args.viaType / profile.via.groundStitch.viaType 设为 2 SUTURE）：
//   0) gndPadVia：仅对单面 SMD GND 焊盘打就近下地逃逸孔（跳过已贯通顶底的 THT 多层焊盘！）；
//   1) returnVia：在每个高速/差分换层过孔周围 25~55mil 内自动补打伴随 GND 回流孔；
//   2) perimeter：沿板框内缩 edgeInsetMil 按 spacing 打一圈屏蔽地孔围栏；
//   3) grid：在板内空旷区按 gridSpacing 打交错网格缝合地孔。
// v5.1 实机修复：矩形焊盘精确 bbox 避障、THT/过孔 hole-to-hole 孔间距硬校核、排除 THT 地焊盘防 Other Spacing、可配 viaType（默认 0）。
// 官方 API：eda.pcb_PrimitiveVia.create(net,x,y,hole,dia,viaType) / getAll、
//          eda.pcb_PrimitiveComponent.getAll / getAllPinsByPrimitiveId、
//          eda.pcb_PrimitiveLine.getAll / eda.pcb_PrimitivePolyline.getAll、
//          eda.pcb_PrimitiveRegion.getAll / eda.pcb_PrimitivePour.rebuildAllCopperRegions、
//          eda.pcb_Drc.getCurrentRuleConfiguration、
//          eda.pcb_Document.beginCommandGroup / commitCommandGroup / rollbackCommandGroup / save。
const TOOL = 'pcb_stitch';
const A = (typeof __CLI__ === 'object' && __CLI__ && __CLI__.args) || {};
const T0 = Date.now();
const W = [];
const now = () => Date.now();
const sleep = (ms) => new Promise((r) => eda.sys_Timer.setTimeoutTimer('lceda_' + Math.random().toString(36).slice(2), ms, r));
const msgOf = (e) => String((e && (e.message || (e.error && e.error.message))) || e);
const codeOf = (e) => (e && (e.code || (e.error && e.error.code))) || 'EXECUTION_ERROR';
const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
const round = (v, p) => Math.round(v * 10 ** (p || 2)) / 10 ** (p || 2);
const fail = (code, message, project, data) => ({ ok: false, tool: TOOL, code, message, project: project || null, data: data || null, warnings: W, elapsedMs: now() - T0 });
const ok = (project, data, message) => ({ ok: true, tool: TOOL, code: 'OK', message: message || 'ok', project, data: data || null, warnings: W, elapsedMs: now() - T0 });

const DEFAULTS = {
  netPatterns: {
    ground: ['^GND', '^AGND$', '^DGND$', '^PGND$', '^VSS', '^0V$'],
    highSpeed: ['^CLK', 'CLK$', '^XTAL', '^OSC', '^HSE', '^LSE', '^USB_?D[+-]?[PNM]?$', '^D[+-]$', '^MISO', 'MISO$', '^MOSI', 'MOSI$', '^SCK', 'SCK$', '^SCLK', 'SCLK$', '^QSPI', '^SDIO', '^ETH_', '^MIPI', '^HDMI', '^DDR', '^SWDIO', 'SWDIO$', '^SWCLK', 'SWCLK$', '^CAN_?[HL]$', '^RS485'],
  },
  via: {
    groundStitch: {
      hole: 12, diameter: 20, viaType: 0, gndPadVia: true, gndPadViaMaxDistMil: 55, gndStubWidthMil: 16,
      spacing: 140, gridSpacing: 260, edgeInsetMil: 40,
      returnViaRadiusMil: 35, returnViaMaxDistMil: 65, clearanceMil: 12, holeToHoleMil: 12, maxVias: 90,
    },
  },
  pour: { keepout: { categories: { antenna: { patterns: ['^ANT', '^U_ANT', '^AE\\d', '^RF_?ANT'], marginMil: 80 } } } },
};
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
function deepMerge(b, o) {
  if (!isObj(o)) return b;
  const out = Object.assign({}, b);
  for (const k of Object.keys(o)) out[k] = isObj(o[k]) && isObj(out[k]) ? deepMerge(out[k], o[k]) : o[k];
  return out;
}
const P = deepMerge(DEFAULTS, A.profile || {});
const NP = P.netPatterns || {};
const GS = (P.via && P.via.groundStitch) || DEFAULTS.via.groundStitch;
const matchAny = (list, s) => (Array.isArray(list) ? list : []).some((p) => { try { return (p instanceof RegExp ? p : new RegExp(String(p))).test(String(s || '')); } catch (e) { return false; } });

function ptSegDist(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1;
  const l2 = dx * dx + dy * dy;
  if (l2 <= 1e-9) return Math.hypot(px - x1, py - y1);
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
function toMil(v, unit) {
  const u = String(unit || 'mm').toLowerCase();
  if (u === 'mil') return v;
  if (u === 'inch' || u === 'in') return v * 1000;
  if (u === 'um' || u === 'µm') return v / 25.4;
  return v * 39.37007874;
}
function padBoxOf(pad, px, py) {
  const g = pad.getState_Pad ? pad.getState_Pad() : null;
  if (g) {
    if (g.bbox && typeof g.bbox.minX === 'number' && typeof g.bbox.maxX === 'number' && typeof g.bbox.minY === 'number' && typeof g.bbox.maxY === 'number') {
      const bcx = (g.bbox.minX + g.bbox.maxX) / 2, bcy = (g.bbox.minY + g.bbox.maxY) / 2;
      let dx = 0, dy = 0;
      if (Math.abs(bcx - px) > 1 || Math.abs(bcy - py) > 1) {
        if (typeof g.x === 'number' && typeof g.y === 'number') { dx = px - g.x; dy = py - g.y; }
        else { dx = px - bcx; dy = py - bcy; }
      }
      return { minX: g.bbox.minX + dx, minY: g.bbox.minY + dy, maxX: g.bbox.maxX + dx, maxY: g.bbox.maxY + dy };
    }
    if (typeof g.width === 'number' && typeof g.height === 'number') {
      return { minX: px - g.width / 2, minY: py - g.height / 2, maxX: px + g.width / 2, maxY: py + g.height / 2 };
    }
    if (typeof g.width === 'number') {
      return { minX: px - g.width / 2, minY: py - g.width / 2, maxX: px + g.width / 2, maxY: py + g.width / 2 };
    }
  }
  return { minX: px - 18, minY: py - 18, maxX: px + 18, maxY: py + 18 };
}
function padHoleDiaOf(pad, g, isThroughHole, box) {
  try {
    if (typeof pad.getState_Hole === 'function') {
      const h = pad.getState_Hole();
      if (typeof h === 'number' && h > 0) return h;
      if (h && typeof h.diameter === 'number' && h.diameter > 0) return h.diameter;
      if (Array.isArray(h) && typeof h[1] === 'number' && h[1] > 0) return h[1];
    }
  } catch (e) { /* ignore */ }
  if (g) {
    if (typeof g.holeDiameter === 'number' && g.holeDiameter > 0) return g.holeDiameter;
    if (typeof g.drillDiameter === 'number' && g.drillDiameter > 0) return g.drillDiameter;
    if (g.hole && typeof g.hole.diameter === 'number' && g.hole.diameter > 0) return g.hole.diameter;
  }
  if (isThroughHole && box) {
    // 若客户端未暴露钻孔尺寸，保守按焊盘短边的 60% 估算（典型 THT 排针 ~39mil / 71mil 焊盘）
    return Math.max(12, Math.min(box.maxX - box.minX, box.maxY - box.minY) * 0.6);
  }
  return 0;
}
function polySegments(poly) {
  const segs = [];
  if (!poly) return segs;
  const src = typeof poly.getSource === 'function' ? poly.getSource() : (Array.isArray(poly) ? poly : null);
  if (!Array.isArray(src)) return segs;
  const nums = [];
  for (let i = 0; i < src.length; i += 1) {
    if (typeof src[i] === 'number' && isFinite(src[i])) nums.push(src[i]);
    else if (typeof src[i] === 'string' && /^[LRC]$/i.test(src[i])) continue;
  }
  for (let i = 0; i + 3 < nums.length; i += 2) segs.push([nums[i], nums[i + 1], nums[i + 2], nums[i + 3]]);
  return segs;
}
async function snapshot() {
  try {
    const p = await eda.dmt_Project.getCurrentProjectInfo();
    if (!p) return { open: false };
    const boards = (await eda.dmt_Board.getAllBoardsInfo().catch(() => [])) || [];
    return { open: true, uuid: p.uuid, friendlyName: p.friendlyName, boards: boards.map((b) => ({ name: b.name, schematic: b.schematic && b.schematic.uuid, pcb: b.pcb && b.pcb.uuid })) };
  } catch (e) { return { open: false }; }
}
async function openAndActivate(uuid) {
  const tab = await eda.dmt_EditorControl.openDocument(uuid);
  if (!tab || (await eda.dmt_EditorControl.activateDocument(tab)) !== true) throw Object.assign(new Error('打开/激活 PCB 失败'), { code: 'OPEN_DOC_FAILED' });
  await sleep(500);
}

try {
  if (!eda.pcb_PrimitiveVia || typeof eda.pcb_PrimitiveVia.create !== 'function') {
    return fail('API_UNAVAILABLE', '当前客户端不支持 eda.pcb_PrimitiveVia.create', await snapshot());
  }
  const p = await eda.dmt_Project.getCurrentProjectInfo().catch(() => null);
  if (!p) return fail('NO_PROJECT', '当前没有打开的工程', null);
  const boards = (await eda.dmt_Board.getAllBoardsInfo()) || [];
  if (!boards.length) return fail('NO_BOARD', '工程内没有 Board', await snapshot());
  const board = A.board ? boards.find((b) => b.name === A.board) : boards[0];
  if (!board) return fail('NO_BOARD', '找不到 Board: ' + A.board, await snapshot());
  const pcbUuid = board.pcb && board.pcb.uuid;
  if (!pcbUuid) return fail('NO_PCB', 'Board 没有关联 PCB', await snapshot());
  await openAndActivate(pcbUuid);

  // ---------- 解析目标地网络（v5.4：严格按精确网络名缝合，禁止跨多地网混缝旁路保护/采样/隔离） ----------
  const allNets = ((await (eda.pcb_Net.getAllNetsName ? eda.pcb_Net.getAllNetsName() : eda.pcb_Net.getAllNetName()).catch(() => [])) || []).filter(Boolean);
  const allGroundNets = allNets.filter((n) => matchAny(NP.ground, n));
  let gndNet = A.net || null;
  if (!gndNet) gndNet = allNets.includes('GND') ? 'GND' : allGroundNets[0];
  if (!gndNet) return fail('NO_GROUND_NET', 'PCB 网络表中未找到 GND/地网络，无法打缝合地孔', await snapshot());
  if (allGroundNets.length > 1) {
    W.push('检测到多个独立地网络（' + allGroundNets.join(', ') + '）：本次缝合严格仅作用于 ' + gndNet + '，其余地网按异网避障，禁止跨地混缝旁路防反接/采样/隔离边界');
  }

  // ---------- 板框 ----------
  let boardBox = null;
  try {
    const page = await eda.pcb_Primitive.findPrimitives({ layers: [11], limit: 500 });
    const ids = ((page && page.items) || []).map((it) => it.primitiveId).filter(Boolean);
    if (ids.length) {
      const b = await eda.pcb_Primitive.getPrimitivesBBox(ids);
      if (b) boardBox = { minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY };
    }
  } catch (e) { W.push('读取板框失败：' + msgOf(e)); }
  if (!boardBox) return fail('NO_BOARD_OUTLINE', '找不到 11 号层板框，无法安全计算缝合孔区域', await snapshot());

  const hole = num(A.holeMil, num(GS.hole, 12));
  const dia = num(A.diameterMil, num(GS.diameter, 20));
  const viaType = num(A.viaType, num(GS.viaType, 0));
  const clearance = num(A.clearanceMil, num(GS.clearanceMil, 12));
  let holeToHoleFloor = num(A.holeToHoleMil, num(GS.holeToHoleMil, 12));
  try {
    if (eda.pcb_Drc && typeof eda.pcb_Drc.getCurrentRuleConfiguration === 'function') {
      const cfg = await eda.pcb_Drc.getCurrentRuleConfiguration();
      const c = cfg && cfg.config ? cfg.config : cfg;
      const other = c && c.Spacing && c.Spacing['Other Spacing'] && c.Spacing['Other Spacing'].otherClearance;
      if (other && other.form && typeof other.form.hole2Hole === 'number') {
        holeToHoleFloor = Math.max(holeToHoleFloor, round(toMil(other.form.hole2Hole, other.unit || 'mm'), 3));
      }
    }
  } catch (e) { /* keep default */ }
  const edgeInset = num(A.edgeInsetMil, num(GS.edgeInsetMil, 40));
  const spacing = Math.max(dia + clearance, num(A.spacingMil, num(GS.spacing, 140)));
  const gridSpacing = Math.max(dia + clearance, num(A.gridSpacingMil, num(GS.gridSpacing, 260)));
  const retRadius = num(A.returnViaRadiusMil, num(GS.returnViaRadiusMil, 35));
  const retMaxDist = num(A.returnViaMaxDistMil, num(GS.returnViaMaxDistMil, 65));
  const gndPadMaxDist = num(A.gndPadViaMaxDistMil, num(GS.gndPadViaMaxDistMil, 55));
  const gndStubWidth = num(A.gndStubWidthMil, num(GS.gndStubWidthMil, 16));
  const connectGndStub = A.connectGndPadStub !== false;
  const maxVias = Math.max(1, Math.min(1000, num(A.maxVias, num(GS.maxVias, 90))));
  const defaultModes = GS.gndPadVia === false ? ['returnVia', 'perimeter', 'grid'] : ['gndPadVia', 'returnVia', 'perimeter', 'grid'];
  const modes = Array.isArray(A.modes) && A.modes.length ? A.modes : defaultModes;
  const dryRun = A.dryRun === true;
  const rVia = dia / 2;
  const rHole = hole / 2;

  // ---------- 收集几何障碍物（精确矩形焊盘 / THT 钻孔 / 全层走线 / 已有过孔 / 禁布区 / 天线净空 / 真实板框折线） ----------
  const obstacles = { pads: [], segs: [], vias: [], boxes: [], outlineSegs: [] };
  const smdGndPads = [];
  let skippedThtGndPads = 0;
  const comps = (await eda.pcb_PrimitiveComponent.getAll().catch(() => [])) || [];
  const antPats = (P.pour && P.pour.keepout && P.pour.keepout.categories && P.pour.keepout.categories.antenna && P.pour.keepout.categories.antenna.patterns) || ['^ANT', '^U_ANT', '^AE\\d', '^RF_?ANT'];
  const antMargin = (P.pour && P.pour.keepout && P.pour.keepout.categories && P.pour.keepout.categories.antenna && num(P.pour.keepout.categories.antenna.marginMil, 80)) || 80;
  for (const c of comps) {
    const cid = c.getState_PrimitiveId();
    const des = String((c.getState_Designator && c.getState_Designator()) || '');
    const compLayer = num(c.getState_Layer && c.getState_Layer(), 1);
    const cb = await eda.pcb_Primitive.getPrimitivesBBox([cid]).catch(() => null);
    const cx = cb ? (cb.minX + cb.maxX) / 2 : num(c.getState_X && c.getState_X(), 0);
    const cy = cb ? (cb.minY + cb.maxY) / 2 : num(c.getState_Y && c.getState_Y(), 0);
    if (matchAny(antPats, des) && cb) {
      obstacles.boxes.push({ minX: cb.minX - antMargin, minY: cb.minY - antMargin, maxX: cb.maxX + antMargin, maxY: cb.maxY + antMargin });
    }
    const pads = (await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(cid).catch(() => [])) || [];
    for (const pad of pads) {
      const px = num(pad.getState_X(), NaN), py = num(pad.getState_Y(), NaN);
      if (!isFinite(px) || !isFinite(py)) continue;
      const pnet = String((pad.getState_Net && pad.getState_Net()) || '');
      const g = pad.getState_Pad ? pad.getState_Pad() : null;
      const pLayer = num(pad.getState_Layer && pad.getState_Layer(), 0);
      const lIds = g && Array.isArray(g.layerIds) ? g.layerIds : (g && Array.isArray(g.layers) ? g.layers : (pLayer > 0 ? [pLayer] : [compLayer]));
      const box = padBoxOf(pad, px, py);
      const hw = (box.maxX - box.minX) / 2, hh = (box.maxY - box.minY) / 2;
      const pr = Math.max(hw, hh);
      const rawHole = padHoleDiaOf(pad, g, false, null);
      const isThroughHole = pLayer === 12 || lIds.includes(12) || lIds.length > 1 || rawHole > 0;
      const holeDia = isThroughHole ? padHoleDiaOf(pad, g, true, box) : 0;
      obstacles.pads.push({ x: px, y: py, box, hw, hh, r: pr, holeR: holeDia / 2, isThroughHole, net: pnet, layerIds: lIds });
      if (pnet === gndNet) {
        if (isThroughHole) {
          skippedThtGndPads += 1;
        } else {
          smdGndPads.push({ des, padNumber: String((pad.getState_PadNumber && pad.getState_PadNumber()) || ''), x: px, y: py, box, hw, hh, r: pr, layer: lIds[0] || compLayer, cx, cy });
        }
      }
    }
  }
  const lines = (await eda.pcb_PrimitiveLine.getAll().catch(() => [])) || [];
  for (const l of lines) {
    const x1 = num(l.getState_StartX(), NaN), y1 = num(l.getState_StartY(), NaN);
    const x2 = num(l.getState_EndX(), NaN), y2 = num(l.getState_EndY(), NaN);
    const lnet = String((l.getState_Net && l.getState_Net()) || '');
    const lyr = num(l.getState_Layer && l.getState_Layer(), 1);
    if (isFinite(x1) && isFinite(y1) && isFinite(x2) && isFinite(y2)) obstacles.segs.push({ x1, y1, x2, y2, hw: num(l.getState_LineWidth(), 6) / 2, net: lnet, layer: lyr });
  }
  const polys = (await eda.pcb_PrimitivePolyline.getAll().catch(() => [])) || [];
  for (const pl of polys) {
    const lyr = num(pl.getState_Layer && pl.getState_Layer(), 0);
    if (lyr === 11) {
      for (const s of polySegments(pl.getState_Polygon && pl.getState_Polygon())) obstacles.outlineSegs.push({ x1: s[0], y1: s[1], x2: s[2], y2: s[3] });
      continue;
    }
    const hw = num(pl.getState_LineWidth && pl.getState_LineWidth(), 6) / 2;
    for (const s of polySegments(pl.getState_Polygon && pl.getState_Polygon())) obstacles.segs.push({ x1: s[0], y1: s[1], x2: s[2], y2: s[3], hw, net: '', layer: lyr });
  }
  const regions = (await eda.pcb_PrimitiveRegion.getAll().catch(() => [])) || [];
  for (const reg of regions) {
    const rid = reg.getState_PrimitiveId && reg.getState_PrimitiveId();
    if (!rid) continue;
    const b = await eda.pcb_Primitive.getPrimitivesBBox([rid]).catch(() => null);
    if (b) obstacles.boxes.push({ minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY });
  }
  const existingVias = (await eda.pcb_PrimitiveVia.getAll().catch(() => [])) || [];
  const gndVias = [];
  const hsVias = [];
  const diffNetSet = new Set();
  try {
    if (eda.pcb_Drc && typeof eda.pcb_Drc.getAllDifferentialPairs === 'function') {
      const raw = await eda.pcb_Drc.getAllDifferentialPairs();
      const arr = Array.isArray(raw) ? raw : (isObj(raw) ? Object.values(raw) : []);
      for (const x of arr) { if (x.positiveNet || x.p) diffNetSet.add(x.positiveNet || x.p); if (x.negativeNet || x.n) diffNetSet.add(x.negativeNet || x.n); }
    }
  } catch (e) { /* ignore */ }
  for (const v of existingVias) {
    const vx = num(v.getState_X(), NaN), vy = num(v.getState_Y(), NaN);
    if (!isFinite(vx) || !isFinite(vy)) continue;
    const vd = num(v.getState_Diameter(), 20), vh = num(v.getState_HoleDiameter && v.getState_HoleDiameter(), 12), vnet = String((v.getState_Net && v.getState_Net()) || '');
    obstacles.vias.push({ x: vx, y: vy, r: vd / 2, holeR: vh / 2, net: vnet });
    if (vnet === gndNet) gndVias.push({ x: vx, y: vy });
    else if (diffNetSet.has(vnet) || matchAny(NP.highSpeed, vnet)) hsVias.push({ x: vx, y: vy, net: vnet });
  }

  function isClear(x, y, minEdge) {
    const me = Math.max(rVia + 12, minEdge || 15);
    if (x < boardBox.minX + me || x > boardBox.maxX - me || y < boardBox.minY + me || y > boardBox.maxY - me) return false;
    for (const os of obstacles.outlineSegs) {
      if (ptSegDist(x, y, os.x1, os.y1, os.x2, os.y2) < me) return false;
    }
    for (const b of obstacles.boxes) {
      if (x >= b.minX - rVia - clearance && x <= b.maxX + rVia + clearance && y >= b.minY - rVia - clearance && y <= b.maxY + rVia + clearance) return false;
    }
    for (const pd of obstacles.pads) {
      if (ptBoxDist(x, y, pd.box) < rVia + clearance) return false;
      if (pd.isThroughHole && Math.hypot(x - pd.x, y - pd.y) < pd.holeR + rHole + holeToHoleFloor) return false;
    }
    for (const v of obstacles.vias) {
      const dc = Math.hypot(x - v.x, y - v.y);
      if (dc < v.r + rVia + clearance) return false;
      if (dc < num(v.holeR, 0) + rHole + holeToHoleFloor) return false;
    }
    for (const s of obstacles.segs) {
      if (ptSegDist(x, y, s.x1, s.y1, s.x2, s.y2) < s.hw + rVia + clearance) return false;
    }
    return true;
  }
  function stubIsClear(gp, vx, vy) {
    const hw = gndStubWidth / 2;
    for (const pd of obstacles.pads) {
      if (pd.net === gndNet) continue;
      if (!pd.isThroughHole && pd.layerIds && !pd.layerIds.includes(gp.layer)) continue;
      if (segBoxDist(gp.x, gp.y, vx, vy, pd.box) < hw + Math.max(6, clearance * 0.6)) return false;
    }
    for (const s of obstacles.segs) {
      if (s.layer !== gp.layer || s.net === gndNet) continue;
      const d = segSegDist(gp.x, gp.y, vx, vy, s.x1, s.y1, s.x2, s.y2);
      if (d < s.hw + hw + Math.max(6, clearance * 0.6)) return false;
    }
    return true;
  }

  const planned = [];
  const plannedStubs = [];
  const tryPlan = (x, y, mode, refNet, minEdge, stubFrom) => {
    if (planned.length >= maxVias) return false;
    const rx = round(x, 1), ry = round(y, 1);
    if (!isClear(rx, ry, minEdge)) return false;
    if (stubFrom && connectGndStub && !stubIsClear(stubFrom, rx, ry)) return false;
    planned.push({ x: rx, y: ry, mode, refNet: refNet || null });
    obstacles.vias.push({ x: rx, y: ry, r: rVia, holeR: rHole, net: gndNet });
    gndVias.push({ x: rx, y: ry });
    if (stubFrom && connectGndStub) {
      plannedStubs.push({ layer: stubFrom.layer, x1: round(stubFrom.x, 1), y1: round(stubFrom.y, 1), x2: rx, y2: ry, width: gndStubWidth, pad: stubFrom.des + '.' + stubFrom.padNumber });
      obstacles.segs.push({ x1: stubFrom.x, y1: stubFrom.y, x2: rx, y2: ry, hw: gndStubWidth / 2, net: gndNet, layer: stubFrom.layer });
    }
    return true;
  };

  // 模式 0（最高优先级）：单面 SMD GND 焊盘就近下地逃逸孔 + 短粗引线（彻底消灭孤岛 GND 焊盘）
  if (modes.includes('gndPadVia')) {
    for (const gp of smdGndPads) {
      if (gndVias.some((gv) => Math.hypot(gv.x - gp.x, gv.y - gp.y) <= gndPadMaxDist)) continue;
      const outDeg = Math.round((Math.atan2(gp.y - gp.cy, gp.x - gp.cx) * 180 / Math.PI) / 45) * 45;
      const candDegs = [outDeg, outDeg + 45, outDeg - 45, outDeg + 90, outDeg - 90, outDeg + 135, outDeg - 135, outDeg + 180];
      const baseR = Math.max(24, Math.ceil(gp.r + rVia + clearance + 2));
      let placed = false;
      for (const rad of [baseR, baseR + 10, baseR + 18]) {
        for (const deg of candDegs) {
          const a = (deg * Math.PI) / 180;
          if (tryPlan(gp.x + Math.cos(a) * rad, gp.y + Math.sin(a) * rad, 'gndPadVia', gp.des + '.' + gp.padNumber, 15, gp)) { placed = true; break; }
        }
        if (placed) break;
      }
    }
  }

  // 模式 1：高速 / 差分过孔伴随回流地孔
  if (modes.includes('returnVia')) {
    const angles = [0, 45, 90, 135, 180, 225, 270, 315];
    for (const hv of hsVias) {
      if (gndVias.some((gv) => Math.hypot(gv.x - hv.x, gv.y - hv.y) <= retMaxDist)) continue;
      let placed = false;
      for (const rad of [retRadius, retRadius + 10, retRadius + 20]) {
        for (const deg of angles) {
          const a = (deg * Math.PI) / 180;
          if (tryPlan(hv.x + Math.cos(a) * rad, hv.y + Math.sin(a) * rad, 'returnVia', hv.net, 15)) { placed = true; break; }
        }
        if (placed) break;
      }
      if (!placed) W.push('高速过孔 ' + hv.net + '@(' + round(hv.x) + ',' + round(hv.y) + ') 附近无空位放置伴随地孔，请手工微调');
    }
  }
  // 模式 2：板边屏蔽地孔围栏
  if (modes.includes('perimeter')) {
    const x0 = boardBox.minX + edgeInset, x1 = boardBox.maxX - edgeInset;
    const y0 = boardBox.minY + edgeInset, y1 = boardBox.maxY - edgeInset;
    if (x1 > x0 && y1 > y0) {
      for (let x = x0; x <= x1 + 0.1; x += spacing) { tryPlan(x, y0, 'perimeter', null, edgeInset - 1); tryPlan(x, y1, 'perimeter', null, edgeInset - 1); }
      for (let y = y0 + spacing; y < y1 - 0.1; y += spacing) { tryPlan(x0, y, 'perimeter', null, edgeInset - 1); tryPlan(x1, y, 'perimeter', null, edgeInset - 1); }
    }
  }
  // 模式 3：内部交错网格缝合孔
  if (modes.includes('grid')) {
    const x0 = boardBox.minX + edgeInset + gridSpacing * 0.5, x1 = boardBox.maxX - edgeInset - gridSpacing * 0.5;
    const y0 = boardBox.minY + edgeInset + gridSpacing * 0.5, y1 = boardBox.maxY - edgeInset - gridSpacing * 0.5;
    let row = 0;
    for (let y = y0; y <= y1; y += gridSpacing, row += 1) {
      const off = (row % 2) * (gridSpacing * 0.5);
      for (let x = x0 + off; x <= x1; x += gridSpacing) tryPlan(x, y, 'grid', null, edgeInset);
    }
  }

  // ---------- 写入过孔与 GND 焊盘引线（原子命令组） ----------
  const created = [], failed = [];
  let createdStubs = 0, rebuilt = null, saved = null;
  if (!dryRun && planned.length) {
    let groupId = null;
    if (typeof eda.pcb_Document.beginCommandGroup === 'function') {
      try { const g = await eda.pcb_Document.beginCommandGroup('pcb_stitch'); groupId = g && g.groupId; } catch (e) { W.push('beginCommandGroup: ' + msgOf(e)); }
    }
    try {
      for (const item of planned) {
        const res = await eda.pcb_PrimitiveVia.create(gndNet, item.x, item.y, hole, dia, viaType, null, null, false);
        if (!res) failed.push(Object.assign({ reason: 'create-returned-undefined' }, item));
        else created.push(Object.assign({ id: res.getState_PrimitiveId ? res.getState_PrimitiveId() : null }, item));
      }
      if (plannedStubs.length && eda.pcb_PrimitiveLine && typeof eda.pcb_PrimitiveLine.create === 'function') {
        for (const st of plannedStubs) {
          const ln = await eda.pcb_PrimitiveLine.create(gndNet, st.layer, st.x1, st.y1, st.x2, st.y2, st.width);
          if (ln) createdStubs += 1;
        }
      }
      if (groupId && typeof eda.pcb_Document.commitCommandGroup === 'function') await eda.pcb_Document.commitCommandGroup(groupId).catch(() => {});
    } catch (e) {
      if (groupId && typeof eda.pcb_Document.rollbackCommandGroup === 'function') await eda.pcb_Document.rollbackCommandGroup(groupId).catch(() => {});
      return fail(codeOf(e), '创建缝合地孔失败（已回滚）：' + msgOf(e), await snapshot());
    }
    if (A.rebuildPour !== false && created.length && eda.pcb_PrimitivePour && typeof eda.pcb_PrimitivePour.rebuildAllCopperRegions === 'function') {
      try { const r = await eda.pcb_PrimitivePour.rebuildAllCopperRegions(); rebuilt = { count: Array.isArray(r) ? r.length : 0 }; } catch (e) { W.push('重算覆铜失败：' + msgOf(e)); }
    }
    if (A.save !== false && created.length) {
      try { saved = await eda.pcb_Document.save(); } catch (e) { W.push('保存 PCB 失败：' + msgOf(e)); }
    }
  }

  const byMode = { gndPadVia: 0, returnVia: 0, perimeter: 0, grid: 0 };
  for (const x of (dryRun ? planned : created)) byMode[x.mode] = (byMode[x.mode] || 0) + 1;
  return ok(await snapshot(), {
    pcb: { board: board.name, uuid: pcbUuid }, net: gndNet, dryRun, modes,
    via: { holeMil: hole, diameterMil: dia, viaType, holeToHoleFloorMil: holeToHoleFloor },
    counts: { planned: planned.length, created: created.length, failed: failed.length, gndStubsCreated: dryRun ? plannedStubs.length : createdStubs, smdGndPadsChecked: smdGndPads.length, thtGndPadsSkipped: skippedThtGndPads, highSpeedViasChecked: hsVias.length, byMode },
    vias: (dryRun ? planned : created).slice(0, Math.max(1, num(A.maxItems, 200))),
    rebuilt, saved,
  }, '缝合地孔完成：' + (dryRun ? '预计 ' + planned.length : '创建 ' + created.length) + ' 个 GND 孔（地焊盘下地 ' + byMode.gndPadVia + ' / 伴随回流 ' + byMode.returnVia + ' / 板边 ' + byMode.perimeter + ' / 网格 ' + byMode.grid + '）');
} catch (e) {
  return fail(codeOf(e), msgOf(e), await snapshot());
}
