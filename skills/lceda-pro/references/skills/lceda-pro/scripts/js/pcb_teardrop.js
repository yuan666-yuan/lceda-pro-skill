// lceda-pro skill / pcb_teardrop.js (v6.0.0) — 布线清零后全板一键 DRC-Safe 原生梯形泪滴工具
// 目的：根治 HPM5E-EC-DEV 早期边布线边开 teardrops:true 导致 436 颗泪滴封死 0.4/0.5mm 密脚的痛点。
// 最佳实践：所有布线与飞线清零（rats === 0）后，最后统一调用本工具为焊盘与过孔生成原生梯形泪滴并重建铺铜。
// 安全门禁：
//   1) 若仍有真实飞线且未传 allowWithOpenRats:true，默认拒绝落盘（防止过早打泪滴堵死未布密脚）；
//   2) 自动跳过窄密脚（min(w, h) <= minPadSizeMil，默认 14mil）与禁填充区（ruleCode 8 / Prohibited Region）；
//   3) 按实机 Safe Spacing 预检每一颗泪滴与异网焊盘/过孔/走线/圆弧/填充的净距，碰撞则自动跳过零报错；
//   4) 经 command_group_guard 事务守卫落盘，完成后自动 rebuildAllCopperRegions() 并 save()。
const TOOL = 'pcb_teardrop';
const A = (typeof __CLI__ === 'object' && __CLI__ && __CLI__.args) || {};
const T0 = Date.now();
const W = [];
const now = () => Date.now();
const sleep = (ms) => new Promise((r) => eda.sys_Timer.setTimeoutTimer('lceda_td_' + Math.random().toString(36).slice(2), ms, r));
const msgOf = (e) => String((e && (e.message || (e.error && e.error.message))) || e);
const codeOf = (e) => (e && (e.code || (e.error && e.error.code))) || 'EXECUTION_ERROR';
const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
const round = (v, p) => Math.round(v * 10 ** (p || 2)) / 10 ** (p || 2);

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

const fail = (code, message, project, data) => ({ ok: false, tool: TOOL, code, message, project: project || null, data: data || null, warnings: W, elapsedMs: now() - T0 });
const ok = (project, data, message) => ({ ok: true, tool: TOOL, code: 'OK', message: message || 'ok', project, data: data || null, warnings: W, elapsedMs: now() - T0 });

function ptSegDist(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy;
  if (l2 < 1e-9) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / l2));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}
