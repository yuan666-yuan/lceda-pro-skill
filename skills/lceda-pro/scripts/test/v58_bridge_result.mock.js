// v5.8 stage 11: external-bridge result format + assertion-gate tests.
// Offline only: synthetic records, no simulator / geometry engine / solver
// is run here, and nothing in this file is simulation evidence.
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const {
  sha256Hex,
  scanConvergenceFailures,
  evaluateAssertion,
  validateSpiceResult,
  validateGerberLvsResult,
  validateSipiThermalPackage,
  validateSipiThermalResult,
  validateBridgeRecord,
} = require('../lib/bridge_result.js');

const ROOT = path.resolve(__dirname, '..', '..');
let passed = 0;
function test(name, fn) { fn(); passed += 1; console.log('ok - ' + name); }

const DECK = '* synthetic deck for hash pinning\nVin vin 0 5\n.end\n';
function spiceRecord(overrides) {
  return Object.assign({
    kind: 'spice',
    status: 'PASS',
    evidenceClass: 'real-run',
    simulator: { name: 'ngspice', version: 'test-fixture' },
    command: 'ngspice -b deck.cir -o deck.log',
    exitCode: 0,
    deckHash: sha256Hex(DECK),
    convergenceScan: { scanned: true, hits: [] },
    assertions: [
      { id: 'vout', quantity: 'V(vout)', expected: 3.3, toleranceAbs: 0.05, actual: 3.31, unit: 'V' },
    ],
    modelSources: [
      { designator: 'U1', source: 'manufacturer', modelRef: 'vendor model U1' },
      { designator: 'R1', source: 'estimated', modelRef: 'ideal resistor', note: 'value from schematic' },
    ],
  }, overrides || {});
}

// --- SPICE assertion gate -------------------------------------------------
test('SPICE 完整真实记录（断言过/扫描净/哈希对/模型齐）才 PASS', () => {
  const r = validateSpiceResult(spiceRecord(), { deckText: DECK, expectedDesignators: ['U1', 'R1'] });
  assert.strictEqual(r.verdict, 'PASS', JSON.stringify(r));
  assert.strictEqual(r.pass, true);
  assert.strictEqual(r.valid, true);
  assert.ok(r.warnings.some((w) => w.includes('R1')), '估算模型必须披露');
});

test('退出码 0 但无数值断言：UNMEASURED，自称 PASS 的记录无效', () => {
  const r = validateSpiceResult(spiceRecord({ assertions: [] }));
  assert.strictEqual(r.verdict, 'UNMEASURED');
  assert.strictEqual(r.pass, false);
  assert.strictEqual(r.valid, false);
  assert.ok(r.missing.some((m) => m.includes('assertions[]')));
});

test('退出码非 0 直接 FAIL，哪怕断言数值正常', () => {
  const r = validateSpiceResult(spiceRecord({ exitCode: 1, status: 'FAIL' }));
  assert.strictEqual(r.verdict, 'FAIL');
  assert.strictEqual(r.valid, true);
});

test('断言超差 FAIL；相对容差按期望值缩放', () => {
  const bad = validateSpiceResult(spiceRecord({
    status: 'FAIL',
    assertions: [{ id: 'vout', expected: 3.3, toleranceAbs: 0.05, actual: 3.6, unit: 'V' }],
  }));
  assert.strictEqual(bad.verdict, 'FAIL');
  const rel = evaluateAssertion({ id: 'i', expected: 200, toleranceRel: 0.05, actual: 209 });
  assert.strictEqual(rel.status, 'PASS');
  assert.strictEqual(rel.allowedDeviation, 10);
});

test('断言缺容差或缺实测不得 PASS', () => {
  const noTol = evaluateAssertion({ id: 'v', expected: 3.3, actual: 3.3 });
  assert.strictEqual(noTol.status, 'UNMEASURED');
  assert.ok(noTol.problems.some((p) => p.includes('容差必填')));
  const noActual = validateSpiceResult(spiceRecord({
    status: 'UNMEASURED',
    assertions: [{ id: 'vout', expected: 3.3, toleranceAbs: 0.05, unit: 'V' }],
  }));
  assert.strictEqual(noActual.verdict, 'UNMEASURED');
  assert.strictEqual(noActual.pass, false);
});

