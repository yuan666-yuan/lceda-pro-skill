// 离线烟雾测试：不启动 EDA，用 mock 的 eda 命名空间跑 5 个 PCB 工具的主流程。
// 覆盖：pcb_inspect / pcb_place / pcb_route / pcb_pour / pcb_review 的 API 调用形状与核心决策；
// 不覆盖真实画布的坐标语义、扩展 API 订阅、900s 超时和多边形细节（这些需实机回归）。
// 运行：node scripts/test/pcb_tools.mock.js
const fs = require('fs');
const path = require('path');
const assert = require('assert');

function loadTool(file) {
  const src = fs.readFileSync(path.join(__dirname, '..', 'js', file), 'utf8');
  return new Function('eda', '__CLI__', 'return (async()=>{' + src + '})()');
}
const TOOLS = {
  inspect: loadTool('pcb_inspect.js'),
  plan: loadTool('pcb_route_plan.js'),
  rules: loadTool('pcb_rules.js'),
  diffpair: loadTool('pcb_diffpair.js'),
  place: loadTool('pcb_place.js'),
  route: loadTool('pcb_route.js'),
  pour: loadTool('pcb_pour.js'),
  stitch: loadTool('pcb_stitch.js'),
  review: loadTool('pcb_review.js'),
  pnp: loadTool('export_pnp.js'),
};

// ---------- mock 状态与对象 ----------
function makeState() {
  return {
    project: { uuid: 'proj-mock', friendlyName: 'MockBoard' },
    boards: [{ name: 'Board1', pcb: { uuid: 'pcb-mock' } }],
    layers: [
      { id: 1, name: 'Top', type: 'SIGNAL', layerStatus: 1, locked: false },
      { id: 2, name: 'Bottom', type: 'SIGNAL', layerStatus: 1, locked: false },
      { id: 11, name: 'BoardOutline', type: 'OTHER', layerStatus: 1 },
    ],
    boardBox: { minX: 0, minY: 0, maxX: 1000, maxY: 800 },
    outlineId: 'outline-mock',
    components: [],
    nets: [],
    netClasses: [],
    equalLengthGroups: [],
    rats: [],
    pours: [],
    regions: [],
    vias: [],
    diffPairs: [],
    lines: [],
    polylines: [],
    arcs: [],
    attributes: [],
    strings: [],
    files: {},
    enableUltraFast: false,
    copperLayerCount: 2,
    outerThicknessMm: 0.035,
    nextId: 0,
    calls: {
      open: [], autoRouting: [], startAutoRouting: [], componentModify: [], attrModify: [], lineModify: [], polyModify: [], viaModify: [], viaCreate: [], lineCreate: [],
      pourCreate: [], regionCreate: [], regionDelete: [], rebuild: 0, save: 0, group: [],
    },
  };
}

function addComponent(state, opts) {
  const c = {
    id: opts.id || 'comp-' + (++state.nextId),
    designator: opts.designator,
    x: opts.x == null ? 0 : opts.x,
    y: opts.y == null ? 0 : opts.y,
    w: opts.w == null ? 40 : opts.w,
    h: opts.h == null ? 20 : opts.h,
    lock: !!opts.lock,
    name: opts.name || opts.designator,
    footprint: opts.footprint || ('FP_' + opts.designator),
    other: opts.other || {},
    rotation: opts.rotation || 0,
    layer: opts.layer == null ? 1 : opts.layer,
    pads: [],
    getState_PrimitiveId() { return this.id; },
    getState_Designator() { return this.designator; },
    getState_X() { return this.x; },
    getState_Y() { return this.y; },
    getState_Rotation() { return this.rotation; },
    getState_Layer() { return this.layer; },
    getState_PrimitiveLock() { return this.lock; },
    getState_Footprint() { return this.footprint; },
    getState_Name() { return this.name; },
    getState_OtherProperty() { return this.other; },
  };
  state.components.push(c);
  for (const p of (opts.pads || [])) addPad(state, c, p);
  return c;
}

function addPad(state, comp, opts) {
  const pad = {
    id: 'pad-' + (++state.nextId),
    number: String(opts.number),
    net: opts.net || '',
    comp,
    dx: opts.dx == null ? 0 : opts.dx,
    dy: opts.dy == null ? 0 : opts.dy,
    width: opts.width == null ? 10 : opts.width,
    height: opts.height == null ? 10 : opts.height,
    layer: opts.layer == null ? 1 : opts.layer,
    getState_PrimitiveId() { return this.id; },
    getState_PadNumber() { return this.number; },
    getState_Net() { return this.net; },
    getState_X() { return this.comp.x + this.dx; },
    getState_Y() { return this.comp.y + this.dy; },
    getState_Layer() { return this.layer; },
    getState_PadType() { return 'SMD'; },
    getState_Pad() { return { width: this.width, height: this.height, layerIds: [this.layer] }; },
  };
  comp.pads.push(pad);
  return pad;
}

function addLine(state, opts) {
  const line = {
    id: opts.id || 'line-' + (++state.nextId),
    net: opts.net || '',
    layer: opts.layer == null ? 1 : opts.layer,
    x1: opts.x1 == null ? 0 : opts.x1,
    y1: opts.y1 == null ? 0 : opts.y1,
    x2: opts.x2 == null ? 0 : opts.x2,
    y2: opts.y2 == null ? 0 : opts.y2,
    width: opts.width == null ? 6 : opts.width,
    getState_PrimitiveId() { return this.id; },
    getState_Net() { return this.net; },
    getState_Layer() { return this.layer; },
    getState_StartX() { return this.x1; },
    getState_StartY() { return this.y1; },
    getState_EndX() { return this.x2; },
    getState_EndY() { return this.y2; },
    getState_LineWidth() { return this.width; },
  };
  state.lines.push(line);
  return line;
}

function addVia(state, opts) {
  const via = {
    id: opts.id || 'via-' + (++state.nextId),
    net: opts.net || '',
    x: opts.x == null ? 0 : opts.x,
    y: opts.y == null ? 0 : opts.y,
    hole: opts.hole == null ? 12 : opts.hole,
    diameter: opts.diameter == null ? 20 : opts.diameter,
    type: opts.type == null ? 0 : opts.type,
    getState_PrimitiveId() { return this.id; },
    getState_Net() { return this.net; },
    getState_X() { return this.x; },
    getState_Y() { return this.y; },
    getState_HoleDiameter() { return this.hole; },
    getState_Diameter() { return this.diameter; },
    getState_ViaType() { return this.type; },
  };
  state.vias.push(via);
  return via;
}

function addPour(state, opts) {
  const pour = {
    id: opts.id || 'pour-' + (++state.nextId),
    net: opts.net || '',
    layer: opts.layer == null ? 1 : opts.layer,
    priority: opts.priority == null ? 0 : opts.priority,
    name: opts.name || ('POUR_' + opts.net),
    fillMethod: opts.fillMethod || 'solid',
    preserveSilos: !!opts.preserveSilos,
    getState_PrimitiveId() { return this.id; },
    getState_Net() { return this.net; },
    getState_Layer() { return this.layer; },
    getState_PourPriority() { return this.priority; },
    getState_PourName() { return this.name; },
    getState_PourFillMethod() { return this.fillMethod; },
    getState_PreserveSilos() { return this.preserveSilos; },
  };
  state.pours.push(pour);
  return pour;
}

function addRegion(state, opts) {
  const region = {
    id: opts.id || 'region-' + (++state.nextId),
    name: opts.name || ('KEEPOUT_' + (++state.nextId)),
    layer: opts.layer == null ? 1 : opts.layer,
    getState_PrimitiveId() { return this.id; },
    getState_RegionName() { return this.name; },
    getState_Layer() { return this.layer; },
  };
  state.regions.push(region);
  return region;
}

function addOutlinePolyline(state) {
  const poly = {
    id: 'outline-poly-mock',
    layer: 11,
    getState_PrimitiveId() { return this.id; },
    getState_Layer() { return this.layer; },
    getState_LineWidth() { return 6; },
    getState_Polygon() { return { kind: 'mock-outline-polygon' }; },
  };
  state.polylines.push(poly);
  return poly;
}

function findComp(state, id) {
  return state.components.find((c) => c.id === id);
}

