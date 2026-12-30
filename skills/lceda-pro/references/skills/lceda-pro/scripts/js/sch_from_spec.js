// lceda-pro skill / sch_from_spec.js
// 从「器件 + 网络」JSON 抄画原理图：批量放器件 →（可自动排布）→ 自动连线/自动打网络标签。
//
// 设计目标：
//   1) 只做「抄画/复刻」，不做电路设计。输入就是参考图整理出的器件清单与网络连接。
//   2) 全部走官方 Source API，不依赖打开图页、不做 GUI 点击：
//        eda.lib_Device.getByLcscIds / search / get
//        eda.lib_Symbol.getGeometry（取符号本体/引脚几何，4.1.91+）
//        eda.sch_SourcePrimitiveComponent.add / get / remove
//        eda.sch_SourcePrimitiveWire.add / remove
//        eda.sch_SourcePrimitiveAttribute.addNetLabel / removeNetLabel
//        eda.sch_SourceDocument.waitForPersistReady
//      注意：sch_SourcePin.getGeometry 是 beta，偶发挂起，本脚本不调用它（component.get 的 pins[].x/y 已是连接点）。
//   3) 自动布线（这里的「布线」是原理图导线）用 45°？原理图只允许正交（水平/垂直），A* 四邻域网格。
//   4) 自动布局只是没有位置信息时的保底：按信号网络聚簇，再按块做货架排布。
//      从图片抄画时，请尽量把识别出的坐标放在 components[].x/y 并设 layout:"explicit"。
//   5) 电源/地默认用真正的 GND/VCC 网络符号（POWER/GROUND/ANALOG_GROUND/PROTECT_GROUND），
//      信号网络在 hybrid 模式下用导线连接；不喜欢符号可设 "powerFlags": false 退回短引线+网络标签。
//      符号/标签按同名归并（原理图语义），每个引线都带同名标识，因此不依赖页面上导线组的自动合并。
//
// 参数（__CLI__.args）：
// {
//   "spec": { ... } 或 "specFile": "C:/path/spec.json",
//   "board": "可选的 Board 名", "page": "可选的图页名",
//   "layout": "auto" | "explicit",          // 省略：全部有 x/y 则 explicit，否则 auto
//   "collisionGate": "error" | "warn" | "off", // 默认 error；explicit 未显式指定时默认 warn
//   "wireMode": "hybrid" | "wires" | "labels",
//   "powerFlags": true,                     // 默认 true：GND/VCC 等用网络符号；false：用网络标签
//   "labelThreshold": 4,                    // hybrid 下引脚数 >= 该值的网络用标签
//   "wireNets": ["SWDIO"], "labelNets": ["GND"], // 单独覆盖某些网络（wireNets 优先级最高）
//   "labelNets" / "wireNets" 与 hybrid 规则冲突时以显式列表为准
//   "options": {
//     "pageBounds": {"minX":40,"minY":40,"maxX":1130,"maxY":785}, // 省略时按图页实际尺寸（A4 常见为 1170×825）留 40 单位边距
//     "snap": true, "grid": 10,
//     "margin": 40, "gapX": 80, "gapY": 100, "clusterGapX": 160, "clusterGapY": 160,
//     "autoRetryGapScale": 1.5,               // auto 首轮碰撞后仅放大间距重试一轮
//     "blocks": true, "blockWidth": 520, "blockPadding": 20, "blockTitleHeight": 30,
//     "blockCategories": {"POWER":[...],"CONTROL":[...],"INTERFACE":[...],"ANALOG":[...],"DRIVER":[...]},
//     "stubLengths": [20,40,60],
//     "verifyNetlist": true, "verifyTimeoutMs": 30000
//   },
//   "rollbackOnFailure": true
// }
//
// spec 结构（最小示例）：
// {
//   "components": [
//     {"designator":"R1","library":"C25744","value":"10k","params":{"Tolerance":"..."}},
//     {"designator":"R2","library":"C25744","value":"10k"},
//     {"designator":"C1","library":"C14663","value":"100nF"}
//   ],
//   "nets": [
//     {"net":"VCC_3V3", "pins":[{"designator":"R1","pin":"1"}, "C1.1"]},
//     {"net":"SIG", "pins":["R1.2","R2.1"]},
//     {"net":"GND", "pins":["R2.2","C1.2"]}
//   ]
// }
// 网络名会按 EDA 默认规则转大写；pins 里字符串 "R1.1" 或对象 {designator,pin} 都支持。
//
// 单位与坐标：原理图 Source 坐标单位 0.01 inch（10 mil）；y 轴向上。
// 引脚方向、本体避障来自符号几何；如果库/客户端不支持 lib_Symbol.getGeometry，会自动退化：
//   布局用 160x120 的匿名占位框；避障用器件实际引脚包围盒；并写 warning。
const TOOL = 'sch_from_spec';
const A = (typeof __CLI__ === 'object' && __CLI__ && __CLI__.args) || {};
const T0 = Date.now();
const W = [];
const now = () => Date.now();
const sleep = (ms) => new Promise((r) => eda.sys_Timer.setTimeoutTimer('lceda_sch_spec_' + Math.random().toString(36).slice(2), ms, r));
const msgOf = (e) => String((e && (e.message || (e.error && e.error.message))) || e);
const codeOf = (e) => (e && (e.code || (e.error && e.error.code))) || 'EXECUTION_ERROR';
const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const normNetName = (s) => String(s == null ? '' : s).trim().toUpperCase();
const round = (v, p) => Math.round(v * 10 ** (p == null ? 3 : p)) / 10 ** (p == null ? 3 : p);
const fail = (code, message, project, data) => ({ ok: false, tool: TOOL, code, message, project: project || null, data: data || null, warnings: W, elapsedMs: now() - T0 });
const ok = (project, data, message) => ({ ok: true, tool: TOOL, code: 'OK', message: message || 'ok', project, data: data || null, warnings: W, elapsedMs: now() - T0 });
const U = (r) => {
  if (r && typeof r === 'object' && 'ok' in r) {
    if (r.ok) return r.value;
    const e = new Error((r.error && r.error.message) || 'SOURCE_ERROR');
    e.code = (r.error && r.error.code) || 'SOURCE_ERROR';
    throw e;
  }
  return r;
};
const unwrapSoft = (r) => {
  if (r && typeof r === 'object' && 'ok' in r && ('value' in r || 'error' in r)) return r.ok ? r.value : undefined;
  return r;
};

// 与 add_component.js 保持一致的保留属性：这些键由器件/封装内部维护，不能塞进 properties。

// v5.8 第10段共享 lib（多页/多单元/文字估算、连接契约、独立几何校验）。
// 加载失败不阻断旧流程：相关能力标 UNMEASURED 并 warning（实机注入见 lceda-run.ps1）。
function loadSchLibV58(file) {
  try {
    if (typeof require === 'function') return require('../lib/' + file);
  } catch (e) { /* 继续宿主搜索 */ }
  try {
    if (typeof process === 'object' && process && typeof process.getBuiltinModule === 'function') {
      const mod = process.getBuiltinModule('module'); const fs = process.getBuiltinModule('fs'); const path = process.getBuiltinModule('path');
      if (mod && fs && path) {
        const seeds = [process.argv && process.argv[1] ? path.dirname(path.resolve(process.argv[1])) : null, process.cwd()].filter(Boolean);
        for (const seed of seeds) {
          let dir = seed;
          for (let i = 0; i < 6; i += 1) {
            for (const rel of ['scripts/lib/' + file, 'lib/' + file, '../lib/' + file]) {
              const cand = path.resolve(dir, rel);
              if (fs.existsSync(cand)) return mod.createRequire(cand)(cand);
            }
            const parent = path.dirname(dir); if (parent === dir) break; dir = parent;
          }
        }
      }
    }
  } catch (e) { /* 落到 UNMEASURED */ }
  return null;
}
const SCH_MULTIPAGE = loadSchLibV58('sch_multipage.js');
const SCH_CONTRACT = loadSchLibV58('sch_contract.js');
const SCH_GEOMETRY = loadSchLibV58('sch_geometry_check.js');

const RESERVED = ['Symbol', 'SymbolName', 'Device', 'DeviceName', 'Devices', 'Footprint', 'FootprintName', 'Footprints', 'Unique ID'];

const DEFAULTS = {
  netPatterns: {
    ground: ['^GND', '^AGND$', '^DGND$', '^PGND$', '^GNDA$', '^GNDD$', '^VSS', '^0V$'],
    power: ['^VCC', '^VDD', '^VBAT', '^VIN', '^VBUS', '^VSYS', '^VOUT', '^3V3', '^5V', '^12V', '^PWR(?!(?:_|-)?(?:HOLD|KEY|BTN|BUTTON|EN|ENABLE|PG|GOOD|OK|DET|DETECT|STAT|STATUS|FAULT|INT|IRQ|RST|RESET|CTL|CTRL|LED|FLAG)(?:$|[_-]))', '^AVDD', '^DVDD', '^VREF'],
    highCurrent: [],
    highSpeed: ['^CLK', '^XTAL', '^OSC', '^USB_?D[+-]?[PNM]?$', '^D[+-]$', '^MISO', '^MOSI', '^SCK', '^SWDIO', '^SWCLK', '^JTAG'],
  },
  pageBounds: { minX: 100, minY: 100, maxX: 1100, maxY: 800 },
  margin: 40,
  gapX: 80,
  gapY: 100,
  clusterGapX: 160,
  clusterGapY: 160,
  stubLengths: [20, 40, 60],
  clusterNetClasses: ['signal', 'highSpeed'],
  icPatterns: ['^U\\d', '^IC\\d', '^Q\\d'],
  decouplingPatterns: ['^C\\d'],
  labelNetClasses: ['ground', 'power', 'highCurrent'],
  blockCategories: {
    POWER: ['LDO', 'DC.?DC', 'BUCK', 'BOOST', 'REGULATOR', 'VREG', '^PWR'],
    CONTROL: ['^U\\d', '^IC\\d', 'MCU', 'CPU', 'PROCESSOR'],
    INTERFACE: ['^J\\d', '^P\\d', '^CN\\d', 'USB', 'UART', 'RS.?485', 'ETHERNET'],
    ANALOG: ['^A\\d', 'ADC', 'DAC', 'OPA', 'SENSOR', 'ANALOG'],
    DRIVER: ['^Q\\d', '^M\\d', 'MOS', 'DRIVER', 'DRV'],
  },
  blockPadding: 20,
  blockTitleHeight: 30,
  blockWidth: 520,
  autoRetryGapScale: 1.5,
};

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
const PROFILE = isObj(A.profile) ? A.profile : {};
const P = deepMerge(DEFAULTS, PROFILE);
const O = Object.assign({}, A, isObj(A.options) ? A.options : {});
const PLACE = isObj(P.placement) ? P.placement : {};
const NET_PATTERNS = isObj(P.netPatterns) ? P.netPatterns : DEFAULTS.netPatterns;
const HAS_PAGE_BOUNDS = isObj(O.pageBounds) || isObj(PROFILE.pageBounds);
let PB = Object.assign({}, DEFAULTS.pageBounds, isObj(P.pageBounds) ? P.pageBounds : {}, isObj(O.pageBounds) ? O.pageBounds : {});
const GRID = num(O.grid, 10) > 0 ? num(O.grid, 10) : 10;
const SNAP = O.snap !== false;
const MARGIN = num(O.margin, 40);
const GAP_X = num(O.gapX, 80);
const GAP_Y = num(O.gapY, 100);
const CLUSTER_GAP_X = num(O.clusterGapX, 160);
const CLUSTER_GAP_Y = num(O.clusterGapY, 160);
const STUB_LENGTHS = (Array.isArray(O.stubLengths) ? O.stubLengths : DEFAULTS.stubLengths)
  .map((n) => num(n, 0)).filter((n) => n > 0);
const CLUSTER_CLASSES = Array.isArray(O.clusterNetClasses) ? O.clusterNetClasses.map(String) : DEFAULTS.clusterNetClasses;
const IC_PATTERNS = O.icPatterns || PLACE.icPatterns || P.icPatterns || DEFAULTS.icPatterns;
const DECOUPLING_PATTERNS = O.decouplingPatterns || PLACE.decouplingPatterns || P.decouplingPatterns || DEFAULTS.decouplingPatterns;
const LABEL_NET_CLASSES = Array.isArray(O.labelNetClasses) ? O.labelNetClasses.map(String) : DEFAULTS.labelNetClasses;
const WIRE_MODE = String(O.wireMode || 'hybrid').toLowerCase();
let USE_POWER_FLAGS = O.powerFlags !== false;
if (USE_POWER_FLAGS && (!eda.sch_SourcePrimitiveComponent || typeof eda.sch_SourcePrimitiveComponent.addNetFlag !== 'function')) {
  USE_POWER_FLAGS = false;
  W.push('当前客户端没有 sch_SourcePrimitiveComponent.addNetFlag（需要 EDA v4.1.83+），电源/地已退回短引线+网络标签');
}
const LABEL_THRESHOLD = Math.max(2, Math.floor(num(O.labelThreshold, 4)));
const ROLLBACK_ON_FAILURE = O.rollbackOnFailure !== false;
const VERIFY_NETLIST = O.verifyNetlist !== false;
const VERIFY_TIMEOUT_MS = Math.max(3000, num(O.verifyTimeoutMs, 30000));
const COLLISION_GATE = String(O.collisionGate || 'error').toLowerCase();
const AUTO_RETRY_GAP_SCALE = Math.max(1, num(O.autoRetryGapScale, num(P.autoRetryGapScale, 1.5)));
const BENTO_BLOCKS = O.blocks !== false && O.bentoBlocks !== false;
const BLOCK_PADDING = Math.max(0, num(O.blockPadding, num(P.blockPadding, 20)));
const BLOCK_TITLE_HEIGHT = Math.max(0, num(O.blockTitleHeight, num(P.blockTitleHeight, 30)));
const BLOCK_WIDTH = Math.max(GRID * 4, num(O.blockWidth, num(P.blockWidth, 520)));
const BLOCK_CATEGORIES = isObj(O.blockCategories) ? O.blockCategories : (isObj(P.blockCategories) ? P.blockCategories : DEFAULTS.blockCategories);
const XFORM0 = { rotSign: 1, mirrorAxis: 'x', mirrorOrder: 'before' };

const toRegex = (p) => {
  if (p instanceof RegExp) return p;
  try { return new RegExp(String(p)); } catch (e) { W.push('忽略无法解析的网络匹配正则: ' + String(p)); return null; }
};
const matchers = (list) => (Array.isArray(list) ? list : []).map(toRegex).filter(Boolean);
const matchAny = (list, s) => matchers(list).some((r) => r.test(String(s || '')));
function classifyNet(name) {
  const n = String(name || '');
  if (!n) return 'signal';
  if (matchAny(NET_PATTERNS.ground, n)) return 'ground';
  if (matchAny(NET_PATTERNS.power, n)) return 'power';
  if (matchAny(NET_PATTERNS.highCurrent, n)) return 'highCurrent';
  if (matchAny(NET_PATTERNS.highSpeed, n)) return 'highSpeed';
  return 'signal';
}
// GND/VCC 等是否用真正的网络符号（而不是网络标签）。电源/地以外的网络仍按 wireMode 处理。
function netFlagTypeOf(net) {
  if (!USE_POWER_FLAGS) return null;
  const cls = net && net.cls ? net.cls : classifyNet(net && net.name);
  const n = String((net && net.name) || '').toUpperCase();
  if (cls === 'ground') {
    if (/AGND|GNDA|ANALOG[_ ]?GND/.test(n)) return 'AnalogGround';
    if (/PGND|PROTECT[_ ]?GND/.test(n)) return 'ProtectGround';
    return 'Ground';
  }
  if (cls === 'power') return 'Power';
  return null;
}
// 与 API 方向约定一致：rotation=0 时电源符号朝上（引脚在下）、地符号朝下（引脚在上）。
// 旋转按逆时针；返回 0/90/180/270，使符号本体沿着引线继续向外延伸。
function flagRotationFor(type, dir) {
  const rotUp = type === 'Power' ? 0 : 180;
  if (dir === 'top') return rotUp;
  if (dir === 'bottom') return (rotUp + 180) % 360;
  if (dir === 'left') return (rotUp + 90) % 360;
  if (dir === 'right') return (rotUp + 270) % 360;
  return rotUp;
}
const DIR = {
  left: { dx: -1, dy: 0 },
  right: { dx: 1, dy: 0 },
  top: { dx: 0, dy: 1 },
  bottom: { dx: 0, dy: -1 },
};
const DIR_ORDER = ['left', 'top', 'bottom', 'right'];
const dirsAround = (primary) => {
  const perp = (primary === 'left' || primary === 'right') ? ['top', 'bottom'] : ['left', 'right'];
  const opp = primary === 'left' ? 'right' : primary === 'right' ? 'left' : primary === 'top' ? 'bottom' : 'top';
  return [primary].concat(perp, [opp]);
};

