// v58_board_setup_p0c.mock.js — P0-C R source 回退、三档状态与 outcome 离线回归
// MOCK ONLY：不连接客户端，不证明实机 API 行为；LIVE UNMEASURED。
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..', '..');
const TOOL_FILE = path.join(ROOT, 'scripts', 'js', 'pcb_board_setup.js');
const toolSource = fs.readFileSync(TOOL_FILE, 'utf8');
const boardSetup = new Function('eda', '__CLI__', 'return (async()=>{' + toolSource + '})()');

function sourceBBox(source) {
  if (source[0] === 'R') {
    return { minX: source[1], minY: source[2] - source[4], maxX: source[1] + source[3], maxY: source[2] };
  }
  const points = [];
  for (let i = 0; i < source.length; i += 1) {
    if ((source[i] === 'M' || source[i] === 'L') && typeof source[i + 1] === 'number') points.push({ x: source[i + 1], y: source[i + 2] });
  }
  return {
    minX: Math.min(...points.map((p) => p.x)), minY: Math.min(...points.map((p) => p.y)),
    maxX: Math.max(...points.map((p) => p.x)), maxY: Math.max(...points.map((p) => p.y)),
  };
}

function makeEda(options) {
  const o = options || {};
  const state = {
    polygonSources: [], createArgs: [], created: {},
    writes: { polylineCreate: 0, polylineDelete: 0, lineDelete: 0, arcDelete: 0, drcOverwrite: 0, regionCreate: 0, viaCreate: 0, padCreate: 0, save: 0 },
  };
  function outlineObject(id, source) {
    const readSource = Object.prototype.hasOwnProperty.call(o, 'readbackSource') ? o.readbackSource : source;
    return {
      getState_PrimitiveId: () => id,
      getState_Layer: () => o.readbackLayer === undefined ? 11 : o.readbackLayer,
      getState_Polygon: () => ({ getSource: () => readSource }),
    };
  }
  const eda = {
    _state: state,
    sys_Timer: { setTimeoutTimer: (name, ms, cb) => setImmediate(cb) },
    dmt_Project: { getCurrentProjectInfo: async () => ({ uuid: 'p-p0c', friendlyName: 'P0C Mock' }) },
    dmt_Board: { getAllBoardsInfo: async () => [{ name: 'B1', pcb: { uuid: 'pcb-p0c' }, schematic: { uuid: 'sch-p0c' } }] },
    dmt_EditorControl: { openDocument: async () => 'tab-p0c', activateDocument: async () => true },
    pcb_Document: { save: async () => { state.writes.save += 1; return true; } },
    pcb_Primitive: {
      findPrimitives: async () => ({ items: [], hasMore: false }),
      getPrimitivesBBox: async (ids) => {
        const object = state.created[ids[0]];
        if (!object) return null;
        const box = sourceBBox(object.getState_Polygon().getSource());
        if (typeof o.bboxOverride === 'function') return o.bboxOverride(box);
        return o.bboxOverride || box;
      },
    },
    pcb_MathPolygon: {
      createPolygon: (source) => {
        state.polygonSources.push(source.slice());
        if (o.oldPolygonNull && source[0] !== 'R') return null;
        return { getSource: () => source };
      },
    },
    pcb_PrimitivePolyline: {
      create: async (net, layer, polygon, width, lock) => {
        state.writes.polylineCreate += 1;
        state.createArgs.push([net, layer, polygon.getSource().slice(), width, lock]);
        if (o.createUndefined) return undefined;
        const id = 'outline-p0c-' + state.writes.polylineCreate;
        const object = outlineObject(id, polygon.getSource());
        state.created[id] = object;
        return object;
      },
      get: async (id) => o.readbackMissing ? null : (state.created[id] || null),
      getAll: async () => Object.values(state.created),
      delete: async () => { state.writes.polylineDelete += 1; return true; },
    },
    pcb_PrimitiveLine: { delete: async () => { state.writes.lineDelete += 1; return true; } },
    pcb_PrimitiveArc: { delete: async () => { state.writes.arcDelete += 1; return true; } },
    pcb_PrimitiveRegion: { create: async () => { state.writes.regionCreate += 1; throw new Error('禁止 Region 写入'); } },
    pcb_PrimitiveVia: { create: async () => { state.writes.viaCreate += 1; throw new Error('禁止 Via 写入'); } },
    pcb_PrimitivePad: { create: async () => { state.writes.padCreate += 1; throw new Error('禁止 Pad 写入'); } },
    pcb_PrimitiveComponent: { getAll: async () => [], getAllPinsByPrimitiveId: async () => [] },
    pcb_Layer: { getStackup: async () => null },
    pcb_Drc: {
      getCurrentRuleConfiguration: async () => ({}),
      overwriteCurrentRuleConfiguration: async () => { state.writes.drcOverwrite += 1; return true; },
    },
  };
  return eda;
}

