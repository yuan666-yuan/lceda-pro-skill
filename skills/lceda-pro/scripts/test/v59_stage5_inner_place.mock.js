// v59_stage5_inner_place.mock.js — 阶段 5：内层默认平面策略 + 布局四修专项测试（13 项）
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { solve } = require('../js/pcb_route_solve.js');

const ROOT = path.resolve(__dirname, '..', '..');
const placeSrc = fs.readFileSync(path.join(ROOT, 'scripts', 'js', 'pcb_place.js'), 'utf8');
const reviewSrc = fs.readFileSync(path.join(ROOT, 'scripts', 'js', 'pcb_review.js'), 'utf8');

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log('ok - ' + name);
  } catch (e) {
    console.error('FAIL - ' + name + ': ' + e.message);
    process.exitCode = 1;
  }
}

function runScript(src, eda, args) {
  const fn = new Function('eda', '__CLI__', 'require', 'return (async()=>{' + src + '})()');
  const localRequire = (id) => {
    const base = String(id).split('/').pop();
    return require(path.join(ROOT, 'scripts', 'lib', base));
  };
  return fn(eda, { args }, localRequire);
}

// 轻量 pcb_place mock 环境构造器
function makePlaceEda(spec) {
  const comps = spec.components.map((c) => Object.assign({ rotation: 0, layer: 1, lock: false, footprint: '', componentName: '' }, c));
  const byId = new Map(comps.map((c) => [c.id, c]));
  const boardBox = spec.boardBox || { minX: 0, minY: 0, maxX: 1600, maxY: 1200 };
  const rotOff = (dx, dy, deg) => {
    const k = ((deg % 360) + 360) % 360;
    if (k === 90) return [-dy, dx];
    if (k === 180) return [-dx, -dy];
    if (k === 270) return [dy, -dx];
    return [dx, dy];
  };
  return {
    sys_Timer: { setTimeoutTimer(n, m, cb) { setImmediate(cb); return n; } },
    dmt_Project: { getCurrentProjectInfo: async () => ({ uuid: 'p5', friendlyName: 'stage5' }) },
    dmt_Board: { getAllBoardsInfo: async () => [{ name: 'B1', pcb: { uuid: 'pcb5' } }] },
    dmt_EditorControl: { openDocument: async () => 'tab5', activateDocument: async () => true },
    pcb_Layer: { getTheNumberOfCopperLayers: async () => spec.copperLayers || 2 },
    pcb_Document: {
      getRatlines: async () => ({ items: [], hasMore: false }),
      beginCommandGroup: async () => ({ groupId: 'g5' }),
      commitCommandGroup: async () => true,
      rollbackCommandGroup: async () => true,
      save: async () => true,
    },
    pcb_Primitive: {
      findPrimitives: async () => ({ items: [{ primitiveId: 'outline1' }] }),
      getPrimitivesBBox: async (ids) => {
        if (ids[0] === 'outline1') return boardBox;
        const c = byId.get(ids[0]);
        const swap = ((c.rotation % 360) + 360) % 360 === 90 || ((c.rotation % 360) + 360) % 360 === 270;
        const w = swap ? c.h : c.w, h = swap ? c.w : c.h;
        return { minX: c.x - w / 2, maxX: c.x + w / 2, minY: c.y - h / 2, maxY: c.y + h / 2 };
      },
    },
    pcb_PrimitiveComponent: {
      getAll: async () => comps.map((c) => ({
        getState_PrimitiveId: () => c.id,
        getState_Designator: () => c.designator,
        getState_Footprint: () => c.footprint,
        getState_Name: () => c.componentName,
        getState_PrimitiveLock: () => !!c.lock,
        getState_X: () => c.x,
        getState_Y: () => c.y,
        getState_Rotation: () => c.rotation,
        getState_Layer: () => c.layer,
      })),
      getAllPinsByPrimitiveId: async (id) => {
        const c = byId.get(id);
        return (c.pads || []).map((p, idx) => {
          const [rx, ry] = rotOff(p.dx, p.dy, c.rotation);
          return {
            getState_PrimitiveId: () => id + '_p' + idx,
            getState_PadNumber: () => String(p.pad || (idx + 1)),
            getState_Net: () => p.net || '',
            getState_X: () => c.x + rx,
            getState_Y: () => c.y + ry,
            getState_Width: () => p.w || 20,
            getState_Height: () => p.h || 20,
            getState_Layer: () => c.layer,
          };
        });
      },
      modify: async (id, patch) => {
        const c = byId.get(id);
        if (patch.x != null) c.x = patch.x;
        if (patch.y != null) c.y = patch.y;
        if (patch.rotation != null) c.rotation = patch.rotation;
      },
    },
    pcb_PrimitiveRegion: { getAll: async () => [] },
    pcb_PrimitiveAttribute: { getAll: async () => [] },
  };
}

