#!/usr/bin/env node
// lceda-pro skill / v58_route_drc_unit.mock.js (v5.8 P0-B)
// 零依赖离线单元测试；不启动 EDA，不调用自动布局/自动布线。
// Safe Spacing 官方真实形状尚未实机验证，以下均为常见形状的 mock 兼容性测试。
'use strict';

const assert = require('assert');
const {
  SPACING_PAIRS,
  parseSafeSpacingMatrix,
  requiredClearance,
  partitionRatlines,
  mapDrcViolations,
  summarizeOfficialDrc,
} = require('../lib/route_drc.js');

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log('ok - ' + name);
}
function approx(actual, expected, tolerance) {
  const eps = tolerance === undefined ? 1e-9 : tolerance;
  assert.strictEqual(typeof actual, 'number', '应为 number，实际=' + actual);
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= eps,
    '数值不匹配：actual=' + actual + ', expected=' + expected + ', eps=' + eps);
}
function fullFlatConfig(unit) {
  const data = {};
  SPACING_PAIRS.forEach((pair, index) => { data[pair] = index + 1; });
  return { config: { Spacing: { 'Safe Spacing': { safeSpacing: { unit: unit || 'mil', form: { data } } } } } };
}
function makeOwners() {
  return {
    lines: [{ primitiveId: 'line-new', routeIndex: 4, net: 'SIG', layer: 1, x1: 0, y1: 0, x2: 100, y2: 0, width: 6 }],
    vias: [{ primitiveId: 'via-new', viaIndex: 2, net: 'SIG', x: 20, y: 20, diameter: 24 }],
  };
}

// 1
test('SPACING_PAIRS 四类两两组合严格为 10 对规范名', () => {
  assert.deepStrictEqual(SPACING_PAIRS, [
    'track-track', 'track-pad', 'track-via', 'track-throughHole',
    'pad-pad', 'pad-via', 'pad-throughHole',
    'via-via', 'via-throughHole', 'throughHole-throughHole',
  ]);
  assert.strictEqual(new Set(SPACING_PAIRS).size, 10);
});

// 2
test('parseSafeSpacingMatrix 解析 cfg.config/form.data 扁平键与 mm 单位', () => {
  const cfg = fullFlatConfig('mm');
  const data = cfg.config.Spacing['Safe Spacing'].safeSpacing.form.data;
  data.track2Track = data['track-track'];
  delete data['track-track'];
  data['Track To Pad'] = data['track-pad'];
  delete data['track-pad'];
  const matrix = parseSafeSpacingMatrix(cfg);
  assert.strictEqual(matrix.aligned, true);
  assert.strictEqual(matrix.status, 'ALIGNED');
  assert.strictEqual(matrix.source, 'project-drc');
  assert.deepStrictEqual(matrix.missingPairs, []);
  SPACING_PAIRS.forEach((pair, index) => approx(matrix.values[pair], (index + 1) * 1000 / 25.4));
});

// 3
test('parseSafeSpacingMatrix 支持 um/inch/数值字符串与节点单位覆盖', () => {
  const um = parseSafeSpacingMatrix(fullFlatConfig('um'));
  const inch = parseSafeSpacingMatrix(fullFlatConfig('inch'));
  approx(um.values['track-track'], 1 / 25.4);
  approx(inch.values['track-track'], 1000);
  const cfg = fullFlatConfig('mm');
  const data = cfg.config.Spacing['Safe Spacing'].safeSpacing.form.data;
  data['track-track'] = '0.254 mm';
  data['track-pad'] = { value: 254, unit: 'um' };
  data['track-via'] = '0.01 inch';
  const matrix = parseSafeSpacingMatrix(cfg);
  assert.strictEqual(matrix.aligned, true);
  approx(matrix.values['track-track'], 10);
  approx(matrix.values['track-pad'], 10);
  approx(matrix.values['track-via'], 10);
});