function makeEda(state) {
  const outlineId = state.outlineId;
  function boxOf(id) {
    if (id === outlineId && state.boardBox) return Object.assign({}, state.boardBox);
    const c = findComp(state, id);
    if (c) {
      return {
        minX: c.x - c.w / 2, minY: c.y - c.h / 2,
        maxX: c.x + c.w / 2, maxY: c.y + c.h / 2,
      };
    }
    const l = state.lines.find((x) => x.id === id);
    if (l) {
      return {
        minX: Math.min(l.x1, l.x2), minY: Math.min(l.y1, l.y2),
        maxX: Math.max(l.x1, l.x2), maxY: Math.max(l.y1, l.y2),
      };
    }
    const v = state.vias.find((x) => x.id === id);
    if (v) {
      return {
        minX: v.x - v.diameter / 2, minY: v.y - v.diameter / 2,
        maxX: v.x + v.diameter / 2, maxY: v.y + v.diameter / 2,
      };
    }
    return null;
  }

  const jobs = new Map();
  const pcbDoc = {
      async getRatlines() {
        return { items: state.rats.slice(), hasMore: false, nextCursor: null };
      },
      async save() { state.calls.save += 1; return true; },
      async autoRouting(props) {
        state.calls.autoRouting.push(JSON.parse(JSON.stringify(props || {})));
        const routed = new Set((props && props.RoutingNets) || []);
        state.rats = state.rats.filter((r) => !routed.has(r.net));
        return {
          success: true,
          totalNetsCount: routed.size,
          successNetsCount: routed.size,
          failedNets: [],
          duration: 1,
        };
      },
      async beginCommandGroup(name) {
        state.calls.group.push(name);
        return { groupId: 'group-' + state.calls.group.length };
      },
      async commitCommandGroup() { return true; },
      async rollbackCommandGroup() { return true; },
  };
  if (state.enableUltraFast) {
    pcbDoc.startAutoRouting = async (props) => {
      state.calls.startAutoRouting.push(JSON.parse(JSON.stringify(props || {})));
      const id = 'job-' + state.calls.startAutoRouting.length;
      jobs.set(id, { polls: 0, nets: new Set((props && props.RoutingNets) || []) });
      return { jobId: id };
    };
    pcbDoc.getAutoJobStatus = async (jobId) => {
      const j = jobs.get(jobId);
      if (!j) return undefined;
      j.polls += 1;
      if (j.polls === 1) return { jobId, state: 'running', progress: 50 };
      state.rats = state.rats.filter((r) => !j.nets.has(r.net));
      return { jobId, state: 'completed', progress: 100 };
    };
    pcbDoc.cancelAutoJob = async () => true;
    pcbDoc.getAutoJobLog = async () => ({ logs: [], result: null, progress: { progress: 1, routabitity: 1 } });
  }

  const eda = {
    sys_Timer: {
      setTimeoutTimer(name, ms, cb) { setImmediate(cb); return name; },
    },
    sys_FileSystem: {
      async existsPathInFileSystem(u) { return !!state.files[u]; },
      async createDirectoryInFileSystem(u) { state.files[u] = 'DIR'; return true; },
      async saveFileToFileSystem(u, file) { state.files[u] = file; return true; },
    },
    dmt_Project: {
      async getCurrentProjectInfo() { return state.project; },
    },
    dmt_Board: {
      async getAllBoardsInfo() { return state.boards; },
    },
    dmt_EditorControl: {
      async openDocument(uuid) { state.calls.open.push(uuid); return 'tab-' + uuid; },
      async activateDocument() { return true; },
      async waitForDocumentReady() { return true; },
    },
    pcb_Document: pcbDoc,
    pcb_Layer: {
      async getAllLayers() { return state.layers; },
      async getTheNumberOfCopperLayers() { return state.copperLayerCount || 2; },
      async getStackup() {
        const t = state.outerThicknessMm || 0.035;
        return {
          totalThickness: 1.6, unit: 'mm',
          layers: [
            { layerId: 1, layerName: 'Top Layer', layerType: 'SIGNAL', kind: 'copper', material: 'Copper', thickness: t, permittivity: 0, lossTangent: 0, isKeepIsland: false, zIndex: 0 },
            { layerId: 0, layerName: 'FR-4', layerType: 'DIELECTRIC', kind: 'dielectric', material: 'FR-4', thickness: 1.53, permittivity: 4.5, lossTangent: 0.02, isKeepIsland: false, zIndex: 1 },
            { layerId: 2, layerName: 'Bottom Layer', layerType: 'SIGNAL', kind: 'copper', material: 'Copper', thickness: t, permittivity: 0, lossTangent: 0, isKeepIsland: false, zIndex: 2 },
          ],
        };
      },
    },
    pcb_Net: {
      async getAllNetsName() { return state.nets; },
      async getAllNetName() { return state.nets; },
      async getAllNets() { return state.nets.map((n) => ({ net: n })); },
    },
    pcb_Drc: {
      async getAllNetClasses() { return state.netClasses; },
      async createNetClass(name, nets) {
        if (state.netClasses.some((c) => c.name === name)) return false;
        state.netClasses.push({ name, nets: (nets || []).slice(), color: null });
        return true;
      },
      async addNetToNetClass(name, nets) {
        const c = state.netClasses.find((x) => x.name === name);
        if (!c) return false;
        for (const n of (Array.isArray(nets) ? nets : [nets])) if (!c.nets.includes(n)) c.nets.push(n);
        return true;
      },
      async getAllEqualLengthNetGroups() { return state.equalLengthGroups; },
      async createEqualLengthNetGroup(name, nets) {
        if (state.equalLengthGroups.some((g) => g.name === name)) return false;
        state.equalLengthGroups.push({ name, nets: (nets || []).slice(), color: null });
        return true;
      },
      async addNetToEqualLengthNetGroup(name, nets) {
        const g = state.equalLengthGroups.find((x) => x.name === name);
        if (!g) return false;
        for (const n of (Array.isArray(nets) ? nets : [nets])) if (!g.nets.includes(n)) g.nets.push(n);
        return true;
      },
      async getCurrentRuleConfiguration() { return state.ruleConfig || { defaultWidthMil: 6, defaultClearanceMil: 6 }; },
      async getAllDifferentialPairs() { return state.diffPairs; },
      async createDifferentialPair(name, p, n) {
        if (state.diffPairs.some((x) => x.name === name)) throw new Error('差分对名称已存在: ' + name);
        if (state.diffPairs.some((x) => [x.positiveNet, x.negativeNet].sort().join('|') === [p, n].sort().join('|'))) return false;
        state.diffPairs.push({ name, positiveNet: p, negativeNet: n });
        return true;
      },
      async deleteDifferentialPair(name) {
        const i = state.diffPairs.findIndex((x) => x.name === name);
        if (i < 0) return false;
        state.diffPairs.splice(i, 1);
        return true;
      },
    },
    pcb_ManufactureData: {
      async getPickAndPlaceFile(fileName, fileType, unit) {
        return { name: (fileName || 'PickAndPlace') + '.' + (fileType || 'csv'), size: 128, unit: unit || 'mm' };
      },
    },
    pcb_Primitive: {
      async findPrimitives(query) {
        const layers = (query && query.layers) || [];
        if (layers.includes(11) && state.outlineId) return { items: [{ primitiveId: state.outlineId }] };
        return { items: [] };
      },
      async getPrimitivesBBox(ids) {
        const arr = Array.isArray(ids) ? ids : [ids];
        let union = null;
        for (const id of arr) {
          const b = boxOf(id);
          if (!b) continue;
          union = union
            ? { minX: Math.min(union.minX, b.minX), minY: Math.min(union.minY, b.minY), maxX: Math.max(union.maxX, b.maxX), maxY: Math.max(union.maxY, b.maxY) }
            : Object.assign({}, b);
        }
        return union;
      },
    },
    pcb_PrimitiveComponent: {
      async getAll() { return state.components; },
      async getAllPinsByPrimitiveId(id) {
        const c = findComp(state, id);
        return c ? c.pads : [];
      },
      async modify(id, patch) {
        state.calls.componentModify.push({ id, patch: JSON.parse(JSON.stringify(patch || {})) });
        const c = findComp(state, id);
        if (c) {
          if (patch && patch.x != null) c.x = patch.x;
          if (patch && patch.y != null) c.y = patch.y;
          if (patch && patch.rotation != null) c.rotation = patch.rotation;
        }
        return true;
      },
    },
    pcb_PrimitiveLine: {
      async getAll() { return state.lines; },
      async create(net, layerId, x1, y1, x2, y2, lineWidth) {
        const line = addLine(state, { net: net || '', layer: layerId, x1, y1, x2, y2, width: lineWidth });
        state.calls.lineCreate.push({ net: net || '', layer: layerId, x1, y1, x2, y2, width: lineWidth });
        return line;
      },
      async modify(id, patch) {
        state.calls.lineModify.push({ id, patch: JSON.parse(JSON.stringify(patch || {})) });
        const l = state.lines.find((x) => x.id === id);
        if (l && patch && patch.lineWidth != null) l.width = patch.lineWidth;
        return true;
      },
    },
    pcb_PrimitivePolyline: {
      async getAll() { return state.polylines; },
      async modify(id, patch) {
        state.calls.polyModify.push({ id, patch: JSON.parse(JSON.stringify(patch || {})) });
        return true;
      },
    },
    pcb_PrimitiveVia: {
      async getAll() { return state.vias; },
      async create(net, x, y, hole, diameter, viaType) {
        const v = addVia(state, { net, x, y, hole, diameter, type: viaType == null ? 0 : viaType });
        state.calls.viaCreate.push({ net, x, y, hole, diameter, viaType });
        return v;
      },
      async modify(id, patch) {
        state.calls.viaModify.push({ id, patch: JSON.parse(JSON.stringify(patch || {})) });
        const v = state.vias.find((x) => x.id === id);
        if (v && patch) {
          if (patch.holeDiameter != null) v.hole = patch.holeDiameter;
          if (patch.diameter != null) v.diameter = patch.diameter;
        }
        return true;
      },
    },
    pcb_PrimitiveArc: {
      async getAll() { return state.arcs; },
    },
    pcb_PrimitivePour: {
      async getAll(filter) {
        let arr = state.pours.slice();
        if (filter && filter.layer != null) arr = arr.filter((p) => p.layer === filter.layer);
        return arr;
      },
      async create(net, layerId, polygon, fillMethod, preserveSilos, name, priority, lineWidth) {
        const p = addPour(state, { net, layer: layerId, name, fillMethod, priority, preserveSilos });
        state.calls.pourCreate.push({ net, layerId, name, fillMethod, preserveSilos, priority, lineWidth });
        return p;
      },
      async rebuildAllCopperRegions() {
        state.calls.rebuild += 1;
        return state.pours.slice();
      },
    },
    pcb_PrimitiveRegion: {
      async getAll() { return state.regions; },
      async create(layerId, polygon, ruleTypes, name) {
        const r = addRegion(state, { layer: layerId, name });
        state.calls.regionCreate.push({ layerId, name, ruleTypes: ruleTypes || [], polygon: polygon && polygon.args });
        return r;
      },
      async delete(ids) {
        const arr = Array.isArray(ids) ? ids : [ids];
        state.calls.regionDelete.push(arr.slice());
        state.regions = state.regions.filter((r) => !arr.includes(r.id));
        return true;
      },
    },
    pcb_MathPolygon: {
      createPolygon(args) { return { kind: 'mock-poly', args }; },
    },
    pcb_PrimitiveAttribute: {
      async getAll(parentId, layer) {
        let arr = state.attributes.slice();
        if (parentId) arr = arr.filter((a) => a.parentId === parentId);
        if (layer != null) arr = arr.filter((a) => a.layer === layer);
        return arr;
      },
      async modify(id, patch) {
        state.calls.attrModify.push({ id, patch: JSON.parse(JSON.stringify(patch || {})) });
        const a = state.attributes.find((x) => x.id === id);
        if (a && patch) Object.assign(a, patch);
        return a;
      },
    },
    pcb_PrimitiveString: {
      async getAll() { return state.strings.slice(); },
    },
  };
  return eda;
}

function addAttribute(state, opts) {
  const a = {
    id: opts.id || 'attr-' + (++state.nextId),
    parentId: opts.parentId || null,
    layer: opts.layer == null ? 3 : opts.layer,
    key: opts.key || 'Designator',
    value: opts.value || '',
    x: opts.x == null ? 0 : opts.x,
    y: opts.y == null ? 0 : opts.y,
    rotation: opts.rotation == null ? 0 : opts.rotation,
    fontSize: opts.fontSize == null ? 35 : opts.fontSize,
    lineWidth: opts.lineWidth == null ? 5 : opts.lineWidth,
    keyVisible: !!opts.keyVisible,
    valueVisible: opts.valueVisible == null ? true : !!opts.valueVisible,
    lock: !!opts.lock,
    getState_PrimitiveId() { return this.id; },
    getState_ParentPrimitiveId() { return this.parentId; },
    getState_Layer() { return this.layer; },
    getState_Key() { return this.key; },
    getState_Value() { return this.value; },
    getState_X() { return this.x; },
    getState_Y() { return this.y; },
    getState_Rotation() { return this.rotation; },
    getState_FontSize() { return this.fontSize; },
    getState_LineWidth() { return this.lineWidth; },
    getState_KeyVisible() { return this.keyVisible; },
    getState_ValueVisible() { return this.valueVisible; },
    getState_PrimitiveLock() { return this.lock; },
  };
  state.attributes.push(a);
  return a;
}

async function runTool(tool, state, args) {
  return tool(makeEda(state), { args: args || {} });
}

function basePlaceState() {
  const state = makeState();
  addComponent(state, {
    designator: 'R1', x: 100, y: 100,
    pads: [{ number: '1', net: 'SIG', dx: -20, dy: 0 }, { number: '2', net: 'GND', dx: 20, dy: 0 }],
  });
  addComponent(state, {
    designator: 'R2', x: 800, y: 600,
    pads: [{ number: '1', net: 'SIG', dx: 0, dy: -10 }, { number: '2', net: 'VCC_3V3', dx: 0, dy: 10 }],
  });
  addComponent(state, { designator: 'R3', x: 800, y: 600 }); // 初始与 R2 重叠，且无网络
  return state;
}

function baseRouteState() {
  const state = makeState();
  state.nets = ['GND', 'VCC_3V3', 'SIG'];
  state.rats = [
    { net: 'GND', length: 100 },
    { net: 'VCC_3V3', length: 80 },
    { net: 'SIG', length: 60 },
  ];
  addLine(state, { net: 'SIG', x1: 100, y1: 100, x2: 200, y2: 100, width: 4 });
  return state;
}

// ---------- 测试 ----------
async function testInspect() {
  const state = makeState();
  state.nets = ['GND', 'VCC_3V3', 'SIG'];
  addComponent(state, {
    designator: 'R1', x: 200, y: 200,
    pads: [{ number: '1', net: 'VCC_3V3', dx: -20, dy: 0 }, { number: '2', net: 'SIG', dx: 20, dy: 0 }],
  });
  addComponent(state, {
    designator: 'U1', x: 500, y: 400, w: 60, h: 60,
    pads: [{ number: '1', net: 'GND', dx: 0, dy: -30 }, { number: '2', net: 'SIG', dx: 30, dy: 0 }],
  });
  state.rats = [{ net: 'SIG', length: 120 }, { net: 'GND', length: 80 }];
  addPour(state, { net: 'GND', layer: 1, name: 'POUR_GND_TOP' });
  addVia(state, { net: 'SIG', x: 300, y: 300, hole: 12, diameter: 20 });
  addLine(state, { net: 'SIG', x1: 200, y1: 200, x2: 220, y2: 200, width: 6 });
  const res = await runTool(TOOLS.inspect, state, {});
  assert.strictEqual(res.ok, true, 'pcb_inspect 应成功: ' + res.message);
  assert.strictEqual(res.data.stats.components, 2, '器件数');
  assert.strictEqual(res.data.stats.pins, 4, '焊盘数');
  assert.strictEqual(res.data.stats.nets, 3, '网络数');
  assert.strictEqual(res.data.stats.ratlines, 2, '飞线数');
  assert.strictEqual(res.data.stats.ratlineLength, 200, '飞线长度');
  assert.strictEqual(res.data.stats.pours, 1, '覆铜数');
  assert.strictEqual(res.data.stats.vias, 1, '过孔数');
  assert.strictEqual(res.data.stats.lines, 1, '直线数');
  assert.ok(res.data.boardBox && res.data.boardBox.width === 1000, '板框');
  assert.ok(res.data.boardSpec && res.data.boardSpec.copperLayerCount === 2, 'boardSpec 应报告 2 层铜');
  assert.ok(res.data.boardSpec.stackup && res.data.boardSpec.stackup.totalThickness === 1.6, 'boardSpec 应读取叠层板厚');
  assert.strictEqual(res.data.boardSpec.stackup.layers.filter((l) => l.kind === 'copper').length, 2, '叠层应有 2 层铜');
  console.log('inspect OK  comps=' + res.data.stats.components + ' nets=' + res.data.stats.nets + ' rats=' + res.data.stats.ratlines);
}

