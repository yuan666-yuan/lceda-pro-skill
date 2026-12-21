// lceda-pro skill / pcb_inspect.js (v3.0)
// 只读快照：元件/焊盘/网络/飞线/板框/层/叠层铜厚/工艺极限/铺铜/禁布区/过孔/走线/DRC 规则/引擎能力。
// 资深 PCB 工程师端到端流程的「事实底稿」，板子尺寸/层数/铜厚一律从当前工程读取，绝不向用户索要。
// 官方 API（均在激活的 PCB 文档上调用）：
//   eda.pcb_PrimitiveComponent.getAll / getAllPinsByPrimitiveId
//   eda.pcb_Primitive.getPrimitivesBBox / findPrimitives
//   eda.pcb_Document.getRatlines（分页）/ startAutoRouting（仅只读探测 API 是否存在；用户规则禁用调用）
//   eda.pcb_PrimitivePour.getAll / eda.pcb_PrimitiveRegion.getAll / eda.pcb_PrimitiveVia.getAll
//   eda.pcb_PrimitiveLine.getAll / eda.pcb_PrimitivePolyline.getAll
//   eda.pcb_Layer.getAllLayers / getTheNumberOfCopperLayers / getStackup
//   eda.pcb_Net.getAllNetsName / eda.pcb_Drc.getAllNetClasses / getAllDifferentialPairs / getAllEqualLengthNetGroups
const TOOL = 'pcb_inspect';
const A = (typeof __CLI__ === 'object' && __CLI__ && __CLI__.args) || {};
const T0 = Date.now();
const W = [];
const now = () => Date.now();
const sleep = (ms) => new Promise((r) => eda.sys_Timer.setTimeoutTimer('lceda_' + Math.random().toString(36).slice(2), ms, r));
const msgOf = (e) => String((e && (e.message || (e.error && e.error.message))) || e);
const codeOf = (e) => (e && (e.code || (e.error && e.error.code))) || 'EXECUTION_ERROR';
const fail = (code, message, project, data) => ({ ok: false, tool: TOOL, code, message, project: project || null, data: data || null, warnings: W, elapsedMs: now() - T0 });
const ok = (project, data, message) => ({ ok: true, tool: TOOL, code: 'OK', message: message || 'ok', project, data: data || null, warnings: W, elapsedMs: now() - T0 });
const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
const round = (v, p) => Math.round(v * 10 ** (p || 2)) / 10 ** (p || 2);

function toMm(val, unit) {
  if (typeof val !== 'number' || !isFinite(val) || val <= 0) return null;
  const u = String(unit || 'mm').toLowerCase();
  if (u === 'um' || u === 'µm') return val / 1000;
  if (u === 'mil') return val * 0.0254;
  if (u === 'inch' || u === 'in') return val * 25.4;
  if (u === 'cm') return val * 10;
  return val;
}
function estimateCopperOz(stackup) {
  if (!stackup || !Array.isArray(stackup.layers)) return { outerOz: null, innerOz: null, source: 'unknown' };
  const unit = stackup.unit || 'mm';
  const coppers = stackup.layers.filter((l) => l && (l.kind === 'copper' || /copper|铜/i.test(String(l.material || '')) || l.layerId === 1 || l.layerId === 2));
  if (!coppers.length) return { outerOz: null, innerOz: null, source: 'stackup-no-copper' };
  const toOz = (l) => {
    const mm = toMm(num(l.thickness, NaN), unit);
    if (mm == null) return null;
    return round(mm / 0.035, 2);
  };
  const outer = coppers.filter((l) => l.layerId === 1 || l.layerId === 2).map(toOz).filter((v) => v != null);
  const inner = coppers.filter((l) => l.layerId !== 1 && l.layerId !== 2).map(toOz).filter((v) => v != null);
  return {
    outerOz: outer.length ? Math.max(...outer) : (toOz(coppers[0]) || null),
    innerOz: inner.length ? Math.max(...inner) : null,
    source: 'stackup',
  };
}
function computeFabLimits(outerOz) {
  const oz = typeof outerOz === 'number' && outerOz > 0 ? outerOz : 1;
  const is2oz = oz >= 1.8;
  return {
    assumedOz: oz,
    tier: is2oz ? '2oz' : '1oz',
    minTraceWidthMil: is2oz ? 6.3 : 4,
    minClearanceMil: is2oz ? 6.3 : 4,
    recommendedSignalWidthMil: is2oz ? 8 : 6,
    minViaHoleMil: is2oz ? 8 : 6,
    minAnnularRingMil: 4,
    traceEdgeClearanceMil: 12,
  };
}
function normalizeCollection(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'object') return Object.entries(raw).map(([k, v]) => (v && typeof v === 'object' ? Object.assign({ name: k }, v) : { name: k, value: v }));
  return [];
}