// 4
test('parseSafeSpacingMatrix 解析 track:{pad:value} 嵌套矩阵', () => {
  const nested = { unit: 'mil', form: { data: {} } };
  let value = 10;
  for (const pair of SPACING_PAIRS) {
    const [a, b] = pair.split('-');
    if (!nested.form.data[a]) nested.form.data[a] = {};
    nested.form.data[a][b] = value;
    value += 1;
  }
  const matrix = parseSafeSpacingMatrix({ Spacing: { 'Safe Spacing': { 安全间距: nested } } });
  assert.strictEqual(matrix.aligned, true);
  SPACING_PAIRS.forEach((pair, index) => approx(matrix.values[pair], 10 + index));
});

// 5
test('parseSafeSpacingMatrix 解析 {a,b,value}/{obj1,obj2,minValue} 数组项', () => {
  const rows = SPACING_PAIRS.map((pair, index) => {
    const [a, b] = pair.split('-');
    return index % 2
      ? { obj1: { type: a }, obj2: { type: b }, minValue: index + 1 }
      : { a, b, value: index + 1 };
  });
  const matrix = parseSafeSpacingMatrix({ Spacing: { 'Safe Spacing': { safeSpacing: { unit: 'mm', form: rows } } } });
  assert.strictEqual(matrix.aligned, true);
  SPACING_PAIRS.forEach((pair, index) => approx(matrix.values[pair], (index + 1) * 1000 / 25.4));
});

// 6
test('requiredClearance 保留逐对差异且对称查询不混淆', () => {
  const matrix = parseSafeSpacingMatrix(fullFlatConfig('mil'));
  SPACING_PAIRS.forEach((pair, index) => {
    const [a, b] = pair.split('-');
    assert.strictEqual(requiredClearance(matrix, a, b), index + 1);
    assert.strictEqual(requiredClearance(matrix.values, b, a), index + 1);
  });
  assert.notStrictEqual(requiredClearance(matrix, 'track', 'pad'), requiredClearance(matrix, 'via', 'pad'));
  assert.strictEqual(requiredClearance(matrix, 'unknown', 'pad'), null);
});

// 7
test('requiredClearance 规范 trace/line 与 tht/through-hole/through_hole/pth 别名', () => {
  const matrix = parseSafeSpacingMatrix(fullFlatConfig('mil'));
  assert.strictEqual(requiredClearance(matrix, 'trace', 'pad'), 2);
  assert.strictEqual(requiredClearance(matrix, 'line', 'via'), 3);
  for (const alias of ['tht', 'through-hole', 'through_hole', 'pth']) {
    assert.strictEqual(requiredClearance(matrix, alias, 'track'), 4);
  }
});

// 8
test('缺 cfg 或缺 Safe Spacing 时显式 UNALIGNED', () => {
  for (const cfg of [null, undefined, {}, { config: {} }, { Spacing: {} }]) {
    const matrix = parseSafeSpacingMatrix(cfg);
    assert.strictEqual(matrix.aligned, false);
    assert.strictEqual(matrix.status, 'UNALIGNED');
    assert.strictEqual(matrix.source, 'project-drc');
    assert.ok(matrix.reason.includes('口径未对齐'));
    assert.deepStrictEqual(matrix.missingPairs, SPACING_PAIRS);
  }
});

// 9
test('完整矩阵缺任一对即降级且保留其它已读值', () => {
  const cfg = fullFlatConfig('mil');
  delete cfg.config.Spacing['Safe Spacing'].safeSpacing.form.data['via-throughHole'];
  const matrix = parseSafeSpacingMatrix(cfg);
  assert.strictEqual(matrix.aligned, false);
  assert.strictEqual(matrix.status, 'UNALIGNED');
  assert.deepStrictEqual(matrix.missingPairs, ['via-throughHole']);
  assert.strictEqual(matrix.values['track-track'], 1);
  assert.strictEqual(matrix.values['via-throughHole'], undefined);
  assert.ok(matrix.reason.includes('口径未对齐'));
});

// 10
test('defaultClearanceMil/单一 floor 不得冒充完整矩阵', () => {
  const cfg = { Spacing: { 'Safe Spacing': { safeSpacing: { unit: 'mil', form: { data: {
    defaultClearanceMil: 8, clearance: 8, floor: 8, track: 8,
  } } } } } };
  const matrix = parseSafeSpacingMatrix(cfg);
  assert.strictEqual(matrix.aligned, false);
  assert.strictEqual(matrix.missingPairs.length, 10);
  assert.deepStrictEqual(matrix.values, {});
});