async function testPlan() {
  const state = makeState();
  state.nets = ['GND', 'VCC_3V3', 'SIG', 'USB_DP', 'USB_DM', 'CLK', 'MOTOR_A', 'SENSOR_VCC'];
  state.rats = [
    { net: 'GND', length: 100 }, { net: 'VCC_3V3', length: 80 }, { net: 'SIG', length: 60 },
    { net: 'USB_DP', length: 50 }, { net: 'USB_DM', length: 50 }, { net: 'CLK', length: 40 },
    { net: 'MOTOR_A', length: 30 }, { net: 'SENSOR_VCC', length: 20 },
  ];
  state.diffPairs = [{ name: 'USB', positiveNet: 'USB_DP', negativeNet: 'USB_DM' }];
  addComponent(state, {
    designator: 'U1', x: 500, y: 400,
    pads: [{ number: '1', net: 'VCC_3V3', dx: -20, dy: 0 }, { number: '2', net: 'GND', dx: 20, dy: 0 }],
  });
  addComponent(state, { designator: 'Y1', x: 300, y: 300 });
  addComponent(state, { designator: 'L1', x: 350, y: 300 });
  addComponent(state, { designator: 'ANT1', x: 50, y: 400 });
  addRegion(state, { name: 'KEEPOUT_Y1_Top', layer: 1 });
  const res = await runTool(TOOLS.plan, state, { profile: { netPatterns: { highCurrent: ['^MOTOR'] }, board: { copperLayers: 2 } } });
  assert.strictEqual(res.ok, true, 'pcb_route_plan 应成功: ' + res.message);
  assert.strictEqual(res.data.requiresConfirmation, true, '必须返回待确认标记');
  const by = Object.fromEntries(res.data.netPlan.map((n) => [n.net, n]));
  assert.strictEqual(by.GND.class, 'ground');
  assert.strictEqual(by.VCC_3V3.class, 'power');
  assert.strictEqual(by.MOTOR_A.class, 'highCurrent');
  assert.strictEqual(by.CLK.class, 'highSpeed');
  assert.strictEqual(by.VCC_3V3.widthMil, 16, 'VCC 应建议 16mil');
  assert.strictEqual(by.MOTOR_A.widthMil, 24, 'v3 大电流应建议 24mil');
  assert.strictEqual(by.GND.willRoute, false, 'GND 留给铺铜');
  assert.strictEqual(by.GND.reason, 'ignored', 'GND 在 ignoreNets/pourNets 中');
  assert.strictEqual(by.VCC_3V3.willRoute, true, 'VCC 应参与自动布线');
  assert.ok(res.data.powerCandidates.some((n) => n.net === 'SENSOR_VCC'), '应把未分类但像电源的网络列为待确认');
  assert.ok(res.data.highSpeedNets.some((n) => n.net === 'CLK'), '应有高速网络');
  assert.strictEqual(res.data.diffPairs.profile.length, 1, '应解析 profile 差分对');
  assert.strictEqual(res.data.diffPairs.profile[0].resolved, true);
  assert.strictEqual(res.data.diffPairs.profile[0].definedInDrc, true, '应识别 PCB DRC 中已存在的差分对');
  assert.strictEqual(res.data.diffPairs.missingInDrc.length, 0);
  const ko = Object.fromEntries(res.data.keepoutComponents.map((c) => [c.designator, c]));
  assert.ok(ko.Y1 && ko.Y1.hasKeepoutRegion, 'Y1 应有禁布区标记');
  assert.ok(ko.L1 && !ko.L1.hasKeepoutRegion, 'L1 应在计划中被标记为缺少禁布区');
  assert.ok(ko.ANT1, 'ANT1 应被识别为禁布器件');
  assert.ok(res.data.questions.length >= 4, '应产生待确认问题');
  assert.strictEqual(res.data.board.copperLayers, 2);
  assert.strictEqual(res.data.board.profileCopperLayersMismatch, false);
  assert.ok(res.data.board.stackup && res.data.board.stackup.copperLayers.length === 2, '布线前计划应读取叠层铜层');
  assert.strictEqual(state.calls.componentModify.length, 0, '只读工具不应修改器件');
  assert.strictEqual(state.calls.save, 0, '只读工具不应保存 PCB');
  console.log('plan OK  nets=' + res.data.summary.totalNets + ' willRoute=' + res.data.summary.willRoute + ' power=' + res.data.summary.power + ' highSpeed=' + res.data.summary.highSpeed + ' keepout=' + res.data.summary.keepoutComponents);
}

async function testDiffPair() {
  const state = makeState();
  state.nets = ['USB_DP', 'USB_DM', 'SIG'];
  state.diffPairs = [];
  const first = await runTool(TOOLS.diffpair, state, { save: false });
  assert.strictEqual(first.ok, true, 'pcb_diffpair 应成功: ' + first.message);
  assert.strictEqual(first.data.created.length, 1, '应创建 1 个差分对');
  assert.strictEqual(state.diffPairs.length, 1, 'PCB DRC 状态应有 1 个差分对');
  assert.strictEqual(state.diffPairs[0].positiveNet, 'USB_DP');
  assert.strictEqual(state.diffPairs[0].negativeNet, 'USB_DM');
  const second = await runTool(TOOLS.diffpair, state, { save: false });
  assert.strictEqual(second.ok, true, '重复差分对检查应成功: ' + second.message);
  assert.strictEqual(second.data.created.length, 0, '已有差分对不应重复创建');
  assert.strictEqual(second.data.skippedExisting.length, 1, '应跳过已有差分对');
  assert.strictEqual(state.diffPairs.length, 1, '差分对数量不应增加');
  // 显式 pairs 应覆盖 profile 默认差分配置，不应同时创建 profile 里的 USB 对。
  const state2 = makeState();
  state2.nets = ['USB_DP', 'USB_DM', 'CUSTOM_DP', 'CUSTOM_DM'];
  state2.diffPairs = [];
  const custom = await runTool(TOOLS.diffpair, state2, { save: false, pairs: [{ name: 'CUSTOM', p: 'CUSTOM_DP', n: 'CUSTOM_DM' }] });
  assert.strictEqual(custom.ok, true, '显式差分对应成功: ' + custom.message);
  assert.strictEqual(custom.data.created.length, 1, '显式 pairs 应只创建 1 个');
  assert.strictEqual(state2.diffPairs.length, 1, '显式 pairs 不应同时创建 profile 差分对');
  assert.strictEqual(state2.diffPairs[0].name, 'CUSTOM');
  console.log('diffpair OK  created=' + first.data.created.length + ' skipped=' + second.data.skippedExisting.length);
}

async function testPlace() {
  const state = basePlaceState();
  const args = { dryRun: true, save: false, profile: { placement: { iterations: 30, restarts: 2 } } };
  const res = await runTool(TOOLS.place, state, args);
  assert.strictEqual(res.ok, true, 'pcb_place dryRun 应成功: ' + res.message);
  assert.strictEqual(res.data.overlap.pairs, 0, '布局后不应有器件重叠: ' + JSON.stringify(res.data.overlap));
  assert.ok(res.data.hpwl.after <= res.data.hpwl.before + 1e-6, '加权飞线不应增加: ' + JSON.stringify(res.data.hpwl));
  assert.strictEqual(state.calls.componentModify.length, 0, 'dryRun 不应修改器件');
  assert.ok(res.data.moved > 0, '应计算到需要移动的器件');
  const applied = await runTool(TOOLS.place, state, { save: false, profile: { placement: { iterations: 30, restarts: 2 } } });
  assert.strictEqual(applied.ok, true, 'pcb_place apply 应成功: ' + applied.message);
  assert.ok(state.calls.componentModify.length > 0, 'apply 应调用 modify');
  assert.ok(applied.data.applied > 0, 'apply 应记录 applied');
  assert.strictEqual(applied.data.overlap.pairs, 0, 'apply 后不重叠');
  console.log('place OK  hpwl ' + res.data.hpwl.before + ' -> ' + res.data.hpwl.after + ' overlap=' + res.data.overlap.pairs + ' applied=' + applied.data.applied);
}

async function testPlaceNoMovable() {
  const state = makeState();
  addComponent(state, {
    designator: 'R1', x: 100, y: 100,
    pads: [{ number: '1', net: 'SIG', dx: -20, dy: 0 }, { number: '2', net: 'GND', dx: 20, dy: 0 }],
  });
  const res = await runTool(TOOLS.place, state, { fixed: ['R1'], save: false });
  assert.strictEqual(res.ok, false, '无可移动器件时应失败');
  assert.strictEqual(res.code, 'NO_MOVABLE_COMPONENTS');
  console.log('place no-movable OK');
}

async function testPlaceAntenna() {
  const state = makeState();
  addComponent(state, {
    designator: 'R1', x: 100, y: 100,
    pads: [{ number: '1', net: 'SIG', dx: -20, dy: 0 }, { number: '2', net: 'GND', dx: 20, dy: 0 }],
  });
  addComponent(state, { designator: 'ANT1', x: 500, y: 400 });
  const res = await runTool(TOOLS.place, state, { dryRun: true, save: false, profile: { placement: { iterations: 30, restarts: 2 } } });
  assert.strictEqual(res.ok, true, 'pcb_place 天线应成功: ' + res.message);
  const ant = (res.data.antennas || []).find((a) => a.designator === 'ANT1');
  assert.ok(ant, '结果应列出天线');
  assert.ok(ant.edge === 'top' || ant.edge === 'bottom' || ant.edge === 'left' || ant.edge === 'right', '天线应被放到某条板边: ' + JSON.stringify(ant));
  assert.strictEqual(state.calls.componentModify.length, 0, 'dryRun 不应修改器件');
  console.log('place antenna OK  edge=' + ant.edge);
}

async function testPour() {
  const state = makeState();
  state.nets = ['GND'];
  addComponent(state, { designator: 'ANT1', x: 500, y: 400 });
  addOutlinePolyline(state);
  const res = await runTool(TOOLS.pour, state, {});
  assert.strictEqual(res.ok, true, 'pcb_pour 应成功: ' + res.message);
  assert.strictEqual(res.data.outline.source, 'polyline', '应使用板框折线');
  assert.strictEqual(res.data.pours.created.length, 2, 'top/bottom 各一块 GND');
  assert.strictEqual(res.data.keepouts.created.length, 2, 'ANT1 top/bottom 禁铺');
  assert.strictEqual(res.data.rebuilt.count, 2, '应重建 2 块铜');
  assert.strictEqual(res.data.saved, true, '应保存');
  assert.strictEqual(state.calls.rebuild, 1, 'rebuild 调用一次');
  const second = await runTool(TOOLS.pour, state, { refreshSkillKeepouts: false });
  assert.strictEqual(second.ok, true, '重复铺铜应成功: ' + second.message);
  assert.strictEqual(second.data.pours.created.length, 0, '重复铺铜不应新建');
  assert.strictEqual(second.data.pours.existing.length, 2, '应识别已有 2 块铜');
  assert.strictEqual(second.data.keepouts.created.length, 0, '重复禁铺不应新建');
  assert.strictEqual(second.data.keepouts.existing.length, 2, '应识别已有 2 个禁铺区');
  console.log('pour OK  created=' + res.data.pours.created.length + ' keepouts=' + res.data.keepouts.created.length + ' dedup=' + second.data.pours.existing.length);
}

async function testPourKeepoutExcludesPads() {
  const state = makeState();
  state.nets = ['SIG'];
  addComponent(state, {
    designator: 'L1', x: 500, y: 400, w: 60, h: 30,
    pads: [
      { number: '1', net: 'SIG', dx: -30, dy: 0, width: 10, height: 10 },
      { number: '2', net: 'SIG', dx: 30, dy: 0, width: 10, height: 10 },
    ],
  });
  addOutlinePolyline(state);
  const res = await runTool(TOOLS.pour, state, { action: 'keepout' });
  assert.strictEqual(res.ok, true, 'pcb_pour 禁布应成功: ' + res.message);
  const creates = state.calls.regionCreate.filter((r) => r.name.indexOf('KEEPOUT_L1_') === 0);
  assert.strictEqual(creates.length, 2, 'L1 顶层/底层各一个禁布区');
  const p = creates[0].polygon;
  assert.ok(Array.isArray(p), '应记录禁布区多边形');
  assert.strictEqual(p[0], 'R');
  assert.ok(Math.abs(p[1] - 475) < 0.01, '禁布区左边应缩到左焊盘内缘 475，实际 ' + p[1]);
  assert.ok(Math.abs(p[2] - 435) < 0.01, '禁布区上边应为 415+20=435，实际 ' + p[2]);
  assert.ok(Math.abs(p[3] - 50) < 0.01, '本体宽应为 525-475=50，实际 ' + p[3]);
  assert.ok(Math.abs(p[4] - 70) < 0.01, '本体高应为 435-365=70，实际 ' + p[4]);
  assert.ok(res.data.keepouts.created.every((k) => k.excludePads === true), '结果应标记已排除焊盘');
  console.log('pour keepout excludes pads OK  poly=' + JSON.stringify(p.slice(0, 5)));
}

