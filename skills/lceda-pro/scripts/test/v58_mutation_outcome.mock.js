// v5.8 P0-C：变更超时/回读语义纯离线测试，不启动 EDA。
'use strict';
const assert = require('assert');
const { resolveMutationOutcome } = require('../lib/mutation_outcome.js');
let passed = 0;
function test(name, fn) { fn(); passed += 1; console.log('ok - ' + name); }
test('超时或无回读 => outcome=unknown，禁止自动或盲目重试', () => {
  const r = resolveMutationOutcome({ writeAttempted: true, writeConfirmed: null, readbackStatus: 'UNMEASURED' });
  assert.strictEqual(r.outcome, 'unknown');
  assert.strictEqual(r.retryAllowed, false);
  assert.strictEqual(r.automaticRetry, false);
  assert.strictEqual(r.nextAction, 'READBACK_BEFORE_ANY_RETRY');
});
test('回读确认已落盘 => 成功且不得重发，即使原调用超时', () => {
  const r = resolveMutationOutcome({ writeAttempted: true, writeConfirmed: false, readbackStatus: 'APPLIED' });
  assert.strictEqual(r.outcome, 'success');
  assert.strictEqual(r.retryAllowed, false);
  assert.strictEqual(r.nextAction, 'NONE');
});
test('回读明确未落盘 => 仅允许人工依据证据重发，不自动重试', () => {
  const r = resolveMutationOutcome({ writeAttempted: true, writeConfirmed: false, readbackStatus: 'NOT_APPLIED' });
  assert.strictEqual(r.outcome, 'failure');
  assert.strictEqual(r.retryAllowed, true);
  assert.strictEqual(r.automaticRetry, false);
  assert.strictEqual(r.nextAction, 'MANUAL_RETRY_ALLOWED_AFTER_READBACK');
});
test('正常写入并回读一致 => success', () => {
  const r = resolveMutationOutcome({ writeAttempted: true, writeConfirmed: true, readbackStatus: 'PASS' });
  assert.strictEqual(r.outcome, 'success');
  assert.strictEqual(r.retryAllowed, false);
});
test('回读明确不一致 => FAIL 而非 unknown，禁止盲目重发', () => {
  const r = resolveMutationOutcome({ writeAttempted: true, writeConfirmed: true, readbackStatus: 'MISMATCH' });
  assert.strictEqual(r.outcome, 'failure');
  assert.strictEqual(r.retryAllowed, false);
  assert.strictEqual(r.nextAction, 'INSPECT_MISMATCH_MANUALLY');
});
console.log('ALL ' + passed + ' V5.8 P0-C MUTATION OUTCOME TESTS PASSED (MOCK ONLY)');