// 11
test('没有任何显式单位时矩阵严格 UNALIGNED，不默认 mil', () => {
  const cfg = fullFlatConfig('mil');
  delete cfg.config.Spacing['Safe Spacing'].safeSpacing.unit;
  const matrix = parseSafeSpacingMatrix(cfg);
  assert.strictEqual(matrix.aligned, false);
  assert.strictEqual(matrix.status, 'UNALIGNED');
  assert.deepStrictEqual(matrix.missingPairs, SPACING_PAIRS);
  assert.deepStrictEqual(matrix.values, {});
  assert.ok(matrix.reason.includes('口径未对齐'));
});

// 12
test('重复 pair 保守取最大间距而非后值覆盖', () => {
  const cfg = fullFlatConfig('mil');
  cfg.config.Spacing['Safe Spacing'].safeSpacing.form.rows = [
    { a: 'track', b: 'track', value: 20 },
    { a: 'track', b: 'pad', value: 0.5 },
  ];
  const matrix = parseSafeSpacingMatrix(cfg);
  assert.strictEqual(matrix.aligned, true);
  assert.strictEqual(matrix.values['track-track'], 20);
  assert.strictEqual(matrix.values['track-pad'], 2);
});

// 13
test('负数/Infinity/NaN/空值不作为有效矩阵值', () => {
  for (const bad of [-1, Infinity, NaN, null, '', false, 'abc']) {
    const cfg = fullFlatConfig('mil');
    cfg.config.Spacing['Safe Spacing'].safeSpacing.form.data['pad-via'] = bad;
    const matrix = parseSafeSpacingMatrix(cfg);
    assert.strictEqual(matrix.aligned, false, 'bad=' + bad);
    assert.deepStrictEqual(matrix.missingPairs, ['pad-via']);
    assert.strictEqual(matrix.values['pad-via'], undefined);
    assert.ok(matrix.unmapped.length >= 1);
  }
});

// 12
test('partitionRatlines 按 length<=eps 识别幽灵并累计真实长度', () => {
  const result = partitionRatlines([
    { id: 'zero', length: 0 },
    { id: 'edge', length: 0.01 },
    { id: 'real', length: 5 },
  ]);
  assert.deepStrictEqual(result.ghosts.map((x) => x.id), ['zero', 'edge']);
  assert.deepStrictEqual(result.real.map((x) => x.id), ['real']);
  assert.strictEqual(result.rawCount, 3);
  assert.strictEqual(result.realCount, 1);
  assert.strictEqual(result.ghostCount, 2);
  assert.strictEqual(result.realLength, 5);
  assert.strictEqual(result.needsReopen, true);
});

// 13
test('partitionRatlines 坐标重合判幽灵，缺 length 可算时补算', () => {
  const result = partitionRatlines([
    { id: 'coincident', length: 9, start: { x: 2, y: 3 }, end: { x: 2, y: 3 } },
    { id: 'computed', start: { x: 0, y: 0 }, end: { x: 3, y: 4 } },
  ]);
  assert.deepStrictEqual(result.ghosts.map((x) => x.id), ['coincident']);
  assert.strictEqual(result.realCount, 1);
  assert.strictEqual(result.real[0].id, 'computed');
  assert.strictEqual(result.real[0].length, 5);
  assert.strictEqual(result.real[0].lengthComputed, true);
  assert.strictEqual(result.realLength, 5);
});

// 14
test('partitionRatlines 未知长度/不完整坐标不静默删除', () => {
  const result = partitionRatlines([{ id: 'unknown' }, { id: 'nan', length: NaN, start: { x: 1 } }]);
  assert.strictEqual(result.realCount, 2);
  assert.strictEqual(result.ghostCount, 0);
  assert.strictEqual(result.unknownCount, 2);
  assert.deepStrictEqual(result.real.map((x) => x.id), ['unknown', 'nan']);
  assert.strictEqual(result.realLength, 0);
  assert.strictEqual(result.needsReopen, false);
});

