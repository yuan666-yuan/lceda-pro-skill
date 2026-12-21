// 离线烟雾测试：不启动 EDA，用 mock 的 eda 命名空间跑 sch_from_spec.js 的完整主流程。
// 用途：修改脚本后先跑这个，确认参数校验、自动布局、A* 连线、网络标签、回滚等逻辑没有明显回归。
// 运行：node scripts/test/sch_from_spec.mock.js
// 注意：mock 只覆盖 Source API 的调用形状；真实客户端请另做验证（见 references/validation.md）。
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const TOOL_PATH = path.join(__dirname, '..', 'js', 'sch_from_spec.js');
const SRC = fs.readFileSync(TOOL_PATH, 'utf8');
const run = new Function('eda', '__CLI__', 'return (async()=>{' + SRC + '})()');

// 器件目录：library 关键字(C 编号) / name 是 add 接口需要的器件名。
const DEVS = [
  { name: 'R0402', supplierId: 'C25744', uuid: 'dev-r', libraryUuid: 'sys', symbol: { uuid: 'sym-r', libraryUuid: 'sys' } },
  { name: 'C0603', supplierId: 'C14663', uuid: 'dev-c', libraryUuid: 'sys', symbol: { uuid: 'sym-c', libraryUuid: 'sys' } },
  { name: 'MCU8', supplierId: 'C2040', uuid: 'dev-u', libraryUuid: 'sys', symbol: { uuid: 'sym-u', libraryUuid: 'sys' } },
];
const GEOMS = {
  'sym-r': {
    uuid: 'sym-r',
    bodyBBox: { minX: -20, minY: -10, maxX: 20, maxY: 10 },
    fullBBox: { minX: -40, minY: -10, maxX: 40, maxY: 10 },
    pins: [
      { pinId: 'R1', pinNumber: '1', pinName: '1', x: -40, y: 0, side: 'left', rotation: 180, length: 20 },
      { pinId: 'R2', pinNumber: '2', pinName: '2', x: 40, y: 0, side: 'right', rotation: 0, length: 20 },
    ],
  },
  'sym-c': {
    uuid: 'sym-c',
    bodyBBox: { minX: -10, minY: -20, maxX: 10, maxY: 20 },
    fullBBox: { minX: -10, minY: -30, maxX: 10, maxY: 30 },
    pins: [
      { pinId: 'C1', pinNumber: '1', pinName: '1', x: 0, y: 30, side: 'top', rotation: 90, length: 10 },
      { pinId: 'C2', pinNumber: '2', pinName: '2', x: 0, y: -30, side: 'bottom', rotation: 270, length: 10 },
    ],
  },
  'sym-u': {
    uuid: 'sym-u',
    bodyBBox: { minX: -20, minY: -40, maxX: 20, maxY: 40 },
    fullBBox: { minX: -40, minY: -40, maxX: 40, maxY: 40 },
    pins: [
      { pinId: 'P1', pinNumber: '1', pinName: 'P1', x: -40, y: 30, side: 'left', rotation: 180, length: 20 },
      { pinId: 'P2', pinNumber: '2', pinName: 'P2', x: -40, y: 10, side: 'left', rotation: 180, length: 20 },
      { pinId: 'P3', pinNumber: '3', pinName: 'P3', x: -40, y: -10, side: 'left', rotation: 180, length: 20 },
      { pinId: 'P4', pinNumber: '4', pinName: 'P4', x: -40, y: -30, side: 'left', rotation: 180, length: 20 },
      { pinId: 'P5', pinNumber: '5', pinName: 'P5', x: 40, y: 30, side: 'right', rotation: 0, length: 20 },
      { pinId: 'P6', pinNumber: '6', pinName: 'P6', x: 40, y: 10, side: 'right', rotation: 0, length: 20 },
      { pinId: 'P7', pinNumber: '7', pinName: 'P7', x: 40, y: -10, side: 'right', rotation: 0, length: 20 },
      { pinId: 'P8', pinNumber: '8', pinName: 'P8', x: 40, y: -30, side: 'right', rotation: 0, length: 20 },
    ],
  },
};
const byName = new Map(DEVS.map((d) => [d.name, d]));
const bySupplier = new Map(DEVS.map((d) => [String(d.supplierId).toUpperCase(), d]));
const geomOfName = (name) => {
  const d = byName.get(name);
  return d ? GEOMS[d.symbol.uuid] : null;
};
function localToAbs(p, x, y, rotation, mirror) {
  let px = p.x;
  let py = p.y;
  if (mirror) px = -px;
  const a = (rotation || 0) * Math.PI / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return { x: x + px * c - py * s, y: y + px * s + py * c };
}
function wirePoints(line) {
  const pts = [];
  if (!Array.isArray(line)) return pts;
  // 点对写法：[[x,y],[x,y],...]（每个元素都是长度 2 的数字点）
  if (line.length && line.every((p) => Array.isArray(p) && p.length === 2 && typeof p[0] === 'number' && typeof p[1] === 'number')) {
    for (const p of line) if (Array.isArray(p) && p.length >= 2) pts.push(p);
    return pts;
  }
  // 坐标串组：[[x1,y1,x2,y2,...], ...]
  if (Array.isArray(line[0]) && Array.isArray(line[0][0])) {
    for (const group of line) {
      if (!Array.isArray(group)) continue;
      if (typeof group[0] === 'number') {
        for (let i = 0; i + 1 < group.length; i += 2) pts.push([group[i], group[i + 1]]);
      } else {
        for (const p of group) if (Array.isArray(p) && p.length >= 2) pts.push(p);
      }
    }
  } else if (line.length && line.every((g) => Array.isArray(g) && g.every((v) => typeof v === 'number') && g.length % 2 === 0)) {
    for (const group of line) {
      for (let i = 0; i + 1 < group.length; i += 2) pts.push([group[i], group[i + 1]]);
    }
  }
  return pts;
}
function buildMockNetlist(state, F) {
  const comps = {};
  const netByPin = new Map();
  for (const w of state.wires) {
    for (const pnt of wirePoints(w.line)) {
      for (const rec of state.comps.values()) {
        for (const p of rec.pins) {
          if (Math.abs(p.x - pnt[0]) < 1e-6 && Math.abs(p.y - pnt[1]) < 1e-6) {
            netByPin.set(rec.designator + '|' + p.pinNumber, w.net);
          }
        }
      }
    }
  }
  let i = 0;
  for (const rec of state.comps.values()) {
    const pinInfoMap = {};
    for (const p of rec.pins) {
      const key = rec.designator + '|' + p.pinNumber;
      let net = netByPin.get(key) || '';
      if (F.tamperNet && F.tamperNet.designator === rec.designator && String(F.tamperNet.pin) === String(p.pinNumber)) net = F.tamperNet.net;
      pinInfoMap[String(p.pinNumber)] = { number: String(p.pinNumber), name: p.pinName, net };
    }
    const comp = { props: { Designator: rec.designator }, pinInfoMap };
    if (F.pinsFormat) {
      comp.pins = Object.values(pinInfoMap).map((p) => ({ pinNumber: p.number, pinName: p.name, net: p.net }));
      delete comp.pinInfoMap;
    }
    comps['u' + (++i)] = comp;
  }
  return JSON.stringify({ version: '2.0.0', components: comps });
}

