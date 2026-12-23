// lceda-pro skill / sch_multipage.js (v5.8 第10段)
// 原理图多页拆分 + A3 自适应 + 多单元器件展开 + 文字碰撞估算（离线纯函数，零依赖）。
// 证据分级：本模块全部是离线规划逻辑；真实 LCEDA 图页创建/跨页标签落盘未实机核实，
// 涉及实机处一律标 UNMEASURED，不把离线计划写成实机验证。
// 文字 bbox：Source API 是否提供文字实测 bbox 未实机核实，保留「每字符 7 单位」估算并标
// UNMEASURED，估算只作碰撞预警口径，绝不冒充实测框。
'use strict';

const PAGE_SIZES = {
  // Source 坐标单位 0.01 inch：A4 297x210mm≈1170x825，A3 420x297mm≈1654x1169。
  A4: { name: 'A4', width: 1170, height: 825 },
  A3: { name: 'A3', width: 1654, height: 1169 },
};
const TEXT_ESTIMATE_NOTE = '文字框为每字符7单位估算（字高10单位）；Source API 文字实测bbox未实机核实，标UNMEASURED';

function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
function num(v, d) { return (typeof v === 'number' && isFinite(v) ? v : d); }

// 文字碰撞估算框：明确 estimated + UNMEASURED。
function estimateTextExtent(text, opts) {
  const o = opts || {};
  const s = String(text == null ? '' : text);
  const perChar = num(o.perCharUnits, 7);
  const height = num(o.heightUnits, 14);
  return {
    text: s,
    width: Math.max(14, s.length * perChar + 4),
    height,
    estimated: true,
    evidence: 'UNMEASURED',
    basis: TEXT_ESTIMATE_NOTE,
  };
}

// ---------- 多单元器件 ----------
// 输入形态（任一）：
//  a) components[].units = [{suffix:'A', pins:['1','2'], x,y, subPartName}, {suffix:'B',...}]
//     位号 U1 展开为 U1A/U1B，单元可独立放置、共用基础位号 U1。
//  b) components 里直接写 U1A/U1B/U1C（排阻 RN1A..、分段连接器 J1A/J1B 同理），
//     groupMultiUnits 负责识别同组并校验。
function expandMultiUnitComponents(spec) {
  if (!isObj(spec) || !Array.isArray(spec.components)) {
    throw Object.assign(new Error('spec.components 必须是非空数组'), { code: 'INVALID_SPEC' });
  }
  const out = [];
  const seenUnit = new Set();
  for (const c of spec.components) {
    if (!isObj(c)) throw Object.assign(new Error('components 项不是对象'), { code: 'INVALID_SPEC' });
    const base = String(c.designator != null ? c.designator : (c.ref || '')).trim();
    if (!base) throw Object.assign(new Error('器件缺少 designator'), { code: 'INVALID_SPEC' });
    if (!Array.isArray(c.units) || !c.units.length) { out.push(Object.assign({}, c)); continue; }
    const pinSeen = new Map();
    for (const u of c.units) {
      if (!isObj(u)) throw Object.assign(new Error(base + ' 的 units 项不是对象'), { code: 'INVALID_SPEC' });
      const suffix = String(u.suffix != null ? u.suffix : (u.name != null ? u.name : '')).trim().toUpperCase();
      if (!/^[A-Z]$/.test(suffix)) {
        throw Object.assign(new Error(base + ' 单元后缀须为单个大写字母，收到 "' + suffix + '"'), { code: 'INVALID_SPEC' });
      }
      const des = base + suffix;
      if (seenUnit.has(des.toUpperCase())) {
        throw Object.assign(new Error('多单元位号重复: ' + des), { code: 'INVALID_SPEC' });
      }
      seenUnit.add(des.toUpperCase());
      const pins = Array.isArray(u.pins) ? u.pins.map(String) : [];
      for (const p of pins) {
        if (pinSeen.has(p)) {
          throw Object.assign(new Error(base + ' 引脚 ' + p + ' 同时属于单元 ' + pinSeen.get(p) + ' 与 ' + suffix + '（单元引脚集须不交叠）'), { code: 'INVALID_SPEC' });
        }
        pinSeen.set(p, suffix);
      }
      const entry = Object.assign({}, c, u, {
        designator: des,
        baseDesignator: base,
        unitSuffix: suffix,
        sharedDesignator: true,
        pins,
      });
      delete entry.units;
      out.push(entry);
    }
  }
  // 展开后全表位号唯一性（含与普通器件撞名）
  const seen = new Set();
  for (const c of out) {
    const k = String(c.designator).toUpperCase();
    if (seen.has(k)) throw Object.assign(new Error('位号重复: ' + c.designator), { code: 'INVALID_SPEC' });
    seen.add(k);
  }
  return Object.assign({}, spec, { components: out });
}