// ---------- 几何变换 / 包围盒 ----------
function xfApply(pt, rotation, mirror, v) {
  const rot = num(rotation, 0);
  let x = pt.x;
  let y = pt.y;
  const reflect = () => { if (v.mirrorAxis === 'y') y = -y; else x = -x; };
  if (mirror && v.mirrorOrder === 'before') reflect();
  const a = ((v.rotSign || 1) * rot * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const nx = x * c - y * s;
  const ny = x * s + y * c;
  x = nx; y = ny;
  if (mirror && v.mirrorOrder === 'after') reflect();
  return { x, y };
}
function variantsFor(rotation, mirror) {
  const out = [];
  for (const sign of [1, -1]) {
    if (!mirror) {
      out.push({ rotSign: sign, mirrorAxis: 'x', mirrorOrder: 'before' });
    } else {
      // 旋转方向、镜像轴、镜像与旋转的先后都可能是 API 的实现差异；用实际引脚位置校准。
      for (const axis of ['x', 'y']) for (const order of ['before', 'after']) out.push({ rotSign: sign, mirrorAxis: axis, mirrorOrder: order });
    }
  }
  return out;
}
function bboxOfPoints(pts) {
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const minX = Math.min.apply(null, xs);
  const maxX = Math.max.apply(null, xs);
  const minY = Math.min.apply(null, ys);
  const maxY = Math.max.apply(null, ys);
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 };
}
function shiftBox(b, dx, dy) {
  return { minX: b.minX + dx, minY: b.minY + dy, maxX: b.maxX + dx, maxY: b.maxY + dy, width: b.width, height: b.height, cx: b.cx + dx, cy: b.cy + dy };
}
function geomRelBox(geom, which, rotation, mirror, v) {
  const bb = geom && geom[which];
  if (!bb) return null;
  const pts = [
    { x: bb.minX, y: bb.minY }, { x: bb.minX, y: bb.maxY },
    { x: bb.maxX, y: bb.minY }, { x: bb.maxX, y: bb.maxY },
  ].map((p) => xfApply(p, rotation, mirror, v));
  return bboxOfPoints(pts);
}
function boxOfPins(pins) {
  const pts = (pins || []).filter((p) => typeof p.x === 'number' && typeof p.y === 'number').map((p) => ({ x: p.x, y: p.y }));
  return pts.length ? bboxOfPoints(pts) : null;
}
function boxesOverlap(a, b, margin) {
  const m = num(margin, 0);
  return a.minX < b.maxX - m && a.maxX > b.minX + m && a.minY < b.maxY - m && a.maxY > b.minY + m;
}
function pointInBox(x, y, b, eps) {
  const e = num(eps, 0);
  return x >= b.minX - e && x <= b.maxX + e && y >= b.minY - e && y <= b.maxY + e;
}
function cleanPoly(pts, eps) {
  const e = num(eps, 1e-6);
  const out = [];
  for (const p of pts) {
    if (!p || typeof p.x !== 'number' || typeof p.y !== 'number' || !isFinite(p.x) || !isFinite(p.y)) continue;
    const q = { x: round(p.x), y: round(p.y) };
    const last = out[out.length - 1];
    if (!last || Math.abs(last.x - q.x) > e || Math.abs(last.y - q.y) > e) out.push(q);
  }
  return out;
}

// ---------- 基础读取 ----------
async function snapshot() {
  try {
    const p = await eda.dmt_Project.getCurrentProjectInfo();
    if (!p) return { open: false };
    const boards = (await eda.dmt_Board.getAllBoardsInfo().catch(() => [])) || [];
    return { open: true, uuid: p.uuid, friendlyName: p.friendlyName, boards: boards.map((b) => ({ name: b.name, schematic: b.schematic && b.schematic.uuid, pcb: b.pcb && b.pcb.uuid })) };
  } catch (e) { return { open: false }; }
}
async function resolveSchematic() {
  const p = await eda.dmt_Project.getCurrentProjectInfo();
  if (!p) throw Object.assign(new Error('当前没有打开的工程：先 open --path 工程文件，或先 create_project'), { code: 'NO_PROJECT' });
  const boards = (await eda.dmt_Board.getAllBoardsInfo()) || [];
  if (!boards.length) throw Object.assign(new Error('工程内没有 Board'), { code: 'NO_BOARD' });
  let board = boards[0];
  if (O.board) {
    board = boards.find((b) => b.name === O.board);
    if (!board) throw Object.assign(new Error('找不到 Board: ' + O.board + '；现有: ' + boards.map((b) => b.name).join(', ')), { code: 'NO_BOARD' });
  }
  if (!board.schematic) throw Object.assign(new Error('Board ' + board.name + ' 没有关联原理图'), { code: 'NO_SCHEMATIC' });
  const pages = (await eda.dmt_Schematic.getAllSchematicPagesInfo()) || [];
  const candidates = pages.filter((x) => x.parentSchematicUuid === board.schematic.uuid);
  if (!candidates.length) throw Object.assign(new Error('原理图没有图页'), { code: 'NO_SCHEMATIC' });
  let page = candidates[0];
  if (O.page) {
    page = candidates.find((x) => x.name === O.page);
    if (!page) throw Object.assign(new Error('找不到图页: ' + O.page + '；现有: ' + candidates.map((x) => x.name).join(', ')), { code: 'NO_SCHEMATIC' });
  }
  const schInfo = await eda.dmt_Schematic.getSchematicInfo(board.schematic.uuid);
  if (!schInfo || !schInfo.name) throw Object.assign(new Error('读取原理图属性失败'), { code: 'NO_SCHEMATIC' });
  // 图页标题栏里通常带 Width/Height（A4 在本客户端为 1170×825，单位同 Source 坐标 10mil）。
  // 取不到就用 DEFAULTS.pageBounds；取得到且用户/档没有显式指定 pageBounds 时，主流程会据此收紧。
  let pageSize = null;
  try {
    if (eda.dmt_Schematic.getSchematicPageInfo) {
      const pageInfo = await eda.dmt_Schematic.getSchematicPageInfo(page.uuid);
      const tb = pageInfo && pageInfo.titleBlockData;
      const width = tb && tb.Width && Number(tb.Width.value);
      const height = tb && tb.Height && Number(tb.Height.value);
      if (width > 0 && height > 0) pageSize = { width, height };
    }
  } catch (e) { /* 版本不支持或标题栏没有尺寸：保留默认值 */ }
  return { projectId: p.uuid, boardName: board.name, schematicName: schInfo.name, pageName: page.name, pageUuid: page.uuid, pageSize };
}

// ---------- 规格读取与校验 ----------
async function readSpec() {
  if (O.spec != null) {
    if (typeof O.spec === 'string') {
      try { return JSON.parse(O.spec); } catch (e) { throw Object.assign(new Error('spec 是字符串但不是合法 JSON: ' + msgOf(e)), { code: 'INVALID_SPEC' }); }
    }
    return O.spec;
  }
  if (O.specFile) {
    const path = String(O.specFile);
    try {
      const fsApi = eda.sys_FileSystem;
      if (!fsApi || typeof fsApi.readFileFromFileSystem !== 'function') throw new Error('当前客户端没有 sys_FileSystem.readFileFromFileSystem');
      const f = await fsApi.readFileFromFileSystem(path);
      if (!f) throw new Error('文件不存在或客户端拒绝读取');
      let text = null;
      if (typeof f.text === 'function') text = await f.text();
      else if (typeof Response !== 'undefined') text = await new Response(f).text();
      if (!text) throw new Error('读到的文件内容为空');
      return JSON.parse(text);
    } catch (e) {
      throw Object.assign(new Error('读取 specFile 失败: ' + msgOf(e) + '（客户端若不允许脚本读文件，请把 spec 内联到 args.spec；大 spec 可分页分批抄画）'), { code: 'SPEC_READ_FAILED' });
    }
  }
  throw Object.assign(new Error('缺少必填参数 spec（对象或 JSON 字符串）或 specFile（绝对路径）'), { code: 'INVALID_ARGS' });
}
function normComponents(raw) {
  if (!Array.isArray(raw) || !raw.length) throw Object.assign(new Error('spec.components 必须是非空数组'), { code: 'INVALID_SPEC' });
  const out = [];
  const seen = new Map();
  raw.forEach((c, i) => {
    if (!isObj(c)) throw Object.assign(new Error('components[' + i + '] 不是对象'), { code: 'INVALID_SPEC' });
    const designator = String(c.designator != null ? c.designator : (c.ref != null ? c.ref : '')).trim();
    const libraryRaw = c.library != null ? c.library : (c.lib != null ? c.lib : c.device);
    const library = libraryRaw != null ? String(libraryRaw).trim() : '';
    if (!designator) throw Object.assign(new Error('components[' + i + '] 缺少 designator'), { code: 'INVALID_SPEC' });
    if (!library) throw Object.assign(new Error('器件 ' + designator + ' 缺少 library（器件名或立创 C 编号）'), { code: 'INVALID_SPEC' });
    const key = designator.toUpperCase();
    if (seen.has(key)) throw Object.assign(new Error('位号重复: ' + designator + '（第 ' + (seen.get(key) + 1) + ' 项与当前项冲突）'), { code: 'INVALID_SPEC' });
    seen.set(key, i);
    if (!/^[A-Za-z_]*\d+[A-Za-z0-9_]*$/.test(designator)) W.push('位号 "' + designator + '" 不符合常规格式（如 R1），可能被原理图 DRC 判为非法');
    const rotation = num(Number(c.rotation), 0);
    const mirror = c.mirror === true;
    const x = typeof c.x === 'number' && isFinite(c.x) ? c.x : null;
    const y = typeof c.y === 'number' && isFinite(c.y) ? c.y : null;
    const params = {};
    const rawParams = isObj(c.params) ? c.params : (isObj(c.properties) ? c.properties : {});
    if (isObj(c.params) || isObj(c.properties)) {
      for (const k of Object.keys(rawParams)) {
        if (RESERVED.indexOf(k) >= 0) { W.push(designator + ': 属性 ' + k + ' 由器件/封装内部维护，已忽略'); continue; }
        params[k] = String(rawParams[k]);
      }
    }
    if (c.value != null && params.Value == null) params.Value = String(c.value);
    out.push({
      index: i, designator, library, libraryUuid: c.libraryUuid || undefined,
      value: c.value != null ? String(c.value) : null,
      params, rotation, mirror, explicitX: x, explicitY: y,
      subPartName: c.subPartName || undefined,
      block: typeof c.block === 'string' ? c.block.trim() : (isObj(c.block) ? String(c.block.name || c.block.title || '').trim() : ''),
      dev: null, geom: null, lbox: null, actual: null,
    });
  });
  return out;
}
function parsePinRef(v) {
  if (typeof v === 'string') {
    const s = v.trim();
    const m = s.match(/^(.+?)[.:](.+)$/);
    if (!m) throw Object.assign(new Error('引脚引用 "' + v + '" 需为 "位号.引脚" 或 {designator,pin} 形式'), { code: 'INVALID_SPEC' });
    return { designator: m[1].trim(), pin: m[2].trim() };
  }
  if (isObj(v)) {
    const designator = v.designator != null ? v.designator : (v.ref != null ? v.ref : (v.component != null ? v.component : v.designatorPrefix));
    const pin = v.pin != null ? v.pin : (v.pinNumber != null ? v.pinNumber : (v.number != null ? v.number : v.pad));
    if (designator == null || pin == null) throw Object.assign(new Error('引脚对象需包含 designator 与 pin: ' + JSON.stringify(v)), { code: 'INVALID_SPEC' });
    return { designator: String(designator).trim(), pin: String(pin).trim() };
  }
  throw Object.assign(new Error('无法识别的引脚引用: ' + JSON.stringify(v)), { code: 'INVALID_SPEC' });
}
function normNets(raw, comps) {
  if (!Array.isArray(raw)) throw Object.assign(new Error('spec.nets 必须是数组'), { code: 'INVALID_SPEC' });
  const byDes = new Map(comps.map((c, i) => [c.designator.toUpperCase(), i]));
  const byName = new Map();
  const pinOwner = new Map();
  const out = [];
  raw.forEach((n, ni) => {
    if (!isObj(n)) throw Object.assign(new Error('nets[' + ni + '] 不是对象'), { code: 'INVALID_SPEC' });
    const rawName = n.net != null ? n.net : (n.name != null ? n.name : null);
    if (rawName == null || !String(rawName).trim()) throw Object.assign(new Error('nets[' + ni + '] 缺少 net 名称'), { code: 'INVALID_SPEC' });
    const name = String(rawName).trim().toUpperCase();
    const rawPins = n.pins != null ? n.pins : (n.connections != null ? n.connections : (n.nodes != null ? n.nodes : []));
    if (!Array.isArray(rawPins)) throw Object.assign(new Error('网络 ' + name + ' 的 pins 必须是数组'), { code: 'INVALID_SPEC' });
    let net = byName.get(name);
    if (!net) {
      net = { name, pins: [], pinKeys: new Set(), index: ni };
      byName.set(name, net);
      out.push(net);
    }
    for (const rp of rawPins) {
      const ref = parsePinRef(rp);
      const ci = byDes.get(ref.designator.toUpperCase());
      if (ci == null) throw Object.assign(new Error('网络 ' + name + ' 引用了不存在的器件 ' + ref.designator), { code: 'UNKNOWN_COMPONENT' });
      const key = ci + '|' + ref.pin;
      if (net.pinKeys.has(key)) continue;
      const prev = pinOwner.get(key);
      if (prev && prev !== name) throw Object.assign(new Error('引脚 ' + ref.designator + '.' + ref.pin + ' 同时出现在网络 ' + prev + ' 和 ' + name + '（位号.引脚应按引脚号/引脚名唯一归属）'), { code: 'PIN_CONFLICT' });
      net.pins.push({ compIdx: ci, pinRef: ref.pin, specDesignator: ref.designator });
      net.pinKeys.add(key);
      pinOwner.set(key, name);
    }
  });
  for (const net of out) delete net.pinKeys;
  return out;
}
function findPinByRef(pins, ref) {
  const s = String(ref);
  const exact = (list) => list.find((p) => String(p.pinNumber) === s) || list.find((p) => String(p.pinName) === s);
  const ci = (list) => list.find((p) => String(p.pinNumber).toUpperCase() === s.toUpperCase()) || list.find((p) => String(p.pinName).toUpperCase() === s.toUpperCase());
  return exact(pins || []) || ci(pins || []) || null;
}
function editDistSimple(a, b) {
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    prev = cur;
  }
  return prev[n];
}
function formatPinSuggestions(pins, ref) {
  const list = Array.isArray(pins) ? pins : [];
  const target = String(ref || '').trim().toUpperCase();
  const scored = list.map((p) => {
    const numStr = String(p.pinNumber != null ? p.pinNumber : '').trim();
    const nameStr = String(p.pinName != null ? p.pinName : '').trim();
    const uNum = numStr.toUpperCase();
    const uName = nameStr.toUpperCase();
    let score = 999;
    if (uName && (uName.startsWith(target) || target.startsWith(uName))) score = 1;
    else if (uName && (uName.includes(target) || target.includes(uName))) score = 2;
    else if (uName) score = 3 + editDistSimple(target, uName);
    else if (uNum) score = 3 + editDistSimple(target, uNum);
    return { label: numStr + (nameStr ? '/' + nameStr : ''), score };
  }).sort((a, b) => a.score - b.score);
  const top = scored.slice(0, 6).map((x) => x.label).join(', ');
  const all = list.slice(0, 32).map((p) => String(p.pinNumber) + (p.pinName ? '/' + p.pinName : '')).join(', ');
  return '最接近候选: [' + top + ']；可用引脚(' + list.length + '): ' + all + (list.length > 32 ? ' ...' : '');
}
function validateSpecPins(comps, nets) {
  const owner = new Map();
  for (const net of nets) {
    for (const ref of net.pins) {
      const c = comps[ref.compIdx];
      if (!c.geom || !Array.isArray(c.geom.pins) || !c.geom.pins.length) continue;
      const pin = findPinByRef(c.geom.pins, ref.pinRef);
      if (!pin) {
        throw Object.assign(new Error('器件 ' + c.designator + ' 上找不到引脚 "' + ref.pinRef + '"；' + formatPinSuggestions(c.geom.pins, ref.pinRef)), { code: 'PIN_NOT_FOUND' });
      }
      const pk = ref.compIdx + '|' + (pin.pinId != null ? pin.pinId : (pin.pinNumber + '|' + pin.pinName));
      const prev = owner.get(pk);
      if (prev && prev !== net.name) throw Object.assign(new Error('器件 ' + c.designator + ' 的引脚 ' + ref.pinRef + ' 在网络上重复归属 (' + prev + ' / ' + net.name + ')'), { code: 'PIN_CONFLICT' });
      owner.set(pk, net.name);
    }
  }
}