function makeEda(fail) {
  const F = fail || {};
  const state = {
    serial: 0, comps: new Map(), wires: [], labels: [], flags: [], wireSeq: 0, labelSeq: 0, flagSeq: 0,
    events: [], wireCalls: [], labelCalls: [], flagCalls: [],
  };
  const eda = {
    dmt_Project: { getCurrentProjectInfo: async () => ({ uuid: 'mock-proj', friendlyName: 'Mock' }) },
    dmt_Board: { getAllBoardsInfo: async () => [{ name: 'Board1', schematic: { uuid: 'sch' }, pcb: { uuid: 'pcb' } }] },
    dmt_Schematic: {
      getAllSchematicPagesInfo: async () => [{ name: 'Page1', uuid: 'page1', parentSchematicUuid: 'sch' }],
      getSchematicInfo: async () => ({ name: 'MockSch', uuid: 'sch' }),
      getSchematicPageInfo: async () => ({ titleBlockData: { Width: { value: '1170' }, Height: { value: '825' } } }),
    },
    lib_Device: {
      getByLcscIds: async (id) => {
        const d = bySupplier.get(String(id).toUpperCase());
        return d ? [d] : [];
      },
      search: async (kw) => DEVS.filter((d) => d.name.toLowerCase().includes(String(kw).toLowerCase())),
      searchByProperties: async () => [],
      get: async () => undefined,
    },
    lib_Symbol: {
      getGeometry: async (symbolUuid) => GEOMS[symbolUuid] || undefined,
    },
    sys_Timer: {
      setTimeoutTimer: (name, ms, cb) => { setTimeout(cb, 0); return name; },
    },
    sch_SourcePrimitiveComponent: {
      add: async (o) => {
        if (F.compAt && state.serial + 1 === F.compAt) {
          return { ok: false, error: { code: 'PARAM_INVALID', message: 'mock: 第 ' + F.compAt + ' 个器件放置失败' } };
        }
        const g = geomOfName(o.name);
        if (!g) throw new Error('mock: 未知器件名 ' + o.name);
        state.serial += 1;
        const id = 'comp-' + state.serial;
        const pins = g.pins.map((p) => {
          const q = localToAbs(p, o.x, o.y, o.rotation, o.mirror);
          return { pinId: id + '-' + p.pinId, pinNumber: p.pinNumber, pinName: p.pinName, x: q.x, y: q.y };
        });
        const rec = { primitiveId: id, designator: o.designator, x: o.x, y: o.y, rotation: o.rotation || 0, mirror: !!o.mirror, pins, properties: o.properties || {} };
        state.comps.set(id, rec);
        state.events.push('add:' + o.designator);
        return { ok: true, value: { primitiveId: id, designator: o.designator } };
      },
      get: async (o) => {
        let rec = o.primitiveId ? state.comps.get(o.primitiveId) : null;
        if (!rec) rec = Array.from(state.comps.values()).find((c) => c.designator === o.designator);
        return rec ? { ok: true, value: JSON.parse(JSON.stringify(rec)) } : { ok: false, error: { code: 'NOT_FOUND', message: 'mock: 找不到器件' } };
      },
      remove: async (o) => {
        state.comps.delete(o.primitiveId);
        state.events.push('remove:' + o.primitiveId);
        return { ok: true, value: {} };
      },
      addNetFlag: async (o) => {
        state.flagSeq += 1;
        const id = 'flag-' + state.flagSeq;
        state.flags.push({ primitiveId: id, net: o.net, type: o.type, x: o.x, y: o.y, rotation: o.rotation, mirror: !!o.mirror });
        state.flagCalls.push(o);
        state.events.push('flag:' + o.net);
        return { ok: true, value: { primitiveId: id } };
      },
      removeNetFlag: async (o) => {
        state.flags = state.flags.filter((f) => f.primitiveId !== o.primitiveId);
        state.events.push('remove:' + o.primitiveId);
        return { ok: true, value: {} };
      },
    },
    sch_SourcePrimitiveWire: {
      add: async (o) => {
        if (F.wireAt && state.wireSeq + 1 === F.wireAt) {
          return { ok: false, error: { code: 'WRITE_FAILED', message: 'mock: 第 ' + F.wireAt + ' 个导线写入失败' } };
        }
        state.wireSeq += 1;
        const id = 'wire-' + state.wireSeq;
        state.wires.push({ primitiveId: id, net: o.net, line: o.line });
        state.wireCalls.push(o);
        state.events.push('wire:' + o.net);
        return { ok: true, value: { primitiveId: id, net: o.net } };
      },
      remove: async (o) => {
        state.wires = state.wires.filter((w) => w.primitiveId !== o.primitiveId);
        state.events.push('remove:' + o.primitiveId);
        return { ok: true, value: {} };
      },
    },
    sch_SourcePrimitiveAttribute: {
      addNetLabel: async (o) => {
        state.labelSeq += 1;
        const id = 'label-' + state.labelSeq;
        state.labels.push({ primitiveId: id, net: o.net, x: o.x, y: o.y, rotation: o.rotation });
        state.labelCalls.push(o);
        state.events.push('label:' + o.net);
        return { ok: true, value: { primitiveId: id, net: o.net } };
      },
      removeNetLabel: async (o) => {
        state.labels = state.labels.filter((l) => l.primitiveId !== o.primitiveId);
        state.events.push('remove:' + o.primitiveId);
        return { ok: true, value: {} };
      },
    },
    sch_SourceDocument: {
      waitForPersistReady: async () => true,
    },
    dmt_EditorControl: {
      openDocument: async (uuid) => 'tab-' + uuid,
      activateDocument: async () => true,
      waitForDocumentReady: async () => true,
    },
    sch_Netlist: {
      getNetlist: async () => buildMockNetlist(state, F),
    },
  };
  return { eda, state };
}