// 15
test('mapDrcViolations globalIndex 按新 line ID 映射并保留官方字段', () => {
  const original = {
    globalIndex: 'line-new', ruleName: 'Safe Spacing', errorType: 'Spacing',
    position: { x: 50, y: 0 }, layerIds: [1], explanation: 'mock-explanation',
  };
  const [mapped] = mapDrcViolations([original], {}, makeOwners());
  assert.strictEqual(mapped.routeIndex, 4);
  assert.strictEqual(mapped.viaIndex, null);
  assert.strictEqual(mapped.matchedBy, 'globalIndex');
  assert.strictEqual(mapped.match.matched, true);
  assert.strictEqual(mapped.match.matchedBy, 'globalIndex');
  for (const key of ['ruleName', 'errorType', 'position', 'layerIds', 'explanation']) assert.deepStrictEqual(mapped[key], original[key]);
});

// 16
test('mapDrcViolations obj1/obj2 支持 via 与 route ID 映射', () => {
  const mapped = mapDrcViolations([
    { obj1: { primitiveId: 'via-new' }, ruleName: 'No Connection' },
    { obj2: 'line-new', ruleName: 'Other' },
  ], {}, makeOwners());
  assert.strictEqual(mapped[0].viaIndex, 2);
  assert.strictEqual(mapped[0].routeIndex, null);
  assert.strictEqual(mapped[0].match.matchedBy, 'obj1');
  assert.strictEqual(mapped[1].routeIndex, 4);
  assert.strictEqual(mapped[1].match.matchedBy, 'obj2');
});

// 17
test('mapDrcViolations 位置按最近线段与 2mil+半线宽容差映射', () => {
  const owners = makeOwners();
  delete owners.lines[0].width;
  owners.lines[0].widthMil = 6;
  const [mapped] = mapDrcViolations([{ position: { x: 50, y: 5 }, ruleName: 'Safe Spacing' }], {}, owners);
  assert.strictEqual(mapped.routeIndex, 4);
  assert.strictEqual(mapped.match.matchedBy, 'position');
  assert.strictEqual(mapped.match.distanceMil, 5);
});

// 18
test('mapDrcViolations 超容差/等距歧义不伪造 routeIndex', () => {
  const owners = makeOwners();
  const mapped = mapDrcViolations([
    { position: { x: 50, y: 5.01 }, ruleName: 'Safe Spacing' },
    { position: { x: 50, y: 1 }, ruleName: 'Safe Spacing' },
  ], {}, owners);
  assert.strictEqual(mapped[0].routeIndex, null);
  assert.strictEqual(mapped[0].matchedBy, null);
  assert.strictEqual(mapped[0].match.matched, false);
  owners.lines.push({ primitiveId: 'line-other', routeIndex: 9, layer: 1, x1: 0, y1: 2, x2: 100, y2: 2, width: 6 });
  const [ambiguous] = mapDrcViolations([{ position: { x: 50, y: 1 } }], {}, owners);
  assert.strictEqual(ambiguous.routeIndex, null);
  assert.strictEqual(ambiguous.match.matched, false);
});

// 19
test('mapDrcViolations 官方 minDistance/clearance 以 10mil 为单位换算', () => {
  const [mapped] = mapDrcViolations([{
    globalIndex: 'line-new', ruleName: 'Safe Spacing', minDistance: 0.35, clearance: 0.6,
  }], {}, makeOwners());
  assert.strictEqual(mapped.minDistanceMil, 3.5);
  assert.strictEqual(mapped.requiredClearanceMil, 6);
  assert.strictEqual(mapped.suggestedFix.kind, 'safe-spacing');
  assert.strictEqual(mapped.suggestedFix.hint, mapped.suggestedFix.message);
  assert.ok(mapped.suggestedFix.message.includes('所需间距 6 mil'));
  assert.ok(mapped.suggestedFix.message.includes('调整 route[4]'));
});

