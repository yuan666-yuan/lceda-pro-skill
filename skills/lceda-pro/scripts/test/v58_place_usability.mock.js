// v58_place_usability.mock.js — v5.8 第7段布局可用性离线回归（不启动 EDA、零第三方依赖）
// 覆盖：legalize 后零重叠写回、超时合法候选/partial 证据、参考锚点、fixed 锁定、
// 重复/非法/缺失逐项报告、dryRun 零写；不调用官方 autoLayout。
'use strict';

const assert = require('assert');
const h = require('./v57_placement.mock.js');
const { hashSource } = require('../lib/evidence_status.js');

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log('ok - ' + name);
}

function quietPlacement(extra) {
  return Object.assign({
    iterations: 25,
    restarts: 1,
    topK: 1,
    seed: 12345,
    gridMil: 1,
    compactPullWeight: 0,
    centerMainIC: false,
    allowRotation: false,
    alignPolishMil: 0,
    bankAlignToleranceMil: 0,
    refinement: { enabled: false, iterations: 0, maxTimeMs: 10000 },
  }, extra || {});
}

function twoPassives() {
  const s = h.makeState(1000, 800);
  h.addComponent(s, { designator: 'R1', x: 100, y: 100, w: 40, h: 20 });
  h.addComponent(s, { designator: 'R2', x: 600, y: 500, w: 40, h: 20 });
  return s;
}

function byDesignator(result) {
  return new Map(result.data.components.map((c) => [c.designator, c]));
}