function bboxOfPts(pts) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [x, y] of pts) {
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY };
}
function boxDist(a, b) {
  const dx = Math.max(a.minX - b.maxX, b.minX - a.maxX, 0);
  const dy = Math.max(a.minY - b.maxY, b.minY - a.maxY, 0);
  return Math.hypot(dx, dy);
}
function segBoxDistQuick(x1, y1, x2, y2, b) {
  if ((x1 >= b.minX && x1 <= b.maxX && y1 >= b.minY && y1 <= b.maxY) ||
      (x2 >= b.minX && x2 <= b.maxX && y2 >= b.minY && y2 <= b.maxY)) return 0;
  const cx = (b.minX + b.maxX) / 2, cy = (b.minY + b.maxY) / 2;
  const hw = (b.maxX - b.minX) / 2, hh = (b.maxY - b.minY) / 2;
  // 保守近似为到四顶点与中点的最小距离
  const dMin = Math.min(
    ptSegDist(b.minX, b.minY, x1, y1, x2, y2),
    ptSegDist(b.maxX, b.minY, x1, y1, x2, y2),
    ptSegDist(b.maxX, b.maxY, x1, y1, x2, y2),
    ptSegDist(b.minX, b.maxY, x1, y1, x2, y2),
    Math.max(0, ptSegDist(cx, cy, x1, y1, x2, y2) - Math.hypot(hw, hh))
  );
  return dMin;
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
    return fail('NEED_CONFIRMATION', 'pcb_teardrop 写入泪滴须传 confirmed:true；先跑 dryRun:true 预检', await snapshot(), { requiresConfirmation: true });
  }

  // 防呆门禁：未布通前不建议过早打泪滴
  let realRatsCount = 0;
  if (eda.pcb_Document && typeof eda.pcb_Document.getRatlines === 'function') {
    const rp = await eda.pcb_Document.getRatlines({ limit: 500 }).catch(() => null);
    const items = (rp && Array.isArray(rp.items)) ? rp.items : [];
    realRatsCount = items.filter((it) => !it || typeof it.length !== 'number' || it.length > 0.01).length;
  }
  if (!dryRun && realRatsCount > 0 && A.allowWithOpenRats !== true) {
    return fail('OPEN_RATLINES_EXIST', '当前仍有 ' + realRatsCount + ' 条未连飞线；过早打泪滴容易封死密脚通道！请先清零飞线，或显式传 allowWithOpenRats:true', await snapshot(), { realRatsCount });
  }
  if (realRatsCount > 0) W.push('提示：当前尚有 ' + realRatsCount + ' 条飞线，建议全部布线清零后再统一执行 pcb_teardrop');

  // 参数与 Safe Spacing
  const targetLayers = new Set((Array.isArray(A.layers) && A.layers.length ? A.layers : [1, 2]).map(Number));
  const minPadSizeMil = Math.max(6, num(A.minPadSizeMil != null ? A.minPadSizeMil : A.minPadWidthMil, 14));
  const maxWidthRatio = Math.min(0.95, Math.max(0.4, num(A.maxTraceToPadRatio, 0.85)));
  const allowNetsSet = Array.isArray(A.nets) && A.nets.length ? new Set(A.nets.map(String)) : null;
  const excludeNetsSet = Array.isArray(A.excludeNets) && A.excludeNets.length ? new Set(A.excludeNets.map(String)) : null;
  let fillClearance = num(A.clearanceMil != null ? A.clearanceMil : A.minClearanceMil, 6.6);
  const parseSs = routeDrc && (routeDrc.parseSafeSpacingMatrix || routeDrc.readDrcSafeSpacing);
  if (typeof parseSs === 'function' && eda.pcb_Drc && typeof eda.pcb_Drc.getCurrentRuleConfiguration === 'function') {
    try {
      const cfg = await eda.pcb_Drc.getCurrentRuleConfiguration();
      const ss = parseSs(cfg);
      if (ss && ss.aligned && ss.values && typeof routeDrc.requiredClearance === 'function') {
        const fMax = Math.max(
          num(routeDrc.requiredClearance(ss, 'track', 'pad'), 0),
          num(routeDrc.requiredClearance(ss, 'track', 'via'), 0),
          num(routeDrc.requiredClearance(ss, 'pad', 'via'), 0)
        );
        if (fMax > 0) fillClearance = Math.max(fillClearance, fMax + num(A.safetyMarginMil, 0.6));
      }
    } catch (e) {}
  }

  // 读取全板焊盘、过孔、走线、圆弧、禁布区、已有实心填充
  const allPads = [];
  const rawComps = (await eda.pcb_PrimitiveComponent.getAll().catch(() => [])) || [];
  for (const c of rawComps) {
    const cid = c.getState_PrimitiveId && c.getState_PrimitiveId();
    const des = String((c.getState_Designator && c.getState_Designator()) || '');
    const cLayer = num(c.getState_Layer && c.getState_Layer(), 1);
    const pins = (await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(cid).catch(() => [])) || [];
    for (const pin of pins) {
      const pid = pin.getState_PrimitiveId && pin.getState_PrimitiveId();
      let pg = padGeomLib ? padGeomLib.padGeometry(pin, { fallbackLayer: cLayer }) : null;
      if (pg && !pg.valid && pid && eda.pcb_Primitive && typeof eda.pcb_Primitive.getPrimitivesBBox === 'function') {
        const fb = await eda.pcb_Primitive.getPrimitivesBBox([pid]).catch(() => null);
        if (fb) pg = padGeomLib.padGeometry(pin, { fallbackLayer: cLayer, fallbackBBox: fb });
      }
      if (!pg || !pg.valid) continue;
      allPads.push({
        id: pid, key: des + '.' + String((pin.getState_PadNumber && pin.getState_PadNumber()) || ''),
        net: String((pin.getState_Net && pin.getState_Net()) || ''),
        x: pg.x, y: pg.y, w: pg.width, h: pg.height, box: pg.bbox,
        layerIds: pg.layerIds || [cLayer], isThroughHole: !!pg.isThroughHole,
      });
    }
  }
  const allVias = [];
  const rawVias = (await eda.pcb_PrimitiveVia.getAll().catch(() => [])) || [];
  for (const v of rawVias) {
    const vx = num(v.getState_X(), NaN), vy = num(v.getState_Y(), NaN), vd = num(v.getState_Diameter(), 20);
    if (!isFinite(vx) || !isFinite(vy)) continue;
    allVias.push({ id: v.getState_PrimitiveId && v.getState_PrimitiveId(), net: String((v.getState_Net && v.getState_Net()) || ''), x: vx, y: vy, d: vd, r: vd / 2, box: { minX: vx - vd / 2, maxX: vx + vd / 2, minY: vy - vd / 2, maxY: vy + vd / 2 } });
  }

  const allSegs = [];
  const rawLines = (await eda.pcb_PrimitiveLine.getAll().catch(() => [])) || [];
  for (const l of rawLines) {
    const x1 = num(l.getState_StartX(), NaN), y1 = num(l.getState_StartY(), NaN), x2 = num(l.getState_EndX(), NaN), y2 = num(l.getState_EndY(), NaN);
    if (![x1, y1, x2, y2].every(isFinite)) continue;
    allSegs.push({ net: String((l.getState_Net && l.getState_Net()) || ''), layer: num(l.getState_Layer && l.getState_Layer(), 1), x1, y1, x2, y2, w: num(l.getState_LineWidth && l.getState_LineWidth(), 6), isArc: false });
  }
  if (eda.pcb_PrimitiveArc && typeof eda.pcb_PrimitiveArc.getAll === 'function') {
    const rawArcs = (await eda.pcb_PrimitiveArc.getAll().catch(() => [])) || [];
    for (const a of rawArcs) {
      const sx = num(a.getState_StartX && a.getState_StartX(), NaN), sy = num(a.getState_StartY && a.getState_StartY(), NaN);
      const ex = num(a.getState_EndX && a.getState_EndX(), NaN), ey = num(a.getState_EndY && a.getState_EndY(), NaN);
      if (![sx, sy, ex, ey].every(isFinite)) continue;
      allSegs.push({ net: String((a.getState_Net && a.getState_Net()) || ''), layer: num(a.getState_Layer && a.getState_Layer(), 1), x1: sx, y1: sy, x2: ex, y2: ey, w: num(a.getState_LineWidth && a.getState_LineWidth(), 6), isArc: true });
    }
  }

  const noFillKeepouts = [];
  for (const api of [eda.pcb_PrimitiveRegion, eda.pcb_PrimitiveProhibitedRegion]) {
    if (!api || typeof api.getAll !== 'function') continue;
    const regs = (await api.getAll().catch(() => [])) || [];
    for (const r of regs) {
      const rid = r.getState_PrimitiveId && r.getState_PrimitiveId();
      if (!rid) continue;
      const rtFn = r.getState_RuleType || r.getState_RuleTypes;
      const rawRt = typeof rtFn === 'function' ? rtFn.call(r) : [];
      const rts = Array.isArray(rawRt) ? rawRt.map(Number) : (rawRt != null ? [Number(rawRt)] : []);
      // ruleCode 8 (No Fill), 5 (No Pour), 7 (No Track) 或空数组均保守避让
      const blocksFill = !rts.length || rts.some((code) => code === 8 || code === 5 || code === 7 || code === 2);
      if (!blocksFill) continue;
      const b = await eda.pcb_Primitive.getPrimitivesBBox([rid]).catch(() => null);
      if (b) noFillKeepouts.push({ layer: num(r.getState_Layer && r.getState_Layer(), 0), minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY });
    }
  }

  const existingFills = [];
  if (eda.pcb_PrimitiveFill && typeof eda.pcb_PrimitiveFill.getAll === 'function') {
    const fillsAll = (await eda.pcb_PrimitiveFill.getAll().catch(() => [])) || [];
    for (const f of fillsAll) {
      const fid = f.getState_PrimitiveId && f.getState_PrimitiveId();
      if (!fid) continue;
      const b = await eda.pcb_Primitive.getPrimitivesBBox([fid]).catch(() => null);
      if (b) existingFills.push({ id: fid, net: String((f.getState_Net && f.getState_Net()) || ''), layer: num(f.getState_Layer && f.getState_Layer(), 1), minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY });
    }
  }

  function tdIsSafe(tdBox, net, layer) {
    for (const ko of noFillKeepouts) {
      if (ko.layer && ko.layer !== layer) continue;
      if (boxDist(tdBox, ko) < fillClearance) return 'keepout';
    }
    for (const ef of existingFills) {
      if (ef.layer !== layer) continue;
      if (ef.net === net) {
        if (boxDist(tdBox, ef) < 0.5) return 'duplicate-fill';
        continue;
      }
      if (boxDist(tdBox, ef) < fillClearance) return 'foreign-fill';
    }
    for (const pd of allPads) {
      if (pd.net === net) continue;
      if (!pd.isThroughHole && !pd.layerIds.includes(layer)) continue;
      if (boxDist(tdBox, pd.box) < fillClearance) return 'foreign-pad';
    }
    for (const v of allVias) {
      if (v.net === net) continue;
      if (boxDist(tdBox, v.box) < fillClearance) return 'foreign-via';
    }
    for (const s of allSegs) {
      if (s.layer !== layer || s.net === net) continue;
      if (segBoxDistQuick(s.x1, s.y1, s.x2, s.y2, tdBox) < s.w / 2 + fillClearance) return 'foreign-track';
    }
    return null;
  }

  const planned = [];
  const skipReasons = { finePitch: 0, keepout: 0, clearance: 0, duplicate: 0, shortSeg: 0, wideTrace: 0 };
  const seenKeys = new Set();

  function tryAddTeardrop(anchor, net, layer, ux, uy, segLen, traceW, kind) {
    const anchorMin = kind === 'via' ? anchor.d : Math.min(anchor.w, anchor.h);
    if (kind === 'pad' && anchorMin < minPadSizeMil) { skipReasons.finePitch += 1; return; }
    if (traceW >= anchorMin * maxWidthRatio) { skipReasons.wideTrace += 1; return; }
    const baseHalf = Math.min(anchorMin * 0.42, traceW * 1.15);
    const tipDist = Math.min(segLen * 0.72, Math.max(traceW * 1.4, anchorMin * 0.65));
    if (tipDist < Math.max(5, traceW * 0.6) || baseHalf <= traceW / 2 + 0.8) { skipReasons.shortSeg += 1; return; }
    const k = [net, layer, round(anchor.x, 1), round(anchor.y, 1), round(ux, 2), round(uy, 2)].join('|');
    if (seenKeys.has(k)) return;
    const nx = -uy, ny = ux;
    const tipHalf = traceW * 0.5;
    const baseOff = Math.min(anchorMin * 0.12, 3);
    const pts = [
      [round(anchor.x + ux * baseOff + nx * baseHalf, 2), round(anchor.y + uy * baseOff + ny * baseHalf, 2)],
      [round(anchor.x + ux * tipDist + nx * tipHalf, 2), round(anchor.y + uy * tipDist + ny * tipHalf, 2)],
      [round(anchor.x + ux * tipDist - nx * tipHalf, 2), round(anchor.y + uy * tipDist - ny * tipHalf, 2)],
      [round(anchor.x + ux * baseOff - nx * baseHalf, 2), round(anchor.y + uy * baseOff - ny * baseHalf, 2)],
    ];
    const b = bboxOfPts(pts);
    const reject = tdIsSafe(b, net, layer);
    if (reject) {
      if (reject === 'keepout') skipReasons.keepout += 1;
      else if (reject === 'duplicate-fill') skipReasons.duplicate += 1;
      else skipReasons.clearance += 1;
      return;
    }
    seenKeys.add(k);
    const source = [pts[0][0], pts[0][1], 'L', pts[1][0], pts[1][1], 'L', pts[2][0], pts[2][1], 'L', pts[3][0], pts[3][1], 'L', pts[0][0], pts[0][1]];
    planned.push({ kind, target: anchor.key || ('VIA@' + round(anchor.x, 1) + ',' + round(anchor.y, 1)), net, layer, points: pts, source });
    existingFills.push({ id: null, net, layer, minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY });
  }

  for (const s of allSegs) {
    if (!s.net || !targetLayers.has(s.layer) || s.isArc) continue;
    if (allowNetsSet && !allowNetsSet.has(s.net)) continue;
    if (excludeNetsSet && excludeNetsSet.has(s.net)) continue;
    const dx = s.x2 - s.x1, dy = s.y2 - s.y1, len = Math.hypot(dx, dy);
    if (len < 6) continue;
    const endpoints = [
      { x: s.x1, y: s.y1, ux: dx / len, uy: dy / len },
      { x: s.x2, y: s.y2, ux: -dx / len, uy: -dy / len },
    ];
    for (const ep of endpoints) {
      if (A.includePads !== false) {
        const pd = allPads.find((p0) => p0.net === s.net && (p0.isThroughHole || p0.layerIds.includes(s.layer)) && Math.hypot(p0.x - ep.x, p0.y - ep.y) <= Math.max(p0.w, p0.h) * 0.35 + 2);
        if (pd) tryAddTeardrop(pd, s.net, s.layer, ep.ux, ep.uy, len, s.w, 'pad');
      }
      if (A.includeVias !== false) {
        const vi = allVias.find((v0) => v0.net === s.net && Math.hypot(v0.x - ep.x, v0.y - ep.y) <= 2.5);
        if (vi) tryAddTeardrop(vi, s.net, s.layer, ep.ux, ep.uy, len, s.w, 'via');
      }
    }
  }

  let created = 0, rebuilt = null, saved = null;
  if (!dryRun && planned.length) {
    if (!eda.pcb_PrimitiveFill || typeof eda.pcb_PrimitiveFill.create !== 'function' || !eda.pcb_MathPolygon || typeof eda.pcb_MathPolygon.createPolygon !== 'function') {
      return fail('API_UNAVAILABLE', '当前客户端缺少 pcb_PrimitiveFill.create 或 pcb_MathPolygon.createPolygon', await snapshot());
    }
    let groupId = null;
    if (cmdGuard && typeof cmdGuard.beginGuardedCommandGroup === 'function') {
      const cg = await cmdGuard.beginGuardedCommandGroup(eda, 'pcb_teardrop', { warnings: W, recoverCommandGroup: A.recoverCommandGroup });
      if (!cg.ok) {
        return fail(cg.code || 'COMMAND_GROUP_CONFLICT', cg.message, await snapshot(), { dryRun: false, writePerformed: false, leakedGroupId: cg.leakedGroupId || null });
      }
      groupId = cg.groupId;
    }
    try {
      for (const td of planned) {
        const poly = eda.pcb_MathPolygon.createPolygon(td.source);
        if (!poly) continue;
        const cr = await eda.pcb_PrimitiveFill.create(td.layer, poly, td.net, 0, 0, false);
        if (cr) created += 1;
      }
      if (groupId && cmdGuard && typeof cmdGuard.commitGuardedCommandGroup === 'function') {
        const cm = await cmdGuard.commitGuardedCommandGroup(eda, groupId);
        if (!cm.ok) {
          return fail(cm.code || 'COMMAND_GROUP_COMMIT_FAILED', cm.message, await snapshot(), { created, groupId, outcome: 'unknown', retryAllowed: false });
        }
      }
    } catch (e) {
      if (groupId && cmdGuard && typeof cmdGuard.rollbackGuardedCommandGroup === 'function') {
        await cmdGuard.rollbackGuardedCommandGroup(eda, groupId, { warnings: W });
      }
      return fail(codeOf(e), '创建泪滴失败：' + msgOf(e), await snapshot(), { created, outcome: 'unknown', retryAllowed: false });
    }
    if (A.rebuildPour !== false && A.rebuildPours !== false && eda.pcb_PrimitivePour && typeof eda.pcb_PrimitivePour.rebuildAllCopperRegions === 'function') {
      try {
        const r = await eda.pcb_PrimitivePour.rebuildAllCopperRegions();
        rebuilt = Array.isArray(r) ? r.length : 0;
      } catch (e) { W.push('重建覆铜失败：' + msgOf(e)); }
    }
    if (A.save !== false && eda.pcb_Document && typeof eda.pcb_Document.save === 'function') {
      try { saved = await eda.pcb_Document.save(); } catch (e) { W.push('保存 PCB 失败：' + msgOf(e)); }
    }
  }

  return ok(await snapshot(), {
    dryRun,
    pcb: { board: board.name, uuid: pcbUuid },
    clearanceMil: round(fillClearance, 2),
    minPadSizeMil,
    realRatsCount,
    summary: { planned: planned.length, created: dryRun ? 0 : created, skipped: skipReasons },
    rebuilt,
    saved,
    sample: planned.slice(0, 20).map((t) => ({ kind: t.kind, target: t.target, net: t.net, layer: t.layer })),
  }, (dryRun ? '泪滴预演完成' : '泪滴落盘完成') + '：计划 ' + planned.length + ' 颗' + (dryRun ? '' : '，实建 ' + created + ' 颗'));
} catch (e) {
  return fail(codeOf(e), msgOf(e), await snapshot());
}