async function testPourDryRun() {
  const state = makeState();
  state.nets = ['GND'];
  addOutlinePolyline(state);
  const res = await runTool(TOOLS.pour, state, { dryRun: true });
  assert.strictEqual(res.ok, true, 'pcb_pour dryRun 应成功: ' + res.message);
  assert.strictEqual(res.data.pours.created.length, 2, 'dryRun 应报告将创建 2 块');
  assert.strictEqual(state.calls.pourCreate.length, 0, 'dryRun 不应 create');
  assert.strictEqual(state.calls.rebuild, 0, 'dryRun 不应 rebuild');
  assert.strictEqual(state.calls.save, 0, 'dryRun 不应 save');
  console.log('pour dryRun OK');
}

async function testPourErrors() {
  const st1 = makeState();
  const r1 = await runTool(TOOLS.pour, st1, { profile: { pour: { enabled: false } } });
  assert.strictEqual(r1.ok, false, 'pour.enabled=false 应失败');
  assert.strictEqual(r1.code, 'POUR_DISABLED');
  const st2 = makeState();
  st2.outlineId = null;
  st2.boardBox = null;
  const r2 = await runTool(TOOLS.pour, st2, {});
  assert.strictEqual(r2.ok, false, '无板框/无器件应失败');
  assert.strictEqual(r2.code, 'NO_BOARD_OUTLINE');
  console.log('pour errors OK');
}

async function testReviewAdvanced() {
  // 禁布器件下走线
  const st1 = makeState();
  st1.nets = ['SIG'];
  addComponent(st1, { designator: 'Y1', x: 500, y: 400, w: 40, h: 20 });
  addLine(st1, { net: 'SIG', x1: 450, y1: 400, x2: 550, y2: 400, width: 6 });
  const r1 = await runTool(TOOLS.review, st1, { checks: ['keepout'] });
  assert.strictEqual(r1.ok, true, 'keepout 检查应成功');
  assert.ok(r1.data.summary.byCategory.keepout >= 1, '应检出晶振下方走线: ' + JSON.stringify(r1.data.summary.byCategory));
  assert.strictEqual(r1.data.passed, false, 'keepout 默认属于 failOn，应判不通过');

  // 天线离板边太远
  const st2 = makeState();
  st2.nets = ['SIG'];
  addComponent(st2, { designator: 'ANT1', x: 500, y: 400, w: 40, h: 20 });
  const r2 = await runTool(TOOLS.review, st2, { checks: ['antenna'], profile: { review: { antennaMaxEdgeDistanceMil: 100 } } });
  assert.strictEqual(r2.ok, true, 'antenna 检查应成功');
  assert.ok(r2.data.summary.byCategory.antenna >= 1, '应检天线离板边过远: ' + JSON.stringify(r2.data.summary.byCategory));

  // 高速网络过孔过多
  const st3 = makeState();
  st3.nets = ['CLK'];
  addComponent(st3, { designator: 'U1', x: 500, y: 400 });
  for (let i = 0; i < 5; i += 1) addVia(st3, { net: 'CLK', x: 100 + i * 50, y: 100 });
  const r3 = await runTool(TOOLS.review, st3, { checks: ['highSpeed'], profile: { review: { highSpeedMaxVias: 2 } } });
  assert.strictEqual(r3.ok, true, 'highSpeed 检查应成功');
  assert.ok(r3.data.summary.byCategory.highSpeed >= 1, '应检出高速网过孔过多: ' + JSON.stringify(r3.data.summary.byCategory));

  // 差分对长度不匹配
  const st4 = makeState();
  st4.nets = ['USB_DP', 'USB_DM'];
  addComponent(st4, { designator: 'U1', x: 500, y: 400 });
  addLine(st4, { net: 'USB_DP', x1: 0, y1: 0, x2: 100, y2: 0, width: 8 });
  addLine(st4, { net: 'USB_DM', x1: 0, y1: 50, x2: 50, y2: 50, width: 8 });
  const r4 = await runTool(TOOLS.review, st4, { checks: ['diffPair'], profile: { review: { diffPairMaxSkewMil: 20 } } });
  assert.strictEqual(r4.ok, true, 'diffPair 检查应成功');
  assert.ok(r4.data.summary.byCategory.diffPair >= 1, '应检出差分对长度差: ' + JSON.stringify(r4.data.summary.byCategory));
  console.log('review advanced OK  keepout=' + r1.data.summary.byCategory.keepout + ' antenna=' + r2.data.summary.byCategory.antenna + ' highSpeed=' + r3.data.summary.byCategory.highSpeed + ' diffPair=' + r4.data.summary.byCategory.diffPair);
}

async function testReview() {
  const state = makeState();
  state.nets = ['GND', 'VCC_3V3', 'SIG', 'SIG2'];
  addComponent(state, { designator: 'R1', x: 600, y: 600 });
  addComponent(state, { designator: 'R2', x: 610, y: 605 });
  addComponent(state, { designator: 'R3', x: 990, y: 790 });
  // 锐角：SIG 两条线在 (0,0) 汇合，转向 135°（内角 45°）
  addLine(state, { net: 'SIG', x1: 0, y1: 0, x2: 100, y2: 0, width: 6 });
  addLine(state, { net: 'SIG', x1: 0, y1: 0, x2: 50, y2: 50, width: 6 });
  // 直角：SIG2 两条线在 (200,0) 汇合
  addLine(state, { net: 'SIG2', x1: 200, y1: 0, x2: 300, y2: 0, width: 6 });
  addLine(state, { net: 'SIG2', x1: 200, y1: 0, x2: 200, y2: 100, width: 6 });
  // 线宽不足：VCC_3V3 电源网络目标 16mil，这里只有 8mil
  addLine(state, { net: 'VCC_3V3', x1: 400, y1: 0, x2: 500, y2: 0, width: 8 });
  // 短路：SIG2 竖线与 SIG 横线相交
  addLine(state, { net: 'SIG2', x1: 50, y1: -50, x2: 50, y2: 50, width: 6 });
  addVia(state, { net: 'SIG', x: 800, y: 800, hole: 4, diameter: 10, type: 0 });
  const checks = ['acuteAngle', 'rightAngle', 'traceWidth', 'viaSize', 'overlap', 'bounds', 'short'];
  const res = await runTool(TOOLS.review, state, { checks, profile: { routing: { forbidRightAngle: true } } });
  assert.strictEqual(res.ok, true, 'pcb_review 应成功: ' + res.message);
  assert.strictEqual(res.data.passed, false, '有错误项时不应通过');
  const by = res.data.summary.byCategory;
  for (const cat of checks) {
    assert.ok(by[cat] >= 1, '应检出 ' + cat + ': ' + JSON.stringify(by));
  }
  assert.ok(res.data.summary.errorCategories.includes('acuteAngle'), 'acuteAngle 应为 error');
  assert.ok(res.data.summary.errorCategories.includes('rightAngle'), 'forbidRightAngle 下 rightAngle 应为 error');
  assert.ok(res.data.summary.errorCategories.includes('viaSize'), 'viaSize 应低于工艺下限');
  assert.ok(res.data.summary.errorCategories.includes('short'), 'short 应为 error');
  assert.ok(res.data.findings.some((f) => f.category === 'acuteAngle'), 'findings 应包含 acuteAngle');
  console.log('review OK  categories=' + Object.keys(by).join(',') + ' passed=' + res.data.passed);
}

async function testInspectV3() {
  const state = makeState();
  state.copperLayerCount = 4;
  state.outerThicknessMm = 0.07; // 2oz
  state.enableUltraFast = true;
  addComponent(state, { designator: 'U1', x: 500, y: 400 });
  const res = await runTool(TOOLS.inspect, state, {});
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.data.boardSpec.copperOz.outerOz, 2, '应识别 2oz 铜厚');
  assert.strictEqual(res.data.boardSpec.fabLimits.tier, '2oz');
  assert.strictEqual(res.data.boardSpec.fabLimits.minTraceWidthMil, 6.3);
  assert.strictEqual(res.data.boardSpec.recommendedProfile, 'rules/design-profile-4layer.json');
  assert.strictEqual(res.data.capabilities.ultraFastRouting, true);
  console.log('inspect v3 OK  oz=' + res.data.boardSpec.copperOz.outerOz + ' profile=' + res.data.boardSpec.recommendedProfile);
}

async function testPlanV3() {
  const state = makeState();
  state.nets = ['GND', 'AGND', 'SW1', 'FB1', 'CAN_H', 'CAN_L', 'VCC_5V'];
  state.rats = state.nets.map((n) => ({ net: n, length: 50 }));
  addComponent(state, { designator: 'U1', x: 500, y: 400 });
  addComponent(state, { designator: 'R1', x: 200, y: 200, pads: [{ number: '1', net: 'GND', dx: 0, dy: 0 }] });
  const res = await runTool(TOOLS.plan, state, {});
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.data.summary.switching, 1, '应识别 SW1 为 switching');
  assert.strictEqual(res.data.summary.analogSensitive, 1, '应识别 FB1 为 analogSensitive');
  assert.ok(res.data.multiGroundAdvisory, '多地应给出星型单点提示');
  assert.ok(res.data.diffPairs.auto.some((p) => p.p === 'CAN_H' && p.n === 'CAN_L'), '应自动发现 CAN 差分对');
  const vcc = res.data.netPlan.find((n) => n.net === 'VCC_5V');
  assert.ok(vcc.estimatedCurrentA.outer10C > 0.5, '应计算 IPC-2152 载流估算');
  assert.strictEqual(res.data.board.routingEngine.mode, 'manual', '应声明仅手工布线');
  assert.strictEqual(res.data.board.routingEngine.autoRoutingAllowed, false, '自动布线必须明确禁止');
  assert.ok(res.data.routeContext && Array.isArray(res.data.routeContext.pads) && res.data.routeContext.pads.length >= 1, '应返回手工走线用焊盘坐标');
  console.log('plan v3 OK  sw=' + res.data.summary.switching + ' autoDiff=' + res.data.diffPairs.auto.length);
}

async function testRules() {
  const state = makeState();
  state.nets = ['GND', 'VCC_3V3', 'SW1', 'CLK', 'SIG1', 'D0', 'D1'];
  const r1 = await runTool(TOOLS.rules, state, { equalLengthGroups: [{ name: 'BUS', nets: ['D0', 'D1'] }], includeRuleConfig: true, save: false });
  assert.strictEqual(r1.ok, true);
  assert.ok(r1.data.netClasses.created.length >= 4, '应创建分类网络类');
  assert.strictEqual(r1.data.equalLengthGroups.created.length, 1, '应创建等长组');
  assert.ok(r1.data.ruleConfigSnapshot, '应返回规则配置快照');
  const r2 = await runTool(TOOLS.rules, state, { equalLengthGroups: [{ name: 'BUS', nets: ['D0', 'D1'] }], save: false });
  assert.strictEqual(r2.data.netClasses.created.length, 0, '重复同步应幂等跳过');
  console.log('rules OK  created=' + r1.data.netClasses.created.length + ' eq=' + r1.data.equalLengthGroups.created.length);
}

async function testDiffPairAuto() {
  const state = makeState();
  state.nets = ['CAN_H', 'CAN_L', 'RS485_A', 'RS485_B'];
  const res = await runTool(TOOLS.diffpair, state, { save: false });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.data.created.length, 2, '应自动发现并创建 CAN 与 RS485 差分对');
  assert.ok(res.data.created.every((c) => /120ohm/.test(c.impedanceHint)), '应附带 120ohm 阻抗提示');
  console.log('diffpair auto OK  created=' + res.data.created.length);
}