// 轻量 pcb_review mock 构造器（测试内层信号提示 + 丝印压焊盘报错/丝印压丝印不报错）
function makeReviewEda(spec) {
  const copperLayers = spec.copperLayers || 4;
  const layers = [];
  for (let i = 1; i <= copperLayers; i++) layers.push({ id: i, type: i <= 2 ? 'SIGNAL' : 'PLANE', layerStatus: 1 });
  const lines = (spec.lines || []).map((l, idx) => ({
    getState_PrimitiveId: () => 'ln' + idx,
    getState_Net: () => l.net,
    getState_Layer: () => l.layer,
    getState_StartX: () => l.x1, getState_StartY: () => l.y1,
    getState_EndX: () => l.x2, getState_EndY: () => l.y2,
    getState_LineWidth: () => l.width || 6,
  }));
  const pads = (spec.pads || []).map((p, idx) => ({
    getState_PrimitiveId: () => 'pad' + idx,
    getState_PadNumber: () => String(p.pad || (idx + 1)),
    getState_Net: () => p.net || 'SIG1',
    getState_X: () => p.x, getState_Y: () => p.y,
    getState_Width: () => p.w || 30, getState_Height: () => p.h || 30,
    getState_Pad: () => ['RECT', p.w || 30, p.h || 30],
    getState_Layer: () => p.layer || 1,
  }));
  const attrs = (spec.silkAttrs || []).map((a, idx) => ({
    getState_PrimitiveId: () => 'attr' + idx,
    getState_Layer: () => a.layer || 3,
    getState_Key: () => a.key || 'Designator',
    getState_Value: () => a.text,
    getState_ValueVisible: () => true,
    getState_KeyVisible: () => false,
    getState_ParentPrimitiveId: () => a.parentId || null,
    getState_X: () => a.x, getState_Y: () => a.y,
    getState_Rotation: () => a.rot || 0,
    getState_FontSize: () => a.fs || 32,
    getState_LineWidth: () => a.lw || 5,
  }));
  return {
    sys_Timer: { setTimeoutTimer(n, m, cb) { setImmediate(cb); return n; } },
    dmt_Project: { getCurrentProjectInfo: async () => ({ uuid: 'r5', friendlyName: 'review5' }) },
    dmt_Board: { getAllBoardsInfo: async () => [{ name: 'B1', pcb: { uuid: 'pcb_r5' } }] },
    dmt_EditorControl: { openDocument: async () => 'tab_r5', activateDocument: async () => true },
    pcb_Layer: {
      getAllLayers: async () => layers,
      getTheNumberOfCopperLayers: async () => copperLayers,
      getStackup: async () => ({ unit: 'mm', layers: layers.map((l) => ({ layerId: l.id, kind: 'copper', thickness: 0.035 })) }),
    },
    pcb_Net: { getAllNetsName: async () => ['SIG1', 'GND', '3V3'] },
    pcb_Drc: { getCurrentRuleConfiguration: async () => ({}) },
    pcb_Document: { getRatlines: async () => ({ items: [], hasMore: false }) },
    pcb_Primitive: {
      findPrimitives: async () => ({ items: [{ primitiveId: 'out1' }] }),
      getPrimitivesBBox: async () => ({ minX: 0, minY: 0, maxX: 1000, maxY: 1000 }),
    },
    pcb_PrimitiveComponent: {
      getAll: async () => [{
        getState_PrimitiveId: () => 'c1', getState_Designator: () => 'R1',
        getState_X: () => 200, getState_Y: () => 200, getState_Layer: () => 1,
      }],
      getAllPinsByPrimitiveId: async () => pads,
    },
    pcb_PrimitiveLine: { getAll: async () => lines },
    pcb_PrimitiveVia: { getAll: async () => [] },
    pcb_PrimitivePour: { getAll: async () => [] },
    pcb_PrimitiveRegion: { getAll: async () => [] },
    pcb_PrimitiveAttribute: { getAll: async () => attrs },
    pcb_PrimitiveString: { getAll: async () => [] },
  };
}