async function runBoard(eda, args) {
  return boardSetup(eda, { args: Object.assign({ includeKeepout: false }, args || {}) });
}
function assertOutcome(result, outcome) {
  assert.strictEqual(result.outcome, outcome, JSON.stringify(result));
  assert.strictEqual(result.data.outcome, outcome, JSON.stringify(result));
}
function assertUnknownGuard(result) {
  assertOutcome(result, 'unknown');
  assert.strictEqual(result.retryAllowed, false);
  assert.strictEqual(result.data.retryAllowed, false);
  assert.ok(result.nextAction.includes('只读') && result.nextAction.includes('未落盘') && result.nextAction.includes('人工'), result.nextAction);
  assert.strictEqual(result.data.nextAction, result.nextAction);
}
function assertZeroWrites(eda) {
  assert.deepStrictEqual(eda._state.writes, {
    polylineCreate: 0, polylineDelete: 0, lineDelete: 0, arcDelete: 0,
    drcOverwrite: 0, regionCreate: 0, viaCreate: 0, padCreate: 0, save: 0,
  });
}

async function testExactRSourceFallback() {
  const cases = [
    {
      outline: { type: 'rounded-rectangle', units: 'mil', x: 40, y: 70, width: 3960, height: 2510, cornerRadius: 100 },
      expected: ['R', 40, 2580, 3960, 2510, 0, 100],
    },
    {
      outline: { type: 'rectangle', units: 'mil', x: -20, y: 30, width: 100, height: 50 },
      expected: ['R', -20, 80, 100, 50, 0, 0],
    },
  ];
  for (const item of cases) {
    const eda = makeEda({ oldPolygonNull: true });
    const result = await runBoard(eda, { outline: item.outline, dryRun: false, confirmed: true });
    assert.strictEqual(result.ok, true, JSON.stringify(result));
    assertOutcome(result, 'success');
    assert.deepStrictEqual(result.data.outlineStages, { plan: 'PASS', write: 'PASS', readback: 'PASS' });
    assert.deepStrictEqual(result.data.outlineWrite.source, item.expected);
    assert.deepStrictEqual(eda._state.polygonSources[1], item.expected);
    assert.strictEqual(eda._state.polygonSources[0][0], 'M');
    assert.strictEqual(eda._state.polygonSources.length, 2);
    assert.strictEqual(result.data.outlineWrite.fallbackUsed, true);
    assert.strictEqual(result.data.outlineWrite.apiPath, 'eda.pcb_MathPolygon.createPolygon(R)->eda.pcb_PrimitivePolyline.create');
    assert.strictEqual(eda._state.createArgs.length, 1, 'R 回落后只能调用一次 Polyline.create');
    assert.deepStrictEqual(eda._state.createArgs[0][2], item.expected);
    assert.strictEqual(result.data.readback.closed, true, 'R source 必须识别为闭合');
    assert.strictEqual(result.data.readback.layer, 11);
    assert.strictEqual(result.data.readback.status, 'PASS');
    assert.strictEqual(eda._state.writes.save, 1);
  }
  console.log('ok - P0-C #1 矩形/圆角 R source 精确生成（3960×2510/r100）、单次创建、三档 PASS');
}

async function testDryRunStagesZeroWrites() {
  const eda = makeEda({ oldPolygonNull: true });
  const result = await runBoard(eda, {
    outline: { type: 'rounded-rectangle', width: 3960, height: 2510, cornerRadius: 100 }, dryRun: true,
  });
  assert.strictEqual(result.ok, true, JSON.stringify(result));
  assertOutcome(result, 'success');
  assert.deepStrictEqual(result.data.outlineStages, { plan: 'PASS', write: 'NOT_REQUESTED', readback: 'NOT_REQUESTED' });
  assert.strictEqual(eda._state.polygonSources.length, 0, 'dryRun 不应构造官方 polygon');
  assert.strictEqual(eda._state.createArgs.length, 0);
  assertZeroWrites(eda);
  console.log('ok - P0-C #2 dryRun plan=PASS、write/readback=NOT_REQUESTED 且全部写计数为零');
}

async function testLegacyPolygonSourceUnchanged() {
  const eda = makeEda();
  const source = ['M', 0, 0, 'L', 800, 0, 'L', 800, 400, 'L', 0, 400, 'Z'];
  const result = await runBoard(eda, {
    outline: { type: 'polygon', units: 'mil', points: [[0, 0], [800, 0], [800, 400], [0, 400]] },
    dryRun: false, confirmed: true,
  });
  assert.strictEqual(result.ok, true, JSON.stringify(result));
  assert.deepStrictEqual(eda._state.polygonSources, [source], '多边形不得尝试 R fallback');
  assert.deepStrictEqual(result.data.outlineWrite.source, source);
  assert.strictEqual(result.data.outlineWrite.fallbackUsed, false);
  assert.strictEqual(result.data.outlineWrite.apiPath, 'eda.pcb_MathPolygon.createPolygon(M/L/Z)->eda.pcb_PrimitivePolyline.create');
  assert.strictEqual(eda._state.createArgs.length, 1);
  assert.deepStrictEqual(result.data.outlineStages, { plan: 'PASS', write: 'PASS', readback: 'PASS' });
  console.log('ok - P0-C #3 旧多边形 M/L/Z 主路径不回归、不误用 R source');
}