// ---------- 器件搜索与符号几何 ----------
async function searchDevice(keyword, libraryUuid) {
  const isLcsc = /^C\d{3,}$/i.test(keyword);
  let list = [];
  if (isLcsc) {
    const r = await eda.lib_Device.getByLcscIds(keyword.toUpperCase(), libraryUuid);
    list = Array.isArray(r) ? r : (r && (r.list || r.devices || r.items)) || (r ? [r] : []);
  }
  if (!list.length) {
    try {
      list = (await eda.lib_Device.search(keyword, libraryUuid, undefined, undefined, 20, 1)) || [];
    } catch (e) {
      if (codeOf(e) === 'DOCUMENT_NOT_READY') {
        W.push('库列表尚未就绪，2.5s 后重试一次');
        await sleep(2500);
        list = (await eda.lib_Device.search(keyword, libraryUuid, undefined, undefined, 20, 1)) || [];
      } else throw e;
    }
  }
  if (!list.length && isLcsc) {
    list = (await eda.lib_Device.searchByProperties({ supplierId: keyword.toUpperCase() }, libraryUuid, undefined, undefined, 10, 1)) || [];
  }
  return list;
}
function chooseDevice(list, keyword) {
  const kw = String(keyword).toLowerCase();
  return list.find((d) => String(d.name || '').toLowerCase() === kw)
    || list.find((d) => String((d.otherProperty && d.otherProperty['Supplier Part']) || '').toLowerCase() === kw)
    || list[0];
}
async function symbolGeometryOf(dev, subPartName) {
  let sym = dev && (dev.symbol || (dev.association && dev.association.symbol));
  if (!sym || !sym.uuid || !sym.libraryUuid) {
    try {
      if (dev && dev.uuid && eda.lib_Device && typeof eda.lib_Device.get === 'function') {
        const full = unwrapSoft(await eda.lib_Device.get(dev.uuid, dev.libraryUuid));
        sym = full && full.association && full.association.symbol;
      }
    } catch (e) { W.push('补查器件 ' + dev.name + ' 的符号引用失败: ' + msgOf(e)); }
  }
  if (!sym || !sym.uuid || !sym.libraryUuid) return null;
  try {
    const raw = await eda.lib_Symbol.getGeometry(sym.uuid, sym.libraryUuid, subPartName || undefined);
    return unwrapSoft(raw) || null;
  } catch (e) {
    W.push('读取 ' + dev.name + ' 的符号几何失败（将用引脚包围盒退化处理）: ' + msgOf(e));
    return null;
  }
}

// ---------- 自动布局 ----------
function makeLbox(comp) {
  const g = comp.geom;
  if (g && g.fullBBox) {
    const b = geomRelBox(g, 'fullBBox', comp.rotation, comp.mirror, XFORM0);
    if (b && b.width > 0 && b.height > 0) return b;
  }
  W.push('器件 ' + comp.designator + ' 缺少符号几何，布局使用 160x120 占位框');
  return { minX: -80, minY: -60, maxX: 80, maxY: 60, width: 160, height: 120, cx: 0, cy: 0 };
}
function snapVal(v) { return SNAP ? Math.round(v / GRID) * GRID : v; }
function blockCategoryOf(comp) {
  if (comp.block) return comp.block;
  const text = [comp.designator, comp.value, comp.library].filter(Boolean).join(' ');
  // 顺序有意从专用功能到通用 U/IC，避免稳压器全部被 CONTROL 吞掉。
  for (const name of ['INTERFACE', 'POWER', 'ANALOG', 'DRIVER', 'CONTROL']) {
    const rule = BLOCK_CATEGORIES[name];
    const patterns = Array.isArray(rule) ? rule : (isObj(rule) ? (rule.patterns || rule.match || []) : []);
    if (matchAny(patterns, text)) return name;
  }
  for (const name of Object.keys(BLOCK_CATEGORIES)) {
    if (['INTERFACE', 'POWER', 'ANALOG', 'DRIVER', 'CONTROL'].indexOf(name) >= 0) continue;
    const rule = BLOCK_CATEGORIES[name];
    const patterns = Array.isArray(rule) ? rule : (isObj(rule) ? (rule.patterns || rule.match || []) : []);
    if (matchAny(patterns, text)) return name;
  }
  return 'OTHER';
}
function autoLayout(comps, nets, layoutOpts) {
  const opts = layoutOpts || {};
  const gapScale = Math.max(1, num(opts.gapScale, 1));
  const gapX = GAP_X * gapScale;
  const gapY = GAP_Y * gapScale;
  const clusterGapX = CLUSTER_GAP_X * gapScale;
  const clusterGapY = CLUSTER_GAP_Y * gapScale;
  const left = PB.minX + MARGIN;
  const right = PB.maxX - MARGIN;
  const usableW = right - left;
  if (!(usableW > GRID)) throw Object.assign(new Error('pageBounds 的水平可用宽度不足'), { code: 'INVALID_ARGS' });
  const n = comps.length;
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  const union = (a, b) => { a = find(a); b = find(b); if (a !== b) parent[b] = a; };
  const netRefCount = new Array(n).fill(0);
  const sigRefCount = new Array(n).fill(0);
  const signalMembers = new Set();
  for (const net of nets) {
    const cls = classifyNet(net.name);
    const members = Array.from(new Set(net.pins.map((p) => p.compIdx)));
    for (const p of net.pins) {
      netRefCount[p.compIdx] += 1;
      if (CLUSTER_CLASSES.indexOf(cls) >= 0) sigRefCount[p.compIdx] += 1;
    }
    if (CLUSTER_CLASSES.indexOf(cls) >= 0 && members.length > 1) {
      members.forEach((m) => signalMembers.add(m));
      for (let i = 1; i < members.length; i += 1) union(members[0], members[i]);
    }
  }
  // 只有电源/地连接的去耦电容：挂到同一电源轨上引脚最多的 IC 簇里，避免它们全部堆到页面一角。
  for (let i = 0; i < n; i += 1) {
    if (signalMembers.has(i)) continue;
    if (!matchAny(DECOUPLING_PATTERNS, comps[i].designator)) continue;
    const candidates = new Map();
    for (const net of nets) {
      const cls = classifyNet(net.name);
      if (cls !== 'power' && cls !== 'highCurrent') continue;
      if (!net.pins.some((p) => p.compIdx === i)) continue;
      for (const p of net.pins) {
        const j = p.compIdx;
        if (j === i || !matchAny(IC_PATTERNS, comps[j].designator)) continue;
        const w = ((comps[j].geom && comps[j].geom.pins) ? comps[j].geom.pins.length : 0) + netRefCount[j] * 2;
        if (!candidates.has(j) || candidates.get(j) < w) candidates.set(j, w);
      }
    }
    let best = -1;
    let bw = -1;
    for (const [j, w] of candidates) if (w > bw) { bw = w; best = j; }
    if (best >= 0) union(i, best);
  }
  const pinCount = (i) => (comps[i].geom && comps[i].geom.pins ? comps[i].geom.pins.length : 0);
  const isIC = (i) => matchAny(IC_PATTERNS, comps[i].designator);
  const score = (i) => pinCount(i) + sigRefCount[i] * 3 + (isIC(i) ? 30 : 0);
  const groups = new Map();
  for (let i = 0; i < n; i += 1) {
    // components[].block 是显式功能框归属，优先级高于类别规则和信号聚簇。
    const name = blockCategoryOf(comps[i]);
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(i);
  }
  const clusterSizes = new Map();
  for (let i = 0; i < n; i += 1) {
    const r = find(i);
    clusterSizes.set(r, (clusterSizes.get(r) || 0) + 1);
  }
  const blocks = [];
  for (const [name, members] of groups) {
    const ordered = members.slice().sort((a, b) => ((clusterSizes.get(find(b)) || 0) - (clusterSizes.get(find(a)) || 0))
      || (score(b) - score(a)) || comps[a].designator.localeCompare(comps[b].designator));
    const padding = BENTO_BLOCKS ? BLOCK_PADDING : 0;
    const titleH = BENTO_BLOCKS ? BLOCK_TITLE_HEIGHT : 0;
    const innerLimit = Math.max(GRID, usableW - padding * 2);
    const preferredW = Math.min(innerLimit, Math.max(GRID, BLOCK_WIDTH - padding * 2));
    let x = padding;
    let rowTop = -padding - titleH;
    let rowH = 0;
    let maxW = 0;
    const local = [];
    for (const i of ordered) {
      const b = comps[i].lbox;
      const w = Math.max(GRID, b.width);
      const h = Math.max(GRID, b.height);
      if (x > padding && x + w > preferredW) { rowTop -= rowH + gapY; x = padding; rowH = 0; }
      local.push({ i, ax: x + w / 2 - b.cx, ay: rowTop - h / 2 - b.cy });
      x += w + gapX;
      rowH = Math.max(rowH, h);
      maxW = Math.max(maxW, x - gapX);
    }
    blocks.push({
      name, members: members.map((i) => comps[i].designator), local,
      width: maxW + padding, height: rowH - rowTop + padding,
      overflow: maxW > innerLimit + 1e-6,
    });
  }
  blocks.sort((a, b) => (b.members.length - a.members.length) || (b.width - a.width) || a.name.localeCompare(b.name));
  let cursorX = left;
  let cursorY = PB.maxY - MARGIN;
  let rowH = 0;
  const outBlocks = [];
  for (const cl of blocks) {
    if (cursorX > left && cursorX + cl.width > right) {
      cursorX = left;
      cursorY -= rowH + clusterGapY;
      rowH = 0;
    }
    const box = {
      minX: cursorX, minY: cursorY - cl.height,
      maxX: cursorX + cl.width, maxY: cursorY,
      width: cl.width, height: cl.height,
    };
    for (const it of cl.local) {
      comps[it.i].x = cursorX + it.ax;
      comps[it.i].y = cursorY + it.ay;
    }
    outBlocks.push({
      name: cl.name, members: cl.members, bbox: box,
      title: { text: cl.name, x: box.minX + BLOCK_PADDING, y: box.maxY - BLOCK_PADDING },
      explicitMembers: cl.members.filter((des) => comps.find((c) => c.designator === des && c.block)),
      overflow: !!cl.overflow,
    });
    cursorX += cl.width + clusterGapX;
    rowH = Math.max(rowH, cl.height);
    if (cl.width > usableW) W.push('一个聚类宽 ' + round(cl.width, 1) + '，超过页面可用宽度 ' + round(usableW, 1) + '（器件过大或页面太小，建议换页或改用 explicit 坐标）');
  }
  const bottom = cursorY - rowH;
  const overflow = bottom < PB.minY + MARGIN || outBlocks.some((b) => b.overflow);
  return {
    used: { left, top: PB.maxY - MARGIN, right, bottom },
    overflow,
    overflowSuggestion: overflow ? '保持当前网格/间距，不静默挤压；请扩大 pageBounds、增大 grid 或拆页（本工具不自动改 A3/多页）' : null,
    clusters: clusterSizes.size,
    blocks: BENTO_BLOCKS ? outBlocks : [],
    gapScale,
  };
}

