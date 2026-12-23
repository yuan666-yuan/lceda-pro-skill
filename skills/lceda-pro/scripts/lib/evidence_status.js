// lceda-pro skill / evidence_status.js (v5.8 第7段)
// 证据三态与未确认成因；不读取或修改工程。
'use strict';

function canonicalStringify(value) {
  const seen = new Set();
  function visit(v) {
    if (v === null || typeof v !== 'object') {
      if (typeof v === 'number' && !Number.isFinite(v)) return JSON.stringify(String(v));
      if (typeof v === 'undefined' || typeof v === 'function') return 'null';
      return JSON.stringify(v);
    }
    if (seen.has(v)) return '"[Circular]"';
    seen.add(v);
    if (Array.isArray(v)) return '[' + v.map(visit).join(',') + ']';
    return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + visit(v[k])).join(',') + '}';
  }
  return visit(value);
}
function hashSource(value) {
  const text = canonicalStringify(value);
  let hash = 0xcbf29ce484222325n;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= BigInt(text.charCodeAt(i));
    hash = BigInt.asUintN(64, hash * 0x100000001b3n);
  }
  return 'fnv1a64:' + hash.toString(16).padStart(16, '0');
}
function isStale(expectedHash, actualHash) {
  return !!(expectedHash && actualHash && expectedHash !== actualHash);
}
function makeEvidence(input) {
  const x = input || {};
  const detail = x.detail || (x.stale === true ? 'stale' : (x.sourcePresent === false ? 'not_in_source' : (x.complete === false ? 'partial' : null)));
  const base = { reason: x.reason || null, missing: Array.isArray(x.missing) ? x.missing.slice() : [] };
  if (detail === 'partial' || detail === 'unknown' || detail === 'not_in_source' || detail === 'stale') {
    return Object.assign(base, { status: 'UNMEASURED', detail, pass: false });
  }
  if (x.knownFailure === true || x.failed === true || x.status === 'FAIL') {
    return Object.assign(base, { status: 'FAIL', detail: null, pass: false });
  }
  if (x.measured === true || x.status === 'PASS') {
    return Object.assign(base, { status: 'PASS', detail: null, pass: true });
  }
  return Object.assign(base, { status: 'UNMEASURED', detail: 'unknown', pass: false });
}
function snapshotEvidence(input) {
  const x = input || {};
  if (isStale(x.expectedHash, x.actualHash)) {
    return makeEvidence({ detail: 'stale', reason: '预期快照哈希与当前画布不一致，禁止沿用旧证据', missing: ['current-snapshot-match'] });
  }
  if (x.expectedHash && !x.actualHash) {
    return makeEvidence({ detail: 'not_in_source', reason: '当前快照哈希缺失，无法验证快照新鲜度', missing: ['current-snapshot-hash'] });
  }
  return makeEvidence(x);
}
module.exports = { canonicalStringify, hashSource, isStale, makeEvidence, snapshotEvidence };