async function testPlaceV3() {
  const state = makeState();
  state.nets = ['GND', 'VCC_3V3', 'XTAL_IN', 'SIG_A', 'USB_DP'];
  addComponent(state, { designator: 'U1', x: 500, y: 400, w: 120, h: 120, lock: true, pads: [
    { number: '1', net: 'VCC_3V3', dx: -60, dy: 0 }, { number: '2', net: 'XTAL_IN', dx: 60, dy: 0 }, { number: '3', net: 'USB_DP', dx: 0, dy: -60 },
  ] });
  addComponent(state, { designator: 'J1', x: 500, y: 60, w: 60, h: 40, lock: true, pads: [{ number: '1', net: 'USB_DP', dx: 0, dy: 20 }] });
  // 真去耦电容 C1（VCC+GND）与 串联隔直电容 C2（SIG_A+USB_DP）
  addComponent(state, { designator: 'C1', x: 200, y: 400, w: 20, h: 10, pads: [{ number: '1', net: 'VCC_3V3', dx: -10, dy: 0 }, { number: '2', net: 'GND', dx: 10, dy: 0 }] });
  addComponent(state, { designator: 'C2', x: 200, y: 200, w: 20, h: 10, pads: [{ number: '1', net: 'SIG_A', dx: -10, dy: 0 }, { number: '2', net: 'USB_DP', dx: 10, dy: 0 }] });
  addComponent(state, { designator: 'Y1', x: 800, y: 400, w: 30, h: 20, pads: [{ number: '1', net: 'XTAL_IN', dx: -15, dy: 0 }, { number: '2', net: 'GND', dx: 15, dy: 0 }] });
  addComponent(state, { designator: 'C3', x: 850, y: 500, w: 20, h: 10, pads: [{ number: '1', net: 'XTAL_IN', dx: -10, dy: 0 }, { number: '2', net: 'GND', dx: 10, dy: 0 }] });
  addComponent(state, { designator: 'TVS1', x: 700, y: 200, w: 20, h: 10, pads: [{ number: '1', net: 'USB_DP', dx: -10, dy: 0 }, { number: '2', net: 'GND', dx: 10, dy: 0 }] });
  const res = await runTool(TOOLS.place, state, { save: false, profile: { placement: { iterations: 40, restarts: 2 } } });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.data.bindings.decoupling, 1, '只绑定真去耦 C1，不误绑串联 C2');
  assert.strictEqual(res.data.bindings.crystal, 1, '应绑定晶振 Y1 到 MCU');
  assert.strictEqual(res.data.bindings.crystalLoadCap, 1, '应绑定负载电容 C3 到晶振');
  assert.strictEqual(res.data.bindings.esd, 1, '应绑定 TVS1 到连接器 J1');
  console.log('place v3 OK  bindings=' + JSON.stringify(res.data.bindings) + ' rotated=' + res.data.rotated);
}

async function testPlaceLegalizeGuard() {
  const state = makeState();
  addComponent(state, { designator: 'U1', x: 500, y: 400, w: 1200, h: 900 });
  addComponent(state, { designator: 'U2', x: 500, y: 400, w: 1200, h: 900 });
  const res = await runTool(TOOLS.place, state, {
    save: false,
    profile: { placement: { iterations: 20, restarts: 1, legalizeMaxIterations: 30, legalizeSearchStepMil: 1000 } },
  });
  assert.strictEqual(res.ok, false, '不可合法化的布局必须拒绝写回');
  assert.strictEqual(res.code, 'PLACEMENT_NOT_LEGAL', '应返回 PLACEMENT_NOT_LEGAL');
  assert.strictEqual(state.calls.componentModify.length, 0, '被拒绝时不能修改任何器件');
  console.log('place legalize guard OK  code=' + res.code);
}

async function testManualRoute() {
  const state = baseRouteState();
  state.enableUltraFast = true; // 即使客户端有自动布线 API，也绝不能被调用
  const res = await runTool(TOOLS.route, state, {
    confirmed: true, confirmUnalignedDrc: true, save: false, // 8.5: mock 无 DRC 矩阵=UNALIGNED，显式确认后落线
    routes: [
      { net: 'SIG', layer: 1, widthMil: 6, points: [[600, 600], [700, 600], [800, 700], [900, 700]] },
      { net: 'SIG', layer: 2, widthMil: 6, points: [[900, 700], [900, 800]] },
    ],
    vias: [{ net: 'SIG', x: 900, y: 700, holeMil: 12, diameterMil: 20 }],
  });
  assert.strictEqual(res.ok, true, '手工走线应成功: ' + res.message);
  assert.strictEqual(state.calls.autoRouting.length, 0, '绝不能调用官方 autoRouting');
  assert.strictEqual(state.calls.startAutoRouting.length, 0, '绝不能启动 ULTRA_FAST 作业');
  assert.strictEqual(res.data.manualOnly, true);
  assert.strictEqual(res.data.autoRoutingUsed, false);
  assert.strictEqual(res.data.autoLayoutUsed, false);
  assert.strictEqual(res.data.applied.lines, 4, '2 条路径一共 4 段');
  assert.strictEqual(res.data.applied.vias, 1);
  assert.strictEqual(state.calls.lineCreate.length, 4, '每一段走线都经 pcb_PrimitiveLine.create 落线');
  assert.strictEqual(state.calls.viaCreate.length, 1, '过孔经 pcb_PrimitiveVia.create 落线');
  assert.strictEqual(res.data.geometry.routes.length, 2);
  assert.ok(res.data.geometry.routes[0].widthMil >= 6 - 1e-6, '线宽应按输入/规则采用');
  assert.strictEqual(res.data.affectedNets.includes('SIG'), true);
  assert.notStrictEqual(res.data.saved, true, 'save:false 不应写盘');
  console.log('manual route OK  lines=' + res.data.applied.lines + ' vias=' + res.data.applied.vias);
}

async function testManualRouteDryRun() {
  const state = baseRouteState();
  const res = await runTool(TOOLS.route, state, {
    dryRun: true,
    routes: [{ net: 'SIG', layer: 1, points: [[600, 600], [700, 600], [800, 700]] }],
  });
  assert.strictEqual(res.ok, true, 'dryRun 校验应成功: ' + res.message);
  assert.strictEqual(res.data.dryRun, true);
  assert.strictEqual(res.data.applied.lines, 0, 'dryRun 不应落线');
  assert.strictEqual(state.calls.lineCreate.length, 0, 'dryRun 不应调用 create');
  assert.strictEqual(state.calls.autoRouting.length + state.calls.startAutoRouting.length, 0, 'dryRun 也不能调用自动布线');
  console.log('manual route dryRun OK');
}

async function testManualRouteGuards() {
  const state = baseRouteState();
  const none = await runTool(TOOLS.route, state, {});
  assert.strictEqual(none.ok, false, '未给 routes 应拒绝执行');
  assert.strictEqual(none.code, 'MANUAL_ROUTING_REQUIRED');
  const unconfirmed = await runTool(TOOLS.route, state, {
    confirmed: false, routes: [{ net: 'SIG', layer: 1, points: [[600, 600], [700, 600]] }],
  });
  assert.strictEqual(unconfirmed.ok, false, '未确认写回应拒绝');
  assert.strictEqual(unconfirmed.code, 'NEED_CONFIRMATION');
  const diag = await runTool(TOOLS.route, state, {
    dryRun: true, routes: [{ net: 'SIG', layer: 1, points: [[0, 0], [100, 30]] }],
  });
  assert.strictEqual(diag.ok, false);
  assert.strictEqual(diag.code, 'INVALID_ROUTE', '非 45° 网格方向应拒绝');
  const right = await runTool(TOOLS.route, state, {
    dryRun: true, routes: [{ net: 'SIG', layer: 1, points: [[0, 0], [100, 0], [100, 100]] }],
  });
  assert.strictEqual(right.ok, false);
  assert.strictEqual(right.code, 'INVALID_ROUTE', '默认应拒绝 90° 直角');
  assert.strictEqual(state.calls.autoRouting.length + state.calls.startAutoRouting.length, 0, '所有拦截路径都不得触达自动布线');
  assert.strictEqual(state.calls.lineCreate.length, 0, '被拦截的路径不得部分落线');
  console.log('manual route guards OK  none=' + none.code + ' unconfirmed=' + unconfirmed.code + ' diag=' + diag.code + ' right=' + right.code);
}

async function testManualRouteFloors() {
  const state = baseRouteState();
  state.outerThicknessMm = 0.07; // 2oz
  state.ruleConfig = {
    config: {
      Physics: {
        Track: {
          copperThickness1oz: { unit: 'mm', form: { data: { '1': { minValue: 0.127 } } } },
          copperThickness2oz: { unit: 'mm', form: { data: { '1': { minValue: 0.203 } } } },
        },
        'Via Size': { viaSize: { unit: 'mm', form: { viaOuterdiameterMin: 0.499999, viaInnerdiameterMin: 0.299999 } } },
      },
      Spacing: { 'Other Spacing': { otherClearance: { unit: 'mm', form: { hole2Hole: 0.3 } } } },
    },
  };
  const res = await runTool(TOOLS.route, state, {
    dryRun: true,
    routes: [{ net: 'SIG', layer: 1, widthMil: 4, points: [[600, 600], [700, 600]] }],
    vias: [{ net: 'SIG', x: 700, y: 600, holeMil: 8, diameterMil: 12 }],
  });
  assert.strictEqual(res.ok, true, '2oz 下限的手工走线校验应成功: ' + res.message);
  assert.ok(res.data.rules.traceFloorMil >= 7.99, '2oz 工程 DRC 线宽下限应被读取: ' + res.data.rules.traceFloorMil);
  assert.ok(res.data.geometry.routes[0].widthMil >= 7.99, '用户给的 4mil 应被抬到 2oz 工程下限');
  assert.ok(res.data.geometry.vias[0].holeMil >= 11.8, '工程 DRC 最小孔径应限制手工过孔');
  assert.ok(res.data.geometry.vias[0].diameterMil >= 19.8, '工程 DRC/焊环应限制手工过孔外径');
  assert.ok(res.warnings.some((w) => /低于工艺\/工程下限/.test(w)), '被抬高时应给出 warning');
  assert.strictEqual(state.calls.lineCreate.length, 0, 'dryRun 不应落线');
  console.log('manual route floors OK  width=' + res.data.geometry.routes[0].widthMil + ' via=' + JSON.stringify(res.data.geometry.vias[0]));
}

async function testPourV3() {
  const prof4 = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'rules', 'design-profile-4layer.json'), 'utf8'));
  const state = makeState();
  state.copperLayerCount = 4;
  state.layers.push({ id: 15, name: 'Inner1', type: 'PLANE', layerStatus: 1 }, { id: 16, name: 'Inner2', type: 'PLANE', layerStatus: 1 });
  state.nets = ['GND', '+5V'];
  addComponent(state, { designator: 'Y1', x: 300, y: 300, w: 40, h: 20, layer: 1 });
  addComponent(state, { designator: 'ANT1', x: 50, y: 400, w: 40, h: 20, layer: 1 });
  addRegion(state, { id: 'old-ko', name: 'KEEPOUT_Y1_top', layer: 1 });
  addRegion(state, { id: 'user-ko', name: 'USER_CUSTOM_ZONE', layer: 1 });
  addOutlinePolyline(state);
  const res = await runTool(TOOLS.pour, state, { profile: prof4 });
  assert.strictEqual(res.ok, true);
  assert.ok(res.data.keepouts.removed.some((x) => x.id === 'old-ko'), '应清理旧 Skill 禁布区');
  assert.ok(state.regions.some((r) => r.id === 'user-ko'), '绝不能删除用户自定义禁布区');
  const y1Kos = res.data.keepouts.created.filter((k) => k.designator === 'Y1');
  assert.strictEqual(y1Kos.length, 1, '4 层晶振应仅禁顶层走线、保留 Inner1 完整地平面');
  assert.deepStrictEqual(y1Kos[0].ruleTypes, [5]);
  const antKos = res.data.keepouts.created.filter((k) => k.designator === 'ANT1');
  assert.strictEqual(antKos.length, 4, '4 层天线应全 4 层净空');
  assert.ok(res.data.pours.created.some((p) => p.layer === 'inner2' && p.net === '+5V'), 'inner2 应智能匹配到存在的 +5V');
  const rb = await runTool(TOOLS.pour, state, { action: 'rebuild', profile: prof4 });
  assert.strictEqual(rb.ok, true);
  assert.strictEqual(state.calls.rebuild, 2, 'action=rebuild 应再次重建覆铜');
  console.log('pour v3 OK  y1Layers=' + y1Kos.length + ' antLayers=' + antKos.length + ' inner2=+5V');
}

async function testStitch() {
  const state = makeState();
  state.nets = ['GND', 'CLK'];
  addComponent(state, { designator: 'ANT1', x: 60, y: 400, w: 40, h: 40 });
  addVia(state, { net: 'CLK', x: 500, y: 400, hole: 12, diameter: 20, type: 0 });
  const res = await runTool(TOOLS.stitch, state, { modes: ['returnVia', 'perimeter', 'grid'], maxVias: 50, save: false });
  assert.strictEqual(res.ok, true, 'pcb_stitch 应成功: ' + res.message);
  assert.strictEqual(res.data.counts.byMode.returnVia, 1, '应为高速过孔补打 1 个伴随回流地孔');
  assert.ok(res.data.counts.byMode.perimeter > 0, '应打入板边屏蔽地孔');
  assert.ok(state.calls.viaCreate.every((v) => v.viaType === 0 && v.net === 'GND'), 'v5.1 默认缝合孔应为 THROUGH=0 且属 GND');
  assert.ok(state.calls.viaCreate.every((v) => Math.hypot(v.x - 60, v.y - 400) > 80), '应避开天线净空区');
  console.log('stitch OK  total=' + res.data.counts.created + ' byMode=' + JSON.stringify(res.data.counts.byMode));
}

