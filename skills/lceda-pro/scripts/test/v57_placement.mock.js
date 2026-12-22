// v57_placement.mock.js — v5.7 布局面离线回归（不启动 EDA、零第三方依赖）
// 覆盖：IC 旋转/禁用、旋转后几何代价、同 seed 确定性、精修单调回退、
// 200mil 拥塞网格、Top-K 真实代价排序与 candidateIndex、锁定/fixed 不动、禁官方自动布局。
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..', '..');
const PLACE_FILE = path.join(ROOT, 'scripts', 'js', 'pcb_place.js');

function loadTool(file) {
  const src = fs.readFileSync(file || PLACE_FILE, 'utf8');
  return new Function('eda', '__CLI__', 'return (async()=>{' + src + '})()');
}
const pcbPlace = loadTool();

function makeState(width, height) {
  return {
    width: width || 1400, height: height || 1000,
    components: [], regions: [], attributes: [], rats: [], nextId: 0,
    calls: { modify: [], attrModify: [], save: 0, autoLayout: 0, autoRouting: 0, startAutoRouting: 0 },
  };
}

function addComponent(state, opts) {
  const c = {
    id: opts.id || 'c' + (++state.nextId), designator: opts.designator,
    x: opts.x, y: opts.y, w: opts.w == null ? 40 : opts.w, h: opts.h == null ? 24 : opts.h,
    rotation: opts.rotation || 0, layer: opts.layer || 1, lock: !!opts.lock,
    pads: [],
    getState_PrimitiveId() { return this.id; },
    getState_Designator() { return this.designator; },
    getState_X() { return this.x; }, getState_Y() { return this.y; },
    getState_Rotation() { return this.rotation; }, getState_Layer() { return this.layer; },
    getState_PrimitiveLock() { return this.lock; },
  };
  for (const p of (opts.pads || [])) {
    const pad = {
      id: 'p' + (++state.nextId), comp: c, number: String(p.number || c.pads.length + 1),
      net: p.net || '', dx: p.dx || 0, dy: p.dy || 0, width: p.width || 12, height: p.height || 12,
      getState_Net() { return this.net; }, getState_X() { return this.comp.x + this.dx; },
      getState_Y() { return this.comp.y + this.dy; },
      getState_Pad() { return { width: this.width, height: this.height, layerIds: [this.comp.layer] }; },
    };
    c.pads.push(pad);
  }
  state.components.push(c);
  return c;
}

function makeEda(state) {
  function bbox(id) {
    if (id === 'outline') return { minX: 0, minY: 0, maxX: state.width, maxY: state.height };
    const c = state.components.find((x) => x.id === id);
    if (c) {
      const swap = c.rotation % 180 !== 0, w = swap ? c.h : c.w, h = swap ? c.w : c.h;
      return { minX: c.x - w / 2, minY: c.y - h / 2, maxX: c.x + w / 2, maxY: c.y + h / 2 };
    }
    const r = state.regions.find((x) => x.id === id);
    return r ? { minX: r.minX, minY: r.minY, maxX: r.maxX, maxY: r.maxY } : null;
  }
  return {
    sys_Timer: { setTimeoutTimer(name, ms, cb) { setImmediate(cb); return name; } },
    dmt_Project: { getCurrentProjectInfo: async () => ({ uuid: 'p-v57', friendlyName: 'V57Mock' }) },
    dmt_Board: { getAllBoardsInfo: async () => [{ name: 'B1', pcb: { uuid: 'pcb-v57' } }] },
    dmt_EditorControl: { openDocument: async () => 'tab-v57', activateDocument: async () => true },
    pcb_Layer: { getTheNumberOfCopperLayers: async () => 2 },
    pcb_Document: {
      getRatlines: async () => ({ items: state.rats.slice(), hasMore: false, nextCursor: null }),
      beginCommandGroup: async () => ({ groupId: 'g-v57' }), commitCommandGroup: async () => true,
      rollbackCommandGroup: async () => true,
      save: async () => { state.calls.save += 1; return state.saveResult === undefined ? true : state.saveResult; },
      autoLayout: async () => { state.calls.autoLayout += 1; throw new Error('FORBIDDEN_AUTO_LAYOUT'); },
      autoRouting: async () => { state.calls.autoRouting += 1; throw new Error('FORBIDDEN_AUTO_ROUTING'); },
      startAutoRouting: async () => { state.calls.startAutoRouting += 1; throw new Error('FORBIDDEN_AUTO_ROUTING'); },
    },
    pcb_Primitive: {
      findPrimitives: async () => ({ items: [{ primitiveId: 'outline' }] }),
      getPrimitivesBBox: async (ids) => {
        let out = null;
        for (const id of ids) {
          const b = bbox(id);
          if (!b) continue;
          out = out ? {
            minX: Math.min(out.minX, b.minX), minY: Math.min(out.minY, b.minY),
            maxX: Math.max(out.maxX, b.maxX), maxY: Math.max(out.maxY, b.maxY),
          } : b;
        }
        return out;
      },
    },
    pcb_PrimitiveComponent: {
      getAll: async () => state.components,
      getAllPinsByPrimitiveId: async (id) => {
        const c = state.components.find((x) => x.id === id);
        return c ? c.pads : [];
      },
      modify: async (id, patch) => {
        const c = state.components.find((x) => x.id === id);
        state.calls.modify.push({ id, patch: JSON.parse(JSON.stringify(patch)) });
        if (c) Object.assign(c, patch);
        return true;
      },
    },
    pcb_PrimitiveAttribute: {
      getAll: async () => state.attributes,
      modify: async (id, patch) => { state.calls.attrModify.push({ id, patch }); return true; },
    },
    pcb_PrimitiveRegion: { getAll: async () => state.regions.map((r) => ({
      ...r,
      getState_PrimitiveId() { return this.id; }, getState_RegionName() { return this.name || 'KEEPOUT'; },
      getState_Layer() { return this.layer || 0; }, getState_RuleType() { return 5; },
    })) },
  };
}

