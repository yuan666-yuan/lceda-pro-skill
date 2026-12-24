// lceda-pro skill / jlc_impedance_bridge.js (v5.9 阶段 7)
// 嘉立创官方阻抗计算神器 & 层压结构库桥接模块（零依赖纯函数）：
//   - 官方计算神器与层压结构库为网页工具，无公开 API；本模块负责参数表加载、回填记录校验、
//     以及向三处下游（差分线宽/间距计算、耦合差分目标、审板阻抗判定）提供统一桥接数据。
//   - 严禁假装自动调用官方网页 API；未回填真实网页查询结果的叠层一律标 BRIDGE_SEED_PENDING_WEB_BACKFILL。
'use strict';

const fs = require('fs');
const path = require('path');

const MM_PER_MIL = 0.0254;
const STACKUP_FILE = path.resolve(__dirname, '..', '..', 'rules', 'jlc-stackups.json');

const OFFICIAL_RULES = {
  calculatorUrl: 'https://tools.jlc.com/jlcTools/index.html#/impedanceCalculatenew',
  stackupLibraryUrl: 'https://tools.jlc.com/jlcTools/#/impedanceDefaultTemplate',
  usageGuideUrl: 'https://www.jlc.com/portal/q7i37381.html',
  designGuideUrl: 'https://wiki.lceda.cn/zh-hans/design-production/pcb-design/knowledge-point/impedance-calculation.html',
  outerFinishedCuMil: 1.6,
  innerFinishedCuMilByOz: { '0.5': 0.6, '1.0': 1.2 },
  solderMaskDk: 3.8,
  singleEndedRangeOhm: [20, 90],
  differentialRangeOhm: [50, 150],
  defaultMaterial4to8Layer: '南亚 NP-155F',
  preferredPlan: '叠构方案一',
  publicApiAvailable: false,
};

let _cached = null;
function loadStackupCatalog() {
  if (_cached) return _cached;
  const raw = JSON.parse(fs.readFileSync(STACKUP_FILE, 'utf8'));
  _cached = raw;
  return raw;
}

function findStackup(code) {
  const cat = loadStackupCatalog();
  const key = String(code || '').trim().toUpperCase();
  if (!key) return null;
  const exact = cat.stackups.find((s) => s.code.toUpperCase() === key);
  if (exact) return exact;
  const matches = cat.stackups.filter((s) => s.code.toUpperCase().includes(key));
  return matches.length === 1 ? matches[0] : null;
}

function isPosNum(v) {
  return typeof v === 'number' && Number.isFinite(v) && v > 0;
}