function unitBaseOf(designator) {
  const m = String(designator || '').match(/^([A-Za-z]+\d+)([A-Z])$/);
  return m ? { base: m[1], suffix: m[2] } : null;
}

// 识别已写成 U1A/U1B 形态的同组单元；同组须同 library（都给了时），单元后缀不重复。
function groupMultiUnits(components) {
  const groups = new Map();
  const singles = [];
  for (const c of components || []) {
    const des = String(c.designator || '');
    const ub = c.baseDesignator
      ? { base: String(c.baseDesignator), suffix: String(c.unitSuffix || des.slice(String(c.baseDesignator).length)) }
      : unitBaseOf(des);
    if (!ub) { singles.push(des); continue; }
    if (!groups.has(ub.base)) groups.set(ub.base, []);
    groups.get(ub.base).push({ designator: des, suffix: ub.suffix, library: c.library || c.lib || c.device || null, component: c });
  }
  const multi = [];
  for (const [base, units] of groups) {
    if (units.length < 2) { singles.push(units[0].designator); continue; }
    const suffixes = units.map((u) => u.suffix);
    if (new Set(suffixes).size !== suffixes.length) {
      throw Object.assign(new Error('多单元器件 ' + base + ' 单元后缀重复: ' + suffixes.join(',')), { code: 'INVALID_SPEC' });
    }
    const libs = Array.from(new Set(units.map((u) => u.library).filter(Boolean).map(String)));
    if (libs.length > 1) {
      throw Object.assign(new Error('多单元器件 ' + base + ' 各单元 library 不一致: ' + libs.join(' / ') + '（共用位号须同器件）'), { code: 'INVALID_SPEC' });
    }
    multi.push({ baseDesignator: base, units: units.map((u) => u.designator), suffixes, library: libs[0] || null });
  }
  return { multiUnitGroups: multi, singles };
}

// ---------- 网表规范形（等价判定用） ----------
function pinRefString(p) {
  if (typeof p === 'string') return p.trim();
  if (isObj(p)) {
    const d = p.designator != null ? p.designator : (p.ref != null ? p.ref : p.component);
    const pin = p.pin != null ? p.pin : (p.pinNumber != null ? p.pinNumber : p.number);
    return String(d) + '.' + String(pin);
  }
  return String(p);
}
// 规范形：net 名大写 -> 排序后的引脚引用集合；同名网合并（跨页标签语义即同名同网）。
function canonicalNetlist(spec) {
  const nets = new Map();
  for (const n of (spec && spec.nets) || []) {
    const name = String(n.net != null ? n.net : (n.name || '')).trim().toUpperCase();
    if (!name) continue;
    if (!nets.has(name)) nets.set(name, new Set());
    const pins = n.pins || n.connections || n.nodes || [];
    for (const p of pins) nets.get(name).add(pinRefString(p).toUpperCase());
  }
  const out = {};
  for (const name of Array.from(nets.keys()).sort()) out[name] = Array.from(nets.get(name)).sort();
  return out;
}
function netlistEquivalence(a, b) {
  const ca = isObj(a) && a.__canonical ? a.map : canonicalNetlist(a);
  const cb = isObj(b) && b.__canonical ? b.map : canonicalNetlist(b);
  const diffs = [];
  const names = new Set([].concat(Object.keys(ca), Object.keys(cb)));
  for (const name of names) {
    const pa = ca[name] || [];
    const pb = cb[name] || [];
    if (pa.join('|') !== pb.join('|')) diffs.push({ net: name, onlyInA: pa.filter((x) => !pb.includes(x)), onlyInB: pb.filter((x) => !pa.includes(x)) });
  }
  return { equivalent: diffs.length === 0, diffs };
}

// ---------- 多页规划 ----------
// 器件占位：spec 给 width/height 就用；否则按引脚数粗估；缺省 160x120（与旧占位框同口径）。
// 占位含位号/值文字估算边距（UNMEASURED 估算，见 estimateTextExtent）。
function componentFootprint(c) {
  const pinCount = Array.isArray(c.pins) ? c.pins.length : num(c.pinCount, 0);
  const w = num(c.width, pinCount > 8 ? 240 : 160);
  const h = num(c.height, pinCount > 8 ? 200 : 120);
  const textW = Math.max(estimateTextExtent(c.designator).width, c.value ? estimateTextExtent(c.value).width : 0);
  return { width: Math.max(w, textW), height: h + 32, textEstimated: true, textEvidence: 'UNMEASURED' };
}