function args(placement, extra) {
  return Object.assign({
    dryRun: true, save: false, tidySilkscreen: false,
    profile: { placement: Object.assign({
      iterations: 35, restarts: 4, topK: 3, seed: 12345,
      refinement: { enabled: true, iterations: 140, maxTimeMs: 10000, cooling: 0.97 },
    }, placement || {}) },
  }, extra || {});
}

async function run(state, a, tool) {
  return (tool || pcbPlace)(makeEda(state), { args: a || args() });
}

function buildRotationBoard() {
  const s = makeState(1200, 800);
  addComponent(s, { designator: 'U1', x: 600, y: 400, w: 160, h: 80, pads: [
    { number: 1, net: 'TO_RIGHT', dx: -80, dy: 0 }, { number: 2, net: 'TO_LEFT', dx: 80, dy: 0 },
  ] });
  addComponent(s, { designator: 'J1', x: 200, y: 400, w: 60, h: 120, lock: true,
    pads: [{ number: 1, net: 'TO_LEFT', dx: 30, dy: 0 }] });
  addComponent(s, { designator: 'J2', x: 1000, y: 400, w: 60, h: 120, lock: true,
    pads: [{ number: 1, net: 'TO_RIGHT', dx: -30, dy: 0 }] });
  return s;
}

function buildClusterBoard() {
  const s = makeState(1400, 1000);
  addComponent(s, { designator: 'U1', x: 700, y: 500, w: 140, h: 140, lock: true, pads: [
    { number: 1, net: 'VCC_3V3', dx: 70, dy: 0 }, { number: 2, net: 'GND', dx: -70, dy: 0 },
  ] });
  for (let i = 0; i < 10; i += 1) {
    addComponent(s, { designator: 'C' + (i + 1), x: 120 + (i % 5) * 280, y: 120 + Math.floor(i / 5) * 740, w: 30, h: 16, pads: [
      { number: 1, net: 'VCC_3V3', dx: -15, dy: 0 }, { number: 2, net: 'GND', dx: 15, dy: 0 },
    ] });
  }
  return s;
}

function buildCongestionBoard() {
  const s = makeState(1400, 1200);
  const pads = [];
  for (let i = 0; i < 12; i += 1) pads.push({ number: i + 1, net: 'SIG' + i, dx: 60, dy: -110 + i * 20 });
  addComponent(s, { designator: 'U1', x: 700, y: 600, w: 120, h: 280, lock: true, pads });
  for (let i = 0; i < 12; i += 1) {
    addComponent(s, { designator: 'R' + (i + 1), x: 120 + (i % 4) * 80, y: 120 + Math.floor(i / 4) * 80, w: 30, h: 16, pads: [
      { number: 1, net: 'SIG' + i, dx: -15, dy: 0 }, { number: 2, net: 'NC' + i, dx: 15, dy: 0 },
    ] });
  }
  return s;
}

function stableData(res) {
  return JSON.parse(JSON.stringify(res.data));
}

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log('ok - ' + name);
}