// 校验人工/浏览器从嘉立创官方阻抗计算神器/层压结构库回填的阻抗记录
// record: {
//   stackupCode, sourceTool, sourceUrl, fetchedDate ('YYYY-MM-DD'), plan?, material?,
//   outerFinishedCuMil?, innerFinishedCuMil?, solderMaskDk?,
//   targets: [{ kind:'singleEnded'|'differential', targetOhm, layer, traceWidthMil, gapMil?, referenceLayers?, tolerancePct? }]
// }
function validateBackfillRecord(record) {
  const r = record && typeof record === 'object' ? record : {};
  const errors = [];
  const warnings = [];
  if (!r.stackupCode || typeof r.stackupCode !== 'string') errors.push('缺少 stackupCode（例如 JLC04161H-7628）');
  if (!r.sourceTool || typeof r.sourceTool !== 'string') errors.push('缺少 sourceTool（须注明嘉立创官方阻抗计算神器/层压结构库）');
  if (!r.sourceUrl || !/^https:\/\/(tools\.jlc\.com|www\.jlc\.com|wiki\.lceda\.cn)/i.test(String(r.sourceUrl))) {
    errors.push('sourceUrl 必须是嘉立创官方阻抗神器/层压库/文档链接');
  }
  if (!r.fetchedDate || !/^\d{4}-\d{2}-\d{2}$/.test(String(r.fetchedDate))) {
    errors.push('fetchedDate 必须是 YYYY-MM-DD 格式的获取日期');
  }
  if (r.outerFinishedCuMil != null && Math.abs(Number(r.outerFinishedCuMil) - 1.6) > 0.05 && Number(r.outerCuOz || 1) === 1) {
    warnings.push('嘉立创官方口径：1oz 外层成品铜厚固定按 1.6mil，当前回填为 ' + r.outerFinishedCuMil + 'mil，请复核');
  }
  if (r.solderMaskDk != null && Math.abs(Number(r.solderMaskDk) - 3.8) > 0.05) {
    warnings.push('嘉立创官方口径：防焊 DK 按 3.8，当前回填为 ' + r.solderMaskDk + '，请复核');
  }
  if (!Array.isArray(r.targets) || !r.targets.length) {
    errors.push('targets[] 至少包含 1 条官方回填阻抗线宽/线距条目');
  }
  const resolvedTargets = [];
  for (let i = 0; i < (r.targets || []).length; i++) {
    const t = r.targets[i] || {};
    const kind = t.kind === 'differential' || t.kind === 'diff' ? 'differential' : (t.kind === 'singleEnded' || t.kind === 'single' ? 'singleEnded' : null);
    if (!kind) { errors.push('targets[' + i + '].kind 必须是 singleEnded 或 differential'); continue; }
    if (!isPosNum(t.targetOhm)) { errors.push('targets[' + i + '].targetOhm 必须是正数'); continue; }
    const [lo, hi] = kind === 'differential' ? OFFICIAL_RULES.differentialRangeOhm : OFFICIAL_RULES.singleEndedRangeOhm;
    if (t.targetOhm < lo || t.targetOhm > hi) {
      errors.push('targets[' + i + '].targetOhm=' + t.targetOhm + 'Ω 超出嘉立创官方支持范围（' + lo + '–' + hi + 'Ω）');
      continue;
    }
    if (!isPosNum(t.traceWidthMil)) { errors.push('targets[' + i + '].traceWidthMil 必须是正数（mil）'); continue; }
    if (kind === 'differential' && !isPosNum(t.gapMil)) {
      errors.push('targets[' + i + '] 为差分阻抗，必须给出正数 gapMil（线距 mil）');
      continue;
    }
    const widthMil = Math.round(t.traceWidthMil * 1000) / 1000;
    const gapMil = kind === 'differential' ? Math.round(t.gapMil * 1000) / 1000 : null;
    resolvedTargets.push({
      kind,
      targetOhm: t.targetOhm,
      layer: t.layer != null ? Number(t.layer) : 1,
      traceWidthMil: widthMil,
      gapMil,
      pitchMil: gapMil != null ? Math.round((widthMil + gapMil) * 1000) / 1000 : null,
      tolerancePct: isPosNum(t.tolerancePct) ? t.tolerancePct : 10,
      referenceLayers: Array.isArray(t.referenceLayers) ? t.referenceLayers.map(Number) : null,
      source: 'jlc-official-web-backfill',
    });
  }
  return {
    ok: errors.length === 0,
    status: errors.length === 0 ? 'VERIFIED_BACKFILL' : 'INVALID',
    stackupCode: r.stackupCode || null,
    plan: r.plan || OFFICIAL_RULES.preferredPlan,
    material: r.material || OFFICIAL_RULES.defaultMaterial4to8Layer,
    sourceTool: r.sourceTool || null,
    sourceUrl: r.sourceUrl || null,
    fetchedDate: r.fetchedDate || null,
    errors,
    warnings,
    resolvedTargets,
  };
}

// 从回填桥接记录中解析指定类型与目标阻抗（Ω）的线宽/线距/中心距
function resolveImpedanceTarget(bridgeRecord, query) {
  const q = query || {};
  const val = validateBackfillRecord(bridgeRecord);
  if (!val.ok) return { ok: false, status: 'INVALID', errors: val.errors, target: null };
  const wantKind = q.kind === 'singleEnded' || q.kind === 'single' ? 'singleEnded' : 'differential';
  const wantOhm = Number(q.targetOhm);
  const wantLayer = q.layer != null ? Number(q.layer) : null;
  const hit = val.resolvedTargets.find((t) => t.kind === wantKind &&
    (!Number.isFinite(wantOhm) || Math.abs(t.targetOhm - wantOhm) <= 1) &&
    (wantLayer == null || t.layer === wantLayer))
    || val.resolvedTargets.find((t) => t.kind === wantKind && (!Number.isFinite(wantOhm) || Math.abs(t.targetOhm - wantOhm) <= 1));
  if (!hit) {
    return { ok: false, status: 'NOT_FOUND', errors: ['回填记录中未找到匹配的 ' + wantKind + ' ' + wantOhm + 'Ω 目标'], target: null };
  }
  return {
    ok: true,
    status: 'VERIFIED_BACKFILL',
    stackupCode: val.stackupCode,
    fetchedDate: val.fetchedDate,
    sourceUrl: val.sourceUrl,
    target: hit,
  };
}

module.exports = {
  OFFICIAL_RULES,
  MM_PER_MIL,
  loadStackupCatalog,
  findStackup,
  validateBackfillRecord,
  resolveImpedanceTarget,
};