test('日志命中收敛失败签名：退出码 0 也 FAIL', () => {
  const log = 'ngspice banner\nGmin stepping failed\nsingular matrix: check node vout\n';
  const hits = scanConvergenceFailures(log);
  assert.strictEqual(hits.length, 2);
  assert.strictEqual(hits[0].signature, 'gmin-stepping-failed');
  assert.strictEqual(hits[0].line, 2);
  const r = validateSpiceResult(spiceRecord({ status: 'FAIL', logText: log, convergenceScan: undefined }));
  assert.strictEqual(r.verdict, 'FAIL');
  assert.strictEqual(r.convergenceHits.length, 2);
});

test('未做签名扫描（无 convergenceScan 也无 logText）上限 UNMEASURED', () => {
  const rec = spiceRecord({ status: 'UNMEASURED' });
  delete rec.convergenceScan;
  const r = validateSpiceResult(rec);
  assert.strictEqual(r.verdict, 'UNMEASURED');
  assert.ok(r.missing.some((m) => m.includes('convergenceScan')));
});

test('convergenceScan 自报与 logText 实扫不一致：记录无效', () => {
  const r = validateSpiceResult(spiceRecord({
    status: 'FAIL',
    logText: 'timestep too small\n',
    convergenceScan: { scanned: true, hits: [] },
  }));
  assert.strictEqual(r.verdict, 'FAIL');
  assert.strictEqual(r.valid, false);
});

test('deckHash 缺失/格式坏/与 deck 内容不一致（stale）不得 PASS', () => {
  const missing = validateSpiceResult(spiceRecord({ status: 'UNMEASURED', deckHash: undefined }));
  assert.strictEqual(missing.verdict, 'UNMEASURED');
  const badFormat = validateSpiceResult(spiceRecord({ status: 'UNMEASURED', deckHash: 'sha256:XYZ' }));
  assert.strictEqual(badFormat.verdict, 'UNMEASURED');
  const stale = validateSpiceResult(spiceRecord({ status: 'UNMEASURED' }), { deckText: DECK + '* changed\n' });
  assert.strictEqual(stale.verdict, 'UNMEASURED');
  assert.strictEqual(stale.detail, 'stale');
});

test('modelSources：缺位号声明 / not_in_source 上限 UNMEASURED', () => {
  const missingDes = validateSpiceResult(
    spiceRecord({ status: 'UNMEASURED' }),
    { expectedDesignators: ['U1', 'R1', 'Q1'] },
  );
  assert.strictEqual(missingDes.verdict, 'UNMEASURED');
  assert.ok(missingDes.missing.some((m) => m.includes('Q1')));
  const noModel = validateSpiceResult(spiceRecord({
    status: 'UNMEASURED',
    modelSources: [
      { designator: 'U1', source: 'not_in_source' },
      { designator: 'R1', source: 'estimated', modelRef: 'ideal resistor' },
    ],
  }));
  assert.strictEqual(noModel.verdict, 'UNMEASURED');
  assert.strictEqual(noModel.detail, 'not_in_source');
});

test('modelSources：manufacturer/estimated 缺 modelRef、重复位号、非法 source 均为格式错误', () => {
  const r = validateSpiceResult(spiceRecord({
    status: 'UNMEASURED',
    modelSources: [
      { designator: 'U1', source: 'manufacturer' },
      { designator: 'U1', source: 'ideal' },
    ],
  }));
  assert.strictEqual(r.valid, false);
  assert.ok(r.errors.length >= 3, JSON.stringify(r.errors));
});

test('合成示例与缺仿真器版本上限 UNMEASURED', () => {
  const synthetic = validateSpiceResult(spiceRecord({ status: 'UNMEASURED', evidenceClass: 'synthetic-example' }));
  assert.strictEqual(synthetic.verdict, 'UNMEASURED');
  assert.strictEqual(synthetic.detail, 'synthetic');
  const noVersion = validateSpiceResult(spiceRecord({
    status: 'UNMEASURED',
    simulator: { name: 'ngspice' },
  }));
  assert.strictEqual(noVersion.verdict, 'UNMEASURED');
});

// --- Gerber LVS -----------------------------------------------------------
function lvsRecord(overrides) {
  return Object.assign({
    kind: 'gerber-lvs',
    status: 'PASS',
    evidenceClass: 'real-run',
    engine: { name: 'fixture-engine', version: 'test-fixture' },
    gerberHash: sha256Hex('gerber'),
    drillHash: sha256Hex('drill'),
    referenceNetlistHash: sha256Hex('netlist'),
    layersChecked: ['top', 'bottom'],
    coverage: { netsExpected: 64, netsChecked: 64, padsExpected: 276, padsChecked: 276 },
    opens: [],
    shorts: [],
    unmatchedEndpoints: [],
  }, overrides || {});
}

