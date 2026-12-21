// lceda-pro skill / pcb_pour.js
// 铺铜与禁铺区（带电气策略）：
//   - 只按 profile.pour.layers 指定的网络/层铺铜（默认 2 层板：顶层+底层 GND 实心铺铜）；
//   - 默认删除孤岛（preserveSilos=false）；同一网络/层只建一块，重复调用不会重复创建；
//   - 为天线/晶振/RF 等器件创建禁铺区（并默认同时禁布线：ruleTypes [5,7]），保护敏感区域；
//   - 建完后 rebuildAllCopperRegions() 生成填充。
// 官方 API（beta）：eda.pcb_PrimitivePolyline.getAll（板框 11 号层）、eda.pcb_PrimitivePour.create/getAll/rebuildAllCopperRegions、
//                   eda.pcb_PrimitiveRegion.create/getAll、eda.pcb_MathPolygon.createPolygon、eda.pcb_PrimitiveComponent.getAll、
//                   eda.pcb_Primitive.getPrimitivesBBox、eda.pcb_Layer.getAllLayers、eda.pcb_Document.beginCommandGroup/commitCommandGroup/save。
const TOOL = 'pcb_pour';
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
  pour: {
    enabled: true,
    layers: { top: ['GND'], bottom: ['GND'] },
    singleNetPerPlane: { inner1: true, inner2: true },
    fillMethod: 'solid', preserveSilos: false, pourPriority: 0, lineWidthMil: 8,
    insetMil: 12, innerPlaneInsetMil: 20,
    keepout: { refreshSkillKeepouts: true, componentPatterns: ['^ANT', '^Y\\d', '^X\\d', '^RF', '^U_ANT', '^AE\\d', '^L\\d', '^FB\\d', '^FL\\d', '^T\\d'], marginMil: 20, ruleTypes: [5, 7], layers: ['top', 'bottom'], excludePads: true },
  },
};
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
function deepMerge(base, over) {
  if (!isObj(over)) return base;
  const out = Array.isArray(base) ? base.slice() : Object.assign({}, base);
  for (const k of Object.keys(over)) {
    const ov = over[k];
    if (isObj(ov) && isObj(out[k])) out[k] = deepMerge(out[k], ov);
    else out[k] = ov;
  }
  return out;
}
const P = deepMerge(DEFAULTS, A.profile || {});
const PO = P.pour || {};
const KO = PO.keepout || {};
const matchers = (list) => (Array.isArray(list) ? list : []).map((p) => (p instanceof RegExp ? p : new RegExp(String(p))));
const matchAny = (list, s) => matchers(list).some((r) => r.test(s || ''));

function padBoxOf(pad) {
  try {
    const x = num(pad.getState_X(), 0), y = num(pad.getState_Y(), 0);
    const g = pad.getState_Pad ? pad.getState_Pad() : null;
    if (g) {
      if (g.bbox && typeof g.bbox.minX === 'number') {
        const bcx = (g.bbox.minX + g.bbox.maxX) / 2, bcy = (g.bbox.minY + g.bbox.maxY) / 2;
        let dx = 0, dy = 0;
        if (Math.abs(bcx - x) > 1 || Math.abs(bcy - y) > 1) {
          if (typeof g.x === 'number' && typeof g.y === 'number') { dx = x - g.x; dy = y - g.y; }
          else { dx = x - bcx; dy = y - bcy; }
        }
        return { minX: g.bbox.minX + dx, minY: g.bbox.minY + dy, maxX: g.bbox.maxX + dx, maxY: g.bbox.maxY + dy };
      }
      if (typeof g.width === 'number' && typeof g.height === 'number') {
        return { minX: x - g.width / 2, minY: y - g.height / 2, maxX: x + g.width / 2, maxY: y + g.height / 2 };
      }
    }
    return { minX: x, minY: y, maxX: x, maxY: y };
  } catch (e) { return null; }
}