function isOrthogonalLine(line) {
  // line 支持本次工具使用过的两种写法：点对 [[x,y],[x,y]] 或坐标串组 [[x1,y1,x2,y2,...], ...]
  const groups = [];
  if (Array.isArray(line) && Array.isArray(line[0])) {
    if (typeof line[0][0] === 'number') groups.push(line);
    else for (const g of line) if (Array.isArray(g)) groups.push(g);
  }
  for (const g of groups) {
    if (typeof g[0] === 'number') {
      for (let i = 2; i + 1 < g.length; i += 2) {
        const x1 = g[i - 2], y1 = g[i - 1], x2 = g[i], y2 = g[i + 1];
        if (Math.abs(x1 - x2) > 1e-6 && Math.abs(y1 - y2) > 1e-6) return false;
      }
    } else {
      const pts = g;
      for (let i = 1; i < pts.length; i += 1) {
        if (Math.abs(pts[i - 1][0] - pts[i][0]) > 1e-6 && Math.abs(pts[i - 1][1] - pts[i][1]) > 1e-6) return false;
      }
    }
  }
  return true;
}

const spec = {
  components: [
    { designator: 'U1', library: 'C2040', value: 'MCU8' },
    { designator: 'R1', library: 'C25744', value: '10k' },
    { designator: 'C1', library: 'C14663', value: '100nF' },
    { designator: 'C2', library: 'C14663', value: '100nF' },
  ],
  nets: [
    { net: 'GND', pins: ['U1.4', 'U1.8', 'C1.2', 'C2.2'] },
    { net: 'VCC_3V3', pins: ['U1.3', 'C1.1', 'C2.1'] },
    { net: 'SIG_A', pins: ['U1.1', 'R1.1'] },
    { net: 'SIG_B', pins: ['U1.2', 'R1.2'] },
  ],
};
async function testExplicit() {
  const { eda, state } = makeEda();
  const args = {
    spec,
    layout: 'explicit',
    components: undefined,
    options: { pageBounds: { minX: 0, minY: 0, maxX: 1000, maxY: 800 } },
  };
  // explicit 坐标必须放在 spec.components 里
  args.spec = JSON.parse(JSON.stringify(spec));
  Object.assign(args.spec.components[0], { x: 500, y: 400 });
  Object.assign(args.spec.components[1], { x: 300, y: 400 });
  Object.assign(args.spec.components[2], { x: 700, y: 400 });
  Object.assign(args.spec.components[3], { x: 800, y: 400 });
  const res = await run(eda, { args });
  assert.strictEqual(res.ok, true, 'explicit 应成功: ' + res.message + ' / ' + JSON.stringify(res.data && res.data.rollback));
  assert.strictEqual(res.data.components.length, 4);
  assert.strictEqual(res.data.nets.length, 4);
  const modes = Object.fromEntries(res.data.nets.map((n) => [n.net, n.mode]));
  assert.strictEqual(modes.GND, 'flags');
  assert.strictEqual(modes.VCC_3V3, 'flags');
  assert.strictEqual(modes.SIG_A, 'wires');
  assert.strictEqual(modes.SIG_B, 'wires');
  assert.strictEqual(state.labels.length, 0, 'power/ground 网络应使用符号而不是标签');
  assert.strictEqual(state.flags.filter((f) => f.net === 'GND').length, 4, 'GND 每个引脚都应有一个地符号');
  assert.strictEqual(state.flags.filter((f) => f.net === 'VCC_3V3').length, 3, 'VCC_3V3 每个引脚都应有一个电源符号');
  assert.ok(state.flags.some((f) => f.net === 'GND' && f.type === 'Ground'));
  assert.ok(state.flags.some((f) => f.net === 'VCC_3V3' && f.type === 'Power'));
  assert.strictEqual(res.data.wiring.powerFlags, 7);
  assert.strictEqual(res.data.wiring.labels, 0);
  assert.ok(state.wires.some((w) => w.net === 'SIG_A'));
  assert.ok(state.wires.some((w) => w.net === 'SIG_B'));
  for (const w of state.wires) assert.ok(isOrthogonalLine(w.line), '导线段必须正交: ' + JSON.stringify(w.line));
  assert.ok(res.data.verification.placed === 4);
  assert.strictEqual(res.data.verification.netlist.ok, true, '网表核对应通过: ' + JSON.stringify(res.data.verification.netlist));
  console.log('explicit OK  wires=' + state.wires.length + ' labels=' + state.labels.length + ' flags=' + state.flags.length + ' warnings=' + res.warnings.length);
  return res;
}