async function testCreateUndefinedUnknownNoRetry() {
  const eda = makeEda({ oldPolygonNull: true, createUndefined: true });
  const result = await runBoard(eda, {
    outline: { type: 'rectangle', width: 500, height: 300 }, dryRun: false, confirmed: true,
  });
  assert.strictEqual(result.ok, false);
  assert.strictEqual(result.code, 'API_UNAVAILABLE', '保留旧错误码');
  assertUnknownGuard(result);
  assert.deepStrictEqual(result.data.outlineStages, { plan: 'PASS', write: 'UNMEASURED', readback: 'UNMEASURED' });
  assert.strictEqual(eda._state.polygonSources.length, 2, '只允许旧 source 与 R 各一次');
  assert.strictEqual(eda._state.createArgs.length, 1, 'create 返回空后不得盲目回退或自动重试');
  assert.strictEqual(eda._state.writes.save, 0);
  assert.strictEqual(result.data.outlineWrite.fallbackUsed, true);
  console.log('ok - P0-C #4 create undefined => unknown、禁止自动重试且 Polyline.create 仅一次');
}

async function testReadbackBBoxMismatchFailure() {
  const eda = makeEda({ bboxOverride: (box) => Object.assign({}, box, { maxX: box.maxX + 1 }) });
  const result = await runBoard(eda, {
    outline: { type: 'rectangle', width: 100, height: 50 }, dryRun: false, confirmed: true,
  });
  assert.strictEqual(result.ok, false);
  assert.strictEqual(result.code, 'API_UNAVAILABLE', '保留旧错误码');
  assertOutcome(result, 'failure');
  assert.deepStrictEqual(result.data.outlineStages, { plan: 'PASS', write: 'PASS', readback: 'FAIL' });
  assert.strictEqual(result.data.readback.status, 'UNMEASURED', '旧 readback 字段语义不变');
  assert.strictEqual(result.data.verification.outline, 'UNMEASURED', '旧 verification 字段语义不变');
  assert.strictEqual(result.data.readback.maxBBoxErrorMil, 1);
  assert.strictEqual(eda._state.createArgs.length, 1);
  assert.strictEqual(eda._state.writes.save, 0);
  console.log('ok - P0-C #5 回读 bbox 明确不一致 => readback=FAIL、outcome=failure、不得 ok/保存');
}

async function testReadbackLayerAndOpenSourceFailure() {
  const cases = [
    { options: { readbackLayer: 1 }, name: '非 11 层' },
    { options: { readbackSource: ['M', 0, 0, 'L', 100, 0, 'L', 100, 50, 'L', 0, 50] }, name: '开放 M/L source' },
  ];
  for (const item of cases) {
    const eda = makeEda(item.options);
    const result = await runBoard(eda, {
      outline: { type: 'rectangle', width: 100, height: 50 }, dryRun: false, confirmed: true,
    });
    assert.strictEqual(result.ok, false, item.name);
    assertOutcome(result, 'failure');
    assert.strictEqual(result.data.outlineStages.write, 'PASS', item.name);
    assert.strictEqual(result.data.outlineStages.readback, 'FAIL', item.name);
    assert.strictEqual(eda._state.createArgs.length, 1, item.name);
    assert.strictEqual(eda._state.writes.save, 0, item.name);
  }
  console.log('ok - P0-C #6 回读层不符/明确开放 source 均 readback=FAIL，不伪报成功');
}

async function testMissingReadbackUnknown() {
  const cases = [
    { options: { readbackMissing: true }, name: '创建后 get 为空' },
    { options: { readbackSource: { unrecognized: true } }, name: '闭合 source 无法识别' },
  ];
  for (const item of cases) {
    const eda = makeEda(item.options);
    const result = await runBoard(eda, {
      outline: { type: 'rectangle', width: 100, height: 50 }, dryRun: false, confirmed: true,
    });
    assert.strictEqual(result.ok, false, item.name);
    assertUnknownGuard(result);
    assert.deepStrictEqual(result.data.outlineStages, { plan: 'PASS', write: 'PASS', readback: 'UNMEASURED' }, item.name);
    assert.strictEqual(eda._state.createArgs.length, 1, item.name);
    assert.strictEqual(eda._state.writes.save, 0, item.name);
  }
  console.log('ok - P0-C #7 已明确返回图元但无回读确认 => write=PASS、readback=UNMEASURED、unknown');
}

(async () => {
  new (Object.getPrototypeOf(async function () {}).constructor)('eda', '__CLI__', toolSource);
  await testExactRSourceFallback();
  await testDryRunStagesZeroWrites();
  await testLegacyPolygonSourceUnchanged();
  await testCreateUndefinedUnknownNoRetry();
  await testReadbackBBoxMismatchFailure();
  await testReadbackLayerAndOpenSourceFailure();
  await testMissingReadbackUnknown();
  console.log('ALL 7 V5.8 P0-C BOARD SETUP TESTS PASSED (MOCK ONLY; LIVE UNMEASURED)');
})().catch((error) => { console.error(error && error.stack || error); process.exit(1); });
