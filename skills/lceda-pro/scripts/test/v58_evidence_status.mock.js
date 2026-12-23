// v5.8 第7段：证据状态与 stale 哈希纯离线测试。
'use strict';
const assert = require('assert');
const { canonicalStringify, hashSource, isStale, makeEvidence, snapshotEvidence } = require('../lib/evidence_status.js');
let passed = 0;
function test(name, fn) { fn(); passed += 1; console.log('ok - ' + name); }
for (const detail of ['partial', 'unknown', 'not_in_source', 'stale']) {
  test(detail + ' 一律 UNMEASURED 且不得 PASS', () => {
    const e = makeEvidence({ detail, measured: true, knownFailure: false });
    assert.strictEqual(e.status, 'UNMEASURED');
    assert.strictEqual(e.detail, detail);
    assert.strictEqual(e.pass, false);
  });
}
test('stale 哈希不一致必须覆盖原 PASS', () => {
  const expected = hashSource({ lines: [1], pads: [2] });
  const actual = hashSource({ lines: [9], pads: [2] });
  assert.strictEqual(isStale(expected, actual), true);
  const e = snapshotEvidence({ expectedHash: expected, actualHash: actual, measured: true });
  assert.strictEqual(e.status, 'UNMEASURED');
  assert.strictEqual(e.detail, 'stale');
});
test('partial 即使 knownFailure 也不能包装成完整 FAIL/PASS', () => {
  const e = makeEvidence({ complete: false, knownFailure: true });
  assert.strictEqual(e.status, 'UNMEASURED');
  assert.strictEqual(e.detail, 'partial');
});
test('canonicalStringify 键序无关，哈希确定且内容变化即变化', () => {
  assert.strictEqual(canonicalStringify({ b: 1, a: 2 }), canonicalStringify({ a: 2, b: 1 }));
  assert.strictEqual(hashSource({ b: 1, a: 2 }), hashSource({ a: 2, b: 1 }));
  assert.notStrictEqual(hashSource({ a: 2 }), hashSource({ a: 3 }));
});
test('完整最新测量才 PASS；明确完整失败为 FAIL', () => {
  assert.strictEqual(makeEvidence({ measured: true }).status, 'PASS');
  assert.strictEqual(makeEvidence({ knownFailure: true }).status, 'FAIL');
});
console.log('ALL ' + passed + ' V5.8 EVIDENCE STATUS TESTS PASSED');