// 把禁布矩形收缩到「本体」范围，让器件自己的焊盘留在禁布区外，避免路由器连不上焊盘。
function keepoutBoxFor(box, padBoxes, margin, excludePads) {
  if (excludePads === false || !padBoxes || !padBoxes.length) {
    return { left: box.minX - margin, right: box.maxX + margin, bottom: box.minY - margin, top: box.maxY + margin, excludePads: false };
  }
  let left = box.minX, right = box.maxX, bottom = box.minY, top = box.maxY;
  const sides = { left: false, right: false, top: false, bottom: false };
  const cx = (box.minX + box.maxX) / 2, cy = (box.minY + box.maxY) / 2;
  const tol = Math.max(1, Math.min(box.maxX - box.minX, box.maxY - box.minY) * 0.05);
  for (const pb of padBoxes) {
    if (!pb) continue;
    const pcx = (pb.minX + pb.maxX) / 2, pcy = (pb.minY + pb.maxY) / 2;
    if (Math.abs(pcx - cx) < tol && Math.abs(pcy - cy) < tol) continue; // 中心焊盘（如散热盘）不收缩本体
    const d = [
      { side: 'left', v: pcx - box.minX },
      { side: 'right', v: box.maxX - pcx },
      { side: 'bottom', v: pcy - box.minY },
      { side: 'top', v: box.maxY - pcy },
    ].sort((a, b) => a.v - b.v);
    const side = d[0].side;
    sides[side] = true;
    if (side === 'left') left = Math.max(left, pb.maxX);
    else if (side === 'right') right = Math.min(right, pb.minX);
    else if (side === 'bottom') bottom = Math.max(bottom, pb.maxY);
    else top = Math.min(top, pb.minY);
  }
  if (right - left < 2 || top - bottom < 2) {
    return { left, right, bottom, top, excludePads: true, skip: true, reason: 'pads-collapse' };
  }
  return {
    left: sides.left ? left : left - margin,
    right: sides.right ? right : right + margin,
    bottom: sides.bottom ? bottom : bottom - margin,
    top: sides.top ? top : top + margin,
    excludePads: true,
  };
}

// 逻辑层名 -> 官方层 ID（TOP=1, BOTTOM=2, INNER_1..30 = 15..44）
const LAYER_IDS = { top: 1, bottom: 2 };
for (let i = 1; i <= 30; i += 1) LAYER_IDS['inner' + i] = 14 + i;
function layerIdOf(name) {
  if (typeof name === 'number') return name;
  const s = String(name || '').toLowerCase();
  if (LAYER_IDS[s] != null) return LAYER_IDS[s];
  if (/^\d+$/.test(s)) return Number(s);
  return null;
}
function layerNameOf(id) {
  if (id === 1) return 'TOP';
  if (id === 2) return 'BOTTOM';
  if (id >= 15 && id <= 44) return 'INNER_' + (id - 14);
  return String(id);
}
function canvasHint(e) {
  return /没有相关订阅|扩展 API 不可用|extensionApi/i.test(msgOf(e)) ? '；提示：PCB 编辑器未加载（客户端 pro-pcb 模块版本不匹配或不是离线/半离线模式时会出现）。' : '';
}
async function snapshot() {
  try {
    const p = await eda.dmt_Project.getCurrentProjectInfo();
    if (!p) return { open: false };
    const boards = (await eda.dmt_Board.getAllBoardsInfo().catch(() => [])) || [];
    return { open: true, uuid: p.uuid, friendlyName: p.friendlyName, boards: boards.map((b) => ({ name: b.name, schematic: b.schematic && b.schematic.uuid, pcb: b.pcb && b.pcb.uuid })) };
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
    } catch (e) { /* 工程加载中 */ }
    await sleep(700);
  }
  try { return await eda.dmt_Project.getCurrentProjectInfo(); } catch (e) { return null; }
}
async function openAndActivate(uuid) {
  const tab = await eda.dmt_EditorControl.openDocument(uuid);
  if (!tab) throw Object.assign(new Error('打开 PCB 失败（openDocument 返回 undefined）'), { code: 'OPEN_DOC_FAILED' });
  if ((await eda.dmt_EditorControl.activateDocument(tab)) !== true) throw Object.assign(new Error('激活 PCB 失败'), { code: 'OPEN_DOC_FAILED' });
  await sleep(500);
}

