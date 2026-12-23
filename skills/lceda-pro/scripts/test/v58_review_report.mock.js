// v58_review_report.mock.js — 审板全量 findings / 阶段阈值 / 证据新鲜度离线回归
// 运行：node scripts/test/v58_review_report.mock.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { makeEvidence } = require('../lib/evidence_status.js');

function loadPcbToolHarness() {
  const filename = path.join(__dirname, 'pcb_tools.mock.js');
  const src = fs.readFileSync(filename, 'utf8');
  const cut = src.indexOf('// ---------- 测试 ----------');
  assert.ok(cut > 0, 'pcb_tools mock 夹具边界应存在');
  const body = src.slice(0, cut) + '\nreturn { TOOLS, makeState, addComponent, addLine, addVia, runTool };\n';
  return new Function('require', '__dirname', '__filename', body)(require, __dirname, filename);
}
const H = loadPcbToolHarness();
const tests = [];
function test(name, fn) { tests.push({ name, fn }); }

function viaState(count, diameter) {
  const state = H.makeState();
  state.nets = ['SIG'];
  H.addComponent(state, { designator: 'U1', x: 500, y: 400 });
  for (let i = 0; i < count; i += 1) {
    H.addVia(state, { net: 'SIG', x: 50 + (i % 20) * 40, y: 50 + Math.floor(i / 20) * 30, hole: 12, diameter: diameter == null ? 14 : diameter });
  }
  return state;
}
async function review(state, args) {
  const out = await H.runTool(H.TOOLS.review, state, args || { checks: ['annularRing'] });
  assert.strictEqual(out.ok, true, out.message);
  return out;
}

test('1 默认372条findings全量返回且annularRing逐孔不丢', async () => {
  const out = await review(viaState(372));
  assert.strictEqual(out.data.summary.totalFindings, 372);
  assert.strictEqual(out.data.summary.storedFindings, 372);
  assert.strictEqual(out.data.summary.droppedFindings, 0);
  assert.strictEqual(out.data.summary.truncated, false);
  assert.strictEqual(out.data.summary.findingsComplete, true);
  assert.strictEqual(out.data.findings.length, 372);
  assert.strictEqual(out.data.findings.filter((f) => f.category === 'annularRing').length, 372);
  assert.strictEqual(new Set(out.data.findings.map((f) => f.viaId)).size, 372);
});

test('2 显式maxFindings限额仍完整分类计数并标partial', async () => {
  const out = await review(viaState(372), { checks: ['annularRing'], maxFindings: 37 });
  assert.strictEqual(out.data.findings.length, 37);
  assert.strictEqual(out.data.summary.totalFindings, 372);
  assert.strictEqual(out.data.summary.byCategory.annularRing, 372);
  assert.strictEqual(out.data.summary.storedFindings, 37);
  assert.strictEqual(out.data.summary.droppedFindings, 335);
  assert.strictEqual(out.data.summary.truncated, true);
  assert.strictEqual(out.data.summary.findingsComplete, false);
  assert.strictEqual(out.data.evidence.status, 'UNMEASURED');
  assert.strictEqual(out.data.evidence.detail, 'partial');
  assert.strictEqual(out.data.passed, false, '限额不得改变旧passed失败语义');
});

test('3 signoff阶段阈值深合并生效且默认与prototype不变', async () => {
  const profile = { review: { stages: { prototype: { minAnnularRingMil: 4 }, signoff: { minAnnularRingMil: 5 } } } };
  const normal = await review(viaState(1, 21));
  assert.strictEqual(normal.data.passed, true);
  assert.strictEqual(normal.data.thresholds.stage, null);
  assert.strictEqual(normal.data.thresholds.status, 'DEFAULT');
  assert.deepStrictEqual(normal.data.thresholds.overrides, {});
  assert.strictEqual(normal.data.findings.length, 0);
  const signoff = await review(viaState(1, 21), { checks: ['annularRing'], stage: 'signoff', profile });
  assert.strictEqual(signoff.data.passed, false);
  assert.strictEqual(signoff.data.findings[0].minAnnularRingMil, 5);
  assert.strictEqual(signoff.data.thresholds.stage, 'signoff');
  assert.strictEqual(signoff.data.thresholds.status, 'APPLIED');
  assert.deepStrictEqual(signoff.data.thresholds.overrides, { minAnnularRingMil: 5 });
  const prototype = await review(viaState(1, 21), { checks: ['annularRing'], projectStage: 'prototype', profile });
  assert.strictEqual(prototype.data.passed, true);
  assert.strictEqual(prototype.data.thresholds.stage, 'prototype');
});