// Bento 分区：按 block 分组（无 block 归 OTHER），组内货架排布，组间货架排布。
// 单页放不下：先试 A3（allowA3 默认开），仍放不下则拆多页（页尺寸 opts.pageSize，默认 A4），
// 超大分区按器件拆到后续页，不静默挤压、不丢器件。
function planPages(spec, opts) {
  const o = opts || {};
  const expanded = expandMultiUnitComponents(spec);
  const comps = expanded.components;
  const margin = num(o.margin, 40);
  const gapX = num(o.gapX, 80);
  const gapY = num(o.gapY, 100);
  const blockGap = num(o.blockGap, 120);
  const preferred = String(o.pageSize || 'A4').toUpperCase();
  if (!PAGE_SIZES[preferred]) throw Object.assign(new Error('pageSize 只能是 A4 / A3'), { code: 'INVALID_ARGS' });

  const byBlock = new Map();
  for (const c of comps) {
    const block = typeof c.block === 'string' && c.block.trim() ? c.block.trim()
      : (isObj(c.block) ? String(c.block.name || c.block.title || 'OTHER') : 'OTHER');
    if (!byBlock.has(block)) byBlock.set(block, []);
    byBlock.get(block).push(c);
  }
  // 分区内部排布（相对坐标），宽度上限随页宽
  function layoutBlock(members, innerW) {
    const placed = [];
    let x = 0; let yTop = 0; let rowH = 0; let maxW = 0;
    for (const c of members) {
      const fp = componentFootprint(c);
      if (x > 0 && x + fp.width > innerW) { yTop += rowH + gapY; x = 0; rowH = 0; }
      placed.push({ component: c, dx: x + fp.width / 2, dy: -(yTop + fp.height / 2), width: fp.width, height: fp.height });
      x += fp.width + gapX;
      rowH = Math.max(rowH, fp.height);
      maxW = Math.max(maxW, x - gapX);
    }
    return { placed, width: maxW, height: yTop + rowH };
  }
  // 把全部分区货架排进一页；放不下返回 null（不挤压）
  function trySinglePage(size) {
    const innerW = size.width - margin * 2;
    const innerH = size.height - margin * 2;
    let cursorX = margin; let cursorTop = size.height - margin; let rowH = 0;
    const assignments = [];
    const blocks = [];
    for (const [name, members] of byBlock) {
      const lb = layoutBlock(members, innerW);
      if (lb.width > innerW || lb.height > innerH) return null;
      if (cursorX > margin && cursorX + lb.width > size.width - margin) {
        cursorX = margin; cursorTop -= rowH + blockGap; rowH = 0;
      }
      if (cursorTop - lb.height < margin) return null;
      for (const p of lb.placed) {
        assignments.push({ designator: p.component.designator, block: name, x: Math.round(cursorX + p.dx), y: Math.round(cursorTop + p.dy) });
      }
      blocks.push({ name, members: members.map((c) => c.designator), width: lb.width, height: lb.height });
      cursorX += lb.width + blockGap;
      rowH = Math.max(rowH, lb.height);
    }
    return { assignments, blocks };
  }

  let sizeName = preferred;
  let single = trySinglePage(PAGE_SIZES[preferred]);
  let adaptedToA3 = false;
  if (!single && preferred === 'A4' && o.allowA3 !== false) {
    single = trySinglePage(PAGE_SIZES.A3);
    if (single) { sizeName = 'A3'; adaptedToA3 = true; }
  }
  const size = PAGE_SIZES[sizeName];
  let pages;
  if (single) {
    pages = [{ index: 0, name: 'PAGE1', assignments: single.assignments, blocks: single.blocks }];
  } else {
    // 拆页：分区为单位装页，超大分区逐器件续页
    pages = [];
    const innerW = size.width - margin * 2;
    const innerH = size.height - margin * 2;
    let page = null;
    const newPage = () => {
      page = { index: pages.length, name: 'PAGE' + (pages.length + 1), assignments: [], blocks: [], _x: margin, _top: size.height - margin, _rowH: 0 };
      pages.push(page);
      return page;
    };
    newPage();
    const placeBlockOnPage = (name, members) => {
      const lb = layoutBlock(members, innerW);
      if (lb.height > innerH || lb.width > innerW) {
        // 超大分区：逐器件货架，满页续页
        for (const c of members) placeBlockOnPage(name, [c]);
        return;
      }
      if (page._x > margin && page._x + lb.width > size.width - margin) {
        page._x = margin; page._top -= page._rowH + blockGap; page._rowH = 0;
      }
      if (page._top - lb.height < margin) { newPage(); }
      for (const p of lb.placed) {
        page.assignments.push({ designator: p.component.designator, block: name, x: Math.round(page._x + p.dx), y: Math.round(page._top + p.dy) });
      }
      page.blocks.push({ name, members: members.map((c) => c.designator), width: lb.width, height: lb.height });
      page._x += lb.width + blockGap;
      page._rowH = Math.max(page._rowH, lb.height);
    };
    for (const [name, members] of byBlock) placeBlockOnPage(name, members);
    for (const p of pages) { delete p._x; delete p._top; delete p._rowH; }
  }

  const pageOf = {};
  for (const p of pages) for (const a of p.assignments) pageOf[a.designator.toUpperCase()] = p.index;
  // 跨页网络：引脚落在 ≥2 页 => 每页打同名跨页标签（同名同网语义）
  const crossPageNets = [];
  for (const n of expanded.nets || []) {
    const name = String(n.net != null ? n.net : (n.name || '')).trim().toUpperCase();
    const pins = (n.pins || n.connections || n.nodes || []).map(pinRefString);
    const touched = Array.from(new Set(pins.map((pr) => {
      const des = pr.split(/[.:]/)[0].toUpperCase();
      return pageOf[des];
    }).filter((v) => v != null))).sort((a, b) => a - b);
    if (touched.length > 1) {
      crossPageNets.push({
        net: name,
        pages: touched,
        labelRequired: true,
        labels: touched.map((idx) => ({ page: idx, net: name, kind: 'cross-page-label' })),
      });
    }
  }
  return {
    pageSize: sizeName,
    pageWidth: size.width,
    pageHeight: size.height,
    adaptedToA3,
    pageCount: pages.length,
    pages,
    pageOf,
    crossPageNets,
    multiUnit: groupMultiUnits(comps),
    textEstimate: { estimated: true, evidence: 'UNMEASURED', basis: TEXT_ESTIMATE_NOTE },
    evidence: 'UNMEASURED',
    evidenceNote: '多页规划为离线计算；真实图页创建与跨页标签落盘未实机核实（UNMEASURED）',
  };
}

