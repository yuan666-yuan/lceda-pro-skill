// lceda-pro skill / mutation_outcome.js (v5.8 P0-C)
// 变更结果只依据写入与回读证据分级；本模块不执行任何写操作或自动重试。
'use strict';

function resolveMutationOutcome(input) {
  const x = input && typeof input === 'object' ? input : {};
  const attempted = x.writeAttempted === true;
  const writeConfirmed = x.writeConfirmed === true;
  const readback = String(x.readbackStatus || 'UNMEASURED').toUpperCase();
  const base = { automaticRetry: false, writeAttempted: attempted, writeConfirmed, readbackStatus: readback };
  if (readback === 'PASS' || readback === 'APPLIED' || readback === 'MATCH') {
    return Object.assign(base, { outcome: 'success', retryAllowed: false, nextAction: 'NONE', reason: '回读已确认目标变更存在且一致，禁止重发。' });
  }
  if (readback === 'NOT_APPLIED' || readback === 'ABSENT') {
    return Object.assign(base, { outcome: 'failure', retryAllowed: true, nextAction: 'MANUAL_RETRY_ALLOWED_AFTER_READBACK', reason: '只读回读明确确认未落盘；允许人工依据该证据重发一次，不自动重试。' });
  }
  if (readback === 'MISMATCH' || readback === 'FAIL') {
    return Object.assign(base, { outcome: 'failure', retryAllowed: false, nextAction: 'INSPECT_MISMATCH_MANUALLY', reason: '回读与目标不一致，属于明确失败而非未写入；禁止盲目重发。' });
  }
  if (attempted) {
    return Object.assign(base, { outcome: 'unknown', retryAllowed: false, nextAction: 'READBACK_BEFORE_ANY_RETRY', reason: '变更已发起但超时或无可靠回读，落盘状态未知；必须先只读回读，未落盘才允许人工重发。' });
  }
  return Object.assign(base, { outcome: 'failure', retryAllowed: false, nextAction: 'FIX_INPUT_OR_CAPABILITY', reason: '尚未发起变更；按输入或能力错误处理，不涉及重发。' });
}

module.exports = { resolveMutationOutcome };