test('Gerber LVS 全覆盖无开短路才 PASS', () => {
  const r = validateGerberLvsResult(lvsRecord());
  assert.strictEqual(r.verdict, 'PASS', JSON.stringify(r));
});

test('Gerber LVS 开路/短路非空 FAIL，条目形状受校验', () => {
  const open = validateGerberLvsResult(lvsRecord({
    status: 'FAIL',
    opens: [{ net: 'GND', endpoints: ['U2.31', 'R16.1'], layer: 'bottom' }],
  }));
  assert.strictEqual(open.verdict, 'FAIL');
  const short = validateGerberLvsResult(lvsRecord({
    status: 'FAIL',
    shorts: [{ nets: ['VCC', 'GND'], layer: 'top', location: { x: 10, y: 20, unit: 'mm' } }],
  }));
  assert.strictEqual(short.verdict, 'FAIL');
  const malformed = validateGerberLvsResult(lvsRecord({
    status: 'FAIL',
    shorts: [{ nets: ['VCC'] }],
  }));
  assert.strictEqual(malformed.valid, false);
});

test('Gerber LVS 覆盖不全/端点未对上/缺哈希上限 UNMEASURED', () => {
  const partial = validateGerberLvsResult(lvsRecord({
    status: 'UNMEASURED',
    coverage: { netsExpected: 64, netsChecked: 60, padsExpected: 276, padsChecked: 276 },
  }));
  assert.strictEqual(partial.verdict, 'UNMEASURED');
  assert.strictEqual(partial.detail, 'partial');
  const unmatched = validateGerberLvsResult(lvsRecord({
    status: 'UNMEASURED',
    unmatchedEndpoints: ['TP9.1'],
  }));
  assert.strictEqual(unmatched.verdict, 'UNMEASURED');
  const noDrill = validateGerberLvsResult(lvsRecord({ status: 'UNMEASURED', drillHash: undefined }));
  assert.strictEqual(noDrill.verdict, 'UNMEASURED');
});

// --- SI/PI/thermal package + result ---------------------------------------
function packageManifest(overrides) {
  return Object.assign({
    kind: 'sipi-thermal-package',
    stackup: {
      source: 'fixture fab report',
      layers: [
        { name: 'top', type: 'copper', thicknessMm: 0.035, copperThicknessUm: 35 },
        { name: 'pp', type: 'dielectric', thicknessMm: 0.2, dk: 4.2 },
        { name: 'bottom', type: 'copper', thicknessMm: 0.035, copperThicknessUm: 35 },
      ],
    },
    gerberFiles: [{ name: 'top.gbr', layer: 'top', sha256: sha256Hex('top') }],
    drillHash: sha256Hex('drill'),
    powerTable: [{ designator: 'U1', powerW: 0.8, source: 'datasheet' }],
    boundaryConditions: { ambientC: 25 },
    targets: [{ id: 'z-pdn', quantity: 'Zpdn', max: 0.05, unit: 'ohm' }],
  }, overrides || {});
}

test('SI/PI/热输入包完整才 ready，且清单本身永远不是 PASS', () => {
  const r = validateSipiThermalPackage(packageManifest());
  assert.strictEqual(r.ready, true, JSON.stringify(r));
  assert.strictEqual(r.verdict, 'UNMEASURED');
  assert.strictEqual(r.pass, false);
});

test('输入包缺 dk / 功耗 not_in_source / 缺判据均不 ready', () => {
  const noDk = packageManifest();
  delete noDk.stackup.layers[1].dk;
  assert.strictEqual(validateSipiThermalPackage(noDk).ready, false);
  const noPower = validateSipiThermalPackage(packageManifest({
    powerTable: [{ designator: 'U1', powerW: 0, source: 'not_in_source' }],
  }));
  assert.strictEqual(noPower.ready, false);
  const noTargets = validateSipiThermalPackage(packageManifest({ targets: [] }));
  assert.strictEqual(noTargets.ready, false);
});