// 拆成逐页 spec：每页只含本页器件与本页引脚；跨页网在本页保留本地引脚 + 跨页标签记录。
// 全部页 spec 的网表并集须与单页 spec 等价（netlistEquivalence 证明）。
function splitSpecIntoPages(spec, opts) {
  const plan = planPages(spec, opts);
  const expanded = expandMultiUnitComponents(spec);
  const byDes = new Map(expanded.components.map((c) => [String(c.designator).toUpperCase(), c]));
  const pageSpecs = plan.pages.map((p) => {
    const localDes = new Set(p.assignments.map((a) => a.designator.toUpperCase()));
    const components = p.assignments.map((a) => Object.assign({}, byDes.get(a.designator.toUpperCase()), {
      x: a.x, y: a.y, page: p.index, pageName: p.name, block: a.block,
    }));
    const nets = [];
    const crossPageLabels = [];
    for (const n of expanded.nets || []) {
      const name = String(n.net != null ? n.net : (n.name || '')).trim().toUpperCase();
      const pins = (n.pins || n.connections || n.nodes || []).map(pinRefString);
      const local = pins.filter((pr) => localDes.has(pr.split(/[.:]/)[0].toUpperCase()));
      if (!local.length) continue;
      nets.push({ net: name, pins: local });
      if (local.length < pins.length) crossPageLabels.push({ net: name, page: p.index, kind: 'cross-page-label' });
    }
    return { page: p.index, pageName: p.name, pageSize: plan.pageSize, components, nets, crossPageLabels };
  });
  // 并集规范形
  const union = { nets: [] };
  for (const ps of pageSpecs) for (const n of ps.nets) union.nets.push(n);
  const equivalence = netlistEquivalence(expanded, union);
  return { plan, pageSpecs, equivalence };
}

module.exports = {
  PAGE_SIZES,
  TEXT_ESTIMATE_NOTE,
  estimateTextExtent,
  expandMultiUnitComponents,
  groupMultiUnits,
  unitBaseOf,
  canonicalNetlist,
  netlistEquivalence,
  componentFootprint,
  planPages,
  splitSpecIntoPages,
};
