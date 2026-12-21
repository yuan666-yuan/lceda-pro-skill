// lceda-pro skill / spec_draft_validate.js (v5.3) — 抄画原理图「看图生成 spec 草稿」校验器（纯 Node 离线）
// 用途：多模态模型看参考图生成 JSON spec 草稿后，在喂给 sch_from_spec 之前做结构/完整性/未确认项拦截。
// 规则：存在任何 uncertain（看不清/待确认项）时，ok=false 且 code=UNCERTAIN_ITEMS_REMAINING，
//       强迫先向用户确认，杜绝臆测器件或网络。
// 运行：
//   node scripts/js/spec_draft_validate.js draft-spec.json
//   node scripts/js/spec_draft_validate.js draft-spec.json --clean-out clean-spec.json
'use strict';

const fs = require('fs');

// 已知容易混淆的立创 C 编号提醒（详见 SKILL.md / schematic-copy.md）
const KNOWN_C_TRAPS = {
  C1523: 'C1523 是 1nF 电容，不是 10k 电阻（0402 10k 用 C25744，0603 10k 用 C25804）',
};

function parsePinRef(ref) {
  if (typeof ref === 'string') {
    const idx = ref.indexOf('.');
    if (idx <= 0 || idx === ref.length - 1) return null;
    return { designator: ref.slice(0, idx).trim(), pin: ref.slice(idx + 1).trim() };
  }
  if (ref && typeof ref === 'object' && ref.designator && ref.pin != null) {
    return { designator: String(ref.designator).trim(), pin: String(ref.pin).trim() };
  }
  return null;
}