async function main() {
  await test('v5.7 1.1 IC 默认允许旋转，180° 交换焊盘方向并报告 rotatedIcs', async () => {
    const s = buildRotationBoard();
    const r = await run(s, args({ refinement: { enabled: true, iterations: 80, maxTimeMs: 10000 } }));
    assert.strictEqual(r.ok, true, r.message);
    const u = r.data.rotatedIcs.find((x) => x.designator === 'U1');
    assert.ok(u, 'U1 应发生旋转: ' + JSON.stringify(r.data.components));
    assert.strictEqual(u.fromRotation, 0);
    assert.strictEqual(u.toRotation, 180);
    assert.ok(r.data.optimization.refinement.attemptedMoves.rotate90 > 0, '精修移动集必须实际尝试 rotate90，而非仅验证旧离散旋转');
    assert.ok(r.data.hpwl.after < r.data.hpwl.before, '旋转后加权 HPWL 应下降');
    assert.strictEqual(r.data.overlap.pairs, 0);
    assert.strictEqual(r.data.overlap.outOfBounds, 0);
  });

  await test('v5.7 1.1 allowIcRotation=false 禁止 IC 旋转，固定连接器不变', async () => {
    const s = buildRotationBoard();
    const before = JSON.stringify(s.components.filter((c) => c.designator !== 'U1').map((c) => [c.designator, c.x, c.y, c.rotation]));
    const r = await run(s, args({ allowIcRotation: false }, { allowIcRotation: false }));
    assert.strictEqual(r.ok, true, r.message);
    assert.strictEqual(r.data.rotatedIcs.length, 0);
    assert.strictEqual(JSON.stringify(s.components.filter((c) => c.designator !== 'U1').map((c) => [c.designator, c.x, c.y, c.rotation])), before);
  });

  await test('v5.7 1.2/1.4 同 seed 全 data 字段确定可复现', async () => {
    const a = args({ refinement: { enabled: true, iterations: 120, maxTimeMs: 10000, cooling: 0.97 } });
    const r1 = await run(buildClusterBoard(), a);
    const r2 = await run(buildClusterBoard(), a);
    assert.strictEqual(r1.ok, true, r1.message);
    assert.deepStrictEqual(stableData(r1), stableData(r2));
  });

  await test('v5.7 1.2 最终真实代价不高于精修前合法解', async () => {
    const r = await run(buildClusterBoard(), args());
    assert.strictEqual(r.ok, true, r.message);
    for (const c of r.data.candidates) {
      assert.ok(c.cost <= c.preRefinementCost + 1e-6, JSON.stringify(c));
    }
    assert.ok(r.data.optimization.refinement.iterationsRun > 0);
    assert.strictEqual(r.data.optimization.hardViolations, 0);
  });

  await test('v5.7 1.2 极短超时确定性回退，同 seed 全 data 逐字段一致', async () => {
    const a = args({ refinement: { enabled: true, iterations: 100000, maxTimeMs: 0 } });
    const r1 = await run(buildClusterBoard(), a);
    const r2 = await run(buildClusterBoard(), a);
    assert.strictEqual(r1.ok, true, r1.message);
    assert.strictEqual(r2.ok, true, r2.message);
    assert.deepStrictEqual(stableData(r1), stableData(r2));
    for (const c of r1.data.candidates) {
      assert.strictEqual(c.refinement.timedOut, true);
      assert.strictEqual(c.refinement.iterationsRun, 0);
      assert.strictEqual(c.cost, c.preRefinementCost);
      assert.strictEqual(c.refinement.revertReason, 'time-limit-deterministic-fallback');
    }
  });

  await test('v5.7 1.3 默认 200mil 网格、最热 5 箱、预估非布通率且精修降峰值', async () => {
    const r = await run(buildCongestionBoard(), args({
      iterations: 25, restarts: 4,
      refinement: { enabled: true, iterations: 500, maxTimeMs: 15000, cooling: 0.985, translationRadiusMil: 160 },
      congestion: { cellMil: 200, routingPitchMil: 12, maxWeightMil: 5000, meanWeightMil: 0, overloadWeightMil: 0 },
      costWeights: { decouplingDistanceMil: 0, crystalDistanceMil: 0, stickyDistanceMil: 0 },
    }));
    assert.strictEqual(r.ok, true, r.message);
    const cg = r.data.congestion;
    assert.strictEqual(cg.cellMil, 200);
    assert.ok(Number.isFinite(cg.max) && cg.max > 0);
    assert.ok(Number.isFinite(cg.mean) && cg.mean >= 0);
    assert.ok(cg.hottest.length >= 1 && cg.hottest.length <= 5);
    assert.strictEqual(cg.measuredRoutability, false);
    assert.ok(cg.estimatedUnroutableRatio >= 0 && cg.estimatedUnroutableRatio <= 1);
    const improved = r.data.candidates.some((c) => c.congestionMax < c.preRefinementCongestionMax - 1e-6);
    assert.ok(improved, '至少一个候选精修后 congestionMax 应下降: ' + JSON.stringify(r.data.candidates.map((c) => [c.preRefinementCongestionMax, c.congestionMax])));
  });

  await test('v5.7 1.4 candidates 至少 2 个且按总代价严格升序', async () => {
    const r = await run(buildClusterBoard(), args({ restarts: 4, topK: 3 }));
    assert.strictEqual(r.ok, true, r.message);
    assert.ok(r.data.candidates.length >= 2);
    for (let i = 1; i < r.data.candidates.length; i += 1) {
      assert.ok(r.data.candidates[i].cost >= r.data.candidates[i - 1].cost);
    }
    for (const c of r.data.candidates) {
      for (const k of ['hpwl', 'crossings', 'congestionMax', 'overlapPairs', 'outOfBounds', 'rotatedICs']) assert.ok(Object.hasOwn(c, k), k);
    }
  });

  await test('v5.7 1.4 candidateIndex 选择排序后的指定候选', async () => {
    const a = args({ restarts: 4, topK: 3 });
    const r0 = await run(buildClusterBoard(), a);
    const r1 = await run(buildClusterBoard(), args({ restarts: 4, topK: 3 }, { candidateIndex: 1 }));
    assert.strictEqual(r1.ok, true, r1.message);
    assert.strictEqual(r1.data.candidateIndex, 1);
    assert.strictEqual(r1.data.optimization.cost, r1.data.candidates[1].cost);
    assert.strictEqual(r1.data.restart, r1.data.candidates[1].restart);
    assert.deepStrictEqual(r1.data.candidates, r0.data.candidates);
    assert.notStrictEqual(r1.data.optimization.cost, r0.data.candidates[0].cost);
  });

  await test('v5.7 锁定与 fixed 器件坐标/角度不变，dryRun/禁自动布局无副作用', async () => {
    const s = buildClusterBoard();
    const locked = s.components[0];
    const fixed = s.components[1];
    const before = [locked, fixed].map((c) => [c.designator, c.x, c.y, c.rotation]);
    const r = await run(s, args({}, { dryRun: false, fixed: [fixed.designator] }));
    assert.strictEqual(r.ok, true, r.message);
    assert.deepStrictEqual([locked, fixed].map((c) => [c.designator, c.x, c.y, c.rotation]), before);
    assert.ok(r.data.fixed.includes(locked.designator) && r.data.fixed.includes(fixed.designator));
    assert.strictEqual(s.calls.autoLayout + s.calls.autoRouting + s.calls.startAutoRouting, 0);
  });

  await test('v5.7 禁布区计入硬违规与容量，candidateIndex 越界拒绝写回', async () => {
    const s = buildRotationBoard();
    s.regions.push({ id: 'ko1', name: 'KEEPOUT_TEST', minX: 520, minY: 300, maxX: 680, maxY: 500, layer: 1 });
    const bad = await run(s, args({}, { candidateIndex: 99 }));
    assert.strictEqual(bad.ok, false);
    assert.strictEqual(bad.code, 'INVALID_CANDIDATE_INDEX');
    assert.strictEqual(s.calls.modify.length, 0);
    const ok = await run(s, args({ refinement: { enabled: false, iterations: 0 } }));
    assert.strictEqual(ok.ok, true, ok.message);
    assert.ok(ok.data.candidates.every((c) => Number.isInteger(c.keepoutViolations) && c.keepoutViolations >= 0), '候选应报告禁布硬违规数');
    assert.ok(ok.data.congestion.hottest.every((b) => b.capacityMil >= 0), '禁布后的网格容量不得为负');
  });

  await test('v5.7 保存语义：save:false 明确未请求；保存失败返回 SAVE_FAILED 和部分写入证据', async () => {
    const noSave = await run(buildRotationBoard(), args({}, { dryRun: false, save: false }));
    assert.strictEqual(noSave.ok, true, noSave.message);
    assert.strictEqual(noSave.data.persistence.status, 'NOT_REQUESTED');
    assert.strictEqual(noSave.data.persistence.saved, null);

    const s = buildRotationBoard();
    s.saveResult = false;
    const failed = await run(s, args({}, { dryRun: false, save: true }));
    assert.strictEqual(failed.ok, false);
    assert.strictEqual(failed.code, 'SAVE_FAILED');
    assert.strictEqual(failed.data.partialWrite, true);
    assert.strictEqual(failed.data.persistence.status, 'UNMEASURED');
    assert.ok(s.calls.modify.length > 0 && s.calls.save === 1);
  });

  console.log('ALL ' + passed + ' V5.7 PLACEMENT TESTS PASSED');
}

if (require.main === module) main().catch((e) => { console.error(e && e.stack || e); process.exit(1); });

module.exports = {
  loadTool, makeState, addComponent, makeEda, args, run,
  buildRotationBoard, buildClusterBoard, buildCongestionBoard,
};