async function testReviewV3Fixes() {
  const state = makeState();
  state.nets = ['GND', 'SIG', 'RF_FEED'];
  // 内部器件 R1 不应被误报越界！
  addComponent(state, { designator: 'R1', x: 500, y: 400, w: 40, h: 20 });
  // 天线 ANT1 贴边 + RF 匹配电容 C1 紧挨天线（应豁免净空告警）
  addComponent(state, { designator: 'ANT1', x: 30, y: 400, w: 40, h: 20, pads: [{ number: '1', net: 'RF_FEED', dx: 20, dy: 0 }] });
  addComponent(state, { designator: 'C1', x: 80, y: 400, w: 20, h: 10, pads: [{ number: '1', net: 'RF_FEED', dx: -10, dy: 0 }, { number: '2', net: 'GND', dx: 10, dy: 0 }] });
  // T 型锐角酸蚀陷阱（3 条线汇于 (300,300)，其中两条成 45° 锐角）
  addLine(state, { net: 'SIG', x1: 200, y1: 300, x2: 300, y2: 300, width: 6 });
  addLine(state, { net: 'SIG', x1: 300, y1: 300, x2: 400, y2: 300, width: 6 });
  addLine(state, { net: 'SIG', x1: 300, y1: 300, x2: 250, y2: 350, width: 6 });
  const res = await runTool(TOOLS.review, state, { checks: ['bounds', 'antenna', 'acuteAngle'] });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.data.summary.byCategory.bounds || 0, 0, '修复后板内器件不应误报 bounds 越界');
  assert.strictEqual(res.data.summary.byCategory.antenna || 0, 0, 'RF 匹配电容 C1 应豁免天线净空误报');
  assert.ok((res.data.summary.byCategory.acuteAngle || 0) >= 1, '应检出 T 型三叉锐角酸蚀陷阱');
  console.log('review v3 fixes OK  bounds=0 antenna=0 tJunctionAcute=' + res.data.summary.byCategory.acuteAngle);
}

async function testReviewV3NewChecks() {
  const state = makeState();
  state.nets = ['GND', 'CLK', 'SIG1', 'SIG2', 'USB_DP', 'USB_DM'];
  addComponent(state, { designator: 'U1', x: 500, y: 400 });
  addPour(state, { net: 'GND', layer: 1 });
  addPour(state, { net: 'GND', layer: 2 });
  // 过孔焊环过小 (16-12)/2 = 2mil < 4mil + 高速缺伴随地孔 + 距板边 < 12mil
  addVia(state, { net: 'CLK', x: 10, y: 400, hole: 12, diameter: 16, type: 0 });
  // 同层异网线距过小：SIG1 在 y=200，SIG2 在 y=208，线宽均 6mil -> 边缘距 8 - 6 = 2mil < 4mil
  addLine(state, { net: 'SIG1', x1: 200, y1: 200, x2: 300, y2: 200, width: 6 });
  addLine(state, { net: 'SIG2', x1: 200, y1: 208, x2: 300, y2: 208, width: 6 });
  // 差分对过孔数不对称
  state.diffPairs = [{ name: 'USB', positiveNet: 'USB_DP', negativeNet: 'USB_DM' }];
  addLine(state, { net: 'USB_DP', x1: 200, y1: 500, x2: 300, y2: 500, width: 6 });
  addLine(state, { net: 'USB_DM', x1: 200, y1: 520, x2: 300, y2: 520, width: 6 });
  addVia(state, { net: 'USB_DP', x: 250, y: 500, hole: 12, diameter: 20, type: 0 });
  const res = await runTool(TOOLS.review, state, { checks: ['annularRing', 'traceClearance', 'returnVia', 'copperEdge', 'stitching', 'diffPair'] });
  assert.strictEqual(res.ok, true);
  const by = res.data.summary.byCategory;
  for (const k of ['annularRing', 'traceClearance', 'returnVia', 'copperEdge', 'stitching', 'diffPair']) {
    assert.ok(by[k] >= 1, '应检出新增项 ' + k + ': ' + JSON.stringify(by));
  }
  assert.strictEqual(res.data.passed, false, 'annularRing 属于 failOn，应判不通过');
  console.log('review v3 new checks OK  ' + Object.keys(by).join(','));
}

async function testExportPnp() {
  const state = makeState();
  const res = await runTool(TOOLS.pnp, state, { outputDir: 'C:/work/mfg', fileName: 'CPL', fileType: 'csv', unit: 'mm' });
  assert.strictEqual(res.ok, true, 'export_pnp 应成功: ' + res.message);
  assert.strictEqual(res.data.savedPath, 'C:/work/mfg/CPL.csv');
  assert.strictEqual(res.data.exists, true);
  console.log('export_pnp OK  path=' + res.data.savedPath);
}

async function testPlaceBusUntangleAndBankAlign() {
  const state = makeState();
  state.nets = ['GND', 'BUS0', 'BUS1', 'BUS2', 'BUS3', 'LED_A', 'LED_B', 'LED_C'];
  // 中心锁定 MCU U1：右侧从下到上依次为 BUS0..BUS3
  addComponent(state, {
    designator: 'U1', x: 450, y: 400, w: 120, h: 160, lock: true,
    pads: [
      { number: '1', net: 'BUS0', dx: 60, dy: -45 },
      { number: '2', net: 'BUS1', dx: 60, dy: -15 },
      { number: '3', net: 'BUS2', dx: 60, dy: 15 },
      { number: '4', net: 'BUS3', dx: 60, dy: 45 },
    ],
  });
  // 右边缘未锁定排针 J1：初始引脚顺序颠倒（从上到下为 BUS0..BUS3），造成 6 处飞线麻花交叉
  addComponent(state, {
    designator: 'J1', x: 960, y: 400, w: 40, h: 140, rotation: 0,
    pads: [
      { number: '1', net: 'BUS0', dx: -10, dy: 45 },
      { number: '2', net: 'BUS1', dx: -10, dy: 15 },
      { number: '3', net: 'BUS2', dx: -10, dy: -15 },
      { number: '4', net: 'BUS3', dx: -10, dy: -45 },
    ],
  });
  // 3 颗相邻 2 脚电阻初始高低参差不齐（模拟散乱阻容云）
  addComponent(state, { designator: 'R1', x: 240, y: 212, w: 20, h: 40, lock: false, pads: [{ number: '1', net: 'LED_A', dx: 0, dy: -15 }, { number: '2', net: 'GND', dx: 0, dy: 15 }] });
  addComponent(state, { designator: 'R2', x: 290, y: 226, w: 20, h: 40, lock: false, pads: [{ number: '1', net: 'LED_B', dx: 0, dy: -15 }, { number: '2', net: 'GND', dx: 0, dy: 15 }] });
  addComponent(state, { designator: 'R3', x: 340, y: 205, w: 20, h: 40, lock: false, pads: [{ number: '1', net: 'LED_C', dx: 0, dy: -15 }, { number: '2', net: 'GND', dx: 0, dy: 15 }] });
  const res = await runTool(TOOLS.place, state, {
    save: false,
    profile: { placement: { iterations: 25, restarts: 1, compactPullWeight: 0 } },
  });
  assert.strictEqual(res.ok, true, 'pcb_place 总线解缠应成功: ' + res.message);
  assert.strictEqual(res.data.crossings.before, 6, '初始应检测到 6 处总线飞线交叉');
  assert.strictEqual(res.data.crossings.after, 0, '翻转排针后飞线交叉应降为 0');
  assert.ok(res.data.connectorRotated >= 1, '排针 J1 应被顺位翻转');
  assert.ok(res.data.banksAligned >= 1, '参差阻容应被成排对齐');
  assert.strictEqual(res.data.overlap.pairs, 0);
  console.log('place bus-untangle & bank-align OK  crossings ' + res.data.crossings.before + ' -> ' + res.data.crossings.after + ' banks=' + res.data.banksAligned);
}

async function testPlaceSilkscreenAutoTidy() {
  const state = makeState();
  state.nets = ['SIG', 'GND'];
  const r1 = addComponent(state, {
    designator: 'R1', x: 400, y: 400, w: 40, h: 20,
    pads: [
      { number: '1', net: 'SIG', dx: -18, dy: 0, width: 14, height: 14 },
      { number: '2', net: 'GND', dx: 18, dy: 0, width: 14, height: 14 },
    ],
  });
  addComponent(state, {
    designator: 'U1', x: 480, y: 400, w: 60, h: 60, lock: true,
    pads: [{ number: '1', net: 'SIG', dx: -30, dy: 0, width: 12, height: 12 }],
  });
  // R1 的位号丝印初始压在左焊盘 (-18,0) 上且为 180° 倒置字；同时存在冗长可见 Value
  const desAttr = addAttribute(state, { parentId: r1.id, layer: 3, key: 'Designator', value: 'R1', x: 382, y: 400, rotation: 180, valueVisible: true });
  const valAttr = addAttribute(state, { parentId: r1.id, layer: 3, key: 'Value', value: '10k_0402_1%', x: 400, y: 400, rotation: 0, valueVisible: true });
  const res = await runTool(TOOLS.place, state, { save: false, profile: { placement: { iterations: 20, restarts: 1 } } });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.data.silkscreen.hiddenValues, 1, '应隐藏冗长 Value 丝印');
  assert.strictEqual(res.data.silkscreen.padOverlapsResolved, 1, '应消除压焊盘位号');
  assert.strictEqual(res.data.silkscreen.orientationNormalized, 1, '应纠正 180° 倒置位号');
  assert.ok(desAttr.rotation === 0 || desAttr.rotation === 90, '位号旋转角应规范为 0° 或 90°');
  assert.strictEqual(valAttr.valueVisible, false, 'Value 应已被设为不可见');
  console.log('place silkscreen auto-tidy OK  silk=' + JSON.stringify(res.data.silkscreen));
}

async function testReviewLayoutAesthetics() {
  const state = makeState();
  state.boardBox = { minX: 0, minY: 0, maxX: 2000, maxY: 2000 }; // 超大空旷板框 -> 触发 spaceUtilization
  state.nets = ['GND', 'SIG1', 'SIG2'];
  // 4 颗错位散乱阻容 -> 触发 placementAlignment；其中 C1 的 GND 焊盘四面被异网线围死 -> 触发 gndPadAccess
  const c1 = addComponent(state, {
    designator: 'C1', x: 400, y: 400, w: 40, h: 20,
    pads: [
      { number: '1', net: 'SIG1', dx: -15, dy: 0, width: 12, height: 12 },
      { number: '2', net: 'GND', dx: 15, dy: 0, width: 12, height: 12 },
    ],
  });
  addComponent(state, { designator: 'R1', x: 520, y: 455, w: 40, h: 20, pads: [{ number: '1', net: 'SIG1', dx: -15, dy: 0 }, { number: '2', net: 'SIG2', dx: 15, dy: 0 }] });
  addComponent(state, { designator: 'R2', x: 640, y: 515, w: 40, h: 20, pads: [{ number: '1', net: 'SIG1', dx: -15, dy: 0 }, { number: '2', net: 'SIG2', dx: 15, dy: 0 }] });
  addComponent(state, { designator: 'R3', x: 760, y: 580, w: 40, h: 20, pads: [{ number: '1', net: 'SIG1', dx: -15, dy: 0 }, { number: '2', net: 'SIG2', dx: 15, dy: 0 }] });
  // 用 SIG2 走线把 C1.2 (415, 400) 四周封死，模拟布线切断 GND 灌铜通道导致孤岛
  addLine(state, { net: 'SIG2', layer: 1, x1: 395, y1: 382, x2: 435, y2: 382, width: 6 });
  addLine(state, { net: 'SIG2', layer: 1, x1: 435, y1: 382, x2: 435, y2: 418, width: 6 });
  addLine(state, { net: 'SIG2', layer: 1, x1: 435, y1: 418, x2: 395, y2: 418, width: 6 });
  // C1 的位号压在焊盘 (385, 400) 上且 270° 倒置 -> 触发 silkscreen
  addAttribute(state, { parentId: c1.id, layer: 3, key: 'Designator', value: 'C1', x: 385, y: 400, rotation: 270, valueVisible: true });

  const res = await runTool(TOOLS.review, state, {
    checks: ['spaceUtilization', 'placementAlignment', 'gndPadAccess', 'silkscreen'],
  });
  assert.strictEqual(res.ok, true);
  const by = res.data.summary.byCategory;
  for (const k of ['spaceUtilization', 'placementAlignment', 'gndPadAccess', 'silkscreen']) {
    assert.ok(by[k] >= 1, '应检出 v3.2 布局美学/防孤岛项 ' + k + ': ' + JSON.stringify(by));
  }
  console.log('review v3.2 layout aesthetics OK  ' + JSON.stringify(by));
}