try {
  const project = await waitProject(30000);
  if (!project) return fail('NO_PROJECT', '当前没有打开的工程（open --path 后需等工程加载完成，可直接重试一次）', null);
  const boards = (await eda.dmt_Board.getAllBoardsInfo()) || [];
  if (!boards.length) return fail('NO_BOARD', '工程内没有 Board', await snapshot());
  let board = boards[0];
  if (A.board) { board = boards.find((b) => b.name === A.board); if (!board) return fail('NO_BOARD', '找不到 Board: ' + A.board, await snapshot()); }
  const pcbUuid = board.pcb && board.pcb.uuid;
  if (!pcbUuid) return fail('NO_PCB', 'Board 没有关联 PCB', await snapshot());
  await openAndActivate(pcbUuid);

  if (PO.enabled === false) return fail('POUR_DISABLED', 'profile.pour.enabled=false，未执行铺铜；如需铺铜请打开该开关', await snapshot());

  const action = A.action || 'all';
  if (!['all', 'pour', 'keepout', 'rebuild'].includes(action)) return fail('INVALID_PARAM', 'action 只能是 all / pour / keepout / rebuild，收到 ' + action, await snapshot());
  const dryRun = A.dryRun === true;
  const fillMethod = A.fillMethod || PO.fillMethod || 'solid';
  if (!['solid', '45grid', '90grid'].includes(fillMethod)) return fail('INVALID_PARAM', 'fillMethod 只能是 solid / 45grid / 90grid', await snapshot());
  const preserveSilos = A.preserveSilos === true ? true : (A.preserveSilos === false ? false : PO.preserveSilos === true);
  const priority = num(A.pourPriority, num(PO.pourPriority, 0));
  const lineWidth = num(A.lineWidthMil, num(PO.lineWidthMil, 8));

  // ---------- 层信息 ----------
  let activeLayers = [];
  try {
    const ls = (await eda.pcb_Layer.getAllLayers()) || [];
    activeLayers = ls.filter((l) => (l.type === 'SIGNAL' || l.type === 'PLANE') && l.layerStatus !== 0).map((l) => l.id);
  } catch (e) { W.push('读取层信息失败：' + msgOf(e)); }

  // ---------- 板框 ----------
  let boardBox = null, outlinePolygon = null, outlineFrom = 'none';
  try {
    const page = await eda.pcb_Primitive.findPrimitives({ layers: [11], limit: 500 });
    const ids = ((page && page.items) || []).map((it) => it.primitiveId).filter(Boolean);
    if (ids.length) {
      const b = await eda.pcb_Primitive.getPrimitivesBBox(ids);
      if (b) boardBox = { minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY };
    }
  } catch (e) { W.push('读取板框包围盒失败：' + msgOf(e)); }
  try {
    const polys = (await eda.pcb_PrimitivePolyline.getAll()) || [];
    for (const p of polys) {
      if (num(p.getState_Layer(), -1) !== 11) continue;
      const poly = p.getState_Polygon();
      if (poly) { outlinePolygon = poly; outlineFrom = 'polyline'; break; }
    }
  } catch (e) { W.push('读取板框轮廓失败：' + msgOf(e)); }
  if (!outlinePolygon) {
    if (!boardBox) {
      // 连板框包围盒都没有：用器件包围盒兜底
      try {
        const comps = (await eda.pcb_PrimitiveComponent.getAll()) || [];
        const boxes = [];
        for (const c of comps) {
          const b = await eda.pcb_Primitive.getPrimitivesBBox([c.getState_PrimitiveId()]).catch(() => null);
          if (b) boxes.push(b);
        }
        if (boxes.length) {
          boardBox = {
            minX: Math.min.apply(null, boxes.map((b) => b.minX)), maxX: Math.max.apply(null, boxes.map((b) => b.maxX)),
            minY: Math.min.apply(null, boxes.map((b) => b.minY)), maxY: Math.max.apply(null, boxes.map((b) => b.maxY)),
          };
        }
      } catch (e) { W.push('兜底读取器件包围盒失败：' + msgOf(e)); }
    }
    if (boardBox) {
      const inset = num(A.insetMil, 0);
      const x = boardBox.minX + inset, y = boardBox.maxY - inset;
      const w = Math.max(1, boardBox.maxX - boardBox.minX - 2 * inset), h = Math.max(1, boardBox.maxY - boardBox.minY - 2 * inset);
      outlinePolygon = eda.pcb_MathPolygon.createPolygon(['R', x, y, w, h, 0, 0]);
      outlineFrom = 'bbox';
      if (inset) W.push('没有板框折线，按板框包围盒内缩 ' + inset + 'mil 生成铺铜轮廓');
      else W.push('没有找到板框折线（11 号层的闭合折线），铺铜轮廓改用板框包围盒矩形；非矩形板请自行确认');
    }
  }
  if (!outlinePolygon) return fail('NO_BOARD_OUTLINE', '找不到板框（11 号层）或任何器件包围盒，无法确定铺铜区域', await snapshot());

  // ---------- 网络解析（v5.4：多地网络边界防旁路提醒） ----------
  let allNets = [];
  try { allNets = (await (eda.pcb_Net.getAllNetsName ? eda.pcb_Net.getAllNetsName() : eda.pcb_Net.getAllNetName())) || []; } catch (e) { W.push('读取网络名失败：' + msgOf(e)); }
  const detectedGroundNets = allNets.filter((n) => /^(?:GND|AGND|DGND|PGND|GNDA|GNDD|VSS|0V)|(?:_GND|GND_)/i.test(String(n || '')));
  if (detectedGroundNets.length > 1) {
    W.push('检测到多个独立地网络（' + detectedGroundNets.join(', ') + '）：请按真实拓扑分别界定铺铜区，避免整板地铜意外旁路防反接 MOS、电流采样电阻或隔离边界');
  }
  function resolveNets(entry) {
    if (!entry) return [];
    if (allNets.includes(entry)) return [entry];
    try {
      const re = new RegExp('^' + entry + '$');
      const hit = allNets.filter((n) => re.test(n));
      return hit;
    } catch (e) { return []; }
  }

  function pourPolygonForLayer(layerId) {
    const isInner = layerId >= 15 && layerId <= 44;
    const inset = num(A.insetMil, isInner ? num(PO.innerPlaneInsetMil, num(PO.insetMil, 20)) : num(PO.insetMil, 0));
    if (boardBox && inset > 0) {
      const bw = boardBox.maxX - boardBox.minX, bh = boardBox.maxY - boardBox.minY;
      if (bw > 2 * inset + 2 && bh > 2 * inset + 2) {
        return eda.pcb_MathPolygon.createPolygon(['R', boardBox.minX + inset, boardBox.maxY - inset, bw - 2 * inset, bh - 2 * inset, 0, 0]);
      }
    }
    return outlinePolygon;
  }

  const poursCreated = [], poursExisting = [], poursSkipped = [];
  const poursRequested = [];
  if (action === 'all' || action === 'pour') {
    const layersCfg = (A.layers && typeof A.layers === 'object') ? A.layers : (PO.layers || {});
    const singleMap = isObj(PO.singleNetPerPlane) ? PO.singleNetPerPlane : {};
    let allExistingPours = [];
    try { allExistingPours = (await eda.pcb_PrimitivePour.getAll()) || []; } catch (e) { W.push('读取已有覆铜失败：' + msgOf(e)); }
    for (const [layerName, entries] of Object.entries(layersCfg)) {
      const layerId = layerIdOf(layerName);
      if (layerId == null) { W.push('未知铺铜层名：' + layerName + '（可用 top/bottom/inner1..inner4 或层号）'); continue; }
      if (activeLayers.length && !activeLayers.includes(layerId)) { W.push('铺铜层 ' + layerName + '（ID ' + layerId + '）未启用或不存在，跳过'); continue; }
      const entryList = Array.isArray(entries) ? entries : [entries];
      const singleNet = !!singleMap[String(layerName).toLowerCase()];
      const nets = [];
      for (const entry of entryList) {
        const resolved = resolveNets(String(entry));
        for (const n of resolved) if (!nets.includes(n)) nets.push(n);
        if (singleNet && nets.length) break;
        if (!singleNet && !resolved.length) W.push('铺铜网络 ' + entry + ' 不存在于当前 PCB（层 ' + layerName + '），跳过');
      }
      if (singleNet && !nets.length) W.push('铺铜层 ' + layerName + ' 未匹配到任何现有网络（候选：' + entryList.join(', ') + '），跳过');
      if (!nets.length) continue;
      const targetNets = singleNet ? [nets[0]] : nets;
      for (const net of targetNets) poursRequested.push({ layer: layerName, layerId, net });

      const existing = allExistingPours.filter((o) => { try { return num(o.getState_Layer(), -1) === layerId; } catch (e) { return false; } });
      const layerPoly = pourPolygonForLayer(layerId);
      for (const net of targetNets) {
        const found = existing.find((o) => { try { return (o.getState_Net() || '') === net; } catch (e) { return false; } });
        if (found) { poursExisting.push({ net, layer: layerName, layerId, id: found.getState_PrimitiveId() }); continue; }
        if (dryRun) { poursCreated.push({ net, layer: layerName, layerId, dryRun: true }); continue; }
        try {
          const created = await eda.pcb_PrimitivePour.create(net, layerId, layerPoly, fillMethod, preserveSilos, 'POUR_' + net + '_' + layerName, priority, lineWidth, false);
          poursCreated.push({ net, layer: layerName, layerId, id: created && created.getState_PrimitiveId ? created.getState_PrimitiveId() : null });
        } catch (e) { poursSkipped.push({ net, layer: layerName, layerId, error: msgOf(e) }); W.push('创建覆铜失败 ' + net + '@' + layerName + '：' + msgOf(e)); }
      }
    }
  }

  // ---------- 分级禁铺区（天线全层净空 / 晶振保内层地 / 电感避涡流 / 安装孔退铜） ----------
  const keepoutsCreated = [], keepoutsExisting = [], keepoutsSkipped = [], keepoutsRemoved = [];
  if (action === 'all' || action === 'keepout') {
    const legacyLayers = (Array.isArray(KO.layers) ? KO.layers : ['top', 'bottom']).map((n) => ({ name: String(n), id: layerIdOf(n) })).filter((l) => l.id != null);
    const legacyMargin = num(KO.marginMil, 20);
    const legacyRules = Array.isArray(KO.ruleTypes) && KO.ruleTypes.length ? KO.ruleTypes : [5, 7];
    const cats = isObj(KO.categories) ? KO.categories : null;
    const refreshSkill = A.refreshSkillKeepouts != null ? !!A.refreshSkillKeepouts : KO.refreshSkillKeepouts !== false;
    let comps = [];
    try { comps = (await eda.pcb_PrimitiveComponent.getAll()) || []; } catch (e) { W.push('读取器件失败：' + msgOf(e)); }
    let existingRegions = [];
    try { existingRegions = (await eda.pcb_PrimitiveRegion.getAll()) || []; } catch (e) { W.push('读取已有区域失败：' + msgOf(e)); }
    const existingKey = new Set();
    const unnamedBoxes = [];
    const staleIds = [];
    for (const r of existingRegions) {
      try {
        const rn = String(r.getState_RegionName() || '');
        const rl = r.getState_Layer();
        const rid = r.getState_PrimitiveId && r.getState_PrimitiveId();
        if (refreshSkill && /^KEEPOUT_/.test(rn) && rid) staleIds.push({ id: rid, name: rn, layer: rl });
        else if (rn) existingKey.add(rn + '@' + rl);
        else if (rid) {
          const rb = await eda.pcb_Primitive.getPrimitivesBBox([rid]).catch(() => null);
          if (rb) unnamedBoxes.push({ id: rid, layer: rl, box: rb });
        }
      } catch (e) { /* 忽略单条 */ }
    }
    if (!dryRun && staleIds.length && typeof eda.pcb_PrimitiveRegion.delete === 'function') {
      try {
        await eda.pcb_PrimitiveRegion.delete(staleIds.map((x) => x.id));
        for (const s of staleIds) keepoutsRemoved.push(s);
      } catch (e) { W.push('清理旧 Skill 禁布区失败：' + msgOf(e)); }
    } else if (dryRun && staleIds.length) {
      for (const s of staleIds) keepoutsRemoved.push(Object.assign({ dryRun: true }, s));
    }

    const resolvePolicy = (des, padCount) => {
      if (cats) {
        for (const [catName, cfg] of Object.entries(cats)) {
          if (cfg && matchAny(cfg.patterns, des)) {
            // v5.1：^H\d 常用于排针（Header），多脚器件（padCount > 1 且非 ^MH\d）绝不当作安装孔加禁布区！
            if (catName === 'mountingHole' && padCount > 1 && !/^MH\d/i.test(String(des || ''))) continue;
            const ls = cfg.layers === 'all'
              ? (activeLayers.length ? activeLayers : [1, 2]).map((id) => ({ name: layerNameOf(id).toLowerCase(), id }))
              : (Array.isArray(cfg.layers) ? cfg.layers : ['top', 'bottom']).map((n) => ({ name: String(n), id: layerIdOf(n) })).filter((l) => l.id != null);
            return {
              category: catName, layers: ls, margin: num(cfg.marginMil, legacyMargin),
              excludePads: cfg.excludePads != null ? cfg.excludePads !== false : KO.excludePads !== false,
              allowPadCover: cfg.allowPadCover === true || KO.allowPadCover === true || A.allowPadCover === true,
              mountingRuleTypes: Array.isArray(cfg.mountingRuleTypes) ? cfg.mountingRuleTypes : legacyRules,
              otherRuleTypes: Array.isArray(cfg.otherRuleTypes) ? cfg.otherRuleTypes : legacyRules,
            };
          }
        }
      }
      if (!matchAny(KO.componentPatterns, des)) return null;
      return { category: 'legacy', layers: legacyLayers, margin: legacyMargin, excludePads: KO.excludePads !== false, allowPadCover: KO.allowPadCover === true || A.allowPadCover === true, mountingRuleTypes: legacyRules, otherRuleTypes: legacyRules };
    };

    for (const c of comps) {
      let designator = '', compLayer = 1;
      try { designator = String(c.getState_Designator() || ''); compLayer = num(c.getState_Layer && c.getState_Layer(), 1); } catch (e) { /* ignore */ }
      let rawPads = [];
      try {
        rawPads = (await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(c.getState_PrimitiveId()).catch(() => [])) || [];
      } catch (e) { W.push('读取器件焊盘失败 ' + designator + '：' + msgOf(e)); }
      const pol = resolvePolicy(designator, rawPads.length);
      if (!pol) continue;
      let box = null;
      try { box = await eda.pcb_Primitive.getPrimitivesBBox([c.getState_PrimitiveId()]); } catch (e) { W.push('读取禁铺器件包围盒失败 ' + designator + '：' + msgOf(e)); }
      if (!box) continue;
      let padBoxes = [];
      if (pol.excludePads) {
        padBoxes = rawPads.map(padBoxOf).filter(Boolean);
      }
      let kb = keepoutBoxFor(box, padBoxes, pol.margin, pol.excludePads);
      if (kb.skip) {
        if (pol.allowPadCover) {
          kb = { left: box.minX - pol.margin, right: box.maxX + pol.margin, bottom: box.minY - pol.margin, top: box.maxY + pol.margin, excludePads: false, fallback: 'pads-collapse' };
        } else {
          keepoutsSkipped.push({ designator, category: pol.category, reason: kb.reason, padCount: padBoxes.length });
          W.push('禁布器件 ' + designator + '(' + pol.category + ') 排除焊盘后无净空本体（' + kb.reason + '），已跳过以免遮盖焊盘');
          continue;
        }
      }
      const left = kb.left, top = kb.top, w = Math.max(1, kb.right - kb.left), h = Math.max(1, kb.top - kb.bottom);
      for (const L of pol.layers) {
        if (activeLayers.length && !activeLayers.includes(L.id)) { W.push('禁铺层 ' + L.name + ' 未启用，跳过 ' + designator); continue; }
        const rTypes = (L.id === compLayer) ? pol.mountingRuleTypes : pol.otherRuleTypes;
        if (!Array.isArray(rTypes) || !rTypes.length) continue;
        const name = 'KEEPOUT_' + designator + '_' + L.name;
        const key = name + '@' + L.id;
        const hitUnnamed = unnamedBoxes.find((u) => u.layer === L.id
          && Math.abs(u.box.minX - left) <= 1.5 && Math.abs(u.box.maxY - top) <= 1.5
          && Math.abs((u.box.maxX - u.box.minX) - w) <= 1.5 && Math.abs((u.box.maxY - u.box.minY) - h) <= 1.5);
        if (existingKey.has(key) || (!refreshSkill && hitUnnamed)) { keepoutsExisting.push({ designator, category: pol.category, layer: L.name, layerId: L.id, name }); continue; }
        if (refreshSkill && hitUnnamed && !dryRun && typeof eda.pcb_PrimitiveRegion.delete === 'function') {
          try { await eda.pcb_PrimitiveRegion.delete([hitUnnamed.id]); keepoutsRemoved.push({ id: hitUnnamed.id, name: '(unnamed-match:' + name + ')', layer: L.id }); } catch (e) { /* ignore */ }
        }
        if (dryRun) { keepoutsCreated.push({ designator, category: pol.category, layer: L.name, layerId: L.id, name, ruleTypes: rTypes, dryRun: true, excludePads: kb.excludePads, padCount: padBoxes.length }); continue; }
        try {
          const poly = eda.pcb_MathPolygon.createPolygon(['R', left, top, w, h, 0, 0]);
          const reg = await eda.pcb_PrimitiveRegion.create(L.id, poly, rTypes, name, 0, false);
          keepoutsCreated.push({ designator, category: pol.category, layer: L.name, layerId: L.id, name, ruleTypes: rTypes, id: reg && reg.getState_PrimitiveId ? reg.getState_PrimitiveId() : null, excludePads: kb.excludePads, padCount: padBoxes.length, fallback: kb.fallback || null });
          existingKey.add(key);
        } catch (e) { keepoutsSkipped.push({ designator, category: pol.category, layer: L.name, layerId: L.id, name, error: msgOf(e) }); W.push('创建禁铺区失败 ' + name + '：' + msgOf(e)); }
      }
    }
  }

  // ---------- 重建铜区域并保存 ----------
  let rebuilt = null, saved = null;
  const shouldRebuild = !dryRun && (action === 'rebuild' || A.rebuild === true || (A.rebuild !== false && action !== 'keepout' && (poursCreated.length || keepoutsCreated.length || keepoutsRemoved.length)));
  if (shouldRebuild) {
    try {
      const res = await eda.pcb_PrimitivePour.rebuildAllCopperRegions();
      rebuilt = { count: Array.isArray(res) ? res.length : 0 };
    } catch (e) {
      W.push('重建覆铜失败（覆铜边框已创建，请在 EDA 中手动重建或再次调用）：' + msgOf(e) + canvasHint(e));
      rebuilt = { error: msgOf(e) };
    }
  }
  if (!dryRun && (poursCreated.length || keepoutsCreated.length || keepoutsRemoved.length || action === 'rebuild' || A.rebuild === true) && A.save !== false) {
    try { saved = await eda.pcb_Document.save(); } catch (e) { W.push('保存 PCB 失败：' + msgOf(e)); }
  }

  return ok(await snapshot(), {
    pcb: { board: board.name, uuid: pcbUuid },
    action, dryRun, fillMethod, preserveSilos, pourPriority: priority, lineWidthMil: lineWidth,
    outline: { source: outlineFrom, insetMil: num(A.insetMil, num(PO.insetMil, 0)), innerPlaneInsetMil: num(PO.innerPlaneInsetMil, 20), boardBox: boardBox ? { minX: round(boardBox.minX), minY: round(boardBox.minY), maxX: round(boardBox.maxX), maxY: round(boardBox.maxY) } : null },
    pours: { requested: poursRequested, created: poursCreated, existing: poursExisting, skipped: poursSkipped },
    keepouts: { componentPatterns: KO.componentPatterns, categories: isObj(KO.categories) ? Object.keys(KO.categories) : [], ruleTypes: (KO.ruleTypes || [5, 7]), marginMil: num(KO.marginMil, 20), excludePads: KO.excludePads !== false, removed: keepoutsRemoved, created: keepoutsCreated, existing: keepoutsExisting, skipped: keepoutsSkipped },
    rebuilt, saved,
    notes: [
      '铺铜网络必须已在 PCB 网络表中存在（先 sync_to_pcb）；内电层按 singleNetPerPlane 自动匹配首个存在的主电源轨。',
      '分级禁布策略：天线全层净空；晶振禁无关走线并保留底层/Inner1 完整参考地；功率电感同层禁线禁铜；安装孔退让螺丝帽。',
      '默认刷新旧的 KEEPOUT_* 区域以跟随器件移动，绝不删除用户手动创建的自定义区域。',
    ],
  }, '铺铜完成：新建 ' + poursCreated.length + ' 块覆铜、' + keepoutsCreated.length + ' 个禁铺区（清理旧禁布 ' + keepoutsRemoved.length + '，现有 ' + poursExisting.length + ' 块覆铜）');
} catch (e) {
  return fail(codeOf(e), msgOf(e) + canvasHint(e), await snapshot());
}