// ---------- 器件放置与源数据回读校准 ----------
async function placeComponents(ctx, comps, sink) {
  for (const c of comps) {
    const props = Object.keys(c.params).length ? c.params : undefined;
    // v6.0 防御加固：部分立创库器件 name 字段为空时，依次回退 displayName / library / designator，根治 "name 不能为空" 报错
    const resolvedName = String((c.dev && (c.dev.name || c.dev.displayName)) || c.library || c.designator || '').trim();
    if (!resolvedName) throw Object.assign(new Error('器件 ' + c.designator + ' 缺少有效器件名称'), { code: 'PARAM_REQUIRED' });
    const r = await eda.sch_SourcePrimitiveComponent.add({
      projectId: ctx.projectId,
      schematicName: ctx.schematicName,
      pageName: ctx.pageName,
      libraryUuid: c.dev && c.dev.libraryUuid,
      name: resolvedName,
      x: c.x,
      y: c.y,
      designator: c.designator,
      rotation: c.rotation,
      mirror: c.mirror,
      subPartName: c.subPartName,
      properties: props,
    });
    const val = U(r);
    if (!val || !val.primitiveId) throw Object.assign(new Error('放置 ' + c.designator + ' 后 Source API 未返回 primitiveId'), { code: 'CREATE_FAILED' });
    const entry = { comp: c, primitiveId: val.primitiveId, designator: val.designator || c.designator };
    sink.push(entry);
  }
  return sink;
}
async function writeBlockDecorations(ctx, blocks, extraAnnotations) {
  const rectApi = eda.sch_SourcePrimitiveRectangle || eda.SCH_SourcePrimitiveRectangle;
  const textApi = eda.sch_SourcePrimitiveText || eda.SCH_SourcePrimitiveText;
  const canRect = !!(rectApi && typeof rectApi.add === 'function');
  const canText = !!(textApi && typeof textApi.add === 'function');
  if (blocks.length && !canRect) W.push('Bento-lite：当前客户端无 sch_SourcePrimitiveRectangle.add；仅返回 blocks 框坐标，未声称已画框');
  if (blocks.length && !canText) W.push('Bento-lite：当前客户端无 sch_SourcePrimitiveText.add；仅返回 blocks 标题坐标，未声称已写标题');
  for (const b of blocks) {
    b.rectanglePersisted = false;
    b.titlePersisted = false;
    if (canRect) {
      try {
        const r = U(await rectApi.add({
          projectId: ctx.projectId, schematicName: ctx.schematicName, pageName: ctx.pageName,
          x: b.bbox.minX, y: b.bbox.minY, width: b.bbox.width, height: b.bbox.height,
        }));
        if (r && r.primitiveId) {
          createdRects.push({ primitiveId: r.primitiveId, block: b.name });
          b.rectanglePersisted = true;
        } else W.push('Bento-lite：框 ' + b.name + ' 的 Source Rectangle.add 未返回 primitiveId，按未画框报告');
      } catch (e) { W.push('Bento-lite：框 ' + b.name + ' Source 写入失败，按未画框报告：' + msgOf(e)); }
    }
    if (canText) {
      try {
        const r = U(await textApi.add({
          projectId: ctx.projectId, schematicName: ctx.schematicName, pageName: ctx.pageName,
          text: b.title.text, x: b.title.x, y: b.title.y,
        }));
        if (r && r.primitiveId) {
          createdTexts.push({ primitiveId: r.primitiveId, block: b.name });
          b.titlePersisted = true;
        } else W.push('Bento-lite：标题 ' + b.name + ' 的 Source Text.add 未返回 primitiveId，按未写标题报告');
      } catch (e) { W.push('Bento-lite：标题 ' + b.name + ' Source 写入失败，按未写标题报告：' + msgOf(e)); }
    }
    b.rectangleStatus = b.rectanglePersisted ? 'PASS' : 'UNMEASURED';
    b.titleStatus = b.titlePersisted ? 'PASS' : 'UNMEASURED';
  }
  // v6.0：支持原生中文设计注释与功能分区/隔离带框 annotations[]（自动网格吸附）
  const annotations = Array.isArray(extraAnnotations) ? extraAnnotations : (Array.isArray(A.annotations) ? A.annotations : []);
  for (const ann of annotations) {
    if (!ann || typeof ann !== 'object') continue;
    const kind = String(ann.type || (ann.text ? 'text' : 'rect')).toLowerCase();
    const ax = SNAP ? Math.round(num(ann.x, 0) / GRID) * GRID : num(ann.x, 0);
    const ay = SNAP ? Math.round(num(ann.y, 0) / GRID) * GRID : num(ann.y, 0);
    if (kind === 'rect' && canRect && num(ann.width, 0) > 0 && num(ann.height, 0) > 0) {
      try {
        const r = U(await rectApi.add({
          projectId: ctx.projectId, schematicName: ctx.schematicName, pageName: ctx.pageName,
          x: ax, y: ay,
          width: SNAP ? Math.round(num(ann.width, 0) / GRID) * GRID : num(ann.width, 0),
          height: SNAP ? Math.round(num(ann.height, 0) / GRID) * GRID : num(ann.height, 0),
        }));
        if (r && r.primitiveId) createdRects.push({ primitiveId: r.primitiveId, annotation: ann.label || 'rect' });
      } catch (e) { W.push('原理图注释框写入失败：' + msgOf(e)); }
    } else if (kind === 'text' && canText && ann.text) {
      try {
        const r = U(await textApi.add({
          projectId: ctx.projectId, schematicName: ctx.schematicName, pageName: ctx.pageName,
          text: String(ann.text), x: ax, y: ay,
        }));
        if (r && r.primitiveId) createdTexts.push({ primitiveId: r.primitiveId, text: String(ann.text) });
      } catch (e) { W.push('原理图中文注释写入失败：' + msgOf(e)); }
    }
  }
}
async function waitPersist(ctx, label) {
  try {
    const r = await eda.sch_SourceDocument.waitForPersistReady({ projectId: ctx.projectId, timeoutMs: 120000 });
    return { ok: !!r, label };
  } catch (e) {
    W.push('waitForPersistReady(' + label + '): ' + msgOf(e));
    return { ok: false, label, error: msgOf(e) };
  }
}
async function readBack(added, comps) {
  const actuals = [];
  for (const a of added) {
    const c = a.comp;
    const expectPins = c.geom && Array.isArray(c.geom.pins) ? c.geom.pins.length : null;
    let got = null;
    let lastErr = null;
    for (let k = 0; k < 10; k += 1) {
      try { got = U(await eda.sch_SourcePrimitiveComponent.get({ projectId: a.ctx ? a.ctx.projectId : undefined, schematicName: a.ctx ? a.ctx.schematicName : undefined, pageName: a.ctx ? a.ctx.pageName : undefined, primitiveId: a.primitiveId })); }
      catch (e) { lastErr = e; }
      if (got && got.primitiveId) {
        const pinN = Array.isArray(got.pins) ? got.pins.length : 0;
        if (expectPins == null || expectPins === 0 || pinN > 0 || k >= 9) break;
      }
      await sleep(400);
    }
    if (!got || !got.primitiveId) {
      throw Object.assign(new Error('回读器件 ' + c.designator + ' 失败: ' + (lastErr ? msgOf(lastErr) : 'Source API 未返回数据')), { code: 'READBACK_FAILED' });
    }
    if (expectPins != null && expectPins > 0 && (!Array.isArray(got.pins) || !got.pins.length)) {
      throw Object.assign(new Error('器件 ' + c.designator + ' 的引脚数据回读为空（符号几何有 ' + expectPins + ' 个引脚）：Source 数据可能尚未落盘，或客户端版本不匹配'), { code: 'READBACK_FAILED' });
    }
    if (String(got.designator || '').toUpperCase() !== c.designator.toUpperCase()) {
      W.push('位号在放置后被内部改为 ' + got.designator + '（原 ' + c.designator + '）');
    }
    if (typeof got.x === 'number' && Math.abs(got.x - c.x) > 0.5) W.push('器件 ' + c.designator + ' 的 x 由 ' + c.x + ' 变成 ' + got.x);
    if (typeof got.y === 'number' && Math.abs(got.y - c.y) > 0.5) W.push('器件 ' + c.designator + ' 的 y 由 ' + c.y + ' 变成 ' + got.y);
    actuals.push({
      comp: c, primitiveId: got.primitiveId, designator: got.designator || c.designator,
      x: got.x, y: got.y, rotation: got.rotation, mirror: got.mirror, pins: Array.isArray(got.pins) ? got.pins : [],
    });
  }
  return actuals;
}
// 写完后用「打开图页 → sch_Netlist.getNetlist('JLCEDA')」回读真实网表，
// 逐引脚核对「规格中应连的网络」以及「规格中未列出的引脚是否被意外连上」。
// Source API 本身没有可用的连通性查询（sch_SourceNet.getConnections / sch_SourceDrc.check 尚未实现），
// 所以这是一个可选但默认开启的强校验；客户端没有画布/网表接口时只跳过并返回 attempted:false。
async function verifyNetlist(ctx, comps, resolvedNets) {
  const result = {
    attempted: false, ok: null, source: 'sch_Netlist.getNetlist("JLCEDA")',
    expectedComponents: comps.length, expectedNets: resolvedNets.length,
    checkedComponents: 0, checkedPins: 0, matchedPins: 0,
    mismatches: [], unexpected: [], missingComponents: [], unverifiable: [],
  };
  const expected = new Map();
  for (const net of resolvedNets) {
    for (const p of net.pins) {
      expected.set(String(p.comp.designator).toUpperCase() + '|' + String(p.pin.pinNumber), net.name);
    }
  }
  const ctrl = eda.dmt_EditorControl;
  const netApi = eda.sch_Netlist || eda.SCH_Netlist;
  if (!ctrl || typeof ctrl.openDocument !== 'function' || !netApi || typeof netApi.getNetlist !== 'function') {
    result.error = '当前客户端没有 dmt_EditorControl.openDocument 或 sch_Netlist.getNetlist';
    return result;
  }
  result.attempted = true;
  try {
    const tab = await ctrl.openDocument(ctx.pageUuid);
    if (!tab) { result.error = 'openDocument 返回 undefined'; return result; }
    if (typeof ctrl.activateDocument === 'function') result.activated = await ctrl.activateDocument(tab);
    if (typeof ctrl.waitForDocumentReady === 'function') {
      result.ready = await ctrl.waitForDocumentReady(ctx.pageUuid, VERIFY_TIMEOUT_MS);
      if (!result.ready) result.note = 'waitForDocumentReady 超时，仍尝试读取网表';
    }
    await sleep(300);
    let text = null;
    let lastGetErr = null;
    for (let k = 0; k < 5; k += 1) {
      try { text = await netApi.getNetlist('JLCEDA'); }
      catch (e) { lastGetErr = e; text = null; }
      if (text && String(text).trim()) break;
      await sleep(400);
    }
    if (!text) {
      result.error = '读取网表失败或网表为空' + (lastGetErr ? ': ' + msgOf(lastGetErr) : '');
      return result;
    }
    let j = null;
    try { j = JSON.parse(text); }
    catch (e) { result.error = '网表不是合法 JSON: ' + msgOf(e); return result; }
    const rawComps = j && j.components;
    const list = Array.isArray(rawComps) ? rawComps : (isObj(rawComps) ? Object.values(rawComps) : []);
    const byDes = new Map();
    for (const nc of list) {
      const des = nc && nc.props && nc.props.Designator;
      if (des) byDes.set(String(des).trim().toUpperCase(), nc);
    }
    for (const c of comps) {
      const des = c.designator;
      const nc = byDes.get(String(des).trim().toUpperCase());
      if (!nc) { result.missingComponents.push(des); continue; }
      result.checkedComponents += 1;
      const pim = nc.pinInfoMap || {};
      const actualPins = c.actual && Array.isArray(c.actual.pins) ? c.actual.pins : [];
      const pinCounts = new Map();
      for (const p of actualPins) pinCounts.set(String(p.pinNumber), (pinCounts.get(String(p.pinNumber)) || 0) + 1);
      const seenPins = new Set();
      for (const p of actualPins) {
        const pn = String(p.pinNumber);
        if (seenPins.has(pn)) continue;
        seenPins.add(pn);
        // 同一器件出现多个同号引脚（如多个 GND 脚共用编号的符号）时，网表的 pinInfoMap 无法区分，
        // 这种情况只列入 unverifiable，不据此判错，避免误报。
        if ((pinCounts.get(pn) || 0) > 1) {
          result.unverifiable.push(des + '.' + pn + '（同号引脚，无法按编号核对）');
          continue;
        }
        let info = pim[pn];
        if (!info) {
          for (const v of Object.values(pim)) {
            if (v && String(v.number) === pn) { info = v; break; }
          }
        }
        // 兼容另一种网表结构：官方文档写连接关系在 components[].pins（本机 4.1.128 实际是 pinInfoMap）。
        // 字段名可能是 number / pinNumber / pin；没有 pinInfoMap 或按号查不到时再尝试这里。
        if (!info) {
          const pinList = Array.isArray(nc.pins) ? nc.pins : (isObj(nc.pins) ? Object.values(nc.pins) : []);
          for (const v of pinList) {
            if (!v) continue;
            const vn = (v.number != null) ? v.number : (v.pinNumber != null ? v.pinNumber : v.pin);
            if (vn != null && String(vn) === pn) { info = v; break; }
          }
        }
        const actualNet = info ? String(info.net || '') : '';
        const expNet = expected.get(String(des).toUpperCase() + '|' + pn) || '';
        result.checkedPins += 1;
        if (normNetName(actualNet) === normNetName(expNet)) result.matchedPins += 1;
        else if (!normNetName(expNet) && normNetName(actualNet)) {
          result.unexpected.push({ designator: des, pin: pn, pinName: p.pinName || '', expected: '(未连接)', actual: actualNet });
        } else {
          result.mismatches.push({ designator: des, pin: pn, pinName: p.pinName || '', expected: expNet || '(未连接)', actual: actualNet || '(未连接)' });
        }
      }
    }
    result.ok = result.mismatches.length === 0 && result.unexpected.length === 0 && result.missingComponents.length === 0;
    result.summary = '核对 ' + result.checkedComponents + '/' + comps.length + ' 个器件、' + result.checkedPins + ' 个引脚；一致 ' + result.matchedPins + '，不一致 ' + result.mismatches.length + '，意外连接 ' + result.unexpected.length + '，缺失器件 ' + result.missingComponents.length;
    return result;
  } catch (e) {
    result.error = msgOf(e);
    result.errorCode = codeOf(e);
    return result;
  }
}
function calibrate(comp, actual) {
  const geom = comp.geom;
  if (!geom || !Array.isArray(geom.pins) || !geom.pins.length) return { ok: false, variant: XFORM0, pairs: 0, rms: null, reason: 'no-local-pins' };
  const pairs = [];
  for (const lp of geom.pins) {
    const ap = actual.pins.find((p) => String(p.pinNumber) === String(lp.pinNumber));
    if (ap && typeof ap.x === 'number' && typeof ap.y === 'number') pairs.push({ lp, ap });
  }
  if (pairs.length < 2) return { ok: false, variant: XFORM0, pairs: pairs.length, rms: null, reason: 'not-enough-pins' };
  let best = null;
  for (const v of variantsFor(actual.rotation, actual.mirror)) {
    let sum = 0;
    for (const pr of pairs) {
      const q = xfApply({ x: pr.lp.x, y: pr.lp.y }, actual.rotation, actual.mirror, v);
      const ex = actual.x + q.x - pr.ap.x;
      const ey = actual.y + q.y - pr.ap.y;
      sum += ex * ex + ey * ey;
    }
    const rms = Math.sqrt(sum / pairs.length);
    if (!best || rms < best.rms) best = { v, rms };
  }
  const ok = !!best && best.rms <= 1.5;
  return { ok, variant: best ? best.v : XFORM0, pairs: pairs.length, rms: best ? best.rms : null, reason: ok ? 'ok' : 'rms-too-large' };
}
function actualBodyBox(comp, actual, calib) {
  const g = comp.geom;
  if (g && g.bodyBBox) {
    const useDefault = actual.rotation % 180 === 0 && !actual.mirror;
    if (calib && (calib.ok || useDefault)) {
      const v = (calib && calib.ok) ? calib.variant : XFORM0;
      const rel = geomRelBox(g, 'bodyBBox', actual.rotation, actual.mirror, v);
      if (rel) return shiftBox(rel, actual.x, actual.y);
    }
  }
  // 退化：用实际引脚包围盒当作器件占位（没有本体几何时更保守）；会把引脚当障碍，但引线从连接点向外引出不受影响。
  const pb = boxOfPins(actual.pins);
  if (pb) return pb;
  return { minX: actual.x - 20, minY: actual.y - 20, maxX: actual.x + 20, maxY: actual.y + 20, width: 40, height: 40, cx: actual.x, cy: actual.y };
}
function primaryDir(pin, body) {
  if (!body) return 'right';
  const out = [];
  if (pin.x < body.minX - 1e-6) out.push({ dir: 'left', d: body.minX - pin.x });
  if (pin.x > body.maxX + 1e-6) out.push({ dir: 'right', d: pin.x - body.maxX });
  if (pin.y < body.minY - 1e-6) out.push({ dir: 'bottom', d: body.minY - pin.y });
  if (pin.y > body.maxY + 1e-6) out.push({ dir: 'top', d: pin.y - body.maxY });
  if (out.length) {
    out.sort((a, b) => b.d - a.d);
    return out[0].dir;
  }
  // 连接点在本体内部（少见）：找最近边，角点优先按 x 方向。
  const cand = [
    { dir: 'left', d: Math.abs(pin.x - body.minX) },
    { dir: 'right', d: Math.abs(pin.x - body.maxX) },
    { dir: 'bottom', d: Math.abs(pin.y - body.minY) },
    { dir: 'top', d: Math.abs(pin.y - body.maxY) },
  ].sort((a, b) => a.d - b.d);
  return cand[0].dir;
}