async function testPlanRiverAndPadExits() {
  const state = makeState();
  state.nets = ['GND', 'VCC_3V3', 'XTAL_IN', 'PA0', 'PA1', 'PA2', 'PA3', 'SPI_SCK', 'SPI_MOSI'];
  state.rats = [
    { net: 'VCC_3V3', length: 60 }, { net: 'XTAL_IN', length: 40 },
    { net: 'PA0', length: 120 }, { net: 'PA1', length: 120 }, { net: 'PA2', length: 120 }, { net: 'PA3', length: 120 },
    { net: 'SPI_SCK', length: 140 }, { net: 'SPI_MOSI', length: 140 },
  ];
  addComponent(state, {
    designator: 'U1', x: 400, y: 400, w: 120, h: 120,
    pads: [
      { number: '1', net: 'VCC_3V3', dx: -60, dy: 0, width: 24, height: 10 },
      { number: '2', net: 'PA0', dx: 60, dy: -30, width: 24, height: 10 },
      { number: '3', net: 'PA1', dx: 60, dy: -10, width: 24, height: 10 },
      { number: '4', net: 'PA2', dx: 60, dy: 10, width: 24, height: 10 },
      { number: '5', net: 'PA3', dx: 60, dy: 30, width: 24, height: 10 },
      { number: '6', net: 'GND', dx: 0, dy: 60, width: 10, height: 24 },
    ],
  });
  addComponent(state, {
    designator: 'C1', x: 280, y: 400, w: 30, h: 16,
    pads: [
      { number: '1', net: 'VCC_3V3', dx: 12, dy: 0, width: 10, height: 14 },
      { number: '2', net: 'GND', dx: -12, dy: 0, width: 10, height: 14 },
    ],
  });
  addComponent(state, { designator: 'Y1', x: 300, y: 260, w: 40, h: 20, pads: [{ number: '1', net: 'XTAL_IN', dx: 15, dy: 0, width: 16, height: 10 }] });
  const res = await runTool(TOOLS.plan, state, {});
  assert.strictEqual(res.ok, true);
  const rc = res.data.routeContext;
  assert.ok(Array.isArray(rc.padExits) && rc.padExits.length >= 5, '应生成矩形 SMD 焊盘正交扇出锚点');
  const u1p2 = rc.padExits.find((e) => e.designator === 'U1' && e.padNumber === '2');
  assert.ok(u1p2 && u1p2.axis === 'H' && u1p2.exitX > 460 && u1p2.exitY === 370, 'U1 右侧水平长焊盘应沿 +X 正交直出');
  assert.ok(Array.isArray(rc.busGroups) && rc.busGroups.some((g) => g.group === 'PA' && g.orderedNets.length === 4), '应识别 PA0..PA3 成组河道总线');
  assert.ok(Array.isArray(rc.decouplingOrder) && rc.decouplingOrder.some((d) => /C1\.1 -> U1\.1/.test(d.rule)), '应提示电源先经去耦电容焊盘再入芯片');
  assert.ok(rc.viaBudget && rc.viaBudget.crystalMaxVias === 0 && rc.viaBudget.crystalNets.includes('XTAL_IN'), '晶振网络必须标注 0 过孔预算');
  assert.ok(rc.groundStrategy && rc.groundStrategy.isTwoLayer === true && rc.groundStrategy.smdGndPadCount >= 2, '应输出 2 层底层护地策略与单面 GND 焊盘清单');
  console.log('plan v3.2 river/padExits OK  exits=' + rc.padExits.length + ' buses=' + rc.busGroups.length + ' decouple=' + rc.decouplingOrder.length);
}

async function testRouteQualityAndStrictGate() {
  const state = makeState();
  state.nets = ['GND', 'XTAL_IN', 'SPI_SCK', 'SIG_SLOT', 'SIG_NB'];
  addComponent(state, {
    designator: 'U1', x: 400, y: 400, w: 100, h: 100,
    pads: [{ number: '1', net: 'SPI_SCK', dx: 50, dy: 0, width: 24, height: 10 }],
  });
  // 已有底层跳线 SIG_SLOT (x=520, y=350..450)
  addLine(state, { net: 'SIG_SLOT', layer: 2, x1: 520, y1: 350, x2: 520, y2: 450, width: 6 });

  const badArgs = {
    dryRun: true,
    routes: [
      // 1) 从 U1.1 (450,400, 水平焊盘) 直接 45° 斜撕出线 -> 触发 padExit；且随后在 (520,420) 跨越底层 SIG_SLOT -> 触发 slotCrossing
      { net: 'SPI_SCK', layer: 1, widthMil: 8, points: [[450, 400], [470, 420], [530, 420], [630, 420]] },
      // 2) 与 SPI_SCK 在 y=434 (间距仅 14mil < 3*8=24mil) 平行伴行 100mil -> 触发 crosstalk3W；且含共线冗余点 [580,434]
      { net: 'SIG_NB', layer: 1, widthMil: 6, points: [[530, 434], [580, 434], [630, 434]] },
      // 3) 2 层板底层走 320mil 长线 (>220mil) -> 触发 bottomJumper
      { net: 'SIG_NB', layer: 2, widthMil: 6, points: [[100, 100], [420, 100]] },
    ],
    // 4) 给晶振 XTAL_IN 打过孔 -> 触发 viaBudget (晶振强制 0 孔)
    vias: [{ net: 'XTAL_IN', x: 300, y: 300 }],
  };
  const dry = await runTool(TOOLS.route, state, badArgs);
  assert.strictEqual(dry.ok, true, '默认 dryRun 应返回详细 quality 报告而不抛错');
  assert.strictEqual(dry.data.geometry.routes[1].points.length, 2, '共线冗余中间点 [580,434] 应被自动合并化简');
  const qBy = dry.data.quality.byCategory;
  for (const k of ['padExit', 'slotCrossing', 'crosstalk3W', 'bottomJumper', 'viaBudget']) {
    assert.ok(qBy[k] >= 1, 'pcb_route 预检应捕获 ' + k + ': ' + JSON.stringify(qBy));
  }
  const strict = await runTool(TOOLS.route, state, Object.assign({}, badArgs, { strictQuality: true }));
  assert.strictEqual(strict.ok, false, 'strictQuality=true 应拦截带回流/美学缺陷的走线');
  assert.strictEqual(strict.code, 'ROUTE_QUALITY_REJECTED');
  console.log('route v3.2 quality & strict gate OK  issues=' + JSON.stringify(qBy));
}

async function testStitchGndPadEscapeVia() {
  const state = makeState();
  state.nets = ['GND', 'VCC_3V3'];
  addComponent(state, {
    designator: 'C1', x: 400, y: 400, w: 40, h: 20,
    pads: [
      { number: '1', net: 'VCC_3V3', dx: -15, dy: 0, width: 12, height: 12 },
      { number: '2', net: 'GND', dx: 15, dy: 0, width: 12, height: 12 },
    ],
  });
  const res = await runTool(TOOLS.stitch, state, { modes: ['gndPadVia'], save: false });
  assert.strictEqual(res.ok, true, 'gndPadVia 缝合应成功: ' + res.message);
  assert.strictEqual(res.data.counts.byMode.gndPadVia, 1, '应为 C1.2 单面 GND 焊盘自动打 1 个就近下地逃逸孔');
  assert.strictEqual(res.data.counts.gndStubsCreated, 1, '应自动绘制从 GND 焊盘中心直达逃逸孔的短粗连接引线');
  assert.strictEqual(state.calls.lineCreate.length, 1, '应调用 pcb_PrimitiveLine.create 硬连接 GND 焊盘与下地孔防孤岛');
  console.log('stitch gndPadVia anti-island OK  vias=' + res.data.counts.byMode.gndPadVia + ' stubs=' + res.data.counts.gndStubsCreated);
}

async function testReviewRoutingAestheticsAndSI() {
  const state = makeState();
  state.nets = ['GND', 'XTAL_IN', 'SPI_SCK', 'SIG_STAIR', 'SIG_BOT', 'SIG_PAR'];
  addComponent(state, {
    designator: 'U1', x: 300, y: 400, w: 80, h: 80,
    pads: [{ number: '1', net: 'SPI_SCK', dx: 40, dy: 0, width: 24, height: 10 }],
  });
  addComponent(state, { designator: 'Y1', x: 200, y: 300, w: 30, h: 20, pads: [{ number: '1', net: 'XTAL_IN', dx: 10, dy: 0, width: 12, height: 10 }] });
  // 1) viaBudget: 晶振网络打过孔
  addVia(state, { net: 'XTAL_IN', x: 230, y: 300, hole: 12, diameter: 20 });
  // 2) padExit + crosstalk3W + groundSlot(slotCrossing): SPI_SCK 斜角出焊盘，在顶层走 120mil，与 SIG_PAR 仅距 14mil (<24mil)，并跨越底层 300mil 长线 SIG_BOT
  addLine(state, { net: 'SPI_SCK', layer: 1, x1: 340, y1: 400, x2: 360, y2: 420, width: 8 });
  addLine(state, { net: 'SPI_SCK', layer: 1, x1: 360, y1: 420, x2: 500, y2: 420, width: 8 });
  addLine(state, { net: 'SIG_PAR', layer: 1, x1: 360, y1: 434, x2: 500, y2: 434, width: 6 });
  addLine(state, { net: 'SIG_BOT', layer: 2, x1: 430, y1: 250, x2: 430, y2: 560, width: 6 });
  // 3) routeNeatness: SIG_STAIR 大绕行 U 型兜圈 (起点 100,200 -> 终点 160,200 直线 60mil，却绕行 360mil)
  addLine(state, { net: 'SIG_STAIR', layer: 1, x1: 100, y1: 200, x2: 100, y2: 50, width: 6 });
  addLine(state, { net: 'SIG_STAIR', layer: 1, x1: 100, y1: 50, x2: 160, y2: 50, width: 6 });
  addLine(state, { net: 'SIG_STAIR', layer: 1, x1: 160, y1: 50, x2: 160, y2: 200, width: 6 });

  const res = await runTool(TOOLS.review, state, {
    checks: ['viaBudget', 'groundSlot', 'padExit', 'routeNeatness', 'crosstalk3W'],
  });
  assert.strictEqual(res.ok, true);
  const by = res.data.summary.byCategory;
  for (const k of ['viaBudget', 'groundSlot', 'padExit', 'routeNeatness', 'crosstalk3W']) {
    assert.ok(by[k] >= 1, 'pcb_review 应检出新增布线美学/高速回流项 ' + k + ': ' + JSON.stringify(by));
  }
  console.log('review v3.2 routing & SI OK  ' + JSON.stringify(by));
}