async function testPowerFlagsDisabled() {
  const { eda, state } = makeEda();
  const res = await run(eda, {
    args: {
      spec: JSON.parse(JSON.stringify(spec)),
      layout: 'auto',
      powerFlags: false,
      wireMode: 'hybrid',
    },
  });
  assert.strictEqual(res.ok, true, 'powerFlags=false 应成功: ' + res.message);
  const modes = Object.fromEntries(res.data.nets.map((n) => [n.net, n.mode]));
  assert.strictEqual(modes.GND, 'labels');
  assert.strictEqual(modes.VCC_3V3, 'labels');
  assert.strictEqual(state.flags.length, 0, '关闭 powerFlags 后不应创建网络符号');
  assert.ok(state.labels.some((l) => l.net === 'GND'));
  assert.ok(state.labels.some((l) => l.net === 'VCC_3V3'));
  assert.strictEqual(res.data.verification.netlist.ok, true, '标签模式网表核对应通过');
  console.log('powerFlags=false OK  labels=' + state.labels.length + ' flags=' + state.flags.length);
}

async function testAuto() {
  const { eda, state } = makeEda();
  const res = await run(eda, {
    args: {
      spec: JSON.parse(JSON.stringify(spec)),
      layout: 'auto',
      wireMode: 'hybrid',
    },
  });
  assert.strictEqual(res.ok, true, 'auto 应成功: ' + res.message);
  assert.strictEqual(res.data.components.length, 4);
  assert.strictEqual(res.data.layout.mode, 'auto');
  assert.strictEqual(res.data.layout.overlaps.length, 0, '自动布局不应重叠: ' + JSON.stringify(res.data.layout.overlaps));
  assert.deepStrictEqual(res.data.layout.pageBounds, { minX: 40, minY: 40, maxX: 1130, maxY: 785 }, '应使用图页实际尺寸留边');
  for (const c of res.data.components) assert.ok(Number.isFinite(c.x) && Number.isFinite(c.y), '器件应有坐标');
  for (const w of state.wires) assert.ok(isOrthogonalLine(w.line), '导线段必须正交');
  console.log('auto OK  bounds=' + JSON.stringify(res.data.layout.pageBounds) + ' wires=' + state.wires.length + ' labels=' + state.labels.length + ' warnings=' + res.warnings.length);
  if (res.warnings.length) console.log('auto warnings:', res.warnings.slice(0, 6));
  return res;
}