async function main() {
  await test('v5.8 legalize 后写回保持 overlap=0 且所有修改来自完整候选', async () => {
    const s = h.makeState(1000, 800);
    h.addComponent(s, { designator: 'R1', x: 400, y: 400, w: 50, h: 30 });
    h.addComponent(s, { designator: 'R2', x: 400, y: 400, w: 50, h: 30 });
    h.addComponent(s, { designator: 'R3', x: 402, y: 402, w: 50, h: 30 });
    const r = await h.run(s, h.args(quietPlacement({ restarts: 2, topK: 2, legalizeMaxIterations: 120 }), { dryRun: false, save: false }));
    assert.strictEqual(r.ok, true, r.message);
    assert.strictEqual(r.data.overlap.pairs, 0);
    assert.strictEqual(r.data.overlap.outOfBounds, 0);
    assert.strictEqual(r.data.legalize.finalPairs, 0);
    assert.strictEqual(r.data.usableCandidate, true);
    assert.ok(s.calls.modify.length > 0, '合法完整候选应实际写回');
    assert.strictEqual(r.data.applied, s.calls.modify.length);
    assert.strictEqual(s.calls.autoLayout, 0);
  });

  await test('v5.8 refinement 超时返回 usableCandidate=true 与 partial/UNMEASURED 搜索证据', async () => {
    const a = h.args({ refinement: { enabled: true, iterations: 100000, maxTimeMs: 0 } });
    const r = await h.run(h.buildClusterBoard(), a);
    assert.strictEqual(r.ok, true, r.message);
    assert.strictEqual(r.data.overlap.pairs, 0);
    assert.strictEqual(r.data.usableCandidate, true);
    assert.strictEqual(r.data.candidateEvidence.status, 'UNMEASURED');
    assert.strictEqual(r.data.candidateEvidence.detail, 'partial');
    assert.strictEqual(r.data.candidateEvidence.pass, false, '搜索超时绝不能伪装成 PASS');
    assert.deepStrictEqual(r.data.evidence, r.data.candidateEvidence);
    for (const c of r.data.candidates) {
      assert.strictEqual(c.refinement.timedOut, true);
      assert.strictEqual(c.usableCandidate, true);
      assert.strictEqual(c.refinement.usableCandidate, true);
      assert.strictEqual(c.refinement.candidateEvidence.status, 'UNMEASURED');
      assert.strictEqual(c.refinement.candidateEvidence.detail, 'partial');
      assert.deepStrictEqual(c.refinement.evidence, c.refinement.candidateEvidence);
      assert.strictEqual(c.cost, c.preRefinementCost, '保留旧确定性回退');
    }
  });

  await test('v5.8 referenceLayout 默认 anchor 数组按锚点重算 bbox 中心并只作初解', async () => {
    const s = twoPassives();
    const referenceLayout = [
      { designator: 'R1', x: 200, y: 220, rotation: 0 },
      { designator: 'R2', x: 420, y: 360, rotation: 0 },
    ];
    const r = await h.run(s, h.args(quietPlacement(), { referenceLayout }));
    assert.strictEqual(r.ok, true, r.message);
    assert.strictEqual(r.data.referenceLayout.status, 'APPLIED');
    assert.strictEqual(r.data.referenceLayout.applied.length, 2);
    assert.deepStrictEqual(r.data.referenceLayout.missing, []);
    assert.deepStrictEqual(r.data.referenceLayout.invalid, []);
    assert.strictEqual(r.data.referenceLayout.sourceHash, hashSource(referenceLayout));
    const components = byDesignator(r);
    assert.deepStrictEqual(components.get('R1').to, { x: 200, y: 220, rotation: 0 });
    assert.deepStrictEqual(components.get('R2').to, { x: 420, y: 360, rotation: 0 });
    assert.deepStrictEqual(r.data.referenceLayout.applied[0].bboxCenter, { x: 200, y: 220 });
    assert.strictEqual(r.data.overlap.pairs, 0);
  });

  await test('v5.8 referenceLayout fixed 对象锁定参考坐标和角度且后续搜索不再移动', async () => {
    const s = twoPassives();
    const referenceLayout = { R1: { x: 250, y: 260, rotation: 90 } };
    const a = h.args(quietPlacement({ allowRotation: true, refinement: { enabled: true, iterations: 100, maxTimeMs: 10000 } }), {
      dryRun: false,
      save: false,
      referenceLayout,
      referenceLayoutMode: 'fixed',
    });
    const first = await h.run(s, a);
    assert.strictEqual(first.ok, true, first.message);
    assert.strictEqual(first.data.referenceLayout.status, 'PARTIAL');
    assert.deepStrictEqual(first.data.referenceLayout.missing, [{ designator: 'R2', reason: 'not-in-reference-layout' }]);
    assert.ok(first.data.fixed.includes('R1'));
    const r1Write = s.calls.modify.filter((m) => m.id === 'c1');
    assert.strictEqual(r1Write.length, 1, 'fixed 参考只写一次目标坐标');
    assert.deepStrictEqual(r1Write[0].patch, { x: 250, y: 260, rotation: 90 });
    assert.strictEqual(s.components[0].x, 250);
    assert.strictEqual(s.components[0].y, 260);
    assert.strictEqual(s.components[0].rotation, 90);

    s.calls.modify.length = 0;
    const second = await h.run(s, a);
    assert.strictEqual(second.ok, true, second.message);
    assert.strictEqual(s.calls.modify.some((m) => m.id === 'c1'), false, '已处于参考坐标的 fixed 器件不得再次被移动');
    assert.strictEqual(s.components[0].x, 250);
    assert.strictEqual(s.components[0].y, 260);
    assert.strictEqual(s.components[0].rotation, 90);
  });

  await test('v5.8 非法坐标、重复/未知位号拒绝整份输入并逐项报告 missing/invalid', async () => {
    const invalidState = twoPassives();
    const badCoordinates = [{ designator: 'R1', x: NaN, y: 100, rotation: 0 }];
    const bad = await h.run(invalidState, h.args(quietPlacement(), { referenceLayout: badCoordinates }));
    assert.strictEqual(bad.ok, false);
    assert.strictEqual(bad.code, 'INVALID_REFERENCE_LAYOUT');
    assert.strictEqual(bad.data.referenceLayout.status, 'INVALID');
    assert.strictEqual(bad.data.referenceLayout.invalid[0].designator, 'R1');
    assert.strictEqual(bad.data.referenceLayout.invalid[0].reason, 'invalid-coordinate-or-rotation');
    assert.deepStrictEqual(bad.data.referenceLayout.missing, [{ designator: 'R2', reason: 'not-in-reference-layout' }]);
    assert.strictEqual(bad.data.referenceLayout.sourceHash, hashSource(badCoordinates));
    assert.strictEqual(invalidState.calls.modify.length + invalidState.calls.save, 0);

    const duplicateState = twoPassives();
    const duplicate = await h.run(duplicateState, h.args(quietPlacement(), {
      referenceLayout: [{ designator: 'R1', x: 100, y: 100 }, { designator: 'r1', x: 200, y: 200 }],
    }));
    assert.strictEqual(duplicate.ok, false);
    assert.strictEqual(duplicate.code, 'INVALID_REFERENCE_LAYOUT');
    assert.ok(duplicate.data.referenceLayout.invalid.some((x) => x.reason === 'duplicate-designator'));
    assert.strictEqual(duplicateState.calls.modify.length + duplicateState.calls.save, 0);

    const unknownState = twoPassives();
    const unknown = await h.run(unknownState, h.args(quietPlacement(), { referenceLayout: { R9: { x: 1, y: 2, rotation: 0 } } }));
    assert.strictEqual(unknown.ok, false);
    assert.ok(unknown.data.referenceLayout.invalid.some((x) => x.designator === 'R9' && x.reason === 'component-not-found-on-pcb'));
    assert.ok(unknown.data.referenceLayout.missing.some((x) => x.designator === 'R1'));
    assert.ok(unknown.data.referenceLayout.missing.some((x) => x.designator === 'R2'));
  });

  await test('v5.8 referenceLayout dryRun 零器件/丝印/保存写入且坐标保持原值', async () => {
    const s = twoPassives();
    const before = JSON.stringify(s.components.map((c) => [c.designator, c.x, c.y, c.rotation]));
    const referenceLayout = {
      R1: { x: 220, y: 240, rotation: 90 },
      R2: { x: 500, y: 440, rotation: 180 },
    };
    const r = await h.run(s, h.args(quietPlacement({ allowRotation: true }), {
      dryRun: true,
      save: true,
      tidySilkscreen: true,
      referenceLayout,
      referenceLayoutMode: 'fixed',
    }));
    assert.strictEqual(r.ok, true, r.message);
    assert.strictEqual(r.data.dryRun, true);
    assert.strictEqual(r.data.applied, 0);
    assert.strictEqual(r.data.referenceLayout.status, 'APPLIED');
    assert.strictEqual(r.data.referenceLayout.applied.length, 2);
    assert.strictEqual(s.calls.modify.length, 0);
    assert.strictEqual(s.calls.attrModify.length, 0);
    assert.strictEqual(s.calls.save, 0);
    assert.strictEqual(s.calls.autoLayout, 0);
    assert.strictEqual(JSON.stringify(s.components.map((c) => [c.designator, c.x, c.y, c.rotation])), before);
  });

  console.log('ALL ' + passed + ' V5.8 PLACE USABILITY TESTS PASSED');
}

if (require.main === module) main().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