test('SI/PI/热结果：指标在限内 PASS、超限 FAIL、缺限值/假设 UNMEASURED', () => {
  const base = {
    kind: 'sipi-thermal',
    evidenceClass: 'real-run',
    solver: { name: 'fixture-solver', version: 'test-fixture' },
    packageHash: sha256Hex('package'),
    assumptions: ['fixture assumption'],
  };
  const ok = validateSipiThermalResult(Object.assign({}, base, {
    status: 'PASS',
    metrics: [{ id: 'z-pdn', actual: 0.03, max: 0.05, unit: 'ohm' }],
  }));
  assert.strictEqual(ok.verdict, 'PASS', JSON.stringify(ok));
  const over = validateSipiThermalResult(Object.assign({}, base, {
    status: 'FAIL',
    metrics: [{ id: 'z-pdn', actual: 0.09, max: 0.05, unit: 'ohm' }],
  }));
  assert.strictEqual(over.verdict, 'FAIL');
  const noLimit = validateSipiThermalResult(Object.assign({}, base, {
    status: 'UNMEASURED',
    metrics: [{ id: 'z-pdn', actual: 0.03, unit: 'ohm' }],
  }));
  assert.strictEqual(noLimit.verdict, 'UNMEASURED');
  assert.strictEqual(noLimit.valid, false);
  const noAssumptions = validateSipiThermalResult(Object.assign({}, base, {
    status: 'UNMEASURED',
    assumptions: [],
    metrics: [{ id: 'z-pdn', actual: 0.03, max: 0.05, unit: 'ohm' }],
  }));
  assert.strictEqual(noAssumptions.verdict, 'UNMEASURED');
});

// --- Examples, dispatch, documentation, zero-dependency -------------------
test('三份 examples 合成记录格式合法但 verdict 上限 UNMEASURED', () => {
  for (const name of [
    'bridge-spice-result.example.json',
    'bridge-gerber-lvs-result.example.json',
    'bridge-sipi-thermal-package.example.json',
  ]) {
    const record = JSON.parse(fs.readFileSync(path.join(ROOT, 'examples', name), 'utf8'));
    const r = validateBridgeRecord(record);
    assert.strictEqual(r.valid, true, name + ': ' + JSON.stringify(r.errors));
    assert.strictEqual(r.verdict, 'UNMEASURED', name);
    assert.strictEqual(r.pass, false, name);
  }
  const pkg = validateBridgeRecord(JSON.parse(fs.readFileSync(
    path.join(ROOT, 'examples', 'bridge-sipi-thermal-package.example.json'), 'utf8')));
  assert.strictEqual(pkg.ready, true, JSON.stringify(pkg));
});

test('未知 kind 判无效；sha256Hex 格式稳定', () => {
  const r = validateBridgeRecord({ kind: 'mystery' });
  assert.strictEqual(r.valid, false);
  assert.strictEqual(r.verdict, 'UNMEASURED');
  assert.ok(/^sha256:[0-9a-f]{64}$/.test(sha256Hex('abc')));
  assert.strictEqual(sha256Hex('abc'), sha256Hex(Buffer.from('abc', 'utf8')));
});

test('桥接说明含四条断言门禁与回读字段，且不宣称仿真能力已具备', () => {
  const doc = fs.readFileSync(path.join(ROOT, 'references', 'external-bridges.md'), 'utf8');
  for (const needle of [
    '退出码 0 ≠ 通过', '数值断言必填', '收敛失败签名', 'deckHash', 'modelSources[]',
    'assertions[]', 'not_in_source', 'UNMEASURED', 'ngspice', 'KiPI', 'OpenEMS',
    'opens[]', 'shorts[]', 'powerTable[]', 'stackup.layers[]',
  ]) {
    assert.ok(doc.includes(needle), 'external-bridges.md 缺少: ' + needle);
  }
  assert.ok(!doc.includes('已支持' + '仿真'), '不得宣称仿真能力已具备');
  assert.ok(!/仿真(已|已经)(通过|验证)/.test(doc), '不得宣称仿真已通过/已验证');
});

test('核心包零新增依赖：package.json 无 dependencies 且保持 commonjs', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.strictEqual(pkg.type, 'commonjs');
  assert.ok(!pkg.dependencies || Object.keys(pkg.dependencies).length === 0);
  assert.ok(!pkg.devDependencies || Object.keys(pkg.devDependencies).length === 0);
  const lib = fs.readFileSync(path.join(ROOT, 'scripts', 'lib', 'bridge_result.js'), 'utf8');
  const requires = [...lib.matchAll(/require\('([^']+)'\)/g)].map((m) => m[1]);
  assert.deepStrictEqual(requires, ['crypto'], 'bridge_result.js 只能用 Node 内置模块');
});

console.log('ALL ' + passed + ' V5.8 BRIDGE RESULT TESTS PASSED');