async function testValidation() {
  const { eda } = makeEda();
  const res = await run(eda, { args: { spec: { components: [{ designator: 'U1', library: 'C2040' }], nets: [{ net: 'X', pins: ['U1.99'] }] }, layout: 'auto' } });
  assert.strictEqual(res.ok, false);
  assert.strictEqual(res.code, 'PIN_NOT_FOUND');
  assert.strictEqual(res.data.added, 0, '引脚校验应在放器件之前完成');
  const res2 = await run(eda, { args: { spec: { components: [{ designator: 'U1', library: 'C2040' }, { designator: 'R1', library: 'C25744' }], nets: [] } } });
  assert.strictEqual(res2.ok, true, '无网络也应能只放器件: ' + res2.message);
  console.log('validation OK  ' + res.code + ' / empty-net ok');
}

async function testRotationMirror() {
  const { eda } = makeEda();
  const s = JSON.parse(JSON.stringify(spec));
  s.components = s.components.slice(0, 2);
  s.components[0].x = 500; s.components[0].y = 400; s.components[0].rotation = 90;
  s.components[1].x = 300; s.components[1].y = 400; s.components[1].mirror = true;
  s.nets = [
    { net: 'GND', pins: ['U1.4', 'R1.2'] },
    { net: 'SIG_A', pins: ['U1.1', 'R1.1'] },
  ];
  const res = await run(eda, { args: { spec: s, layout: 'explicit', options: { pageBounds: { minX: 0, minY: 0, maxX: 1000, maxY: 800 } } } });
  assert.strictEqual(res.ok, true, '旋转/镜像应成功: ' + res.message + ' / ' + JSON.stringify(res.data && res.data.rollback));
  const u1 = res.data.components.find((c) => c.designator === 'U1');
  const r1 = res.data.components.find((c) => c.designator === 'R1');
  assert.ok(Math.abs(u1.bodyBox.minX - 460) < 1 && Math.abs(u1.bodyBox.maxX - 540) < 1, 'U1 本体盒应按 90° 旋转: ' + JSON.stringify(u1.bodyBox));
  assert.ok(Math.abs(u1.bodyBox.minY - 380) < 1 && Math.abs(u1.bodyBox.maxY - 420) < 1, 'U1 本体盒 Y 范围: ' + JSON.stringify(u1.bodyBox));
  assert.ok(Math.abs(r1.bodyBox.minX - 280) < 1 && Math.abs(r1.bodyBox.maxX - 320) < 1, 'R1 镜像后本体盒: ' + JSON.stringify(r1.bodyBox));
  assert.ok(res.warnings.every((w) => !/引脚\|旋转/.test(w)), '应该能校准旋转/镜像: ' + JSON.stringify(res.warnings));
  console.log('rotation/mirror OK  u1=' + JSON.stringify(u1.bodyBox));
  assert.strictEqual(res.data.verification.netlist.ok, true, '旋转/镜像后网表核对应通过: ' + JSON.stringify(res.data.verification.netlist));
}

