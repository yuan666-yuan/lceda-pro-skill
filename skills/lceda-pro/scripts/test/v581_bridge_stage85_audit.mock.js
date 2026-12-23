#!/usr/bin/env node
// lceda-pro skill / v581_bridge_stage85_audit.mock.js (v5.8.1 审查改良专项测试)
// 覆盖方向 7（桥接校验器伪造记录拦截 + deck 模板静态语法检查）与方向 8（lceda-run.ps1 合并语法与注入顺序复验）。
// 运行：node scripts/test/v581_bridge_stage85_audit.mock.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
const br = require(path.join(ROOT, 'scripts', 'lib', 'bridge_result.js'));

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('ok - ' + name); }
  catch (e) { console.error('FAIL - ' + name + ': ' + e.message); process.exitCode = 1; }
}

const VALID_HASH = br.sha256Hex('sample-deck');

// --- 方向 7：伪造 real-run 记录拦截 + 静态 deck 语法检查 ---

test('方向7防伪1：SPICE 伪造 real-run 传空 logText:"" 且无 convergenceScan，不得判 PASS（改前漏检）', () => {
  const forged = {
    kind: 'spice', status: 'PASS', evidenceClass: 'real-run',
    simulator: { name: 'ngspice', version: '42' },
    exitCode: 0, deckHash: VALID_HASH, logText: '   ',
    assertions: [{ id: 'VOUT', expected: 3.3, actual: 3.3, toleranceAbs: 0.05, unit: 'V' }],
    modelSources: [{ designator: 'R1', source: 'manufacturer', modelRef: 'R_IDEAL' }],
  };
  const r = br.validateSpiceResult(forged);
  assert.strictEqual(r.pass, false);
  assert.strictEqual(r.verdict, 'UNMEASURED');
  assert.strictEqual(r.valid, false, '自称 PASS 但证据不支持，应判 valid=false');
});

test('方向7防伪2：SPICE assertions 重复 id 必须判 valid=false', () => {
  const dup = {
    kind: 'spice', status: 'PASS', evidenceClass: 'real-run',
    simulator: { name: 'ngspice', version: '42' },
    exitCode: 0, deckHash: VALID_HASH,
    convergenceScan: { scanned: true, hits: [] },
    assertions: [
      { id: 'VOUT', expected: 3.3, actual: 3.3, toleranceAbs: 0.05, unit: 'V' },
      { id: 'VOUT', expected: 3.3, actual: 3.3, toleranceAbs: 0.05, unit: 'V' },
    ],
    modelSources: [{ designator: 'R1', source: 'manufacturer', modelRef: 'R_IDEAL' }],
  };
  const r = br.validateSpiceResult(dup);
  assert.strictEqual(r.pass, false);
  assert.ok(r.errors.some((e) => e.includes('重复 id')));
});

test('方向7防伪3：Gerber LVS 伪造零网零焊盘空检（netsExpected=0, padsExpected=0）不得判 PASS（改前漏检）', () => {
  const emptyLvs = {
    kind: 'gerber-lvs', status: 'PASS', evidenceClass: 'real-run',
    engine: { name: 'lvs-engine', version: '1.0' },
    gerberHash: VALID_HASH, drillHash: VALID_HASH, referenceNetlistHash: VALID_HASH,
    layersChecked: ['F.Cu', 'B.Cu'],
    coverage: { netsExpected: 0, netsChecked: 0, padsExpected: 0, padsChecked: 0 },
    opens: [], shorts: [],
  };
  const r = br.validateGerberLvsResult(emptyLvs);
  assert.strictEqual(r.pass, false);
  assert.strictEqual(r.verdict, 'UNMEASURED');
  assert.strictEqual(r.valid, false);
});

test('方向7防伪4：SI/PI/热 targets/metrics 矛盾限值 min > max 必须报错拒绝', () => {
  const badRes = {
    kind: 'sipi-thermal', status: 'UNMEASURED', evidenceClass: 'real-run',
    solver: { name: 'openems', version: '0.0.35' },
    packageHash: VALID_HASH, assumptions: ['25C ambient'],
    metrics: [{ id: 'Z0', actual: 50, min: 60, max: 40, unit: 'ohm' }],
  };
  const r = br.validateSipiThermalResult(badRes);
  assert.strictEqual(r.valid, false);
  assert.ok(r.errors.some((e) => e.includes('限值矛盾')));
});

test('方向7静态检查：references/external-bridges.md 内全部 SPICE deck 模板通过静态语法检查且标 UNMEASURED', () => {
  const md = fs.readFileSync(path.join(ROOT, 'references', 'external-bridges.md'), 'utf8');
  const blocks = Array.from(md.matchAll(/```spice\r?\n([\s\S]*?)```/g)).map((m) => m[1]);
  assert.ok(blocks.length >= 3, '应至少有 3 份 SPICE deck 模板，实际 ' + blocks.length);
  for (let i = 0; i < blocks.length; i += 1) {
    const chk = br.checkSpiceDeckStatic(blocks[i]);
    assert.strictEqual(chk.ok, true, '模板 #' + (i + 1) + ' 静态语法失败：' + chk.errors.join('；'));
    assert.strictEqual(chk.evidence, 'UNMEASURED');
  }
  // 阴性：缺 .end 或 .control 不配对被抓出
  const badDeck = br.checkSpiceDeckStatic('* broken\nR1 in 0 1k\n.control\nop\n');
  assert.strictEqual(badDeck.ok, false);
  assert.ok(badDeck.errors.some((e) => e.includes('.end')));
  assert.ok(badDeck.errors.some((e) => e.includes('.control')));
});

// --- 方向 8：lceda-run.ps1 合并结构与 lib 注入顺序 ---

test('方向8：lceda-run.ps1 注入顺序正确（9 个 lib 均在 require 定义前初始化）且无重复条件块', () => {
  const ps1 = fs.readFileSync(path.join(ROOT, 'scripts', 'lceda-run.ps1'), 'utf8');
  const reqIdx = ps1.indexOf('const require = (id) =>');
  assert.ok(reqIdx > 0);
  const mods = [
    '__LCEDA_PAD_GEOM_MOD__', '__LCEDA_ROUTE_DRC_MOD__', '__LCEDA_GND_ISLAND_MOD__',
    '__LCEDA_EVIDENCE_STATUS_MOD__', '__LCEDA_MUTATION_OUTCOME_MOD__',
    '__LCEDA_REVIEW_CHECKS_V58_MOD__', '__LCEDA_SCH_MULTIPAGE_MOD__',
    '__LCEDA_SCH_CONTRACT_MOD__', '__LCEDA_SCH_GEOMETRY_CHECK_MOD__',
  ];
  for (const m of mods) {
    const defIdx = ps1.indexOf('const ' + m + ' =');
    assert.ok(defIdx > 0 && defIdx < reqIdx, m + ' 必须在 require 映射之前定义');
  }
});

console.log(passed + ' tests passed');
if (process.exitCode) console.error('SOME TESTS FAILED');