async function snapshot() {
  try {
    const p = await eda.dmt_Project.getCurrentProjectInfo();
    if (!p) return { open: false };
    const boards = (await eda.dmt_Board.getAllBoardsInfo().catch(() => [])) || [];
    return { open: true, uuid: p.uuid, friendlyName: p.friendlyName, boards: boards.map((b) => ({ name: b.name, schematic: b.schematic && b.schematic.uuid, pcb: b.pcb && b.pcb.uuid })) };
  } catch (e) { return { open: false }; }
}
function canvasHint(e) {
  return /没有相关订阅|扩展 API 不可用|extensionApi/i.test(msgOf(e)) ? '；提示：PCB 编辑器未加载（客户端 pro-pcb 模块版本不匹配或不是离线/半离线模式时会出现）。' : '';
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
  return tab;
}

try {
  const p = await waitProject(30000);
  if (!p) return fail('NO_PROJECT', '当前没有打开的工程（open --path 后需等工程加载完成，可直接重试一次）', null);
  const boards = (await eda.dmt_Board.getAllBoardsInfo()) || [];
  if (!boards.length) return fail('NO_BOARD', '工程内没有 Board', await snapshot());
  let board = boards[0];
  if (A.board) { board = boards.find((b) => b.name === A.board); if (!board) return fail('NO_BOARD', '找不到 Board: ' + A.board, await snapshot()); }
  const pcbUuid = board.pcb && board.pcb.uuid;
  if (!pcbUuid) return fail('NO_PCB', 'Board 没有关联 PCB（用 sync_to_pcb 前需先建 PCB）', await snapshot());
  await openAndActivate(pcbUuid);

  const capabilities = {
    ultraFastRouting: !!(eda.pcb_Document && typeof eda.pcb_Document.startAutoRouting === 'function'),
    autoJobStatus: !!(eda.pcb_Document && typeof eda.pcb_Document.getAutoJobStatus === 'function'),
    autoJobCancel: !!(eda.pcb_Document && typeof eda.pcb_Document.cancelAutoJob === 'function'),
    commandGroup: !!(eda.pcb_Document && typeof eda.pcb_Document.beginCommandGroup === 'function' && typeof eda.pcb_Document.commitCommandGroup === 'function'),
    stackup: !!(eda.pcb_Layer && typeof eda.pcb_Layer.getStackup === 'function'),
    pickAndPlace: !!(eda.pcb_ManufactureData && typeof eda.pcb_ManufactureData.getPickAndPlaceFile === 'function'),
    drcNetClasses: !!(eda.pcb_Drc && typeof eda.pcb_Drc.createNetClass === 'function'),
    drcDiffPairs: !!(eda.pcb_Drc && typeof eda.pcb_Drc.createDifferentialPair === 'function'),
    drcEqualLength: !!(eda.pcb_Drc && typeof eda.pcb_Drc.createEqualLengthNetGroup === 'function'),
  };

  const data = {
    pcb: { board: board.name, uuid: pcbUuid },
    boardBox: null,
    layers: [],
    components: [],
    pins: [],
    nets: [],
    rats: { total: 0, totalLength: 0, byNet: [], truncated: false },
    pours: [],
    regions: [],
    vias: { total: 0, bySize: [], byNet: [], sutureCount: 0 },
    traces: { lines: 0, polylines: 0, widths: {} },
    netClasses: [],
    diffPairs: [],
    equalLengthGroups: [],
    capabilities,
    stats: {},
  };
  const includePins = A.includePins !== false;
  const includeComps = A.includeComponents !== false;

  // --- 板框（层 11 = BOARD_OUTLINE） ---
  let outlineIds = [];
  try {
    const page = await eda.pcb_Primitive.findPrimitives({ layers: [11], limit: 500 });
    outlineIds = (page && page.items || []).map((it) => it.primitiveId).filter(Boolean);
    if (outlineIds.length) {
      const box = await eda.pcb_Primitive.getPrimitivesBBox(outlineIds);
      if (box) data.boardBox = { minX: round(box.minX), minY: round(box.minY), maxX: round(box.maxX), maxY: round(box.maxY), width: round(box.maxX - box.minX), height: round(box.maxY - box.minY) };
      data.pcb.outlinePrimitiveIds = outlineIds;
    } else {
      W.push('未找到板框（11 号层）图元：pcb_pour 将退化为外接矩形，请先在 PCB 中画闭合板框');
    }
  } catch (e) { W.push('读取板框失败：' + msgOf(e)); }

  // --- 层与叠层铜厚 ---
  try {
    const layers = (await eda.pcb_Layer.getAllLayers()) || [];
    data.layers = layers.filter((l) => (l.type === 'SIGNAL' || l.type === 'PLANE') && l.layerStatus !== 0)
      .map((l) => ({ id: l.id, name: l.name, type: l.type, layerStatus: l.layerStatus, locked: !!l.locked }));
    try { data.pcb.copperLayerCount = await eda.pcb_Layer.getTheNumberOfCopperLayers(); } catch (e) { W.push('getTheNumberOfCopperLayers: ' + msgOf(e)); }
    try {
      if (capabilities.stackup) {
        const st = await eda.pcb_Layer.getStackup();
        if (st && Array.isArray(st.layers)) {
          data.pcb.stackup = {
            totalThickness: st.totalThickness, unit: st.unit,
            layers: st.layers.map((l) => ({
              layerId: l.layerId, layerName: l.layerName, layerType: l.layerType, kind: l.kind,
              material: l.material, thickness: l.thickness, permittivity: l.permittivity, lossTangent: l.lossTangent, zIndex: l.zIndex,
            })),
          };
        }
      }
    } catch (e) { W.push('读取叠层/铜厚失败：' + msgOf(e)); }
  } catch (e) { W.push('读取层信息失败：' + msgOf(e)); }

  const copperLayerCount = data.pcb.copperLayerCount != null ? data.pcb.copperLayerCount : data.layers.length;
  const copperOz = estimateCopperOz(data.pcb.stackup);
  const fabLimits = computeFabLimits(copperOz.outerOz);

  data.boardSpec = {
    source: 'current PCB',
    boardBox: data.boardBox ? { minX: data.boardBox.minX, minY: data.boardBox.minY, maxX: data.boardBox.maxX, maxY: data.boardBox.maxY, width: data.boardBox.width, height: data.boardBox.height } : null,
    copperLayerCount,
    activeCopperLayers: data.layers.map((l) => ({ id: l.id, name: l.name, type: l.type })),
    stackup: data.pcb.stackup || null,
    copperOz,
    fabLimits,
    recommendedProfile: copperLayerCount >= 4 ? 'rules/design-profile-4layer.json' : 'rules/design-profile.json',
    userManaged: ['单双面贴片', 'Mark/基准点', '拼板/工艺边'],
    note: '尺寸/层数/铜厚从当前 PCB 读取（叠层 API: pcb_Layer.getStackup，4.1.93+）。贴片面、Mark、拼板属制造/贴片选项，当前工具不读取也不追问；需要时按用户在工程/制造文件里的设置为准。',
  };

  // --- 元件与焊盘 ---
  let comps = [];
  try { comps = (await eda.pcb_PrimitiveComponent.getAll()) || []; } catch (e) { return fail('CANVAS_API_UNAVAILABLE', '读取 PCB 元件失败：' + msgOf(e) + canvasHint(e), await snapshot()); }
  const compsOut = [];
  for (const c of comps) {
    const id = c.getState_PrimitiveId();
    let box = null;
    try { const b = await eda.pcb_Primitive.getPrimitivesBBox([id]); if (b) box = { minX: round(b.minX), minY: round(b.minY), maxX: round(b.maxX), maxY: round(b.maxY), width: round(b.maxX - b.minX), height: round(b.maxY - b.minY) }; } catch (e) { W.push('bbox ' + id + ': ' + msgOf(e)); }
    const other = (() => { try { return c.getState_OtherProperty() || {}; } catch (e) { return {}; } })();
    const rec = {
      id,
      designator: (() => { try { return c.getState_Designator(); } catch (e) { return null; } })(),
      footprint: (() => { try { return c.getState_Footprint && c.getState_Footprint(); } catch (e) { return null; } })(),
      name: (() => { try { return c.getState_Name && c.getState_Name(); } catch (e) { return null; } })(),
      value: other.Value != null ? String(other.Value) : null,
      x: round(num(c.getState_X(), 0)), y: round(num(c.getState_Y(), 0)),
      rotation: num(c.getState_Rotation(), 0),
      layer: num(c.getState_Layer(), 0),
      lock: !!c.getState_PrimitiveLock(),
      box,
      padCount: 0,
    };
    if (includePins) {
      try {
        const pads = (await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(id)) || [];
        rec.padCount = pads.length;
        for (const pad of pads) {
          data.pins.push({
            componentId: id, designator: rec.designator, padNumber: String(pad.getState_PadNumber()),
            net: (() => { try { return pad.getState_Net() || ''; } catch (e) { return ''; } })(),
            x: round(num(pad.getState_X(), 0)), y: round(num(pad.getState_Y(), 0)),
            layer: num(pad.getState_Layer(), 0), padType: (() => { try { return pad.getState_PadType(); } catch (e) { return null; } })(),
            id: pad.getState_PrimitiveId(),
          });
        }
      } catch (e) { W.push('读取元件焊盘失败 ' + rec.designator + ': ' + msgOf(e)); }
    }
    compsOut.push(rec);
  }
  if (includeComps) data.components = compsOut;

  // --- 网络与 DRC 规则结构 ---
  try {
    const names = (await (eda.pcb_Net.getAllNetsName ? eda.pcb_Net.getAllNetsName() : eda.pcb_Net.getAllNetName())) || [];
    data.nets = names.filter(Boolean);
  } catch (e) { W.push('读取网络名失败：' + msgOf(e)); }
  try { data.netClasses = normalizeCollection(await eda.pcb_Drc.getAllNetClasses()); } catch (e) { W.push('读取网络类失败：' + msgOf(e)); }
  try {
    if (eda.pcb_Drc && typeof eda.pcb_Drc.getAllDifferentialPairs === 'function') {
      data.diffPairs = normalizeCollection(await eda.pcb_Drc.getAllDifferentialPairs());
    }
  } catch (e) { W.push('读取差分对失败：' + msgOf(e)); }
  try {
    if (eda.pcb_Drc && typeof eda.pcb_Drc.getAllEqualLengthNetGroups === 'function') {
      data.equalLengthGroups = normalizeCollection(await eda.pcb_Drc.getAllEqualLengthNetGroups());
    }
  } catch (e) { W.push('读取等长组失败：' + msgOf(e)); }

  // --- 飞线（分页聚合） ---
  const ratByNet = new Map();
  const maxRat = Math.max(100, Math.min(20000, num(A.maxRatlines, 5000)));
  try {
    let cursor;
    let count = 0;
    let totalLen = 0;
    do {
      const page = await eda.pcb_Document.getRatlines({ cursor, limit: 1000 });
      if (!page || !Array.isArray(page.items)) break;
      for (const r of page.items) {
        count += 1;
        totalLen += num(r.length, 0);
        const k = r.net || '(no-net)';
        const cur = ratByNet.get(k) || { net: k, count: 0, length: 0 };
        cur.count += 1; cur.length += num(r.length, 0);
        ratByNet.set(k, cur);
        if (count >= maxRat) { data.rats.truncated = true; break; }
      }
      cursor = page.nextCursor;
      if (!page.hasMore || !cursor) break;
    } while (count < maxRat);
    data.rats.total = count;
    data.rats.totalLength = round(totalLen, 2);
    data.rats.byNet = Array.from(ratByNet.values()).sort((a, b) => b.length - a.length).slice(0, Math.max(1, num(A.maxRatNets, 20))).map((x) => ({ net: x.net, count: x.count, length: round(x.length, 2) }));
  } catch (e) { W.push('读取飞线失败：' + msgOf(e)); }

  // --- 覆铜边框 ---
  try {
    const pours = (await eda.pcb_PrimitivePour.getAll()) || [];
    data.pours = pours.map((o) => ({
      id: o.getState_PrimitiveId(), net: o.getState_Net(), layer: o.getState_Layer(),
      priority: o.getState_PourPriority(), name: o.getState_PourName(),
      fillMethod: o.getState_PourFillMethod(), preserveSilos: o.getState_PreserveSilos(),
    }));
  } catch (e) { W.push('读取覆铜失败：' + msgOf(e)); }

  // --- 禁布 / 约束区域 ---
  try {
    if (eda.pcb_PrimitiveRegion && typeof eda.pcb_PrimitiveRegion.getAll === 'function') {
      const regs = (await eda.pcb_PrimitiveRegion.getAll()) || [];
      data.regions = regs.map((r) => ({
        id: r.getState_PrimitiveId && r.getState_PrimitiveId(),
        name: r.getState_RegionName ? r.getState_RegionName() : '',
        layer: r.getState_Layer ? r.getState_Layer() : 0,
        ruleType: r.getState_RuleType ? r.getState_RuleType() : null,
      }));
    }
  } catch (e) { W.push('读取区域失败：' + msgOf(e)); }

  // --- 过孔 ---
  try {
    const vias = (await eda.pcb_PrimitiveVia.getAll()) || [];
    const bySize = new Map(); const byNet = new Map();
    let sutureCount = 0;
    for (const v of vias) {
      const hole = v.getState_HoleDiameter(), dia = v.getState_Diameter(), net = v.getState_Net() || '';
      const vType = v.getState_ViaType ? v.getState_ViaType() : 0;
      if (vType === 2) sutureCount += 1;
      const k = round(hole) + '/' + round(dia);
      bySize.set(k, (bySize.get(k) || 0) + 1);
      byNet.set(net, (byNet.get(net) || 0) + 1);
    }
    data.vias = {
      total: vias.length,
      sutureCount,
      bySize: Array.from(bySize.entries()).map(([size, n]) => ({ holeDiameter: size, count: n })),
      byNet: Array.from(byNet.entries()).map(([net, n]) => ({ net, count: n })),
    };
  } catch (e) { W.push('读取过孔失败：' + msgOf(e)); }

  // --- 走线统计 ---
  try {
    const lines = (await eda.pcb_PrimitiveLine.getAll()) || [];
    const polys = (await eda.pcb_PrimitivePolyline.getAll()) || [];
    const widths = {};
    for (const l of lines) { const w = round(num(l.getState_LineWidth(), 0)); widths[w] = (widths[w] || 0) + 1; }
    for (const l of polys) { const w = round(num(l.getState_LineWidth(), 0)); widths[w] = (widths[w] || 0) + 1; }
    data.traces = { lines: lines.length, polylines: polys.length, widths };
  } catch (e) { W.push('读取走线失败：' + msgOf(e)); }

  data.stats = {
    components: compsOut.length, pins: data.pins.length, nets: data.nets.length,
    pours: data.pours.length, regions: data.regions.length,
    vias: data.vias.total, sutureVias: data.vias.sutureCount,
    ratlines: data.rats.total, ratlineLength: data.rats.totalLength,
    lines: data.traces.lines, polylines: data.traces.polylines,
    copperLayers: copperLayerCount, outerCopperOz: copperOz.outerOz,
    diffPairs: data.diffPairs.length, netClasses: data.netClasses.length,
  };
  return ok(
    await snapshot(),
    data,
    'PCB 快照完成：' + copperLayerCount + ' 层 / ' + data.stats.components + ' 器件 / ' + data.stats.nets + ' 网络 / 剩余飞线 ' + data.stats.ratlines + ' 条'
  );
} catch (e) {
  return fail(codeOf(e), msgOf(e) + canvasHint(e), await snapshot());
}