async function testRollback() {
  const { eda, state } = makeEda({ wireAt: 2 });
  const s = JSON.parse(JSON.stringify(spec));
  Object.assign(s.components[0], { x: 500, y: 400 });
  Object.assign(s.components[1], { x: 300, y: 400 });
  Object.assign(s.components[2], { x: 700, y: 400 });
  Object.assign(s.components[3], { x: 800, y: 400 });
  const res = await run(eda, { args: { spec: s, layout: 'explicit', options: { pageBounds: { minX: 0, minY: 0, maxX: 1000, maxY: 800 } } } });
  assert.strictEqual(res.ok, false);
  assert.strictEqual(res.code, 'WRITE_FAILED');
  assert.ok(res.data.rollback && res.data.rollback.ok, '回滚应成功');
  assert.strictEqual(state.comps.size, 0, '回滚后不应残留器件');
  assert.strictEqual(state.wires.length, 0, '回滚后不应残留导线');
  assert.strictEqual(state.labels.length, 0, '回滚后不应残留网络标签');
  assert.strictEqual(state.flags.length, 0, '回滚后不应残留网络符号');
  console.log('rollback OK  code=' + res.code);

  const { eda: eda2, state: st2 } = makeEda({ compAt: 2 });
  const res2 = await run(eda2, { args: { spec: JSON.parse(JSON.stringify(spec)), layout: 'auto' } });
  assert.strictEqual(res2.ok, false);
  assert.strictEqual(res2.code, 'PARAM_INVALID');
  assert.strictEqual(st2.comps.size, 0, '放器件中途失败也应回滚第一个器件');
  console.log('partial placement rollback OK');
}