// ---------- 引线/避障/A* ----------
function pinPointsOf(comps) {
  const out = [];
  for (const c of comps) {
    for (const p of c.actual.pins) if (typeof p.x === 'number' && typeof p.y === 'number') out.push({ x: p.x, y: p.y, comp: c, pin: p });
  }
  return out;
}
function segmentClear(p0, p1, bodyBoxes, pinPts, opt) {
  const opts = opt || {};
  const skipStart = opts.skipStart !== false;
  const skipEnd = opts.skipEnd !== false;
  const len = Math.hypot(p1.x - p0.x, p1.y - p0.y);
  const samples = Math.max(4, Math.ceil(len / 5));
  for (let k = 1; k < samples; k += 1) {
    const t = k / samples;
    const x = p0.x + (p1.x - p0.x) * t;
    const y = p0.y + (p1.y - p0.y) * t;
    for (const b of bodyBoxes) if (pointInBox(x, y, b, opts.bodyEps || 0)) return false;
    for (const pp of pinPts) {
      if (Math.abs(pp.x - p0.x) < 1.5 && Math.abs(pp.y - p0.y) < 1.5) continue;
      if (skipEnd && Math.abs(pp.x - p1.x) < 1.5 && Math.abs(pp.y - p1.y) < 1.5) continue;
      if (Math.abs(pp.x - x) < 0.75 && Math.abs(pp.y - y) < 0.75) return false;
    }
  }
  return true;
}
function chooseStub(pin, comp, bodyBoxes, pinPts, lengths) {
  const primary = primaryDir(pin, comp.bodyBox);
  const dirs = dirsAround(primary);
  for (const dir of dirs) {
    const v = DIR[dir];
    for (const len of lengths) {
      const end = { x: pin.x + v.dx * len, y: pin.y + v.dy * len };
      if (segmentClear(pin, end, bodyBoxes, pinPts, { bodyEps: 0 })) {
        return { dir, len, x: end.x, y: end.y, forced: false };
      }
    }
  }
  const v = DIR[primary];
  const len = lengths[0];
  return { dir: primary, len, x: pin.x + v.dx * len, y: pin.y + v.dy * len, forced: true };
}
function gridBaseX(pin, dir, k, origin, grid) {
  if (dir === 'left') return origin + Math.floor((pin.x - origin) / grid) * grid - k * grid;
  if (dir === 'right') return origin + Math.ceil((pin.x - origin) / grid) * grid + k * grid;
  return null;
}
function gridBaseY(pin, dir, k, origin, grid) {
  if (dir === 'bottom') return origin + Math.floor((pin.y - origin) / grid) * grid - k * grid;
  if (dir === 'top') return origin + Math.ceil((pin.y - origin) / grid) * grid + k * grid;
  return null;
}
function gridCrossCandidates(v, origin, grid) {
  const a = origin + Math.floor((v - origin) / grid) * grid;
  const b = origin + Math.ceil((v - origin) / grid) * grid;
  const c = origin + Math.round((v - origin) / grid) * grid;
  return Array.from(new Set([c, a, b]));
}
function chooseLead(pin, comp, bodyBoxes, pinPts, opt) {
  const primary = primaryDir(pin, comp.bodyBox);
  const dirs = dirsAround(primary);
  const grid = opt.grid;
  const x0 = opt.minX;
  const y0 = opt.minY;
  for (const dir of dirs) {
    for (let k = 1; k <= 4; k += 1) {
      if (dir === 'left' || dir === 'right') {
        const xLead = gridBaseX(pin, dir, k, x0, grid);
        if (xLead < opt.minX - 1e-6 || xLead > opt.maxX + 1e-6) continue;
        for (const yLead of gridCrossCandidates(pin.y, y0, grid)) {
          if (yLead < y0 - 1e-6 || yLead > opt.maxY + 1e-6) continue;
          const corner = { x: xLead, y: pin.y };
          const end = { x: xLead, y: yLead };
          if (!segmentClear(pin, corner, bodyBoxes, pinPts, { bodyEps: 0 })) continue;
          if (Math.abs(corner.y - end.y) > 1e-6 && !segmentClear(corner, end, bodyBoxes, pinPts, { bodyEps: 0 })) continue;
          if (pinPts.some((pp) => Math.abs(pp.x - end.x) < 0.6 && Math.abs(pp.y - end.y) < 0.6)) continue;
          return { dir, points: cleanPoly([pin, corner, end]), point: end };
        }
      } else {
        const yLead = gridBaseY(pin, dir, k, y0, grid);
        if (yLead < y0 - 1e-6 || yLead > opt.maxY + 1e-6) continue;
        for (const xLead of gridCrossCandidates(pin.x, x0, grid)) {
          if (xLead < x0 - 1e-6 || xLead > opt.maxX + 1e-6) continue;
          const corner = { x: pin.x, y: yLead };
          const end = { x: xLead, y: yLead };
          if (!segmentClear(pin, corner, bodyBoxes, pinPts, { bodyEps: 0 })) continue;
          if (Math.abs(corner.x - end.x) > 1e-6 && !segmentClear(corner, end, bodyBoxes, pinPts, { bodyEps: 0 })) continue;
          if (pinPts.some((pp) => Math.abs(pp.x - end.x) < 0.6 && Math.abs(pp.y - end.y) < 0.6)) continue;
          return { dir, points: cleanPoly([pin, corner, end]), point: end };
        }
      }
    }
  }
  return null;
}
function makeHeap() {
  const a = [];
  return {
    push(x) {
      a.push(x);
      let i = a.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (a[p].f <= a[i].f) break;
        const tmp = a[p]; a[p] = a[i]; a[i] = tmp;
        i = p;
      }
    },
    pop() {
      if (!a.length) return null;
      const top = a[0];
      const last = a.pop();
      if (a.length) {
        a[0] = last;
        let i = 0;
        for (;;) {
          const l = i * 2 + 1;
          const r = l + 1;
          let m = i;
          if (l < a.length && a[l].f < a[m].f) m = l;
          if (r < a.length && a[r].f < a[m].f) m = r;
          if (m === i) break;
          const tmp = a[i]; a[i] = a[m]; a[m] = tmp;
          i = m;
        }
      }
      return top;
    },
    size() { return a.length; },
  };
}
function buildRouter(cxt, comps, wireUse) {
  const cols = Math.floor((PB.maxX - PB.minX) / GRID) + 1;
  const rows = Math.floor((PB.maxY - PB.minY) / GRID) + 1;
  if (cols * rows > 900000) throw Object.assign(new Error('页面路由网格过大（' + cols + 'x' + rows + '）：请缩小 pageBounds 或增大 grid'), { code: 'INVALID_ARGS' });
  const blocked = new Set();
  const idxOf = (x, y) => Math.round((x - PB.minX) / GRID) + Math.round((y - PB.minY) / GRID) * cols;
  const coordOf = (idx) => {
    const i = idx % cols;
    const j = Math.floor(idx / cols);
    return { x: PB.minX + i * GRID, y: PB.minY + j * GRID };
  };
  const cellOfPoint = (p) => {
    const i = Math.round((p.x - PB.minX) / GRID);
    const j = Math.round((p.y - PB.minY) / GRID);
    if (i < 0 || j < 0 || i >= cols || j >= rows) return -1;
    return i + j * cols;
  };
  // 器件本体：向外扩半个网格，避免导线贴边；起终点例外，见 astar。
  for (const c of comps) {
    const b = c.bodyBox;
    if (!b) continue;
    const ex = { minX: b.minX - GRID * 0.5, maxX: b.maxX + GRID * 0.5, minY: b.minY - GRID * 0.5, maxY: b.maxY + GRID * 0.5 };
    const i0 = Math.max(0, Math.ceil((ex.minX - PB.minX) / GRID));
    const i1 = Math.min(cols - 1, Math.floor((ex.maxX - PB.minX) / GRID));
    const j0 = Math.max(0, Math.ceil((ex.minY - PB.minY) / GRID));
    const j1 = Math.min(rows - 1, Math.floor((ex.maxY - PB.minY) / GRID));
    for (let j = j0; j <= j1; j += 1) for (let i = i0; i <= i1; i += 1) blocked.add(i + j * cols);
  }
  // 所有引脚点也占用最近网格点，防止走线穿过（源 API 不会在穿过时自动连，但视觉上不可接受）。
  for (const c of comps) for (const p of c.actual.pins) {
    const cell = cellOfPoint(p);
    if (cell >= 0) blocked.add(cell);
  }
  const astar = (start, goal) => {
    const sc = cellOfPoint(start);
    const gc = cellOfPoint(goal);
    if (sc < 0 || gc < 0) return null;
    if (sc === gc) return [start];
    if (Math.abs(start.x - (PB.minX + (sc % cols) * GRID)) > 1e-6 || Math.abs(start.y - (PB.minY + Math.floor(sc / cols) * GRID)) > 1e-6) return null;
    if (Math.abs(goal.x - (PB.minX + (gc % cols) * GRID)) > 1e-6 || Math.abs(goal.y - (PB.minY + Math.floor(gc / cols) * GRID)) > 1e-6) return null;
    const nodes = cols * rows;
    const gScore = new Float64Array(nodes * 5).fill(Infinity);
    const parent = new Int32Array(nodes * 5).fill(-1);
    const closed = new Uint8Array(nodes * 5);
    const heap = makeHeap();
    const sState = sc * 5 + 4;
    const gi = gc % cols;
    const gj = Math.floor(gc / cols);
    const h = (cell) => Math.abs((cell % cols) - gi) + Math.abs(Math.floor(cell / cols) - gj);
    gScore[sState] = 0;
    heap.push({ f: h(sc), g: 0, state: sState, cell: sc });
    const DX = [1, 0, -1, 0];
    const DY = [0, 1, 0, -1];
    const TURN = 0.6;
    const OVERLAP = 0.4;
    while (heap.size()) {
      const item = heap.pop();
      if (closed[item.state]) continue;
      closed[item.state] = 1;
      if (item.cell === gc) {
        const rev = [];
        let st = item.state;
        while (st >= 0) {
          const cell = Math.floor(st / 5);
          const i = cell % cols;
          const j = Math.floor(cell / cols);
          rev.push({ x: round(PB.minX + i * GRID), y: round(PB.minY + j * GRID) });
          if (st === sState) break;
          st = parent[st];
        }
        rev.reverse();
        return rev;
      }
      const ci = item.cell % cols;
      const cj = Math.floor(item.cell / cols);
      const dir = item.state % 5;
      for (let d = 0; d < 4; d += 1) {
        const ni = ci + DX[d];
        const nj = cj + DY[d];
        if (ni < 0 || nj < 0 || ni >= cols || nj >= rows) continue;
        const ncell = ni + nj * cols;
        if (blocked.has(ncell) && ncell !== sc && ncell !== gc) continue;
        const nState = ncell * 5 + d;
        const step = 1 + (dir !== 4 && dir !== d ? TURN : 0) + (wireUse.has(ncell) ? OVERLAP : 0);
        const ng = item.g + step;
        if (ng < gScore[nState]) {
          gScore[nState] = ng;
          parent[nState] = item.state;
          heap.push({ f: ng + h(ncell), g: ng, state: nState, cell: ncell });
        }
      }
    }
    return null;
  };
  const markPolyUse = (poly) => {
    for (const p of poly) {
      const cell = cellOfPoint(p);
      if (cell >= 0) wireUse.set(cell, (wireUse.get(cell) || 0) + 1);
    }
  };
  return { astar, markPolyUse, idxOf, blocked, cols, rows };
}
function checkPolyAxis(pts) {
  for (let i = 1; i < pts.length; i += 1) {
    const a = pts[i - 1];
    const b = pts[i];
    if (Math.abs(a.x - b.x) > 1e-6 && Math.abs(a.y - b.y) > 1e-6) return false;
  }
  return true;
}

// 在任何 Source 写入前，用库符号几何预测放置后的引脚和本体，完成布局/连线碰撞门禁。
// 放置后仍按原流程 component.get 回读；预测与实测不一致时会用实际引脚重新规划并复核。
function predictComponentGeometry(comps) {
  for (const c of comps) {
    const pins = c.geom && Array.isArray(c.geom.pins) ? c.geom.pins.map((p) => {
      const q = xfApply({ x: p.x, y: p.y }, c.rotation, c.mirror, XFORM0);
      return Object.assign({}, p, { x: c.x + q.x, y: c.y + q.y });
    }) : [];
    c.actual = {
      primitiveId: null, designator: c.designator, x: c.x, y: c.y,
      rotation: c.rotation, mirror: c.mirror, pins,
    };
    c.bodyBox = actualBodyBox(c, c.actual, { ok: true, variant: XFORM0 });
    c.pinBox = boxOfPins(pins);
  }
}