// 20
test('Safe Spacing 可从项目矩阵补所需间距，未映射提示 route[i]', () => {
  const matrix = parseSafeSpacingMatrix(fullFlatConfig('mil'));
  const [mapped] = mapDrcViolations([{ ruleName: 'Safe Spacing', obj1: 'track', obj2: 'tht' }], { safeSpacing: matrix }, makeOwners());
  assert.strictEqual(mapped.requiredClearanceMil, 4);
  assert.strictEqual(mapped.routeIndex, null);
  assert.ok(mapped.suggestedFix.message.includes('所需间距 4 mil'));
  assert.ok(mapped.suggestedFix.message.includes('调整 route[i]'));
  assert.ok(mapped.suggestedFix.message.includes('尚未可靠映射'));
});

// 21
test('No Connection 建议检查对应网端点/飞线，其它规则建议人工复核', () => {
  const mapped = mapDrcViolations([
    { globalIndex: 'line-new', ruleName: 'No Connection' },
    { ruleName: 'Unknown Rule' },
  ], {}, makeOwners());
  assert.strictEqual(mapped[0].suggestedFix.kind, 'no-connection');
  assert.ok(mapped[0].suggestedFix.message.includes('SIG'));
  assert.ok(mapped[0].suggestedFix.message.includes('端点/飞线'));
  assert.strictEqual(mapped[1].suggestedFix.kind, 'manual-review');
  assert.ok(mapped[1].suggestedFix.message.includes('人工复核'));
});

// 22
test('summarizeOfficialDrc totalCount=0 且 failedItems=0 才判 PASS', () => {
  const summary = summarizeOfficialDrc({ state: 'passed', totalCount: 0, failedItems: 0, groups: [] }, []);
  assert.deepStrictEqual(summary, { status: 'PASS', pass: true, complete: true, total: 0, failedItems: 0, groups: [], violations: [] });
  assert.strictEqual(summarizeOfficialDrc({ state: 'passed', total: 0, failedItems: 0 }, []).status, 'PASS');
  assert.strictEqual(summarizeOfficialDrc({ state: 'passed', failedItems: 0 }, []).total, 0);
  assert.strictEqual(summarizeOfficialDrc({ state: 'passed', total: 1, failedItems: 0 }, []).status, 'FAIL');
});

// 23
test('summarizeOfficialDrc 有违规或 failed 状态判 FAIL 并返回 mapped', () => {
  const mapped = [{ routeIndex: 4 }];
  const byItems = summarizeOfficialDrc({ state: 'passed', total: 1, failedItems: 0, groups: [{ id: 'g' }] }, mapped);
  assert.strictEqual(byItems.status, 'FAIL');
  assert.strictEqual(byItems.pass, false);
  assert.strictEqual(byItems.complete, true);
  assert.strictEqual(byItems.violations, mapped);
  const failed = summarizeOfficialDrc({ state: 'failed' }, []);
  assert.strictEqual(failed.status, 'FAIL');
  assert.strictEqual(failed.total, 0);
});

// 24
test('summarizeOfficialDrc failedItems>0 表示不完整，必须 UNMEASURED', () => {
  for (const result of [
    { state: 'passed', totalCount: 1, failedItems: 1 },
    { state: 'failed', totalCount: 1, failedItems: 1 },
  ]) {
    const summary = summarizeOfficialDrc(result, [{ routeIndex: null }]);
    assert.strictEqual(summary.status, 'UNMEASURED');
    assert.strictEqual(summary.pass, false);
    assert.strictEqual(summary.complete, false);
    assert.strictEqual(summary.total, 1);
    assert.strictEqual(summary.failedItems, 1);
  }
});

// 25
test('summarizeOfficialDrc incomplete/缺失结果判 UNMEASURED', () => {
  for (const result of [null, undefined, {}, { state: 'incomplete', total: 0, failedItems: 0 }, { state: 'passed', total: 0, failedItems: 0, incomplete: true }]) {
    const summary = summarizeOfficialDrc(result, []);
    assert.strictEqual(summary.status, 'UNMEASURED');
    assert.strictEqual(summary.pass, false);
    assert.strictEqual(summary.complete, false);
  }
});

console.log('1..' + passed);
console.log('# ' + passed + ' named tests passed');
