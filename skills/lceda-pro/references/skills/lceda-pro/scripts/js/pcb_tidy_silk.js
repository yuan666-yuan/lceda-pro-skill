// lceda-pro skill / pcb_tidy_silk.js (v6.0.0) — 独立后置丝印位号规整 + 模块丝印框与电压/接口丝印标注工具
// 目的：
//   1) 把丝印位号整理从 pcb_place.js 独立出来，在布线+铺铜完成后一键清零 silkscreen onPad；
//   2) 固化实机验证过的 eda.pcb_PrimitiveString.create（13 参数，fontFamily 必填非空字符串）与
//      eda.pcb_PrimitivePolyline.create（Layer 3/4 模块边框），自带焊盘避让裁剪与螺旋搜位，告别手写猜参返回 0。
// 官方 API：eda.pcb_PrimitiveAttribute.getAll / modify、eda.pcb_PrimitiveString.create、
//           eda.pcb_PrimitivePolyline.create、eda.pcb_MathPolygon.createPolygon、command_group_guard。
const TOOL = 'pcb_tidy_silk';
const A = (typeof __CLI__ === 'object' && __CLI__ && __CLI__.args) || {};
const T0 = Date.now();
const W = [];
const now = () => Date.now();
const sleep = (ms) => new Promise((r) => eda.sys_Timer.setTimeoutTimer('lceda_silk_' + Math.random().toString(36).slice(2), ms, r));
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
const cmdGuard = loadSharedLib('command_group_guard.js', '__LCEDA_COMMAND_GROUP_GUARD__');

const fail = (code, message, project, data) => ({ ok: false, tool: TOOL, code, message, project: project || null, data: data || null, warnings: W, elapsedMs: now() - T0 });
const ok = (project, data, message) => ({ ok: true, tool: TOOL, code: 'OK', message: message || 'ok', project, data: data || null, warnings: W, elapsedMs: now() - T0 });

const boxHits = (a, b, m) => (a.minX - m < b.maxX && a.maxX + m > b.minX && a.minY - m < b.maxY && a.maxY + m > b.minY);