function segmentIntersectsBox(a, b, box, eps) {
  const e = num(eps, 0);
  const minX = box.minX - e, maxX = box.maxX + e, minY = box.minY - e, maxY = box.maxY + e;
  let t0 = 0, t1 = 1;
  const dx = b.x - a.x, dy = b.y - a.y;
  const checks = [[-dx, a.x - minX], [dx, maxX - a.x], [-dy, a.y - minY], [dy, maxY - a.y]];
  for (const pair of checks) {
    const p = pair[0], q = pair[1];
    if (Math.abs(p) < 1e-12) { if (q < 0) return false; continue; }
    const r = q / p;
    if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; }
    else { if (r < t0) return false; if (r < t1) t1 = r; }
  }
  return true;
}
function pointSegmentDistance(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  if (l2 < 1e-12) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}
function pointBoxOf(p) { return { x: p.x, y: p.y }; }
function boxData(b) {
  return b ? { minX: round(b.minX), minY: round(b.minY), maxX: round(b.maxX), maxY: round(b.maxY) } : null;
}
function collisionItem(type, message, objects, coordinates) {
  return { type, message, objects, coordinates: coordinates || null };
}
function componentFullBox(c) {
  return {
    minX: c.x + c.lbox.minX, minY: c.y + c.lbox.minY,
    maxX: c.x + c.lbox.maxX, maxY: c.y + c.lbox.maxY,
  };
}
// 位号/值没有可靠的 Source 文字实测 bbox：这里按 10 单位字高、平均每字符 7 单位宽，
// 位号放在 fullBBox 上方 4 单位、值放在下方 18 单位做保守估算。估算只产生 warning，绝不冒充实测。
function estimatedAttributeBoxes(c) {
  const b = componentFullBox(c);
  const out = [];
  const make = (kind, text, y, below) => {
    const width = Math.max(14, String(text).length * 7 + 4);
    const height = 14;
    const cx = (b.minX + b.maxX) / 2;
    const maxY = below ? y + height : y + height;
    out.push({ kind, text: String(text), owner: c.designator, estimated: true, box: { minX: cx - width / 2, maxX: cx + width / 2, minY: y, maxY } });
  };
  make('designator', c.designator, b.maxY + 4, false);
  if (c.value) make('value', c.value, b.minY - 18, true);
  return out;
}
function annotationBox(net, stub, isFlag) {
  const x = stub.to.x, y = stub.to.y;
  if (isFlag) {
    const sx = stub.dir === 'left' || stub.dir === 'right' ? 24 : 20;
    const sy = stub.dir === 'top' || stub.dir === 'bottom' ? 24 : 20;
    return { minX: x - (stub.dir === 'left' ? sx : 0), maxX: x + (stub.dir === 'right' ? sx : 0), minY: y - (stub.dir === 'bottom' ? sy : 0), maxY: y + (stub.dir === 'top' ? sy : 0) };
  }
  const width = Math.max(24, net.name.length * 7 + 6), height = 16;
  if (stub.dir === 'left') return { minX: x - width, maxX: x, minY: y - height / 2, maxY: y + height / 2 };
  if (stub.dir === 'right') return { minX: x, maxX: x + width, minY: y - height / 2, maxY: y + height / 2 };
  if (stub.dir === 'bottom') return { minX: x - width / 2, maxX: x + width / 2, minY: y - height, maxY: y };
  return { minX: x - width / 2, maxX: x + width / 2, minY: y, maxY: y + height };
}
function buildCollisionReport(comps, resolvedNets, plan, layoutInfo) {
  const errors = [], warnings = [], unmeasured = [];
  const report = {
    gate: COLLISION_GATE,
    errors, warnings, unmeasured,
    estimation: '器件/导线使用符号几何；位号、值、标签和电源符号 bbox 为规则估算，估算≠Source 实测，估算项仅 warning',
    counts: {},
  };
  if (COLLISION_GATE === 'off') {
    report.skipped = true;
    report.counts = { errors: 0, warnings: 0, detectedErrors: 0 };
    return report;
  }
  const fullBoxes = comps.map((c) => ({ comp: c, box: componentFullBox(c) }));
  for (let i = 0; i < fullBoxes.length; i += 1) for (let j = i + 1; j < fullBoxes.length; j += 1) {
    const a = fullBoxes[i], b = fullBoxes[j];
    if (boxesOverlap(a.box, b.box, 0)) errors.push(collisionItem('component-overlap',
      '器件 bbox 重叠：' + a.comp.designator + ' × ' + b.comp.designator,
      [a.comp.designator, b.comp.designator], { a: boxData(a.box), b: boxData(b.box) }));
  }
  const pinOwners = new Map();
  for (const c of comps) for (const p of (c.actual && c.actual.pins) || []) {
    pinOwners.set(c.designator + '|' + (p.pinId || (p.pinNumber + '|' + p.pinName)), { comp: c, pin: p, net: null });
  }
  for (const net of resolvedNets) for (const p of net.pins) {
    for (const rec of pinOwners.values()) {
      if (rec.comp === p.comp && String(rec.pin.pinNumber) === String(p.pin.pinNumber)
        && String(rec.pin.pinName || '') === String(p.pin.pinName || '')) rec.net = net.name;
    }
  }
  const wires = [];
  const annotations = [];
  for (const entry of plan) {
    entry.legs.forEach((leg, li) => {
      for (let i = 1; i < leg.poly.length; i += 1) wires.push({ id: entry.net.name + ':leg' + li + ':' + i, net: entry.net.name, a: leg.poly[i - 1], b: leg.poly[i] });
    });
    entry.stubs.forEach((stub, si) => {
      const wire = { id: entry.net.name + ':stub' + si, net: entry.net.name, a: stub.from, b: stub.to };
      wires.push(wire);
      annotations.push({ net: entry.net.name, kind: entry.mode === 'flags' ? 'power-flag' : 'net-label', stub, wireId: wire.id, box: annotationBox(entry.net, stub, entry.mode === 'flags') });
    });
  }
  const seenWireBody = new Set(), seenWirePin = new Set();
  for (const w of wires) {
    for (const c of comps) {
      if (!c.bodyBox || !segmentIntersectsBox(w.a, w.b, c.bodyBox, 0)) continue;
      const key = w.id + '|' + c.designator;
      if (seenWireBody.has(key)) continue;
      seenWireBody.add(key);
      warnings.push(collisionItem('wire-component', '导线穿过器件：' + w.net + ' × ' + c.designator,
        [w.id, c.designator], { wire: { a: pointBoxOf(w.a), b: pointBoxOf(w.b) }, component: boxData(c.bodyBox) }));
    }
    for (const rec of pinOwners.values()) {
      if (rec.net === w.net || pointSegmentDistance(rec.pin, w.a, w.b) > 0.75) continue;
      const key = w.id + '|' + rec.comp.designator + '.' + rec.pin.pinNumber;
      if (seenWirePin.has(key)) continue;
      seenWirePin.add(key);
      errors.push(collisionItem('wire-foreign-pin', '导线穿异网/未连接引脚：' + w.net + ' × ' + rec.comp.designator + '.' + rec.pin.pinNumber + (rec.net ? '(' + rec.net + ')' : '(未连接)'),
        [w.id, rec.comp.designator + '.' + rec.pin.pinNumber], { wire: { a: pointBoxOf(w.a), b: pointBoxOf(w.b) }, pin: { x: rec.pin.x, y: rec.pin.y, net: rec.net } }));
    }
  }
  for (const a of annotations) {
    for (const c of comps) {
      if (c.bodyBox && boxesOverlap(a.box, c.bodyBox, 0)) warnings.push(collisionItem(a.kind + '-component',
        (a.kind === 'power-flag' ? '电源符号' : '网络标签') + '与器件重叠：' + a.net + ' × ' + c.designator,
        [a.net, c.designator], { annotation: boxData(a.box), component: boxData(c.bodyBox), estimated: true }));
    }
    for (const w of wires) {
      if (w.id === a.wireId || !segmentIntersectsBox(w.a, w.b, a.box, 0)) continue;
      warnings.push(collisionItem(a.kind + '-wire',
        (a.kind === 'power-flag' ? '电源符号' : '网络标签') + '与导线重叠：' + a.net + ' × ' + w.id,
        [a.net, w.id], { annotation: boxData(a.box), wire: { a: pointBoxOf(w.a), b: pointBoxOf(w.b) }, estimated: true }));
    }
  }
  const attrs = comps.flatMap(estimatedAttributeBoxes);
  for (const a of attrs) {
    for (const c of comps) {
      if (c.designator !== a.owner && boxesOverlap(a.box, componentFullBox(c), 0)) warnings.push(collisionItem('attribute-component-estimated',
        '位号/值估算 bbox 与器件重叠：' + a.owner + '.' + a.kind + ' × ' + c.designator,
        [a.owner + '.' + a.kind, c.designator], { attribute: boxData(a.box), component: boxData(componentFullBox(c)), estimated: true }));
    }
    for (const w of wires) {
      if (segmentIntersectsBox(w.a, w.b, a.box, 0)) warnings.push(collisionItem('attribute-wire-estimated',
        '位号/值估算 bbox 与导线重叠：' + a.owner + '.' + a.kind + ' × ' + w.id,
        [a.owner + '.' + a.kind, w.id], { attribute: boxData(a.box), wire: { a: pointBoxOf(w.a), b: pointBoxOf(w.b) }, estimated: true }));
    }
  }
  for (let i = 0; i < attrs.length; i += 1) for (let j = i + 1; j < attrs.length; j += 1) {
    if (attrs[i].owner !== attrs[j].owner && boxesOverlap(attrs[i].box, attrs[j].box, 0)) warnings.push(collisionItem('attribute-attribute-estimated',
      '位号/值估算 bbox 相互重叠：' + attrs[i].owner + '.' + attrs[i].kind + ' × ' + attrs[j].owner + '.' + attrs[j].kind,
      [attrs[i].owner + '.' + attrs[i].kind, attrs[j].owner + '.' + attrs[j].kind], { a: boxData(attrs[i].box), b: boxData(attrs[j].box), estimated: true }));
  }
  const blocks = (layoutInfo && layoutInfo.blocks) || [];
  for (let i = 0; i < blocks.length; i += 1) {
    const b = blocks[i].bbox;
    if (b.minX < PB.minX || b.maxX > PB.maxX || b.minY < PB.minY || b.maxY > PB.maxY) errors.push(collisionItem('block-out-of-page',
      '功能框超出 pageBounds：' + blocks[i].name, [blocks[i].name], { block: boxData(b), pageBounds: boxData(PB) }));
    for (let j = i + 1; j < blocks.length; j += 1) {
      if (boxesOverlap(b, blocks[j].bbox, 0)) errors.push(collisionItem('block-overlap',
        '功能框重叠：' + blocks[i].name + ' × ' + blocks[j].name, [blocks[i].name, blocks[j].name], { a: boxData(b), b: boxData(blocks[j].bbox) }));
    }
  }
  for (const c of comps) {
    if (!c.geom || !Array.isArray(c.geom.pins)) unmeasured.push(c.designator + '：缺库符号几何，预测碰撞覆盖不完整，需 Source 回读后复核');
  }
  report.counts = {
    detectedErrors: errors.length,
    componentOverlaps: errors.filter((e) => e.type === 'component-overlap').length,
    wireForeignPins: errors.filter((e) => e.type === 'wire-foreign-pin').length,
    wireComponents: warnings.filter((e) => e.type === 'wire-component').length,
    annotationCollisions: warnings.filter((e) => /^(net-label|power-flag)-/.test(e.type)).length,
    estimatedAttributeCollisions: warnings.filter((e) => /^attribute-/.test(e.type)).length,
    blockErrors: errors.filter((e) => /^block-/.test(e.type)).length,
  };
  return report;
}
function applyCollisionPolicy(report, layoutMode) {
  // explicit 未显式要求 error 时永不打回用户坐标；collisionGate:'error' 可用于主动严格验收。
  const demote = COLLISION_GATE === 'warn' || (layoutMode === 'explicit' && O.collisionGate == null);
  if (demote && report.errors.length) {
    for (const e of report.errors) report.warnings.push(Object.assign({}, e, { demotedFromError: true, severity: 'warning' }));
    report.errors = [];
  }
  report.effectiveGate = report.errors.length ? 'error' : (demote ? 'warn' : COLLISION_GATE);
  report.counts.errors = report.errors.length;
  report.counts.warnings = report.warnings.length;
  return report;
}

function buildWiringPlan(comps, nets) {
  const pinOwner = new Map();
  const resolvedNets = [];
  for (const net of nets) {
    const pins = [];
    const seen = new Set();
    for (const ref of net.pins) {
      const c = comps[ref.compIdx];
      const pin = findPinByRef(c.actual.pins, ref.pinRef);
      if (!pin) {
        if (!c.actual.pins.length && c.geom == null) continue;
        throw Object.assign(new Error('器件 ' + c.designator + ' 上找不到引脚 "' + ref.pinRef + '"；' + formatPinSuggestions(c.actual.pins, ref.pinRef)), { code: 'PIN_NOT_FOUND' });
      }
      const pk = (c.actual.primitiveId || c.designator) + '|' + (pin.pinId != null ? pin.pinId : (pin.pinNumber + '|' + pin.pinName));
      const prev = pinOwner.get(pk);
      if (prev && prev !== net.name) throw Object.assign(new Error('引脚 ' + c.designator + '.' + ref.pinRef + ' 被多个网络引用: ' + prev + ' / ' + net.name), { code: 'PIN_CONFLICT' });
      pinOwner.set(pk, net.name);
      if (seen.has(pk)) continue;
      seen.add(pk);
      pins.push({ comp: c, pin, x: pin.x, y: pin.y, ref: pin.pinNumber + (pin.pinName ? '/' + pin.pinName : '') });
    }
    if (pins.length < 2) {
      if (pins.length === 1) W.push('网络 ' + net.name + ' 只有一个引脚，已跳过（未连接）');
      continue;
    }
    resolvedNets.push({ name: net.name, cls: classifyNet(net.name), pins });
  }
  const labelSet = new Set((Array.isArray(O.labelNets) ? O.labelNets : []).map((s) => String(s).toUpperCase()));
  const wireSet = new Set((Array.isArray(O.wireNets) ? O.wireNets : []).map((s) => String(s).toUpperCase()));
  for (const s of labelSet) if (wireSet.has(s)) throw Object.assign(new Error('网络 ' + s + ' 同时在 labelNets 和 wireNets 中'), { code: 'INVALID_ARGS' });
  const fallbackModeFor = (net) => (netFlagTypeOf(net) && !labelSet.has(net.name) ? 'flags' : 'labels');
  const wantMode = (net) => {
    const name = net.name;
    if (wireSet.has(name)) return 'wires';
    if (labelSet.has(name)) return 'labels';
    if (netFlagTypeOf(net)) return 'flags';
    if (WIRE_MODE === 'labels') return 'labels';
    if (WIRE_MODE === 'wires') return 'wires';
    if (LABEL_NET_CLASSES.indexOf(net.cls) >= 0) return 'labels';
    return net.pins.length >= LABEL_THRESHOLD ? 'labels' : 'wires';
  };
  const bodyBoxes = comps.map((c) => c.bodyBox).filter(Boolean);
  const pinPts = pinPointsOf(comps);
  const wireUse = new Map();
  const router = buildRouter({ PB, GRID }, comps, wireUse);
  const plan = [];
  for (const net of resolvedNets) {
    const requested = wantMode(net);
    const entry = { net, requested, mode: requested, stubs: [], legs: [], fallbackReason: null };
    if (requested === 'labels' || requested === 'flags') {
      for (const p of net.pins) {
        const stub = chooseStub(p.pin, p.comp, bodyBoxes, pinPts, STUB_LENGTHS);
        if (stub.forced) W.push('网络 ' + net.name + ' 引脚 ' + p.comp.designator + '.' + p.ref + ' 的引出线找不到无碰撞方向，已强制用 ' + stub.dir + ' ' + stub.len);
        entry.stubs.push({ from: { x: p.x, y: p.y }, to: { x: stub.x, y: stub.y }, rotation: (stub.dir === 'top' || stub.dir === 'bottom') ? 90 : 0, dir: stub.dir });
      }
    } else {
      const hub = net.pins[0];
      const hubLead = chooseLead(hub.pin, hub.comp, bodyBoxes, pinPts, { grid: GRID, minX: PB.minX, minY: PB.minY, maxX: PB.maxX, maxY: PB.maxY });
      let failReason = null;
      if (!hubLead) failReason = 'hub-lead-blocked';
      const legs = [];
      if (!failReason) {
        for (let i = 1; i < net.pins.length; i += 1) {
          const p = net.pins[i];
          const lead = chooseLead(p.pin, p.comp, bodyBoxes, pinPts, { grid: GRID, minX: PB.minX, minY: PB.minY, maxX: PB.maxX, maxY: PB.maxY });
          if (!lead) { failReason = 'pin-lead-blocked:' + p.comp.designator + '.' + p.ref; break; }
          const path = router.astar(hubLead.point, lead.point);
          if (!path) { failReason = 'no-path:' + hub.comp.designator + '.' + hub.ref + '→' + p.comp.designator + '.' + p.ref; break; }
          const poly = cleanPoly([].concat(hubLead.points, path.slice(1), lead.points.slice().reverse().slice(1)));
          if (poly.length < 2 || !checkPolyAxis(poly)) { failReason = 'non-orthogonal-path'; break; }
          legs.push({ poly, from: hub, to: p });
        }
      }
      if (failReason) {
        const fb = fallbackModeFor(net);
        entry.mode = fb;
        entry.fallbackReason = failReason;
        W.push('网络 ' + net.name + ' 无法用导线完成（' + failReason + '），已退回「短引线 + ' + (fb === 'flags' ? '网络符号' : '网络标签') + '」');
        for (const p of net.pins) {
          const stub = chooseStub(p.pin, p.comp, bodyBoxes, pinPts, STUB_LENGTHS);
          if (stub.forced) W.push('网络 ' + net.name + ' 引脚 ' + p.comp.designator + '.' + p.ref + ' 的引出线找不到无碰撞方向，已强制用 ' + stub.dir + ' ' + stub.len);
          entry.stubs.push({ from: { x: p.x, y: p.y }, to: { x: stub.x, y: stub.y }, rotation: (stub.dir === 'top' || stub.dir === 'bottom') ? 90 : 0, dir: stub.dir });
        }
      } else {
        entry.legs = legs;
        for (const leg of legs) router.markPolyUse(leg.poly);
      }
    }
    plan.push(entry);
  }
  return { resolvedNets, plan };
}