async function testReviewV33DecouplingAndCrystal() {
  // 缺去耦电容 + 晶振网络总走线长 > 400mil
  const state = makeState();
  state.nets = ['GND', 'VCC_3V3', 'XTAL_IN'];
  addComponent(state, {
    designator: 'U1', x: 500, y: 400, w: 80, h: 80,
    pads: [
      { number: '1', net: 'VCC_3V3', dx: -40, dy: 0 },
      { number: '2', net: 'GND', dx: 0, dy: 40 },
      { number: '3', net: 'XTAL_IN', dx: 40, dy: 0 },
    ],
  });
  addComponent(state, { designator: 'Y1', x: 400, y: 400, w: 30, h: 20, pads: [{ number: '1', net: 'XTAL_IN', dx: 15, dy: 0 }] });
  addLine(state, { net: 'XTAL_IN', x1: 415, y1: 400, x2: 900, y2: 400, width: 6 });
  const res = await runTool(TOOLS.review, state, { checks: ['decoupling', 'crystal'] });
  assert.strictEqual(res.ok, true, 'v3.3 去耦/晶振检查应成功: ' + res.message);
  const by = res.data.summary.byCategory;
  assert.ok(by.decoupling >= 1, 'IC 电源脚无去耦电容应告警: ' + JSON.stringify(by));
  assert.ok(res.data.findings.some((f) => f.category === 'decoupling' && f.subType === 'missingNearPowerPin'), '应给出 missingNearPowerPin 子类型');
  assert.ok(by.crystal >= 1, '晶振网络走线过长应告警: ' + JSON.stringify(by));
  assert.ok(res.data.findings.some((f) => f.category === 'crystal' && f.subType === 'traceLength'), '应给出 crystal traceLength 子类型');

  // 补齐去耦电容、缩短晶振走线后应不再报对应问题
  const fixed = makeState();
  fixed.nets = ['GND', 'VCC_3V3', 'XTAL_IN'];
  addComponent(fixed, {
    designator: 'U1', x: 500, y: 400, w: 80, h: 80,
    pads: [
      { number: '1', net: 'VCC_3V3', dx: -40, dy: 0 },
      { number: '2', net: 'GND', dx: 0, dy: 40 },
      { number: '3', net: 'XTAL_IN', dx: 40, dy: 0 },
    ],
  });
  addComponent(fixed, { designator: 'Y1', x: 430, y: 400, w: 30, h: 20, pads: [{ number: '1', net: 'XTAL_IN', dx: 15, dy: 0 }] });
  addComponent(fixed, {
    designator: 'C1', x: 450, y: 450, w: 20, h: 10,
    pads: [
      { number: '1', net: 'VCC_3V3', dx: -10, dy: 0 },
      { number: '2', net: 'GND', dx: 10, dy: 0 },
    ],
  });
  addLine(fixed, { net: 'XTAL_IN', x1: 445, y1: 400, x2: 540, y2: 400, width: 6 });
  const okRes = await runTool(TOOLS.review, fixed, { checks: ['decoupling', 'crystal'] });
  assert.strictEqual(okRes.ok, true);
  assert.ok(!okRes.data.findings.some((f) => f.subType === 'missingNearPowerPin'), '补了去耦电容后不应再报 missingNearPowerPin');
  assert.ok(!okRes.data.findings.some((f) => f.subType === 'traceLength'), '晶振走线缩短后不应再报 traceLength');
  console.log('review v3.3 decoupling + crystal trace OK  ' + JSON.stringify(by));
}

async function testReviewV33AnalogGround() {
  const state = makeState();
  state.nets = ['AGND', 'DGND'];
  addComponent(state, { designator: 'R1', x: 200, y: 200, pads: [{ number: '1', net: 'AGND', dx: 0, dy: 0 }] });
  addComponent(state, { designator: 'R2', x: 400, y: 200, pads: [{ number: '1', net: 'DGND', dx: 0, dy: 0 }] });
  const r1 = await runTool(TOOLS.review, state, { checks: ['analogGround'] });
  assert.strictEqual(r1.ok, true);
  assert.ok(r1.data.summary.byCategory.analogGround >= 1, '独立 AGND/DGND 无单点桥接应告警');
  assert.ok(r1.data.findings.some((f) => f.category === 'analogGround' && f.subType === 'missingBridge'), '应给出 missingBridge');

  // 加一个 0Ω 桥接器件后通过
  addComponent(state, {
    designator: 'R10', x: 300, y: 300, w: 20, h: 10,
    pads: [
      { number: '1', net: 'AGND', dx: -10, dy: 0 },
      { number: '2', net: 'DGND', dx: 10, dy: 0 },
    ],
  });
  const r2 = await runTool(TOOLS.review, state, { checks: ['analogGround'] });
  assert.ok(!r2.data.findings.some((f) => f.category === 'analogGround'), '单点桥接存在时不应报 analogGround');

  // 再加一个桥接 => 多点接地告警
  addComponent(state, {
    designator: 'R11', x: 500, y: 300, w: 20, h: 10,
    pads: [
      { number: '1', net: 'AGND', dx: -10, dy: 0 },
      { number: '2', net: 'DGND', dx: 10, dy: 0 },
    ],
  });
  const r3 = await runTool(TOOLS.review, state, { checks: ['analogGround'] });
  assert.ok(r3.data.findings.some((f) => f.category === 'analogGround' && f.subType === 'multiBridge'), '两个桥接器件应提示多点接地');
  console.log('review v3.3 analog ground OK  ' + JSON.stringify(r1.data.summary.byCategory));
}

async function testReviewV37HighSpeed() {
  const state = makeState();
  state.nets = ['DQ0', 'DQ1', 'CLK_P', 'CLK_N'];
  addComponent(state, { designator: 'U1', x: 500, y: 400, w: 60, h: 60 });
  addLine(state, { net: 'DQ0', x1: 100, y1: 100, x2: 1100, y2: 100, width: 6 }); // 1000
  addLine(state, { net: 'DQ1', x1: 100, y1: 150, x2: 1400, y2: 150, width: 6 }); // 1300 → 组内差 300 > 200
  addLine(state, { net: 'CLK_P', x1: 100, y1: 250, x2: 1100, y2: 250, width: 6 }); // 1000
  addLine(state, { net: 'CLK_N', x1: 100, y1: 280, x2: 1130, y2: 280, width: 6 }); // 1030 → 内差 30 > 20，中心距 30

  const res = await runTool(TOOLS.review, state, {
    checks: ['busLength', 'diffPairHighSpeed', 'clockNet'],
    highSpeed: {
      busGroups: [{ id: 'DQ', nets: ['DQ0', 'DQ1'], maxDeltaMil: 200 }],
      diffPairs: [{ name: 'CLK', pNet: 'CLK_P', nNet: 'CLK_N', pitchMil: 30, maxSkewMil: 20 }],
      clockNets: [],
    },
  });
  assert.strictEqual(res.ok, true, 'pcb_review highSpeed 应成功: ' + res.message);
  assert.strictEqual(res.data.passed, false, 'ERROR 级新增检查应使 review 不通过');
  const by = res.data.summary.byCategory;
  assert.ok(by.busLength >= 1, '应新增 busLength 类别: ' + JSON.stringify(by));
  assert.ok(by.diffPairHighSpeed >= 1, '应新增 diffPairHighSpeed 类别: ' + JSON.stringify(by));
  assert.ok(res.data.findings.some((f) => f.category === 'busLength' && f.severity === 'error' && f.maxNet === 'DQ1' && f.minNet === 'DQ0' && f.maxDeltaMil === 300),
    'busLength 应列最长/最短网并带差值');
  assert.ok(res.data.findings.some((f) => f.category === 'diffPairHighSpeed' && f.severity === 'error' && f.subType === 'lengthSkew' && f.skewMil === 30),
    'diffPairHighSpeed 应报 lengthSkew=30');
  const hm = res.data.highSpeedMetrics;
  assert.ok(hm && hm.busGroups[0].maxDeltaMil === 300, 'highSpeedMetrics.busGroups 应有 300');
  assert.ok(hm.diffPairs[0].avgSpacingMil === 30 && hm.diffPairs[0].spacingJumps === 0, 'highSpeedMetrics 应有平均间距/突变数');
  assert.ok(hm.diffPairs[0].skewMil === 30);

  // 不传 highSpeed（旧调用）→ 新增检查不参与，highSpeedMetrics=null
  const r0 = await runTool(TOOLS.review, state, { checks: ['busLength'] });
  assert.strictEqual(r0.ok, true);
  assert.strictEqual(r0.data.highSpeedMetrics, null);
  assert.ok(!r0.data.findings.some((f) => f.category === 'busLength'), '没有 highSpeed 配置不应报 busLength');
  console.log('review v3.7 high-speed bus OK  ' + JSON.stringify({ busLength: by.busLength, diffPairHighSpeed: by.diffPairHighSpeed, metrics: hm.busGroups[0].maxDeltaMil }));
}

async function testReviewV40CapAnd3W() {
  // capBody：电容 C1 两焊盘之间的本体区被一条同层 SIGX 走线穿过
  const st = makeState();
  st.nets = ['N1', 'N2', 'SIGX'];
  addComponent(st, {
    designator: 'C1', x: 500, y: 400, w: 60, h: 20,
    pads: [
      { number: '1', net: 'N1', dx: -20, dy: 0, width: 20, height: 20 },
      { number: '2', net: 'N2', dx: 20, dy: 0, width: 20, height: 20 },
    ],
  });
  addLine(st, { net: 'SIGX', x1: 500, y1: 350, x2: 500, y2: 450, width: 6 });
  const r1 = await runTool(TOOLS.review, st, { checks: ['capBody'] });
  assert.strictEqual(r1.ok, true, 'capBody review 应成功: ' + r1.message);
  assert.ok(r1.data.summary.byCategory.capBody >= 1, '应检出电容两盘间穿线: ' + JSON.stringify(r1.data.summary.byCategory));
  assert.ok(r1.data.findings.some((f) => f.category === 'capBody' && f.subType === 'betweenPads' && f.component === 'C1' && f.net === 'SIGX'),
    'capBody finding 应指向 C1/SIGX');
  // 没有走线穿过时不应报
  const stOk = makeState();
  stOk.nets = ['N1', 'N2'];
  addComponent(stOk, {
    designator: 'C1', x: 500, y: 400, w: 60, h: 20,
    pads: [
      { number: '1', net: 'N1', dx: -20, dy: 0, width: 20, height: 20 },
      { number: '2', net: 'N2', dx: 20, dy: 0, width: 20, height: 20 },
    ],
  });
  const rOk = await runTool(TOOLS.review, stOk, { checks: ['capBody'] });
  assert.ok(!rOk.data.findings.some((f) => f.category === 'capBody'), '没有穿线时不应报 capBody');

  // parallelSpacing：SIGA/SIGB 平行 300mil，中心距 10mil < 3W×6mil=18 → 警告
  const st2 = makeState();
  st2.nets = ['SIGA', 'SIGB'];
  addComponent(st2, { designator: 'U1', x: 500, y: 400, w: 60, h: 60 });
  addLine(st2, { net: 'SIGA', x1: 100, y1: 100, x2: 400, y2: 100, width: 6 });
  addLine(st2, { net: 'SIGB', x1: 100, y1: 110, x2: 400, y2: 110, width: 6 });
  const r2 = await runTool(TOOLS.review, st2, { checks: ['parallelSpacing'] });
  assert.strictEqual(r2.ok, true, 'parallelSpacing review 应成功: ' + r2.message);
  assert.ok(r2.data.summary.byCategory.parallelSpacing >= 1, '应报 3W 初筛: ' + JSON.stringify(r2.data.summary.byCategory));
  const pf = r2.data.findings.find((f) => f.category === 'parallelSpacing');
  assert.ok(pf && pf.centerGapMil === 10 && pf.target3WMil === 18, '间距/目标应量化: ' + JSON.stringify(pf));
  assert.strictEqual(pf.severity, 'warning');
  // 拉开到 20mil（≥3W=18）→ 不报
  const st3 = makeState();
  st3.nets = ['SIGA', 'SIGB'];
  addComponent(st3, { designator: 'U1', x: 500, y: 400, w: 60, h: 60 });
  addLine(st3, { net: 'SIGA', x1: 100, y1: 100, x2: 400, y2: 100, width: 6 });
  addLine(st3, { net: 'SIGB', x1: 100, y1: 120, x2: 400, y2: 120, width: 6 });
  const r3 = await runTool(TOOLS.review, st3, { checks: ['parallelSpacing'] });
  assert.ok(!r3.data.findings.some((f) => f.category === 'parallelSpacing'), '20mil ≥3W 不应报 parallelSpacing');
  console.log('review v4.0 cap-body + 3W OK  ' + JSON.stringify({ capBody: r1.data.summary.byCategory.capBody, parallelSpacing: r2.data.summary.byCategory.parallelSpacing }));
}

(async () => {
  await testInspect();
  await testPlan();
  await testDiffPair();
  await testPlace();
  await testPlaceNoMovable();
  await testPlaceAntenna();
  await testPour();
  await testPourKeepoutExcludesPads();
  await testPourDryRun();
  await testPourErrors();
  await testReviewAdvanced();
  await testReview();
  await testInspectV3();
  await testPlanV3();
  await testRules();
  await testDiffPairAuto();
  await testPlaceV3();
  await testPlaceLegalizeGuard();
  await testManualRoute();
  await testManualRouteDryRun();
  await testManualRouteGuards();
  await testManualRouteFloors();
  await testPourV3();
  await testStitch();
  await testReviewV3Fixes();
  await testReviewV3NewChecks();
  await testExportPnp();
  await testPlaceBusUntangleAndBankAlign();
  await testPlaceSilkscreenAutoTidy();
  await testReviewLayoutAesthetics();
  await testPlanRiverAndPadExits();
  await testRouteQualityAndStrictGate();
  await testStitchGndPadEscapeVia();
  await testReviewRoutingAestheticsAndSI();
  await testReviewV33DecouplingAndCrystal();
  await testReviewV33AnalogGround();
  await testReviewV37HighSpeed();
  await testReviewV40CapAnd3W();
  console.log('ALL 38 PCB MOCK TESTS PASSED');
})().catch((e) => {
  console.error(e && e.stack || e);
  process.exit(1);
});