(async () => {
  // 1. 四层板内层默认无信号（两外层都被拦时不得私自借内层；外层可通时内层信号段 = 0）
  await test('1. 四层板内层默认作电源/地平面：默认不布内层信号线（innerSignalSegments=0）', async () => {
    const res = solve({
      routeContext: {
        boardBox: { minX: 0, minY: 0, maxX: 800, maxY: 600 },
        pads: [
          { designator: 'R1', padNumber: '1', net: 'SIG_4L', x: 100, y: 300, width: 20, height: 20, layer: 1, layerIds: [1] },
          { designator: 'R2', padNumber: '1', net: 'SIG_4L', x: 700, y: 300, width: 20, height: 20, layer: 1, layerIds: [1] },
        ],
        lines: [], vias: [],
        // 顶层 + 底层被全高禁布墙封死，只有内层 3/4 通畅
        keepouts: [{ minX: 350, minY: 0, maxX: 450, maxY: 600, layers: [1, 2] }],
      },
      nets: ['SIG_4L'],
      options: { layers: [1, 2, 3, 4], gridMil: 5, clearanceMil: 6, returnViaSuggestions: false },
    });
    assert.strictEqual(res.stats.innerLayerPolicy.innerSignalRoutingAllowed, false);
    assert.strictEqual(res.stats.innerLayerPolicy.innerSignalSegments, 0, '默认不得在内层布信号线');
    assert.strictEqual(res.solved.length, 0, '外层全封时默认应失败而非私自穿内层');
  });

  // 2. 四层板显式开启 allowInnerSignalRouting:true -> 允许走内层且报告声明
  await test('2. 四层板显式开启 allowInnerSignalRouting=true 才允许走内层并留痕声明', async () => {
    const res = solve({
      routeContext: {
        boardBox: { minX: 0, minY: 0, maxX: 800, maxY: 600 },
        pads: [
          { designator: 'R1', padNumber: '1', net: 'SIG_4L', x: 100, y: 300, width: 20, height: 20, layer: 1, layerIds: [1] },
          { designator: 'R2', padNumber: '1', net: 'SIG_4L', x: 700, y: 300, width: 20, height: 20, layer: 1, layerIds: [1] },
        ],
        lines: [], vias: [],
        keepouts: [{ minX: 350, minY: 0, maxX: 450, maxY: 600, layers: [1, 2] }],
      },
      nets: ['SIG_4L'],
      options: { layers: [1, 2, 3, 4], allowInnerSignalRouting: true, gridMil: 5, clearanceMil: 6, returnViaSuggestions: false },
    });
    assert.strictEqual(res.solved.length, 1, JSON.stringify(res.failed));
    assert.strictEqual(res.stats.innerLayerPolicy.innerSignalRoutingAllowed, true);
    assert.ok(res.stats.innerLayerPolicy.innerSignalSegments >= 1, '开启后应实际用到内层');
    assert.ok(res.warnings.some((w) => w.includes('allowInnerSignalRouting')), '报告 warnings 须显式声明');
  });

  // 3. 合成四层板常规布线：默认内层信号线数 = 0 且全部经外层布通
  await test('3. 合成四层板常规 6 网：默认全部外层布通，内层信号线数严格为 0', async () => {
    const pads = [], nets = [];
    for (let i = 0; i < 6; i++) {
      const net = 'L4_S' + i;
      nets.push({ net, widthMil: 6 });
      pads.push({ designator: 'U1', padNumber: String(i + 1), net, x: 120, y: 120 + i * 60, width: 20, height: 20, layer: 1, layerIds: [1] });
      pads.push({ designator: 'U2', padNumber: String(i + 1), net, x: 680, y: 120 + (5 - i) * 60, width: 20, height: 20, layer: 1, layerIds: [1] });
    }
    const res = solve({
      routeContext: { boardBox: { minX: 0, minY: 0, maxX: 800, maxY: 600 }, pads, lines: [], vias: [], keepouts: [] },
      nets,
      options: { layers: [1, 2, 3, 4], gridMil: 5, clearanceMil: 6, returnViaSuggestions: false },
    });
    assert.strictEqual(res.solved.length, 6, JSON.stringify(res.failed));
    assert.strictEqual(res.stats.innerLayerPolicy.innerSignalSegments, 0);
    assert.strictEqual(res.routes.filter((r) => r.layer !== 1 && r.layer !== 2).length, 0);
  });

  // 4. 审板对四层板内层信号线报 info 提示（不报死错）
  await test('4. 审板 pcb_review 对四层板内层信号线报 info 提示，不导致 passed 死错', async () => {
    const eda = makeReviewEda({
      copperLayers: 4,
      lines: [{ net: 'SIG1', layer: 3, x1: 100, y1: 100, x2: 300, y2: 100, width: 6 }],
    });
    const res = await runScript(reviewSrc, eda, { checks: ['routeNeatness'] });
    assert.strictEqual(res.ok, true);
    const infoHit = res.data.findings.find((f) => f.subType === 'innerPlaneSignal');
    assert.ok(infoHit, '应检出 innerPlaneSignal 提示');
    assert.strictEqual(infoHit.severity, 'info', '内层信号应报 info 提示而非 error');
    assert.strictEqual(res.data.passed, true, '内层信号提示不应报死错');
  });

  // 5. 元件旋转进优化循环（构造转 90° 显著更优的 IC 用例，验证选中 90°）
  await test('5. 元件旋转进优化循环：构造转 90° 显著更优的 IC 用例，验证默认选中 90°', async () => {
    // U1 在中心 (500,500)：0° 时左焊盘(-60,0)接右侧固定件 J_TOP(500,900)，右焊盘(+60,0)接下方固定件 J_BOT(500,100)
    // 旋转 90° 后：(-60,0) -> (0,-60) 朝下？注意 rotateOffset(90): (-dy, dx):
    // p1=(60, 0) -> (0, 60) 朝上接 J_TOP(500,900)！p2=(-60, 0) -> (0, -60) 朝下接 J_BOT(500,100)！
    // 若在 0° 时 p1=(60,0) 接 TOP，p2=(-60,0) 接 BOT，加上 4 个对称信号脚，转 90° 让所有焊盘直接面向上/下减少 2*120*2 = 480mil HPWL！
    const eda = makePlaceEda({
      boardBox: { minX: 0, minY: 0, maxX: 1000, maxY: 1000 },
      components: [
        {
          id: 'u1', designator: 'U1', x: 500, y: 500, w: 120, h: 120,
          pads: [
            { pad: 1, net: 'T1', dx: 60, dy: -20 },
            { pad: 2, net: 'T2', dx: 60, dy: 20 },
            { pad: 3, net: 'B1', dx: -60, dy: -20 },
            { pad: 4, net: 'B2', dx: -60, dy: 20 },
          ],
        },
        { id: 'jt', designator: 'H1', lock: true, x: 500, y: 900, w: 80, h: 40, pads: [{ pad: 1, net: 'T1', dx: 20, dy: 0 }, { pad: 2, net: 'T2', dx: -20, dy: 0 }] },
        { id: 'jb', designator: 'H2', lock: true, x: 500, y: 100, w: 80, h: 40, pads: [{ pad: 1, net: 'B1', dx: 20, dy: 0 }, { pad: 2, net: 'B2', dx: -20, dy: 0 }] },
      ],
    });
    const res = await runScript(placeSrc, eda, { dryRun: true, save: false, tidySilkscreen: false, profile: { placement: { restarts: 2, iterations: 40, refinement: { enabled: false } } } });
    assert.strictEqual(res.ok, true, res.message);
    const u1 = res.data.components.find((c) => c.designator === 'U1');
    assert.strictEqual(u1.to.rotation, 90, '即使关闭事后 SA 精修，优化循环内也应直接选中 90°，实际 ' + u1.to.rotation);
    assert.ok(res.data.hpwl.after < res.data.hpwl.before, '转 90° 后 HPWL 应显著降低');
  });

  // 6. IC 旋转默认开，allowIcRotation=false 时关闭
  await test('6. allowIcRotation=false 时禁止 IC 旋转', async () => {
    const eda = makePlaceEda({
      boardBox: { minX: 0, minY: 0, maxX: 1000, maxY: 1000 },
      components: [
        { id: 'u1', designator: 'U1', x: 500, y: 500, w: 120, h: 120, pads: [{ pad: 1, net: 'T1', dx: 60, dy: 0 }, { pad: 2, net: 'B1', dx: -60, dy: 0 }] },
        { id: 'jt', designator: 'H1', lock: true, x: 500, y: 900, w: 60, h: 40, pads: [{ pad: 1, net: 'T1', dx: 0, dy: 0 }] },
        { id: 'jb', designator: 'H2', lock: true, x: 500, y: 100, w: 60, h: 40, pads: [{ pad: 1, net: 'B1', dx: 0, dy: 0 }] },
      ],
    });
    const res = await runScript(placeSrc, eda, { dryRun: true, save: false, tidySilkscreen: false, allowIcRotation: false, profile: { placement: { restarts: 2, iterations: 40 } } });
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.data.rotatedIcs.length, 0);
  });

  // 7. 接口元件（USB/HDMI/RJ45）朝向锁定：即使翻转 180° 飞线更短也不得转接口
  await test('7. 接口元件朝向锁定：USB1/HDMI1/RJ45_1 在优化与精修中严禁旋转', async () => {
    const eda = makePlaceEda({
      boardBox: { minX: 0, minY: 0, maxX: 1400, maxY: 1000 },
      components: [
        // USB1 在左板边，故意把焊盘反向交叉，验证优化器与 SA 都不许转 USB1
        { id: 'usb', designator: 'USB1', footprint: 'USB-C-16P', x: 60, y: 500, w: 80, h: 120, rotation: 0, pads: [{ pad: 1, net: 'DP', dx: 20, dy: -40 }, { pad: 2, net: 'DN', dx: 20, dy: 40 }] },
        { id: 'hdmi', designator: 'HDMI1', footprint: 'HDMI-A', x: 1340, y: 500, w: 80, h: 140, rotation: 180, pads: [{ pad: 1, net: 'H1', dx: -20, dy: -40 }, { pad: 2, net: 'H2', dx: -20, dy: 40 }] },
        { id: 'rj', designator: 'RJ45_1', componentName: 'Ethernet RJ45', x: 700, y: 60, w: 140, h: 100, rotation: 90, pads: [{ pad: 1, net: 'E1', dx: -40, dy: 20 }, { pad: 2, net: 'E2', dx: 40, dy: 20 }] },
        { id: 'u1', designator: 'U1', lock: true, x: 700, y: 500, w: 120, h: 120, pads: [{ pad: 1, net: 'DP', dx: -40, dy: 40 }, { pad: 2, net: 'DN', dx: -40, dy: -40 }, { pad: 3, net: 'H1', dx: 40, dy: 40 }, { pad: 4, net: 'H2', dx: 40, dy: -40 }, { pad: 5, net: 'E1', dx: 40, dy: -40 }, { pad: 6, net: 'E2', dx: -40, dy: -40 }] },
      ],
    });
    const res = await runScript(placeSrc, eda, { dryRun: true, save: false, tidySilkscreen: false, profile: { placement: { restarts: 3, iterations: 60 } } });
    assert.strictEqual(res.ok, true, res.message);
    for (const [des, origRot] of [['USB1', 0], ['HDMI1', 180], ['RJ45_1', 90]]) {
      const c = res.data.components.find((x) => x.designator === des);
      assert.strictEqual(c.to.rotation, origRot, des + ' 接口朝向被错误旋转：' + c.to.rotation);
    }
    assert.strictEqual(res.data.interfaceOrientation.locked.length, 3, '三个接口都应在 locked 列表留痕');
  });

  // 8. 识别不了的普通连接器（如 J1/CON1）列入 unrecognizedConnectors 报告清单
  await test('8. 未知接口类连接器（J1/CON1）在报告 interfaceOrientation.unrecognizedConnectors 列明', async () => {
    const eda = makePlaceEda({
      boardBox: { minX: 0, minY: 0, maxX: 1000, maxY: 800 },
      components: [
        { id: 'j1', designator: 'J1', footprint: 'HDR-2x5', x: 80, y: 400, w: 60, h: 120, pads: [{ pad: 1, net: 'S1', dx: 0, dy: -20 }, { pad: 2, net: 'S2', dx: 0, dy: 20 }] },
        { id: 'u1', designator: 'U1', lock: true, x: 500, y: 400, w: 100, h: 100, pads: [{ pad: 1, net: 'S1', dx: -30, dy: -20 }, { pad: 2, net: 'S2', dx: -30, dy: 20 }] },
      ],
    });
    const res = await runScript(placeSrc, eda, { dryRun: true, save: false, tidySilkscreen: false, profile: { placement: { restarts: 1, iterations: 30 } } });
    assert.strictEqual(res.ok, true);
    assert.ok(res.data.interfaceOrientation.unrecognizedConnectors.some((x) => x.designator === 'J1'));
  });

  // 9. 丝印压焊盘/铜箔报错（severity: 'error', subType: 'onPad'）
  await test('9. 丝印口径：丝印压焊盘/铜箔报 error（subType=onPad）', async () => {
    const eda = makeReviewEda({
      copperLayers: 2,
      pads: [{ pad: 1, net: 'SIG1', x: 200, y: 200, w: 40, h: 40, layer: 1 }],
      silkAttrs: [{ text: 'R1', x: 200, y: 200, rot: 0, fs: 32, lw: 5, layer: 3 }],
    });
    const res = await runScript(reviewSrc, eda, { checks: ['silkscreen'] });
    assert.strictEqual(res.ok, true);
    const hit = res.data.findings.find((f) => f.category === 'silkscreen' && f.subType === 'onPad');
    assert.ok(hit, '应检出丝印压焊盘');
    assert.strictEqual(hit.severity, 'error', '丝印压焊盘必须报 error');
  });

  // 10. 密集板丝印压丝印允许不报错
  await test('10. 丝印口径：密集时丝印压丝印允许，不报错也不报警告', async () => {
    const eda = makeReviewEda({
      copperLayers: 2,
      pads: [{ pad: 1, net: 'SIG1', x: 100, y: 100, w: 30, h: 30, layer: 1 }],
      silkAttrs: [
        { text: 'R1', x: 400, y: 400, rot: 0, fs: 32, lw: 5, layer: 3 },
        { text: 'R2', x: 410, y: 405, rot: 0, fs: 32, lw: 5, layer: 3 },
      ],
    });
    const res = await runScript(reviewSrc, eda, { checks: ['silkscreen'] });
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.data.findings.filter((f) => f.category === 'silkscreen').length, 0, '丝印压丝印不得报错');
  });

  // 11. 元件零重叠：初始全叠在一起的 6 个器件经 legalize 后 overlap.pairs === 0
  await test('11. 元件零重叠：初始重叠器件经布局+legalize 后保证 overlap.pairs=0', async () => {
    const comps = [];
    for (let i = 0; i < 6; i++) {
      comps.push({
        id: 'c' + i, designator: 'R' + (i + 1), x: 400 + i * 5, y: 400 + i * 5, w: 60, h: 40,
        pads: [{ pad: 1, net: 'N' + i, dx: -20, dy: 0 }, { pad: 2, net: 'N' + ((i + 1) % 6), dx: 20, dy: 0 }],
      });
    }
    const eda = makePlaceEda({ boardBox: { minX: 0, minY: 0, maxX: 1000, maxY: 800 }, components: comps });
    const res = await runScript(placeSrc, eda, { dryRun: false, save: true, tidySilkscreen: false, profile: { placement: { restarts: 2, iterations: 60 } } });
    assert.strictEqual(res.ok, true, res.message);
    assert.strictEqual(res.data.overlap.pairs, 0);
    assert.strictEqual(res.data.overlap.outOfBounds, 0);
  });

  // 12. 布局不散：散开合成板经紧凑度代价优化后包围盒面积显著收敛，零重叠
  await test('12. 布局不散：紧凑度项使散开合成板包围盒面积与 HPWL 同步收敛', async () => {
    const eda = makePlaceEda({
      boardBox: { minX: 0, minY: 0, maxX: 2000, maxY: 1600 },
      components: [
        { id: 'u1', designator: 'U1', x: 1000, y: 800, w: 140, h: 140, pads: [{ pad: 1, net: 'S1', dx: -50, dy: 0 }, { pad: 2, net: 'S2', dx: 50, dy: 0 }, { pad: 3, net: 'S3', dx: 0, dy: 50 }, { pad: 4, net: 'S4', dx: 0, dy: -50 }] },
        { id: 'r1', designator: 'R1', x: 150, y: 150, w: 50, h: 30, pads: [{ pad: 1, net: 'S1', dx: 15, dy: 0 }, { pad: 2, net: 'GND', dx: -15, dy: 0 }] },
        { id: 'r2', designator: 'R2', x: 1850, y: 150, w: 50, h: 30, pads: [{ pad: 1, net: 'S2', dx: -15, dy: 0 }, { pad: 2, net: 'GND', dx: 15, dy: 0 }] },
        { id: 'r3', designator: 'R3', x: 1850, y: 1450, w: 50, h: 30, pads: [{ pad: 1, net: 'S3', dx: -15, dy: 0 }, { pad: 2, net: 'GND', dx: 15, dy: 0 }] },
        { id: 'r4', designator: 'R4', x: 150, y: 1450, w: 50, h: 30, pads: [{ pad: 1, net: 'S4', dx: 15, dy: 0 }, { pad: 2, net: 'GND', dx: -15, dy: 0 }] },
      ],
    });
    const res = await runScript(placeSrc, eda, { dryRun: true, save: false, tidySilkscreen: false, profile: { placement: { restarts: 3, iterations: 100 } } });
    assert.strictEqual(res.ok, true, res.message);
    const bArea = res.data.compactness.before.envelopeAreaSqMil;
    const aArea = res.data.compactness.after.envelopeAreaSqMil;
    console.log('  [合成布局紧凑度对照] envelopeArea: ' + bArea + ' -> ' + aArea + ' sqMil, HPWL: ' + res.data.hpwl.before + ' -> ' + res.data.hpwl.after + ' mil');
    assert.ok(aArea < bArea * 0.4, '布局包围盒面积应大幅收敛不摊开：' + bArea + ' -> ' + aArea);
    assert.ok(res.data.hpwl.after < res.data.hpwl.before * 0.4, 'HPWL 应大幅下降');
    assert.strictEqual(res.data.overlap.pairs, 0);
  });

  // 13. 对比有紧凑度权重（0.15）与无紧凑度权重（0）：紧凑度不回退
  await test('13. 布局紧凑度权重（0.15 vs 0）对照：加紧凑度项后包围盒面积不回退', async () => {
    const buildSpec = () => ({
      boardBox: { minX: 0, minY: 0, maxX: 1600, maxY: 1200 },
      components: [
        { id: 'u1', designator: 'U1', x: 800, y: 600, w: 120, h: 120, pads: [{ pad: 1, net: 'A', dx: -40, dy: 0 }, { pad: 2, net: 'B', dx: 40, dy: 0 }] },
        { id: 'r1', designator: 'R1', x: 200, y: 200, w: 50, h: 30, pads: [{ pad: 1, net: 'A', dx: 15, dy: 0 }] },
        { id: 'r2', designator: 'R2', x: 1400, y: 1000, w: 50, h: 30, pads: [{ pad: 1, net: 'B', dx: -15, dy: 0 }] },
        { id: 'r3', designator: 'R3', x: 1400, y: 200, w: 50, h: 30, pads: [] },
      ],
    });
    const rOff = await runScript(placeSrc, makePlaceEda(buildSpec()), { dryRun: true, save: false, tidySilkscreen: false, profile: { placement: { restarts: 2, iterations: 80, costWeights: { compactnessMil: 0 } } } });
    const rOn = await runScript(placeSrc, makePlaceEda(buildSpec()), { dryRun: true, save: false, tidySilkscreen: false, profile: { placement: { restarts: 2, iterations: 80, costWeights: { compactnessMil: 0.15 } } } });
    console.log('  [compactnessMil 0 vs 0.15] area: ' + rOff.data.compactness.after.envelopeAreaSqMil + ' -> ' + rOn.data.compactness.after.envelopeAreaSqMil + ' sqMil');
    assert.ok(rOn.data.compactness.after.envelopeAreaSqMil <= rOff.data.compactness.after.envelopeAreaSqMil + 1, '开启紧凑度项后包围盒面积不得回退');
    assert.strictEqual(rOn.data.overlap.pairs, 0);
  });

  if (process.exitCode) console.error('STAGE 5 TESTS FAILED');
  else console.log('ALL ' + passed + ' STAGE 5 INNER-PLANE & PLACEMENT TESTS PASSED');
})();