// ---------- 主流程 ----------
let ctx = null;
let comps = [];
let nets = [];
let added = [];
let createdWires = [];
let createdLabels = [];
let createdFlags = [];
let createdRects = [];
let createdTexts = [];
let persist = {};
try {
  if (['error', 'warn', 'off'].indexOf(COLLISION_GATE) < 0) return fail('INVALID_ARGS', 'collisionGate 只能是 error / warn / off', await snapshot());
  if (['hybrid', 'wires', 'labels'].indexOf(WIRE_MODE) < 0) return fail('INVALID_ARGS', 'wireMode 只能是 hybrid / wires / labels', await snapshot());
  let spec = await readSpec();
  // v5.8 第10段：多单元器件展开（U1 units->[U1A,U1B]，共用位号、独立放置）
  if (isObj(spec) && Array.isArray(spec.components) && spec.components.some((c) => isObj(c) && Array.isArray(c.units))) {
    if (!SCH_MULTIPAGE) return fail('MULTIUNIT_LIB_UNAVAILABLE', 'spec 含多单元器件但 sch_multipage.js 未加载（UNMEASURED），请通过 scripts/lceda-run.ps1 运行', await snapshot());
    spec = SCH_MULTIPAGE.expandMultiUnitComponents(spec);
  }
  // v5.8 第10段：连接契约（生成前独立生成，带 spec 哈希；生成后逐项核对）
  let connectionContract = null;
  if (O.contractCheck !== false && isObj(spec) && SCH_CONTRACT) {
    try { connectionContract = SCH_CONTRACT.buildContract(spec); }
    catch (e) { return fail(codeOf(e), '连接契约生成失败：' + msgOf(e), await snapshot()); }
  } else if (O.contractCheck !== false && !SCH_CONTRACT) {
    W.push('UNMEASURED：sch_contract.js 未加载，连接契约未生成');
  }
  // v5.8 第10段：多页拆分 + A3 自适应（options.multiPage=true 时启用；默认旧单页行为不变）
  let multiPagePlan = null;
  if (O.multiPage === true && isObj(spec)) {
    if (!SCH_MULTIPAGE) return fail('MULTIPAGE_LIB_UNAVAILABLE', 'options.multiPage=true 但 sch_multipage.js 未加载（UNMEASURED）', await snapshot());
    const split = SCH_MULTIPAGE.splitSpecIntoPages(spec, { pageSize: O.pageSize, allowA3: O.allowA3 });
    multiPagePlan = split.plan;
    if (!split.equivalence.equivalent) {
      return fail('MULTIPAGE_NETLIST_MISMATCH', '多页拆分后网表与单页不等价，已阻止落图', await snapshot(), { multiPagePlan, equivalence: split.equivalence });
    }
    if (multiPagePlan.pageCount > 1) {
      return fail('MULTIPAGE_SPLIT_REQUIRED',
        '已自动拆为 ' + multiPagePlan.pageCount + ' 页（' + multiPagePlan.pageSize + '），跨页网络 ' + multiPagePlan.crossPageNets.length + ' 个用同名跨页标签，拆分网表与单页等价；真实图页创建/逐页落图未实机核实（UNMEASURED），请按 pageSpecs 逐页调用本工具（page 参数指定图页）',
        await snapshot(), { multiPagePlan, pageSpecs: split.pageSpecs, equivalence: split.equivalence, evidence: 'UNMEASURED' });
    }
    if (multiPagePlan.adaptedToA3 && !HAS_PAGE_BOUNDS) {
      PB = { minX: 40, minY: 40, maxX: multiPagePlan.pageWidth - 40, maxY: multiPagePlan.pageHeight - 40 };
      W.push('A4 放不下已自适应 A3（pageBounds 按 A3 放宽；图页纸张尺寸本身未实机核实 UNMEASURED）');
    }
  }
  const rawComponents = Array.isArray(spec) ? spec : (isObj(spec) ? spec.components : null);
  const rawNets = Array.isArray(spec) ? [] : (isObj(spec) ? spec.nets : null);
  comps = normComponents(rawComponents);
  nets = normNets(rawNets, comps);
  ctx = await resolveSchematic();
  if (!HAS_PAGE_BOUNDS && ctx.pageSize) {
    PB = { minX: 40, minY: 40, maxX: ctx.pageSize.width - 40, maxY: ctx.pageSize.height - 40 };
    W.push('未显式指定 pageBounds：按图页实际尺寸 ' + ctx.pageSize.width + '×' + ctx.pageSize.height + ' 留 40 单位边距（Source 坐标）');
  }

  // 先完成所有检索与几何读取，避免放完一半才发现器件/引脚不存在。
  const searchCache = new Map();
  for (const c of comps) {
    const key = c.library.toLowerCase() + '|' + (c.libraryUuid || '');
    let list = searchCache.get(key);
    if (!list) {
      list = await searchDevice(c.library, c.libraryUuid);
      searchCache.set(key, list);
    }
    if (!list || !list.length) throw Object.assign(new Error('库中找不到器件 "' + c.library + '"（器件 ' + c.designator + '）'), { code: 'DEVICE_NOT_FOUND' });
    const dev = chooseDevice(list, c.library);
    if (!dev || !dev.uuid || !dev.libraryUuid) throw Object.assign(new Error('器件 ' + c.designator + ' 的搜索结果缺少 uuid/libraryUuid'), { code: 'DEVICE_NOT_FOUND' });
    c.dev = dev;
    c.geom = await symbolGeometryOf(dev, c.subPartName);
    if (!c.geom) W.push('器件 ' + c.designator + '（' + dev.name + '）没有符号几何：布局用占位框，避障退化为引脚包围盒');
  }
  validateSpecPins(comps, nets);
  for (const c of comps) c.lbox = makeLbox(c);

  // 布局方式：默认全部给了 x/y 用 explicit，否则 auto。
  const allExplicit = comps.every((c) => c.explicitX != null && c.explicitY != null);
  const layoutMode = String(O.layout || (allExplicit ? 'explicit' : 'auto')).toLowerCase();
  if (['auto', 'explicit'].indexOf(layoutMode) < 0) return fail('INVALID_ARGS', 'layout 只能是 auto / explicit', await snapshot());
  if (layoutMode === 'explicit' && !allExplicit) {
    const missing = comps.filter((c) => c.explicitX == null || c.explicitY == null).map((c) => c.designator);
    return fail('MISSING_POSITION', 'layout=explicit 但以下器件缺少 x/y: ' + missing.join(', '), await snapshot(), { missing });
  }
  let layoutInfo;
  let overlaps = [];
  let outOfPage = [];
  let collisionReport = null;
  const layoutAttempts = [];
  if (layoutMode === 'auto' && comps.some((c) => c.explicitX != null || c.explicitY != null)) W.push('layout=auto：已给出的 x/y 被忽略（要保留坐标请用 layout=explicit）');
  // auto 默认 error；首轮失败仅放大间距重试一次，全程尚未调用任何 Source 写 API。
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const warningMark = W.length;
    if (layoutMode === 'auto') layoutInfo = autoLayout(comps, nets, { gapScale: attempt === 0 ? 1 : AUTO_RETRY_GAP_SCALE });
    else {
      for (const c of comps) { c.x = c.explicitX; c.y = c.explicitY; }
      layoutInfo = { overflow: false, blocks: [], gapScale: 1 };
    }
    let snapped = 0;
    for (const c of comps) {
      const ox = c.x, oy = c.y;
      c.x = snapVal(c.x); c.y = snapVal(c.y);
      if (Math.abs(c.x - ox) > 1e-6 || Math.abs(c.y - oy) > 1e-6) snapped += 1;
    }
    if (snapped && attempt === 0) W.push('有 ' + snapped + ' 个器件的坐标被吸附到 ' + GRID + ' 网格（可用 options.snap=false 关闭）');
    predictComponentGeometry(comps);
    overlaps = [];
    for (let i = 0; i < comps.length; i += 1) for (let j = i + 1; j < comps.length; j += 1) {
      if (boxesOverlap(componentFullBox(comps[i]), componentFullBox(comps[j]), 0)) overlaps.push(comps[i].designator + ' × ' + comps[j].designator);
    }
    outOfPage = comps.filter((c) => {
      const b = componentFullBox(c);
      return b.minX < PB.minX || b.maxX > PB.maxX || b.minY < PB.minY || b.maxY > PB.maxY;
    }).map((c) => c.designator);
    const preflight = buildWiringPlan(comps, nets);
    collisionReport = applyCollisionPolicy(buildCollisionReport(comps, preflight.resolvedNets, preflight.plan, layoutInfo), layoutMode);
    layoutAttempts.push({ attempt: attempt + 1, gapScale: layoutInfo.gapScale || 1, errors: collisionReport.counts.errors, warnings: collisionReport.counts.warnings, overflow: !!layoutInfo.overflow });
    if (!collisionReport.errors.length) break;
    if (layoutMode === 'auto' && COLLISION_GATE === 'error' && attempt === 0) {
      W.length = warningMark;
      W.push('auto 碰撞门禁首轮发现 ' + collisionReport.counts.errors + ' 个 error，按 ' + AUTO_RETRY_GAP_SCALE + '× 间距重试一轮');
      continue;
    }
    return fail('COLLISION_GATE', '布局/连线碰撞门禁未通过：' + collisionReport.errors.length + ' 个 error；尚未放置器件或写入导线', await snapshot(), {
      collisionReport,
      layout: { mode: layoutMode, attempts: layoutAttempts, overlaps, outOfPage, overflow: !!layoutInfo.overflow, overflowSuggestion: layoutInfo.overflowSuggestion || null, blocks: layoutInfo.blocks || [] },
    });
  }
  layoutInfo.attempts = layoutAttempts;
  collisionReport.attempts = layoutAttempts;
  if (overlaps.length) W.push('有 ' + overlaps.length + ' 对器件包围盒重叠: ' + overlaps.slice(0, 20).join(', '));
  if (outOfPage.length) W.push('有 ' + outOfPage.length + ' 个器件超出 pageBounds: ' + outOfPage.slice(0, 20).join(', '));
  if (layoutInfo.overflow) W.push('自动布局溢出：' + (layoutInfo.overflowSuggestion || '请增大 pageBounds 或改用 explicit 坐标'));
  for (const item of collisionReport.warnings) W.push(item.message + (item.estimated || (item.coordinates && item.coordinates.estimated) ? '（bbox 估算，非实测）' : ''));
  for (const item of collisionReport.unmeasured || []) W.push('UNMEASURED：' + item);

  // 预写门禁通过后才放器件；随后用 Source 实际引脚重新规划并复核。
  for (const c of comps) c.ctx = ctx;
  await placeComponents(ctx, comps, added);
  for (const a of added) a.ctx = ctx;
  persist.components = await waitPersist(ctx, 'components');
  const actuals = await readBack(added, comps);
  for (const act of actuals) {
    const c = act.comp;
    c.actual = act;
    c.designator = act.designator;
    const calc = calibrate(c, act);
    c.bodyBox = actualBodyBox(c, act, calc);
    if (!calc.ok && calc.pairs > 0) W.push('器件 ' + c.designator + ' 的旋转/镜像无法用引脚校准（rms=' + round(calc.rms, 2) + '）：本体避障改用引脚包围盒');
    c.pinBox = boxOfPins(act.pins);
    c.x = act.x;
    c.y = act.y;
  }

  // 解析网络到实际引脚
  const pinOwner = new Map();
  let resolvedNets = [];
  for (const net of nets) {
    const pins = [];
    const seen = new Set();
    for (const ref of net.pins) {
      const c = comps[ref.compIdx];
      const pin = findPinByRef(c.actual.pins, ref.pinRef);
      if (!pin) {
        throw Object.assign(new Error('器件 ' + c.designator + ' 上找不到引脚 "' + ref.pinRef + '"；' + formatPinSuggestions(c.actual.pins, ref.pinRef)), { code: 'PIN_NOT_FOUND' });
      }
      const pk = (c.actual.primitiveId || c.designator) + '|' + (pin.pinId != null ? pin.pinId : (pin.pinNumber + '|' + pin.pinName));
      const prev = pinOwner.get(pk);
      if (prev && prev !== net.name) throw Object.assign(new Error('引脚 ' + c.designator + '.' + ref.pinRef + ' 被多个网络引用: ' + prev + ' / ' + net.name), { code: 'PIN_CONFLICT' });
      pinOwner.set(pk, net.name);
      if (seen.has(pk)) continue;
      seen.add(pk);
      pins.push({ comp: c, pin, x: pin.x, y: pin.y, ref: pin.pinNumber + (pin.pinName ? '/' + pin.pinName : '') });
    }
    if (pins.length < 2) {
      if (pins.length === 1) W.push('网络 ' + net.name + ' 只有一个引脚，已跳过（未连接）');
      continue;
    }
    resolvedNets.push({ name: net.name, cls: classifyNet(net.name), pins });
  }

  // 网络模式：显式 labelNets / wireNets 优先于 wireMode 规则
  const labelSet = new Set((Array.isArray(O.labelNets) ? O.labelNets : []).map((s) => String(s).toUpperCase()));
  const wireSet = new Set((Array.isArray(O.wireNets) ? O.wireNets : []).map((s) => String(s).toUpperCase()));
  for (const s of labelSet) if (wireSet.has(s)) throw Object.assign(new Error('网络 ' + s + ' 同时在 labelNets 和 wireNets 中'), { code: 'INVALID_ARGS' });
  const fallbackModeFor = (net) => (netFlagTypeOf(net) && !labelSet.has(net.name) ? 'flags' : 'labels');
  const wantMode = (net) => {
    const name = net.name;
    if (wireSet.has(name)) return 'wires';
    if (labelSet.has(name)) return 'labels';
    if (netFlagTypeOf(net)) return 'flags';
    if (WIRE_MODE === 'labels') return 'labels';
    if (WIRE_MODE === 'wires') return 'wires';
    if (LABEL_NET_CLASSES.indexOf(net.cls) >= 0) return 'labels';
    return net.pins.length >= LABEL_THRESHOLD ? 'labels' : 'wires';
  };

  const bodyBoxes = comps.map((c) => c.bodyBox).filter(Boolean);
  const pinPts = pinPointsOf(comps);
  const wireUse = new Map();
  const router = buildRouter({ PB, GRID }, comps, wireUse);
  let plan = [];
  for (const net of resolvedNets) {
    const requested = wantMode(net);
    const entry = { net, requested, mode: requested, stubs: [], legs: [], fallbackReason: null };
    if (requested === 'labels' || requested === 'flags') {
      for (const p of net.pins) {
        const stub = chooseStub(p.pin, p.comp, bodyBoxes, pinPts, STUB_LENGTHS);
        if (stub.forced) W.push('网络 ' + net.name + ' 引脚 ' + p.comp.designator + '.' + p.ref + ' 的引出线找不到无碰撞方向，已强制用 ' + stub.dir + ' ' + stub.len);
        entry.stubs.push({ from: { x: p.x, y: p.y }, to: { x: stub.x, y: stub.y }, rotation: (stub.dir === 'top' || stub.dir === 'bottom') ? 90 : 0, dir: stub.dir });
      }
    } else {
      // 星形：第一个引脚做中心，其余每个引脚一条支路；全部成功才写，否则整个网络退回网络标签。
      const hub = net.pins[0];
      const hubLead = chooseLead(hub.pin, hub.comp, bodyBoxes, pinPts, { grid: GRID, minX: PB.minX, minY: PB.minY, maxX: PB.maxX, maxY: PB.maxY });
      let failReason = null;
      if (!hubLead) failReason = 'hub-lead-blocked';
      const legs = [];
      if (!failReason) {
        for (let i = 1; i < net.pins.length; i += 1) {
          const p = net.pins[i];
          const lead = chooseLead(p.pin, p.comp, bodyBoxes, pinPts, { grid: GRID, minX: PB.minX, minY: PB.minY, maxX: PB.maxX, maxY: PB.maxY });
          if (!lead) { failReason = 'pin-lead-blocked:' + p.comp.designator + '.' + p.ref; break; }
          const path = router.astar(hubLead.point, lead.point);
          if (!path) { failReason = 'no-path:' + hub.comp.designator + '.' + hub.ref + '→' + p.comp.designator + '.' + p.ref; break; }
          const poly = cleanPoly([].concat(hubLead.points, path.slice(1), lead.points.slice().reverse().slice(1)));
          if (poly.length < 2 || !checkPolyAxis(poly)) { failReason = 'non-orthogonal-path'; break; }
          legs.push({ poly, from: hub, to: p });
        }
      }
      if (failReason) {
        const fb = fallbackModeFor(net);
        entry.mode = fb;
        entry.fallbackReason = failReason;
        W.push('网络 ' + net.name + ' 无法用导线完成（' + failReason + '），已退回「短引线 + ' + (fb === 'flags' ? '网络符号' : '网络标签') + '」');
        for (const p of net.pins) {
          const stub = chooseStub(p.pin, p.comp, bodyBoxes, pinPts, STUB_LENGTHS);
          if (stub.forced) W.push('网络 ' + net.name + ' 引脚 ' + p.comp.designator + '.' + p.ref + ' 的引出线找不到无碰撞方向，已强制用 ' + stub.dir + ' ' + stub.len);
          entry.stubs.push({ from: { x: p.x, y: p.y }, to: { x: stub.x, y: stub.y }, rotation: (stub.dir === 'top' || stub.dir === 'bottom') ? 90 : 0, dir: stub.dir });
        }
      } else {
        entry.legs = legs;
        for (const leg of legs) router.markPolyUse(leg.poly);
      }
    }
    plan.push(entry);
  }

  collisionReport = applyCollisionPolicy(buildCollisionReport(comps, resolvedNets, plan, layoutInfo), layoutMode);
  collisionReport.attempts = layoutAttempts;
  collisionReport.sourceReadback = true;
  if (collisionReport.errors.length) {
    const e = new Error('Source 回读后的碰撞门禁未通过：' + collisionReport.errors.length + ' 个 error');
    e.code = 'COLLISION_GATE';
    e.collisionReport = collisionReport;
    throw e;
  }

  await writeBlockDecorations(ctx, layoutInfo.blocks || [], (isObj(spec) && Array.isArray(spec.annotations)) ? spec.annotations : A.annotations);

  // 落盘：导线组 + 网络标签
  for (const entry of plan) {
    if (!entry.legs.length && !entry.stubs.length) continue;
    if (entry.mode === 'wires') {
      const line = entry.legs.map((leg) => flattenPoly(leg.poly));
      const wres = U(await eda.sch_SourcePrimitiveWire.add({ projectId: ctx.projectId, schematicName: ctx.schematicName, pageName: ctx.pageName, line, net: entry.net.name }));
      if (wres && wres.primitiveId) createdWires.push({ net: entry.net.name, primitiveId: wres.primitiveId, kind: 'legs' });
      else throw Object.assign(new Error('网络 ' + entry.net.name + ' 写导线后未返回 primitiveId'), { code: 'CREATE_FAILED' });
    } else {
      for (const stub of entry.stubs) {
        // v6.0 修复 NETOBJECTONGRID：当 SNAP 开启时，网络符号/网络标签末端严格吸附到 GRID（默认 10）；
        // 若引脚本身略偏离网格，用正交折线从精确引脚坐标过渡到网格端点，兼顾电气连通与 0 NETOBJECTONGRID 告警。
        const snapCoord = (v) => (SNAP && GRID > 0 ? Math.round(v / GRID) * GRID : v);
        const endX = snapCoord(stub.to.x);
        const endY = snapCoord(stub.to.y);
        let wirePts;
        if (Math.abs(stub.from.x - endX) > 0.01 && Math.abs(stub.from.y - endY) > 0.01) {
          const midPt = (stub.dir === 'left' || stub.dir === 'right')
            ? [endX, stub.from.y]
            : [stub.from.x, endY];
          wirePts = [[stub.from.x, stub.from.y], midPt, [endX, endY]];
        } else {
          wirePts = [[stub.from.x, stub.from.y], [endX, endY]];
        }
        const wres = U(await eda.sch_SourcePrimitiveWire.add({
          projectId: ctx.projectId, schematicName: ctx.schematicName, pageName: ctx.pageName,
          line: wirePts, net: entry.net.name,
        }));
        if (!wres || !wres.primitiveId) throw Object.assign(new Error('网络 ' + entry.net.name + ' 写引线后未返回 primitiveId'), { code: 'CREATE_FAILED' });
        createdWires.push({ net: entry.net.name, primitiveId: wres.primitiveId, kind: 'stub' });
        if (entry.mode === 'flags') {
          const flagType = netFlagTypeOf(entry.net);
          const rotation = flagRotationFor(flagType, stub.dir);
          const fres = U(await eda.sch_SourcePrimitiveComponent.addNetFlag({
            projectId: ctx.projectId, schematicName: ctx.schematicName, pageName: ctx.pageName,
            type: flagType, net: entry.net.name, x: endX, y: endY, rotation, mirror: false,
          }));
          if (!fres || !fres.primitiveId) throw Object.assign(new Error('网络 ' + entry.net.name + ' 写网络符号后未返回 primitiveId'), { code: 'CREATE_FAILED' });
          createdFlags.push({ net: entry.net.name, primitiveId: fres.primitiveId, type: flagType, x: endX, y: endY, rotation });
        } else {
          const lres = U(await eda.sch_SourcePrimitiveAttribute.addNetLabel({
            projectId: ctx.projectId, schematicName: ctx.schematicName, pageName: ctx.pageName,
            net: entry.net.name, x: endX, y: endY, rotation: stub.rotation, mirror: false,
          }));
          if (!lres || !lres.primitiveId) throw Object.assign(new Error('网络 ' + entry.net.name + ' 写网络标签后未返回 primitiveId'), { code: 'CREATE_FAILED' });
          createdLabels.push({ net: entry.net.name, primitiveId: lres.primitiveId, x: endX, y: endY });
        }
      }
    }
  }
  persist.wiring = await waitPersist(ctx, 'wiring');
  let netlistCheck = null;
  if (VERIFY_NETLIST) {
    netlistCheck = await verifyNetlist(ctx, comps, resolvedNets);
    if (!netlistCheck.attempted) {
      if (netlistCheck.error) W.push('未做网表核对：' + netlistCheck.error);
    } else if (!netlistCheck.ok) {
      const bits = [];
      if (netlistCheck.error) bits.push(netlistCheck.error);
      if (netlistCheck.mismatches.length) bits.push('引脚不一致 ' + netlistCheck.mismatches.length + ' 处');
      if (netlistCheck.unexpected.length) bits.push('意外连接 ' + netlistCheck.unexpected.length + ' 处');
      if (netlistCheck.missingComponents.length) bits.push('网表缺少器件 ' + netlistCheck.missingComponents.join(', '));
      W.push('网表核对未通过：' + bits.join('；') + '。详见 data.verification.netlist');
    }
  }

  // v5.8 第10段：契约核对（以成功解析的网络为准；实测网表全量核对见 lib 与 verifyNetlist）
  let contractCheck = null;
  if (connectionContract && SCH_CONTRACT) {
    const resolvedNames = new Set(resolvedNets.map((n) => n.name));
    const measured = { nets: nets.filter((n) => resolvedNames.has(n.name)).map((n) => ({
      net: n.name,
      pins: n.pins.map((r) => comps[r.compIdx].designator + '.' + r.pinRef),
    })) };
    contractCheck = SCH_CONTRACT.verifyContract(connectionContract, measured, { spec, source: 'sch' });
    contractCheck.basis = '成功解析网络的引脚级核对；同名异网/契约外多连的全量判定需实测网表输入（lib verifyContract），实机 UNMEASURED';
    if (!contractCheck.ok) W.push('连接契约核对 FAIL：' + contractCheck.failures.map((f) => f.message).slice(0, 5).join('；'));
  }
  // v5.8 第10段：独立几何校验（与生成器无共享几何函数；文字包络估算 UNMEASURED）
  let geometryCheck = null;
  if (O.geometryCheck !== false && SCH_GEOMETRY) {
    const drawing = {
      components: comps.filter((c) => c.bodyBox).map((c) => ({ designator: c.designator, body: c.bodyBox })),
      wires: plan.flatMap((e) => e.legs.map((leg) => ({ net: e.net.name, points: leg.poly.map((pt) => [pt.x, pt.y]) }))
        .concat(e.stubs.map((st) => ({ net: e.net.name, points: [[st.from.x, st.from.y], [st.to.x, st.to.y]] })))),
      labels: plan.filter((e) => e.mode === 'labels').flatMap((e) => e.stubs.map((st) => ({ net: e.net.name, x: st.to.x, y: st.to.y }))),
      junctions: [],
      texts: comps.flatMap((c) => [{ text: c.designator, x: c.x, y: (c.bodyBox ? c.bodyBox.maxY + 11 : c.y), owner: c.designator }]
        .concat(c.value ? [{ text: c.value, x: c.x, y: (c.bodyBox ? c.bodyBox.minY - 11 : c.y), owner: c.designator }] : [])),
    };
    geometryCheck = SCH_GEOMETRY.auditDrawingGeometry(drawing);
    if (!geometryCheck.ok) W.push('独立几何校验 FAIL：' + geometryCheck.findings.filter((f) => f.severity === 'error').map((f) => f.message).slice(0, 5).join('；'));
  } else if (O.geometryCheck !== false && !SCH_GEOMETRY) {
    W.push('UNMEASURED：sch_geometry_check.js 未加载，独立几何校验未执行');
  }

  const data = {
    page: { schematicName: ctx.schematicName, pageName: ctx.pageName, pageUuid: ctx.pageUuid, pageSize: ctx.pageSize, board: ctx.boardName },
    layout: {
      mode: layoutMode,
      pageBounds: PB,
      seeded: comps.filter((c) => c.explicitX != null && c.explicitY != null).length,
      components: comps.map((c) => ({ designator: c.designator, x: c.x, y: c.y, rotation: c.rotation, mirror: c.mirror })),
      overlaps: overlaps.slice(0, 30),
      outOfPage: outOfPage.slice(0, 30),
      overflow: !!layoutInfo.overflow,
      overflowSuggestion: layoutInfo.overflowSuggestion || null,
      clusters: layoutInfo.clusters || null,
      attempts: layoutAttempts,
      blocks: layoutInfo.blocks || [],
      gapScale: layoutInfo.gapScale || 1,
    },
    blocks: layoutInfo.blocks || [],
    collisionReport,
    components: comps.map((c) => ({
      designator: c.designator, library: c.library, deviceName: c.dev && c.dev.name,
      value: c.value, x: c.x, y: c.y, rotation: c.rotation, mirror: c.mirror,
      primitiveId: c.actual && c.actual.primitiveId, pinCount: c.actual ? c.actual.pins.length : 0,
      bodyBox: c.bodyBox ? { minX: round(c.bodyBox.minX), minY: round(c.bodyBox.minY), maxX: round(c.bodyBox.maxX), maxY: round(c.bodyBox.maxY) } : null,
    })),
    nets: plan.map((e) => ({
      net: e.net.name, class: e.net.cls, pinCount: e.net.pins.length, mode: e.mode, requestedMode: e.requested,
      fallbackReason: e.fallbackReason, wireLegs: e.legs.length, stubLabels: e.mode === 'labels' ? e.stubs.length : 0,
      powerFlags: e.mode === 'flags' ? e.stubs.length : 0,
      pins: e.net.pins.map((p) => p.comp.designator + '.' + p.ref),
    })),
    wiring: {
      wireGroups: createdWires.length, labels: createdLabels.length,
      powerFlags: createdFlags.length,
      labelNets: plan.filter((e) => e.mode === 'labels').map((e) => e.net.name),
      flagNets: plan.filter((e) => e.mode === 'flags').map((e) => e.net.name),
      wireNets: plan.filter((e) => e.mode === 'wires').map((e) => e.net.name),
    },
    persist,
    verification: {
      note: '器件/引脚经 Source API 回读；连通性由 sch_Netlist.getNetlist("JLCEDA") 逐引脚核对（options.verifyNetlist，默认开启）。sch_SourceNet.getConnections、sch_SourceDrc.check、sch_SourceNetlist.getNetlistInRegion 仍标注为未实现。',
      placed: added.length,
      pinCount: comps.reduce((s, c) => s + (c.actual ? c.actual.pins.length : 0), 0),
      netCount: plan.length,
      netlist: netlistCheck,
      contract: contractCheck,
      geometryCheck,
      multiPagePlan,
      textEstimate: { estimated: true, evidence: 'UNMEASURED', basis: '文字框每字符7单位估算；Source API 文字实测 bbox 未实机核实' },
    },
  };
  const baseMsg = '已抄画 ' + added.length + ' 个器件、' + plan.length + ' 个网络（' + createdWires.length + ' 个导线组，' + createdLabels.length + ' 个网络标签，' + createdFlags.length + ' 个电源/地符号）';
  const msg = baseMsg + (netlistCheck && netlistCheck.attempted ? (netlistCheck.ok ? '；网表核对通过' : '；网表核对未通过') : '');
  return ok(await snapshot(), data, msg);
} catch (e) {
  const err = { code: codeOf(e), message: msgOf(e), added: added.length, wires: createdWires.length, labels: createdLabels.length, flags: createdFlags.length, blockRects: createdRects.length, blockTitles: createdTexts.length };
  if (e.collisionReport) err.collisionReport = e.collisionReport;
  if (ROLLBACK_ON_FAILURE && createdWires.length + createdLabels.length + createdFlags.length + createdRects.length + createdTexts.length + added.length > 0) {
    try { err.rollback = await rollback(ctx, createdLabels, createdWires, createdFlags, added, createdRects, createdTexts); }
    catch (re) { err.rollback = { ok: false, errors: [msgOf(re)] }; W.push('回滚自身失败: ' + msgOf(re)); }
  } else if (added.length) {
    err.kept = { components: added.map((a) => a.designator), wires: createdWires.length, labels: createdLabels.length, flags: createdFlags.length };
    err.hint = '已保留部分放置结果；确认后请手动清理，或重新调用前删除这些位号。';
  }
  return fail(err.code, err.message, await snapshot(), err);
}