function validateDraft(spec) {
  const errors = [];
  const warnings = [];
  const uncertain = [];

  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
    return { ok: false, code: 'INVALID_SPEC', errors: ['顶层必须是 JSON 对象'], warnings, uncertain, summary: null };
  }

  // 1) 显式未确认项（多模态读图看不清处）
  if (Array.isArray(spec.uncertain)) {
    for (let i = 0; i < spec.uncertain.length; i++) {
      const u = spec.uncertain[i];
      if (!u) continue;
      uncertain.push(typeof u === 'string' ? { item: 'uncertain[' + i + ']', question: u } : u);
    }
  }

  // 2) components 校验
  const comps = Array.isArray(spec.components) ? spec.components : [];
  if (!comps.length) errors.push('components 为空：至少需要 1 个器件');
  const seenDes = new Set();
  const compMap = new Map();
  let withPos = 0;
  for (let i = 0; i < comps.length; i++) {
    const c = comps[i] || {};
    const des = String(c.designator || '').trim();
    if (!des) { errors.push('components[' + i + '] 缺少 designator'); continue; }
    if (seenDes.has(des)) errors.push('器件位号重复：' + des);
    seenDes.add(des);
    compMap.set(des, c);
    if (c.uncertain || c.confidence === 'low' || /\?|待确认|看不清|TBD|UNKNOWN/i.test(String(c.value || '') + ' ' + String(c.library || ''))) {
      uncertain.push({ item: des, field: 'component', question: '器件 ' + des + ' 的值/料号/封装标记为不确定（value=' + (c.value || '') + ', library=' + (c.library || '') + '），请用户确认' });
    }
    if (!c.library) {
      warnings.push('器件 ' + des + ' 缺少 library（建议填写立创 C 编号，如 C25744）');
    } else {
      const lib = String(c.library).trim().toUpperCase();
      if (KNOWN_C_TRAPS[lib]) warnings.push(des + ' 使用了 ' + lib + '：' + KNOWN_C_TRAPS[lib]);
    }
    if (typeof c.x === 'number' && typeof c.y === 'number' && isFinite(c.x) && isFinite(c.y)) withPos++;
  }
  if (withPos > 0 && withPos < comps.length) {
    warnings.push('仅有 ' + withPos + '/' + comps.length + ' 个器件带 x/y 坐标；若用 explicit 布局将报 MISSING_POSITION，或改用 layout:"auto"');
  }

  // 3) nets 校验（引脚存在性、重复归属、单引脚网）
  const nets = Array.isArray(spec.nets) ? spec.nets : [];
  if (!nets.length) warnings.push('nets 为空：原理图将没有任何电气连接');
  const pinOwner = new Map();
  const seenNet = new Set();
  for (let i = 0; i < nets.length; i++) {
    const n = nets[i] || {};
    const netName = String(n.net || '').trim();
    if (!netName) { errors.push('nets[' + i + '] 缺少 net 名称'); continue; }
    if (seenNet.has(netName)) warnings.push('网络名重复出现（建议合并同一网络条目）：' + netName);
    seenNet.add(netName);
    if (n.uncertain || /\?|待确认|看不清/i.test(netName)) {
      uncertain.push({ item: netName, field: 'net', question: '网络 ' + netName + ' 存在未确认连接，请用户核对' });
    }
    const pins = Array.isArray(n.pins) ? n.pins : [];
    if (pins.length < 2) warnings.push('网络 ' + netName + ' 仅有 ' + pins.length + ' 个引脚（sch_from_spec 会跳过单引脚网）');
    for (let j = 0; j < pins.length; j++) {
      const pr = parsePinRef(pins[j]);
      if (!pr) { errors.push('网络 ' + netName + ' 的 pins[' + j + '] 格式非法（应为 "R1.1" 或 {designator,pin}）'); continue; }
      if (!compMap.has(pr.designator)) errors.push('网络 ' + netName + ' 引用了未定义器件：' + pr.designator);
      if (/\?/.test(pr.pin)) uncertain.push({ item: pr.designator + '.' + pr.pin, field: 'pin', question: '网络 ' + netName + ' 中的引脚号 ' + pr.designator + '.' + pr.pin + ' 不确定，请确认' });
      const key = pr.designator + '.' + pr.pin;
      if (pinOwner.has(key) && pinOwner.get(key) !== netName) {
        errors.push('引脚 ' + key + ' 同时属于两个网络：' + pinOwner.get(key) + ' 与 ' + netName);
      } else {
        pinOwner.set(key, netName);
      }
    }
  }

  // 4) 孤立器件提醒（未出现在任何网络中）
  const connectedComps = new Set(Array.from(pinOwner.keys()).map((k) => k.split('.')[0]));
  const floatingComps = Array.from(compMap.keys()).filter((d) => !connectedComps.has(d));
  if (floatingComps.length) warnings.push('以下器件没有任何引脚连入网络：' + floatingComps.join(', '));

  const code = errors.length ? 'INVALID_SPEC' : (uncertain.length ? 'UNCERTAIN_ITEMS_REMAINING' : 'OK');
  const cleanSpec = {
    components: comps.map((c) => {
      const out = { designator: c.designator, library: c.library };
      if (c.value != null) out.value = c.value;
      if (c.footprint != null) out.footprint = c.footprint;
      if (c.subPartName != null) out.subPartName = c.subPartName;
      if (typeof c.x === 'number' && typeof c.y === 'number') { out.x = c.x; out.y = c.y; }
      if (typeof c.rotation === 'number') out.rotation = c.rotation;
      if (c.mirror != null) out.mirror = c.mirror;
      return out;
    }),
    nets: nets.map((n) => ({ net: n.net, pins: n.pins })),
  };
  if (spec.options && typeof spec.options === 'object') cleanSpec.options = spec.options;

  return {
    ok: errors.length === 0 && uncertain.length === 0,
    tool: 'spec_draft_validate',
    code,
    message: code === 'OK'
      ? 'spec 草稿校验通过（' + comps.length + ' 器件 / ' + nets.length + ' 网络），可直接传给 sch_from_spec'
      : (code === 'UNCERTAIN_ITEMS_REMAINING'
        ? '仍有 ' + uncertain.length + ' 处读图不确定项，请先向用户逐条确认并消除后再调用 sch_from_spec'
        : 'spec 草稿存在 ' + errors.length + ' 处结构错误，请修正后重试'),
    errors,
    warnings,
    uncertain,
    summary: {
      components: comps.length,
      nets: nets.length,
      pinsBound: pinOwner.size,
      withCoordinates: withPos,
      floatingComponents: floatingComps,
      suggestedLayout: withPos === comps.length && comps.length > 0 ? 'explicit' : 'auto',
    },
    cleanSpec: code === 'OK' ? cleanSpec : null,
  };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { validateDraft, parsePinRef };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  let inFile = null, cleanOut = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--clean-out') cleanOut = args[++i];
    else if (!inFile) inFile = args[i];
  }
  if (!inFile) {
    console.error('用法: node scripts/js/spec_draft_validate.js <draft-spec.json> [--clean-out clean.json]');
    process.exit(2);
  }
  const raw = fs.readFileSync(inFile, 'utf8');
  const spec = JSON.parse(raw);
  const res = validateDraft(spec);
  if (cleanOut && res.ok && res.cleanSpec) {
    fs.writeFileSync(cleanOut, JSON.stringify(res.cleanSpec, null, 2) + '\n', 'utf8');
  }
  process.stdout.write(JSON.stringify(res, null, 2) + '\n');
  if (!res.ok) process.exit(3);
}