async function testNetlistMismatch() {
  const { eda } = makeEda({ tamperNet: { designator: 'R1', pin: '1', net: 'WRONG_NET' } });
  const s = JSON.parse(JSON.stringify(spec));
  Object.assign(s.components[0], { x: 500, y: 400 });
  Object.assign(s.components[1], { x: 300, y: 400 });
  Object.assign(s.components[2], { x: 700, y: 400 });
  Object.assign(s.components[3], { x: 800, y: 400 });
  const res = await run(eda, { args: { spec: s, layout: 'explicit', options: { pageBounds: { minX: 0, minY: 0, maxX: 1000, maxY: 800 } } } });
  assert.strictEqual(res.ok, true, '写成功但网表不一致时仍应返回 ok=true');
  const n = res.data.verification.netlist;
  assert.strictEqual(n.ok, false);
  assert.ok(n.mismatches.some((m) => m.designator === 'R1' && String(m.pin) === '1' && m.actual === 'WRONG_NET'), '应报告 R1.1 网表不一致: ' + JSON.stringify(n));
  assert.ok(res.warnings.some((w) => /网表核对未通过/.test(w)), '应有网表核对警告');
  console.log('netlist mismatch OK  ' + n.mismatches.length + ' mismatch(es)');
}

async function testNetlistPinsFormat() {
  const { eda } = makeEda({ pinsFormat: true });
  const s = JSON.parse(JSON.stringify(spec));
  Object.assign(s.components[0], { x: 500, y: 400 });
  Object.assign(s.components[1], { x: 300, y: 400 });
  Object.assign(s.components[2], { x: 700, y: 400 });
  Object.assign(s.components[3], { x: 800, y: 400 });
  const res = await run(eda, { args: { spec: s, layout: 'explicit', options: { pageBounds: { minX: 0, minY: 0, maxX: 1000, maxY: 800 } } } });
  assert.strictEqual(res.ok, true, 'pins[] 格式下写成功应返回 ok=true');
  const n = res.data.verification.netlist;
  assert.strictEqual(n.attempted, true, '应尝试网表核对');
  assert.strictEqual(n.ok, true, 'pins[] 格式网表也应通过: ' + JSON.stringify(n));
  console.log('netlist pins[] format OK');
}

(async () => {
  await testExplicit();
  await testPowerFlagsDisabled();
  await testAuto();
  await testValidation();
  await testRotationMirror();
  await testRollback();
  await testNetlistMismatch();
  await testNetlistPinsFormat();
  console.log('ALL MOCK TESTS PASSED');
})().catch((e) => { console.error(e.stack || e); process.exit(1); });