function clipAxisSegmentAroundBoxes(x1, y1, x2, y2, boxes, padClr) {
  const isHoriz = Math.abs(y2 - y1) <= 0.1;
  const isVert = Math.abs(x2 - x1) <= 0.1;
  if (!isHoriz && !isVert) return [[x1, y1, x2, y2]];
  let lo = isHoriz ? Math.min(x1, x2) : Math.min(y1, y2);
  let hi = isHoriz ? Math.max(x1, x2) : Math.max(y1, y2);
  const fixed = isHoriz ? y1 : x1;
  const cuts = [];
  for (const b of boxes) {
    if (isHoriz) {
      if (fixed >= b.minY - padClr && fixed <= b.maxY + padClr) cuts.push([b.minX - padClr, b.maxX + padClr]);
    } else {
      if (fixed >= b.minX - padClr && fixed <= b.maxX + padClr) cuts.push([b.minY - padClr, b.maxY + padClr]);
    }
  }
  cuts.sort((a, b) => a[0] - b[0]);
  const out = [];
  let cur = lo;
  for (const [c0, c1] of cuts) {
    if (c1 <= cur) continue;
    if (c0 > cur + 4) {
      const e = Math.min(c0, hi);
      if (e > cur + 4) out.push(isHoriz ? [round(cur, 2), round(fixed, 2), round(e, 2), round(fixed, 2)] : [round(fixed, 2), round(cur, 2), round(fixed, 2), round(e, 2)]);
    }
    cur = Math.max(cur, c1);
    if (cur >= hi) break;
  }
  if (hi > cur + 4) {
    out.push(isHoriz ? [round(cur, 2), round(fixed, 2), round(hi, 2), round(fixed, 2)] : [round(fixed, 2), round(cur, 2), round(fixed, 2), round(hi, 2)]);
  }
  return out;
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
    } catch (e) {}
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
    return fail('NEED_CONFIRMATION', 'pcb_tidy_silk 修改丝印须传 confirmed:true；先跑 dryRun:true 查看规整与标注计划', await snapshot(), { requiresConfirmation: true });
  }

  // 板框
  let boardBox = null;
  try {
    const page = await eda.pcb_Primitive.findPrimitives({ layers: [11], limit: 500 });
    const ids = ((page && page.items) || []).map((it) => it.primitiveId).filter(Boolean);
    if (ids.length) {
      const b = await eda.pcb_Primitive.getPrimitivesBBox(ids);
      if (b) boardBox = { minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY };
    }
  } catch (e) {}
  if (!boardBox) boardBox = { minX: -1e6, minY: -1e6, maxX: 1e6, maxY: 1e6 };

  const silkCfg = (A.profile && A.profile.placement && A.profile.placement.silkscreen) || {};
  const padClr = num(A.padClearanceMil, num(silkCfg.padClearanceMil, 8));
  const bodyGap = num(A.bodyGapMil, num(silkCfg.bodyGapMil, 8));
  const hideValues = A.hideValues != null ? !!A.hideValues : silkCfg.hideValueOnSilk !== false;
  const allowedRots = Array.isArray(A.allowedOrientations) && A.allowedOrientations.length
    ? A.allowedOrientations
    : (Array.isArray(silkCfg.allowedOrientations) && silkCfg.allowedOrientations.length ? silkCfg.allowedOrientations : [0, 90]);
  const tidyDesignators = A.tidyDesignators !== false;
  const avoidVias = A.avoidVias === true;
  const onlySet = Array.isArray(A.only) && A.only.length ? new Set(A.only.map(String)) : null;

  // 收集全板焊盘/器件包围盒/孔/过孔
  const compBoxes = new Map();
  const padBoxes = [];
  const rawComps = (await eda.pcb_PrimitiveComponent.getAll().catch(() => [])) || [];
  for (const c of rawComps) {
    const cid = c.getState_PrimitiveId && c.getState_PrimitiveId();
    const des = String((c.getState_Designator && c.getState_Designator()) || '');
    const cLayer = num(c.getState_Layer && c.getState_Layer(), 1);
    const pins = (await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(cid).catch(() => [])) || [];
    let pMinX = Infinity, pMaxX = -Infinity, pMinY = Infinity, pMaxY = -Infinity;
    for (const pin of pins) {
      const pid = pin.getState_PrimitiveId && pin.getState_PrimitiveId();
      let pg = padGeomLib ? padGeomLib.padGeometry(pin, { fallbackLayer: cLayer }) : null;
      if (pg && !pg.valid && pid && eda.pcb_Primitive && typeof eda.pcb_Primitive.getPrimitivesBBox === 'function') {
        const fb = await eda.pcb_Primitive.getPrimitivesBBox([pid]).catch(() => null);
        if (fb) pg = padGeomLib.padGeometry(pin, { fallbackLayer: cLayer, fallbackBBox: fb });
      }
      if (!pg || !pg.valid) continue;
      const b = pg.bbox;
      if (b.minX < pMinX) pMinX = b.minX; if (b.maxX > pMaxX) pMaxX = b.maxX;
      if (b.minY < pMinY) pMinY = b.minY; if (b.maxY > pMaxY) pMaxY = b.maxY;
      if (pg.isThroughHole || (pg.layerIds && pg.layerIds.includes(1))) padBoxes.push({ layer: 1, minX: b.minX, maxX: b.maxX, minY: b.minY, maxY: b.maxY });
      if (pg.isThroughHole || (pg.layerIds && pg.layerIds.includes(2))) padBoxes.push({ layer: 2, minX: b.minX, maxX: b.maxX, minY: b.minY, maxY: b.maxY });
    }
    let cbox = null;
    if (isFinite(pMinX)) {
      cbox = { minX: pMinX, maxX: pMaxX, minY: pMinY, maxY: pMaxY, cx: (pMinX + pMaxX) / 2, cy: (pMinY + pMaxY) / 2, w: pMaxX - pMinX, h: pMaxY - pMinY, layer: cLayer };
    } else if (cid && eda.pcb_Primitive && typeof eda.pcb_Primitive.getPrimitivesBBox === 'function') {
      const fb = await eda.pcb_Primitive.getPrimitivesBBox([cid]).catch(() => null);
      if (fb) cbox = { minX: fb.minX, maxX: fb.maxX, minY: fb.minY, maxY: fb.maxY, cx: (fb.minX + fb.maxX) / 2, cy: (fb.minY + fb.maxY) / 2, w: fb.maxX - fb.minX, h: fb.maxY - fb.minY, layer: cLayer };
    }
    if (cid && cbox) compBoxes.set(cid, { id: cid, designator: des, box: cbox, padCount: pins.length });
  }
  if (eda.pcb_PrimitiveHole && typeof eda.pcb_PrimitiveHole.getAll === 'function') {
    const holes = (await eda.pcb_PrimitiveHole.getAll().catch(() => [])) || [];
    for (const h of holes) {
      const hx = num(h.getState_X && h.getState_X(), NaN), hy = num(h.getState_Y && h.getState_Y(), NaN);
      const hd = num((h.getState_Diameter && h.getState_Diameter()) || (h.getState_HoleDiameter && h.getState_HoleDiameter()), 0);
      if (!isFinite(hx) || !isFinite(hy) || !(hd > 0)) continue;
      const hr = hd / 2 + 4;
      padBoxes.push({ layer: 1, minX: hx - hr, maxX: hx + hr, minY: hy - hr, maxY: hy + hr });
      padBoxes.push({ layer: 2, minX: hx - hr, maxX: hx + hr, minY: hy - hr, maxY: hy + hr });
    }
  }
  if (avoidVias && eda.pcb_PrimitiveVia && typeof eda.pcb_PrimitiveVia.getAll === 'function') {
    const viasAll = (await eda.pcb_PrimitiveVia.getAll().catch(() => [])) || [];
    for (const v of viasAll) {
      const vx = num(v.getState_X(), NaN), vy = num(v.getState_Y(), NaN), vr = num(v.getState_Diameter(), 20) / 2;
      if (!isFinite(vx) || !isFinite(vy)) continue;
      padBoxes.push({ layer: 1, minX: vx - vr, maxX: vx + vr, minY: vy - vr, maxY: vy + vr });
      padBoxes.push({ layer: 2, minX: vx - vr, maxX: vx + vr, minY: vy - vr, maxY: vy + vr });
    }
  }

  // ---------- Part A：后置位号规整 ----------
  const silkPlan = [];
  const placedSilkBoxes = [];
  const stats = { tidiedDesignators: 0, hiddenValues: 0, padOverlapsResolved: 0, orientationNormalized: 0, unresolvedOnPad: 0, boxesPlanned: 0, boxEdgesPlanned: 0, labelsPlanned: 0 };

  if (tidyDesignators && eda.pcb_PrimitiveAttribute && typeof eda.pcb_PrimitiveAttribute.getAll === 'function') {
    const attrs = (await eda.pcb_PrimitiveAttribute.getAll().catch(() => [])) || [];
    for (const a of attrs) {
      try {
        if (a.getState_PrimitiveLock && a.getState_PrimitiveLock()) continue;
        const attrLayer = num(a.getState_Layer && a.getState_Layer(), 0);
        if (attrLayer !== 3 && attrLayer !== 4) continue;
        const parentId = a.getState_ParentPrimitiveId && a.getState_ParentPrimitiveId();
        const entry = parentId ? compBoxes.get(parentId) : null;
        if (!entry || (onlySet && !onlySet.has(entry.designator))) continue;
        const key = String((a.getState_Key && a.getState_Key()) || '');
        const attrId = a.getState_PrimitiveId();
        if (key.toLowerCase() !== 'designator') {
          const valVis = !!(a.getState_ValueVisible && a.getState_ValueVisible());
          const keyVis = !!(a.getState_KeyVisible && a.getState_KeyVisible());
          if (hideValues && (valVis || keyVis)) {
            silkPlan.push({ id: attrId, designator: entry.designator, patch: { valueVisible: false, keyVisible: false } });
            stats.hiddenValues += 1;
          }
          continue;
        }
        const cb = entry.box;
        const sideLayer = attrLayer === 4 ? 2 : 1;
        const text = String((a.getState_Value && a.getState_Value()) || entry.designator || '');
        if (!text) continue;
        const isBig = entry.padCount >= 8 || cb.w >= 120 || cb.h >= 120;
        const fontSize = isBig ? num(A.icFontSizeMil, num(silkCfg.icFontSizeMil, 40)) : num(A.passiveFontSizeMil, num(silkCfg.passiveFontSizeMil, 30));
        const lineWidth = isBig ? num(A.icLineWidthMil, num(silkCfg.icLineWidthMil, 6)) : num(A.passiveLineWidthMil, num(silkCfg.passiveLineWidthMil, 5));
        const curX = num(a.getState_X && a.getState_X(), cb.cx);
        const curY = num(a.getState_Y && a.getState_Y(), cb.cy);
        const curRot = ((num(a.getState_Rotation && a.getState_Rotation(), 0) % 360) + 360) % 360;
        const textBoxAt = (tx, ty, rot) => {
          const rawW = Math.max(fontSize * 0.85, text.length * fontSize * 0.68), rawH = fontSize + lineWidth;
          const tw = (rot === 90 || rot === 270) ? rawH : rawW, th = (rot === 90 || rot === 270) ? rawW : rawH;
          return { minX: tx - tw / 2, maxX: tx + tw / 2, minY: ty - th / 2, maxY: ty + th / 2 };
        };
        const curBox = textBoxAt(curX, curY, curRot);
        const sidePads = padBoxes.filter((pb) => pb.layer === sideLayer);
        const curHitsPad = sidePads.some((pb) => boxHits(curBox, pb, padClr));
        const badRot = !allowedRots.includes(curRot);
        let bestCand = null;
        for (const rot of allowedRots) {
          const sample = textBoxAt(0, 0, rot);
          const hwT = (sample.maxX - sample.minX) / 2, hhT = (sample.maxY - sample.minY) / 2;
          const baseSlots = [
            { x: cb.cx, y: cb.maxY + bodyGap + hhT },
            { x: cb.cx, y: cb.minY - bodyGap - hhT },
            { x: cb.minX - bodyGap - hwT, y: cb.cy },
            { x: cb.maxX + bodyGap + hwT, y: cb.cy },
            { x: cb.cx, y: cb.maxY + bodyGap + hhT + 25 },
            { x: cb.cx, y: cb.minY - bodyGap - hhT - 25 },
            { x: cb.minX - bodyGap - hwT - 25, y: cb.cy },
            { x: cb.maxX + bodyGap + hwT + 25, y: cb.cy },
            { x: cb.cx, y: cb.cy }, // 大芯片中心空腹兜底
          ];
          for (let si = 0; si < baseSlots.length; si += 1) {
            const tx = Math.round(baseSlots[si].x), ty = Math.round(baseSlots[si].y);
            const tb = textBoxAt(tx, ty, rot);
            let pen = si * 4 + (rot === 0 ? 0 : 8);
            if (tb.minX < boardBox.minX + 10 || tb.maxX > boardBox.maxX - 10 || tb.minY < boardBox.minY + 10 || tb.maxY > boardBox.maxY - 10) pen += 5e5;
            if (sidePads.some((pb) => boxHits(tb, pb, padClr))) pen += 1e6;
            if (placedSilkBoxes.some((sb) => sb.layer === attrLayer && boxHits(tb, sb, 3))) pen += 250;
            if (!bestCand || pen < bestCand.pen) bestCand = { tx, ty, rot, tb, pen };
          }
        }
        if (bestCand && bestCand.pen < 5e5) {
          placedSilkBoxes.push({ layer: attrLayer, minX: bestCand.tb.minX, maxX: bestCand.tb.maxX, minY: bestCand.tb.minY, maxY: bestCand.tb.maxY });
          if (curHitsPad) stats.padOverlapsResolved += 1;
          if (badRot) stats.orientationNormalized += 1;
          if (curHitsPad || badRot || Math.hypot(bestCand.tx - curX, bestCand.ty - curY) > 3) {
            silkPlan.push({
              id: attrId, designator: entry.designator,
              patch: { x: bestCand.tx, y: bestCand.ty, rotation: bestCand.rot, fontSize, lineWidth, alignMode: 5, valueVisible: true, keyVisible: false },
            });
            stats.tidiedDesignators += 1;
          }
        } else if (curHitsPad) {
          stats.unresolvedOnPad += 1;
        }
      } catch (e) {}
    }
  }

  // ---------- Part B：模块丝印框与电压/接口文字标注 ----------
  const ann = isObj(A.annotations) ? A.annotations : {};
  const boxesIn = Array.isArray(ann.boxes) ? ann.boxes : (Array.isArray(A.boxes) ? A.boxes : []);
  const labelsIn = Array.isArray(ann.labels) ? ann.labels : (Array.isArray(A.labels) ? A.labels : []);
  const plannedBoxEdges = [];
  const plannedLabels = [];

  for (const b of boxesIn) {
    if (!b || typeof b !== 'object') continue;
    let bx1 = NaN, by1 = NaN, bx2 = NaN, by2 = NaN;
    if (Array.isArray(b.rect) && b.rect.length >= 4) {
      bx1 = num(b.rect[0], NaN); by1 = num(b.rect[1], NaN); bx2 = num(b.rect[2], NaN); by2 = num(b.rect[3], NaN);
    } else if (isFinite(b.x1) && isFinite(b.y1) && isFinite(b.x2) && isFinite(b.y2)) {
      bx1 = b.x1; by1 = b.y1; bx2 = b.x2; by2 = b.y2;
    } else if (isFinite(b.minX) && isFinite(b.minY) && isFinite(b.maxX) && isFinite(b.maxY)) {
      bx1 = b.minX; by1 = b.minY; bx2 = b.maxX; by2 = b.maxY;
    }
    if (![bx1, by1, bx2, by2].every(isFinite)) continue;
    const layer = num(b.layer, 3);
    const sideLayer = layer === 4 ? 2 : 1;
    const sidePads = padBoxes.filter((pb) => pb.layer === sideLayer);
    const lw = num(b.lineWidthMil, 6);
    const x1 = Math.min(bx1, bx2), x2 = Math.max(bx1, bx2);
    const y1 = Math.min(by1, by2), y2 = Math.max(by1, by2);
    const rawEdges = [[x1, y1, x2, y1], [x2, y1, x2, y2], [x2, y2, x1, y2], [x1, y2, x1, y1]];
    const clipPads = b.padClip !== false;
    stats.boxesPlanned += 1;
    for (const [ex1, ey1, ex2, ey2] of rawEdges) {
      const segsClipped = clipPads ? clipAxisSegmentAroundBoxes(ex1, ey1, ex2, ey2, sidePads, padClr) : [[ex1, ey1, ex2, ey2]];
      for (const s of segsClipped) {
        plannedBoxEdges.push({ name: b.name || '', layer, lineWidthMil: lw, seg: s });
        stats.boxEdgesPlanned += 1;
      }
    }
  }

  for (const lb of labelsIn) {
    if (!lb || !lb.text) continue;
    const text = String(lb.text);
    const layer = num(lb.layer, 3);
    const sideLayer = layer === 4 ? 2 : 1;
    const sidePads = padBoxes.filter((pb) => pb.layer === sideLayer);
    const fontSize = num(lb.fontSizeMil != null ? lb.fontSizeMil : lb.fontSize, 36);
    const lineWidth = num(lb.lineWidthMil != null ? lb.lineWidthMil : lb.lineWidth, 6);
    // 关键：LCEDA Pro v4.1.x PCB_PrimitiveString.create 第 5 参数 fontFamily 必须为非空字符串（传 undefined 会静默返回空！）
    const fontFamily = (typeof lb.fontFamily === 'string' && lb.fontFamily.trim()) ? lb.fontFamily.trim() : 'default';
    const rotation = num(lb.rotation, 0);
    const alignMode = num(lb.alignMode, 0);
    const tx0 = num(lb.x, NaN), ty0 = num(lb.y, NaN);
    if (!isFinite(tx0) || !isFinite(ty0)) continue;
    const estW = Math.max(fontSize, text.length * fontSize * 0.62);
    let fx = tx0, fy = ty0, avoided = false;
    if (lb.avoidPads !== false) {
      const offsets = [[0, 0], [0, 30], [0, -30], [35, 0], [-35, 0], [0, 60], [0, -60], [70, 0], [-70, 0], [45, 45], [-45, -45]];
      for (const [dx, dy] of offsets) {
        const cx = tx0 + dx, cy = ty0 + dy;
        const tb = { minX: cx, maxX: cx + estW, minY: cy, maxY: cy + fontSize };
        if (tb.minX < boardBox.minX + 10 || tb.maxX > boardBox.maxX - 10 || tb.minY < boardBox.minY + 10 || tb.maxY > boardBox.maxY - 10) continue;
        if (!sidePads.some((pb) => boxHits(tb, pb, padClr))) {
          fx = round(cx, 2); fy = round(cy, 2); avoided = (dx !== 0 || dy !== 0); break;
        }
      }
    }
    plannedLabels.push({ layer, x: fx, y: fy, text, fontFamily, fontSize, lineWidth, alignMode, rotation, reverse: !!lb.reverse, expansion: num(lb.expansion, 0), mirror: layer === 4 ? true : !!lb.mirror, shiftedToAvoidPad: avoided });
    stats.labelsPlanned += 1;
  }

  let applied = { attributesModified: 0, boxEdgesCreated: 0, labelsCreated: 0 };
  let saved = null;
  if (!dryRun && (silkPlan.length || plannedBoxEdges.length || plannedLabels.length)) {
    let groupId = null;
    if (cmdGuard && typeof cmdGuard.beginGuardedCommandGroup === 'function') {
      const cg = await cmdGuard.beginGuardedCommandGroup(eda, 'pcb_tidy_silk', { warnings: W, recoverCommandGroup: A.recoverCommandGroup });
      if (!cg.ok) {
        return fail(cg.code || 'COMMAND_GROUP_CONFLICT', cg.message, await snapshot(), {
          dryRun: false, writePerformed: false, leakedGroupId: cg.leakedGroupId || null, stats,
        });
      }
      groupId = cg.groupId;
    }
    try {
      if (silkPlan.length && eda.pcb_PrimitiveAttribute && typeof eda.pcb_PrimitiveAttribute.modify === 'function') {
        for (const sp of silkPlan) {
          await eda.pcb_PrimitiveAttribute.modify(sp.id, sp.patch);
          applied.attributesModified += 1;
        }
      }
      if (plannedBoxEdges.length && eda.pcb_PrimitivePolyline && typeof eda.pcb_PrimitivePolyline.create === 'function' && eda.pcb_MathPolygon && typeof eda.pcb_MathPolygon.createPolygon === 'function') {
        for (const edge of plannedBoxEdges) {
          const [ex1, ey1, ex2, ey2] = edge.seg;
          const poly = eda.pcb_MathPolygon.createPolygon([ex1, ey1, 'L', ex2, ey2]);
          if (poly) {
            const cr = await eda.pcb_PrimitivePolyline.create('', edge.layer, poly, edge.lineWidthMil, false);
            if (cr) applied.boxEdgesCreated += 1;
          }
        }
      }
      if (plannedLabels.length && eda.pcb_PrimitiveString && typeof eda.pcb_PrimitiveString.create === 'function') {
        for (const lb of plannedLabels) {
          const cr = await eda.pcb_PrimitiveString.create(
            lb.layer, lb.x, lb.y, lb.text, lb.fontFamily, lb.fontSize, lb.lineWidth,
            lb.alignMode, lb.rotation, lb.reverse, lb.expansion, lb.mirror, false
          );
          if (cr) applied.labelsCreated += 1;
          else W.push('丝印文字创建返回空：' + lb.text);
        }
      }
      if (groupId && cmdGuard && typeof cmdGuard.commitGuardedCommandGroup === 'function') {
        const cm = await cmdGuard.commitGuardedCommandGroup(eda, groupId);
        if (!cm.ok) {
          return fail(cm.code || 'COMMAND_GROUP_COMMIT_FAILED', cm.message, await snapshot(), { applied, groupId, outcome: 'unknown', retryAllowed: false });
        }
      }
    } catch (e) {
      if (groupId && cmdGuard && typeof cmdGuard.rollbackGuardedCommandGroup === 'function') {
        await cmdGuard.rollbackGuardedCommandGroup(eda, groupId, { warnings: W });
      }
      return fail(codeOf(e), '丝印修改失败：' + msgOf(e), await snapshot(), { applied, outcome: 'unknown', retryAllowed: false });
    }
    if (A.save !== false && eda.pcb_Document && typeof eda.pcb_Document.save === 'function') {
      try { saved = await eda.pcb_Document.save(); } catch (e) { W.push('保存 PCB 失败：' + msgOf(e)); }
    }
  }

  return ok(await snapshot(), {
    dryRun,
    pcb: { board: board.name, uuid: pcbUuid },
    stats,
    applied: dryRun ? null : applied,
    saved,
    sampleLabels: plannedLabels.slice(0, 30),
  }, (dryRun ? '丝印规整预演完成' : '丝印规整落盘完成') + '：位号 ' + stats.tidiedDesignators + '、隐藏值 ' + stats.hiddenValues + '、框线 ' + stats.boxEdgesPlanned + '、标注 ' + stats.labelsPlanned);
} catch (e) {
  return fail(codeOf(e), msgOf(e), await snapshot());
}