function flattenPoly(poly) {
  const out = [];
  for (const p of poly) { out.push(round(p.x), round(p.y)); }
  return out;
}
async function rollback(c, labels, wires, flags, compsAdded, rects, texts) {
  const r = { ok: true, labelsRemoved: 0, flagsRemoved: 0, wiresRemoved: 0, componentsRemoved: 0, blockRectsRemoved: 0, blockTitlesRemoved: 0, errors: [] };
  if (!c) return r;
  const base = { projectId: c.projectId, schematicName: c.schematicName, pageName: c.pageName };
  const textApi = eda.sch_SourcePrimitiveText || eda.SCH_SourcePrimitiveText;
  const rectApi = eda.sch_SourcePrimitiveRectangle || eda.SCH_SourcePrimitiveRectangle;
  for (const t of (texts || []).slice().reverse()) {
    try {
      if (!textApi || typeof textApi.remove !== 'function') throw new Error('无 sch_SourcePrimitiveText.remove');
      U(await textApi.remove(Object.assign({}, base, { primitiveId: t.primitiveId })));
      r.blockTitlesRemoved += 1;
    } catch (e) { r.ok = false; r.errors.push('删除功能框标题 ' + t.primitiveId + ': ' + msgOf(e)); }
  }
  for (const b of (rects || []).slice().reverse()) {
    try {
      if (!rectApi || typeof rectApi.remove !== 'function') throw new Error('无 sch_SourcePrimitiveRectangle.remove');
      U(await rectApi.remove(Object.assign({}, base, { primitiveId: b.primitiveId })));
      r.blockRectsRemoved += 1;
    } catch (e) { r.ok = false; r.errors.push('删除功能框 ' + b.primitiveId + ': ' + msgOf(e)); }
  }
  for (const f of flags.slice().reverse()) {
    try { U(await eda.sch_SourcePrimitiveComponent.removeNetFlag(Object.assign({}, base, { primitiveId: f.primitiveId }))); r.flagsRemoved += 1; }
    catch (e) { r.ok = false; r.errors.push('删除网络符号 ' + f.primitiveId + ': ' + msgOf(e)); }
  }
  for (const l of labels.slice().reverse()) {
    try { U(await eda.sch_SourcePrimitiveAttribute.removeNetLabel(Object.assign({}, base, { primitiveId: l.primitiveId }))); r.labelsRemoved += 1; }
    catch (e) { r.ok = false; r.errors.push('删除网络标签 ' + l.primitiveId + ': ' + msgOf(e)); }
  }
  for (const w of wires.slice().reverse()) {
    try { U(await eda.sch_SourcePrimitiveWire.remove(Object.assign({}, base, { primitiveId: w.primitiveId }))); r.wiresRemoved += 1; }
    catch (e) { r.ok = false; r.errors.push('删除导线 ' + w.primitiveId + ': ' + msgOf(e)); }
  }
  for (const a of compsAdded.slice().reverse()) {
    try { U(await eda.sch_SourcePrimitiveComponent.remove(Object.assign({}, base, { primitiveId: a.primitiveId, withWires: false }))); r.componentsRemoved += 1; }
    catch (e) { r.ok = false; r.errors.push('删除器件 ' + a.designator + ': ' + msgOf(e)); }
  }
  if (!r.ok) W.push('回滚部分失败: ' + r.errors.slice(0, 5).join('; '));
  return r;
}