test('4 未知stage明确报错不得静默套用默认阈值', async () => {
  const out = await H.runTool(H.TOOLS.review, viaState(0), { checks: ['annularRing'], stage: 'production' });
  assert.strictEqual(out.ok, false);
  assert.strictEqual(out.code, 'UNKNOWN_REVIEW_STAGE');
  assert.strictEqual(out.data.evidence.status, 'UNMEASURED');
  assert.strictEqual(out.data.evidence.detail, 'not_in_source');
  assert.strictEqual(out.data.thresholds.status, 'UNMEASURED');
  assert.match(out.message, /production/);
});

test('5 PASS FAIL partial stale与匹配快照哈希证据正确', async () => {
  const clean = await review(viaState(0));
  assert.strictEqual(clean.data.passed, true);
  assert.strictEqual(clean.data.evidence.status, 'PASS');
  assert.match(clean.data.snapshotHash, /^fnv1a64:[0-9a-f]{16}$/);
  const failed = await review(viaState(1));
  assert.strictEqual(failed.data.passed, false);
  assert.strictEqual(failed.data.evidence.status, 'FAIL');
  const matched = await review(viaState(1), { checks: ['annularRing'], expectedSnapshotHash: failed.data.snapshotHash });
  assert.strictEqual(matched.data.snapshotHash, failed.data.snapshotHash);
  assert.strictEqual(matched.data.evidence.status, 'FAIL', '匹配哈希不得覆盖真实FAIL');
  const stale = await review(viaState(1), { checks: ['annularRing'], expectedSnapshotHash: clean.data.snapshotHash });
  assert.strictEqual(stale.data.evidence.status, 'UNMEASURED');
  assert.strictEqual(stale.data.evidence.detail, 'stale');
  assert.strictEqual(stale.data.evidence.pass, false);
});

test('6 highSpeed所需配置缺失给not_in_source且UNMEASURED不冒充PASS', async () => {
  const missing = await review(viaState(0), { checks: ['busLength'] });
  assert.strictEqual(missing.data.passed, true, '保持旧passed语义');
  assert.strictEqual(missing.data.evidence.status, 'UNMEASURED');
  assert.strictEqual(missing.data.evidence.detail, 'not_in_source');
  assert.strictEqual(missing.data.evidence.pass, false);
  assert.ok(missing.data.evidence.missing.includes('highSpeed.busGroups'));
  const configured = await review(viaState(0), { checks: ['busLength'], highSpeed: { busGroups: [] } });
  assert.strictEqual(configured.data.evidence.status, 'PASS');
});

test('7 部分焊盘几何不可读时证据为partial且findingsComplete只描述输出完整性', async () => {
  const state = H.makeState();
  state.nets = ['SIG'];
  H.addComponent(state, { designator: 'U1', x: 500, y: 400, pads: [{ number: '1', net: 'SIG' }] });
  state.components[0].pads[0].getState_Pad = () => null;
  const out = await review(state, { checks: ['viaOnPad'] });
  assert.strictEqual(out.data.evidence.status, 'UNMEASURED');
  assert.strictEqual(out.data.evidence.detail, 'partial');
  assert.strictEqual(out.data.summary.findingsComplete, true);
  assert.strictEqual(out.data.summary.droppedFindings, 0);
});

test('8 snapshotHash随真实已读几何子集变化且键序稳定', async () => {
  const state = viaState(1, 21);
  const first = await review(state);
  const repeat = await review(state);
  assert.strictEqual(repeat.data.snapshotHash, first.data.snapshotHash);
  state.vias[0].diameter = 14;
  const changed = await review(state);
  assert.notStrictEqual(changed.data.snapshotHash, first.data.snapshotHash);
  const stale = await review(state, { checks: ['annularRing'], expectedSnapshotHash: first.data.snapshotHash });
  assert.strictEqual(stale.data.evidence.detail, 'stale');
});

test('9 evidence四种非完整detail均不得包装成PASS', () => {
  for (const detail of ['partial', 'unknown', 'not_in_source', 'stale']) {
    const evidence = makeEvidence({ detail, measured: true });
    assert.strictEqual(evidence.status, 'UNMEASURED', detail);
    assert.strictEqual(evidence.detail, detail);
    assert.strictEqual(evidence.pass, false, detail);
  }
});

(async () => {
  let passed = 0;
  for (const t of tests) {
    try { await t.fn(); passed += 1; console.log('ok - ' + t.name); }
    catch (e) { console.error('FAIL - ' + t.name + ': ' + (e && e.stack || e)); process.exitCode = 1; }
  }
  console.log('REVIEW REPORT: ' + passed + '/' + tests.length + ' passed');
  if (passed !== tests.length) process.exitCode = 1;
})();
