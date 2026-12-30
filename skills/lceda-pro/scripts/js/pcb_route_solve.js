// lceda-pro skill / pcb_route_solve.js (v5.7) — 本 skill 自研的确定性布线求解器（离线纯函数）
//
// 重要边界（用户硬规则）：
// - 这不是嘉立创官方自动布线。绝不调用 autoLayout / autoRouting / startAutoRouting /
//   ULTRA_FAST，也不依赖 eda.* 画布 API；本文件是纯几何计算，node 即可运行。
// - 它只生成「候选」显式 routes/vias JSON。落线仍必须走 pcb_route：
//   先 pcb_route dryRun:true 校验 -> 人工确认 -> confirmed:true 落线 -> pcb_review + run_drc。
// - 只布普通信号网。电源/地/大电流/开关/模拟敏感/高速/差分/晶振网默认拒绝求解，
//   标记 manualRequired，继续由 AI/人工按原手工流程画（保质量下限）。
// - 布不通就返回失败原因，不硬挤、不放宽 clearance、不偷偷改线宽。
//
// v3.5 相对 v3.4 的算法改动（输出语义/入参保持兼容）：
// 1) A* 状态全改用定长 TypedArray + 手写二叉堆：去掉每个节点一个对象的 Map 开销
//    （v3.4 在真实板上 3.3e7ms 的绝大部分耗在 heap pop / A* 的对象与 Map 上）。
// 2) 方向约束不再只是罚分：下一步只允许 直行 或 ±45°（本 skill 与 pcb_route 默认
//    都禁止 90° 转角）。v3.4 只罚分不禁止，会输出 90°/135°/180° 转角，pcb_route
//    会以 INVALID_ROUTE 拒绝。现在输出保证全部是水平/垂直/45° 段且转角 ≤45°。
// 3) 端点不再用「最近格点」硬凑：每次搜索把网格原点平移锚定在起点（起点严丝合缝
//    落在格点上，padExit 的正交出线方向作为初始方向）；终点用 ≤2 段的 45° 小连接
//    （并在 3×3 邻域里选最优/可行节点）接回真实焊盘/exit，并校验连接段不碰障碍。
//    修掉 v3.4 在非 0 起点坐标的板上产出 1°~88° 斜段 / 0 长度段的问题。
// 4) 搜索按边只建一次障碍格（网格平移后按新原点重建），near 罚分直接预存成数组；
//    起点按 padExit 锚定 + 目标端连接器搜索，避免重复造格与重复 near 扫描。
// 5) 新增 heuristicWeight（默认 1.05；=1.0 为精确最优的 A*，>1 为加权 A*，更快但
//    可能稍绕）、viaClearanceStrict（默认 false，沿用 v3.4 口径；true 时过孔按盘径
//    膨胀并全层检查 clearance）与 stats 统计（expansions / astarCalls / 耗时）。
//    默认 maxExpansions 250000 -> 500000（单次扩展 ~13x 快，墙钟仍比 v3.4 少）。
//    代价模型仍为：长度 + 拐弯罚分 + 过孔罚分 + 底层长跳线罚分 + 贴障罚分。
// 6) 端点只解封端点所在格（v3.4 连 4 邻格一起解封，会在 0.5mm 间距 MCU 排针里
//    造出 0 clearance 的非法通道）。
//
// v3.6 新增：rip-up & reroute（只动普通信号网，关键网不参与、不会被拆）
// 7) 触发：网布不通（failed）或 绕行比 lengthMil / 曼哈顿参考长 > ripUpDetourRatio
//    （默认 1.8；曼哈顿参考长 = MST 各边 |dx|+|dy| 之和）。
// 8) 找挡路网：先把已布信号铜临时清空，取该网的「幽灵路线」（只避开 fixed 障碍），
//    再按 clearance 冲突采样找出挡路的已布普通信号网（最多 ripUpMaxBlockers 个，默认 3）。
// 9) 拆掉 trigger + blockers → 先布 trigger，再按原相对顺序重布 blockers → 代价变优才接受；
//    代价 = 1e9*失败网数 + 总走线长 + viaPenalty*过孔数 + turnPenalty*弯折数。
//    不更优（含相等）就回滚到重布前（order / records / exist 铜一起恢复）。
//    最多 ripUpRounds 轮（默认 3）；没找到可拆挡路网时不算一轮。
// 10) options: ripUp(true) / ripUpDetourRatio(1.8) / ripUpRounds(3) / ripUpMaxBlockers(3)；
//     返回新增 stats.ripUp{enabled,detourRatioLimit,maxRounds,maxBlockers,attempts,accepted,
//     rolledBack,history[]}。routes/vias/solved/manualRequired/failed/warnings 形状不变。
// 11) 堆的比较改为单 key（f - g*1e-9；f 小优先，f 同则 g 大优先），同结果下再省一点时间。
'use strict';

const RP = require('../lib/route_postprocess.js');
const routeDrc = require('../lib/route_drc.js');
const routeGeom = require('../lib/route_geom.js');
const routeArc = require('../lib/route_arc.js');

const CRITICAL_PATTERNS = [
  ['ground', [/^GND/i, /^AGND$/i, /^DGND$/i, /^PGND$/i, /^GNDA$/i, /^GNDD$/i, /^SGND$/i, /^CGND$/i, /^FGND$/i, /^VSS/i, /^0V$/i]],
  ['switching', [/^SW\d*$/i, /^LX\d*$/i, /^PH\d*$/i, /^PHASE/i, /^BUCK_?SW/i, /^BOOST_?SW/i, /^DCDC_?SW/i, /^BOOT_?CAP/i, /^BST\d*$/i]],
  ['highCurrent', [/^MOTOR/i, /^VCHG/i, /^BAT_?P/i, /^VDRV/i, /^COIL/i, /^HEATER/i]],
  ['power', [/^VCC/i, /^VDD/i, /^VBAT/i, /^VIN/i, /^VBUS/i, /^VSYS/i, /^VOUT/i, /^VCORE/i, /^\+?3V3/i, /^\+?5V/i, /^\+?12V/i, /^\+?24V/i, /^\+?1V8/i, /^PWR(?!(?:_|-)?(?:HOLD|KEY|BTN|BUTTON|EN|ENABLE|PG|GOOD|OK|DET|DETECT|STAT|STATUS|FAULT|INT|IRQ|RST|RESET|CTL|CTRL|LED|FLAG)(?:$|[_-]))/i, /^AVDD/i, /^DVDD/i, /^VREF/i]],
  ['analogSensitive', [/^FB\d*$/i, /^VFB/i, /^VSENSE/i, /^COMP\d*$/i, /^ADC/i, /^AIN/i, /^MIC/i, /^AUDIO/i, /^NTC/i, /^IREF/i]],
  ['crystal', [/^XTAL/i, /^OSC/i, /^HSE/i, /^LSE/i, /^XIN$/i, /^XOUT$/i]],
  ['diffPair', [/^(USB_?D[PN]|D[+-]|HDMI.*[PN]|ETH.*[PN]|CAN_?[HL]|RS485_?[AB])$/i, /(_DP|_DM|_P|_N)$/i]],
  ['lowSpeed', [/^SWD/i, /SWDIO$/i, /SWCLK$/i, /^JTAG/i, /^(JTAG_?|J)?(TCK|TMS|TDI|TDO|N?TRST)$/i]],
  ['highSpeed', [/^CLK/i, /CLK$/i, /^USB/i, /^MISO/i, /MISO$/i, /^MOSI/i, /MOSI$/i, /^SCK/i, /SCK$/i, /^SCLK/i, /SCLK$/i, /^QSPI/i, /^SDIO/i, /^ETH_/i, /^MIPI/i, /^HDMI/i, /^DDR/i, /^CAN/i, /^RS485/i]],
];

function classifyNetDetailed(net, argsNetClass, profileNetClass) {
  const n = String(net || '');
  // 两种零依赖映射均可用：{NET:'class', '^PREFIX':'class'} 或 {class:['NET','^PREFIX']}。
  // args 整体优先于 profile；同一来源内精确网名优先于正则。
  for (const [source, map] of [['args.netClass', argsNetClass], ['profile.netClass', profileNetClass]]) {
    if (!map || typeof map !== 'object' || Array.isArray(map)) continue;
    const entries = [];
    for (const [key, value] of Object.entries(map)) {
      if (Array.isArray(value)) for (const token of value) entries.push({ token: String(token), cls: key });
      else if (typeof value === 'string' && value) entries.push({ token: key, cls: value });
    }
    const exact = entries.find((e) => e.token === n);
    if (exact) return { class: exact.cls, classSource: source, classOverride: { source, match: exact.token, matchType: 'exact' } };
    for (const e of entries) {
      try { if (new RegExp(e.token).test(n)) return { class: e.cls, classSource: source, classOverride: { source, match: e.token, matchType: 'regex' } }; } catch (err) { /* 无效覆盖正则忽略，沿用内置分类 */ }
    }
  }
  for (const [cls, pats] of CRITICAL_PATTERNS) {
    if (pats.some((p) => p.test(n))) return { class: cls, classSource: 'netPatterns' };
  }
  return { class: 'signal', classSource: 'default' };
}
function classifyNet(net, argsNetClass, profileNetClass) { return classifyNetDetailed(net, argsNetClass, profileNetClass).class; }
const isOrdinaryClass = (cls) => cls === 'signal' || cls === 'lowSpeed';
function addClassOverrideEvidence(item, info) {
  if (info && info.classOverride) { item.classSource = info.classSource; item.classOverride = info.classOverride; }
  return item;
}

const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
const round2 = (v) => Math.round(v * 100) / 100;
const round3 = (v) => Math.round(v * 1000) / 1000;
const nowMs = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());

// ---------- 几何小工具 ----------
function distToSegmentSq(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  let t = len2 ? ((px - x1) * dx + (py - y1) * dy) / len2 : 0;
  if (t < 0) t = 0; else if (t > 1) t = 1;
  const cx = px - (x1 + t * dx), cy = py - (y1 + t * dy);
  return cx * cx + cy * cy;
}
function distToSegment(px, py, x1, y1, x2, y2) {
  return Math.sqrt(distToSegmentSq(px, py, x1, y1, x2, y2));
}

// 方向序号：0=E,1=NE,2=N,3=NW,4=W,5=SW,6=S,7=SE（与 DIRS 表一致）
function dirIndex(dx, dy) {
  if (Math.abs(dx) < 1e-9 && Math.abs(dy) < 1e-9) return -1;
  const a = Math.atan2(dy, dx) * 180 / Math.PI;
  let k = Math.round(a / 45);
  k = ((k % 8) + 8) % 8;
  return k;
}
// 两个方向序号之间的最小转角（以 45° 为步长，0..4）
function turnSteps(a, b) {
  const d = Math.abs(a - b) % 8;
  return d > 4 ? 8 - d : d;
}

// 去掉相邻重复点，再合并同向共线的中间点（保留拐点）
function simplifyCollinear(points) {
  const dedup = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i], q = dedup[dedup.length - 1];
    if (!q || Math.abs(p[0] - q[0]) > 1e-6 || Math.abs(p[1] - q[1]) > 1e-6) dedup.push([p[0], p[1]]);
  }
  if (dedup.length <= 2) return dedup;
  const out = [dedup[0]];
  for (let i = 1; i < dedup.length - 1; i++) {
    const a = out[out.length - 1], b = dedup[i], c = dedup[i + 1];
    const ux = b[0] - a[0], uy = b[1] - a[1], vx = c[0] - b[0], vy = c[1] - b[1];
    const cross = ux * vy - uy * vx;
    const scale = Math.max(1, Math.hypot(ux, uy) * Math.hypot(vx, vy));
    const dot = ux * vx + uy * vy;
    if (Math.abs(cross) <= 1e-6 * scale && dot > 0) continue; // 同向共线
    out.push(b);
  }
  out.push(dedup[dedup.length - 1]);
  return out;
}

function polylineLength(pts) {
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return s;
}

function routeEndpoint(p, fallbackLayer) {
  if (!p || typeof p.x !== 'number' || typeof p.y !== 'number') return null;
  const out = { x: p.x, y: p.y, layer: p.layer != null ? Number(p.layer) : fallbackLayer };
  if (p.designator != null) out.designator = p.designator;
  if (p.padNumber != null) out.padNumber = p.padNumber;
  return out;
}

function whereBetween(a, b, fallbackLayer) {
  const from = routeEndpoint(a, fallbackLayer), to = routeEndpoint(b, fallbackLayer);
  return { from, to, layer: from && from.layer != null ? from.layer : (to && to.layer != null ? to.layer : fallbackLayer) };
}

// 给定格点 node 与实际终点 goal，生成候选的 45° 小连接（≤2 段，自带 45° 转弯）
// 返回「不含 node」的点数组列表。所有候选仅由水平/垂直/45° 方向组成（精确对齐，防舍入偏角）。
function connectorShapes(nx0, ny0, gx, gy) {
  const ax = round3(nx0), ay = round3(ny0), bx = round3(gx), by = round3(gy);
  const dx = round3(bx - ax), dy = round3(by - ay);
  const absX = Math.abs(dx), absY = Math.abs(dy);
  const EPS = 1e-7;
  if (absX < EPS && absY < EPS) return [[]];
  const sx = dx >= 0 ? 1 : -1, sy = dy >= 0 ? 1 : -1;
  const out = [];
  if (absX >= absY) {
    if (absY < EPS) out.push([[bx, by]]); // 纯水平
    else {
      // 斜->水平（精确 |dx|===|dy|）
      out.push([[round3(ax + sx * absY), by], [bx, by]]);
      // 水平->斜（精确 |dx|===|dy|）
      out.push([[round3(bx - sx * absY), ay], [bx, by]]);
    }
  } else {
    if (absX < EPS) out.push([[bx, by]]); // 纯垂直
    else {
      // 斜->垂直
      out.push([[bx, round3(ay + sy * absX)], [bx, by]]);
      // 垂直->斜
      out.push([[ax, round3(by - sy * absX)], [bx, by]]);
    }
  }
  return out;
}

// ---------- v5.8：上下文门禁、多策略外层 ----------
function copperDeclaration(ctx) {
  const raw = ctx.expectedCopperNets !== undefined ? ctx.expectedCopperNets : ctx.existingCopperNets;
  if (!Array.isArray(raw)) return null;
  const out = [], seen = new Set();
  for (const item of raw) {
    const net = String(item && typeof item === 'object' ? (item.net || item.netName || '') : (item || ''));
    if (net && !seen.has(net)) { seen.add(net); out.push(net); }
  }
  return out;
}

function contextIncompleteError(input) {
  const inp = input || {};
  const ctx = inp.routeContext || inp.context || inp || {};
  const opts = inp.options || {};
  const declared = copperDeclaration(ctx);
  const required = opts.requireContextComplete === true;
  const explicitlyIncomplete = ctx.contextComplete === false;
  if (!required && !explicitlyIncomplete && !declared) return null;
  if (!declared) {
    return {
      ok: false, tool: 'pcb_route_solve', code: 'CONTEXT_INCOMPLETE',
      message: 'routeContext 标记不完整或 requireContextComplete=true，但缺少 expectedCopperNets/existingCopperNets 声明；不得把未知铜上下文当作空上下文。',
      missingNets: [], routes: [], vias: [], solved: [], manualRequired: [], failed: [], warnings: [],
    };
  }
  // v6.0：局部簇裁剪模式（cropBox / croppedToBox:true）自动只校验裁剪框内涉及焊盘/网络，不再因远端平面铜误报 CONTEXT_INCOMPLETE
  const cropBox = opts.cropBox || ctx.cropBox || null;
  let cropNetFilter = null;
  if (cropBox && typeof cropBox.minX === 'number' && typeof cropBox.maxX === 'number' && typeof cropBox.minY === 'number' && typeof cropBox.maxY === 'number') {
    cropNetFilter = new Set();
    for (const p of (Array.isArray(ctx.pads) ? ctx.pads : [])) {
      if (p && p.net && p.x >= cropBox.minX && p.x <= cropBox.maxX && p.y >= cropBox.minY && p.y <= cropBox.maxY) {
        cropNetFilter.add(String(p.net));
      }
    }
  }
  const present = new Set();
  for (const list of [ctx.lines, ctx.vias, ctx.arcs]) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      const net = String(item && (item.net || item.netName) || '');
      if (net) present.add(net);
    }
  }
  const isPowerOrClock = (net) => {
    const cls = classifyNet(net, input.netClass, input.profile && input.profile.netClass);
    return cls === 'power' || cls === 'ground' || cls === 'crystal' || /CLK/i.test(net);
  };
  const missingNets = declared.filter((net) => isPowerOrClock(net) && (!cropNetFilter || cropNetFilter.has(net)) && !present.has(net));
  if (!missingNets.length) return null;
  return {
    ok: false, tool: 'pcb_route_solve', code: 'CONTEXT_INCOMPLETE',
    message: 'routeContext 声明不完整：电源/时钟铜未出现在 lines/vias 中；已拒绝在未知障碍上生成候选。',
    missingNets, routes: [], vias: [], solved: [], manualRequired: [], failed: [], warnings: [],
  };
}

function strategyDifficulty(input) {
  const inp = input || {};
  const ctx = inp.routeContext || inp.context || inp || {};
  const pads = Array.isArray(ctx.pads) ? ctx.pads : [];
  let reqs = [];
  if (Array.isArray(inp.nets) && inp.nets.length) reqs = inp.nets.map((n) => (typeof n === 'string' ? { net: n } : n));
  else if (Array.isArray(inp.netNames)) reqs = inp.netNames.map((net) => ({ net }));
  else if (Array.isArray(inp.routingNets)) reqs = inp.routingNets.map((net) => ({ net }));
  if (Array.isArray(inp.guidedRoutes)) reqs = reqs.concat(inp.guidedRoutes);
  const busNets = new Set();
  const groups = Array.isArray(inp.busGroups) ? inp.busGroups : (inp.options && Array.isArray(inp.options.busGroups) ? inp.options.busGroups : []);
  for (const g of groups) for (const n of (g.nets || g.netNames || [])) busNets.add(String(n));
  const rows = [];
  for (let originalIndex = 0; originalIndex < reqs.length; originalIndex++) {
    const req = reqs[originalIndex] || {}, net = String(req.net || '');
    if (!net || !isOrdinaryClass(classifyNet(net, inp.netClass, inp.profile && inp.profile.netClass)) || busNets.has(net)) continue;
    if ((Array.isArray(req.waypoints) && req.waypoints.length) || req._guided) continue;
    const terminals = [];
    if (req.from && req.to) terminals.push(req.from, req.to);
    else for (const p of pads) if (p && p.net === net) terminals.push(p);
    let pinCrowding = 0, escapeDifficulty = 0, nearestPadMil = Infinity;
    for (const t of terminals) {
      let nearest = Infinity;
      for (const p of pads) {
        if (!p || p === t || p.net === net || typeof p.x !== 'number' || typeof p.y !== 'number') continue;
        const d = Math.hypot(num(t.x, 0) - p.x, num(t.y, 0) - p.y);
        if (d > 1e-6 && d < nearest) nearest = d;
      }
      if (nearest === Infinity) nearest = 1000;
      nearestPadMil = Math.min(nearestPadMil, nearest);
      pinCrowding += 100 / Math.max(10, nearest);
      escapeDifficulty += Math.max(0, 160 - nearest) / 40;
    }
    const failedEscape = Array.isArray(ctx.escapeFailed) && ctx.escapeFailed.some((f) => f && (String(f.net || '') === net || (Array.isArray(f.nets) && f.nets.map(String).includes(net))));
    if (failedEscape) escapeDifficulty += 100;
    const score = round3(pinCrowding + escapeDifficulty + Math.max(0, terminals.length - 2) * 0.25);
    rows.push({
      net, originalIndex, pinCount: terminals.length,
      nearestPadMil: nearestPadMil === Infinity ? null : round3(nearestPadMil),
      pinCrowding: round3(pinCrowding), escapeDifficulty: round3(escapeDifficulty), score,
    });
  }
  const difficultyOrder = rows.slice().sort((a, b) => (b.score - a.score) || (a.originalIndex - b.originalIndex) || a.net.localeCompare(b.net)).map((r) => r.net);
  return { difficulty: rows, difficultyOrder };
}

// v5.9 阶段 4：自动 multiStrategy 触发阈值判定（仅在 options.multiStrategy 未显式指定时生效）
// 阈值：普通待布网数 >= 20 且（全板焊盘数 >= 60 或 普通网最小焊盘中心距 <= 25mil）
function shouldAutoMultiStrategy(input) {
  const inp = input || {};
  const ctx = inp.routeContext || inp.context || inp || {};
  const pads = Array.isArray(ctx.pads) ? ctx.pads : [];
  const diff = strategyDifficulty(inp);
  const ordinaryCount = diff.difficulty.length;
  let minNearestPadMil = Infinity;
  for (const r of diff.difficulty) {
    if (typeof r.nearestPadMil === 'number' && r.nearestPadMil < minNearestPadMil) minNearestPadMil = r.nearestPadMil;
  }
  const denseByPads = pads.length >= 60;
  const denseByPitch = minNearestPadMil <= 25;
  const triggered = ordinaryCount >= 20 && (denseByPads || denseByPitch);
  return {
    triggered,
    ordinaryCount,
    padCount: pads.length,
    minNearestPadMil: isFinite(minNearestPadMil) ? round2(minNearestPadMil) : null,
    reason: triggered
      ? ('ordinaryNets=' + ordinaryCount + '>=20 且 ' + (denseByPads ? 'pads=' + pads.length + '>=60' : 'minPitch=' + round2(minNearestPadMil) + 'mil<=25mil'))
      : '未达密集板自动触发阈值（ordinaryNets>=20 且 pads>=60 或 minPitch<=25mil）',
  };
}

function solveMultiStrategy(input, autoMeta) {
  const inp = input || {};
  const originalOpts = inp.options || {};
  const strategyRetries = Math.max(2, Math.floor(num(originalOpts.strategyRetries, 3)));
  const difficultyInfo = strategyDifficulty(inp);
  const originalOrder = difficultyInfo.difficulty.slice().sort((a, b) => a.originalIndex - b.originalIndex).map((r) => r.net);
  const variants = [
    { name: 'original-priority', order: originalOrder },
    { name: 'difficulty-first', order: difficultyInfo.difficultyOrder },
    { name: 'reverse-layer-heuristic', order: difficultyInfo.difficultyOrder.slice().reverse(), reverseLayers: true, heuristicWeight: 1.1 },
  ];
  while (variants.length < strategyRetries) {
    const n = variants.length - 2;
    variants.push({ name: 'heuristic-variant-' + n, order: n % 2 ? originalOrder : difficultyInfo.difficultyOrder, heuristicWeight: round2(1.05 + n * 0.1) });
  }
  const attempts = [];
  let best = null, bestCost = Infinity;
  for (let i = 0; i < strategyRetries; i++) {
    const variant = variants[i];
    const options = Object.assign({}, originalOpts, {
      multiStrategy: false, autoBatch: false, _strategyOrder: variant.order,
    });
    if (variant.reverseLayers && Array.isArray(options.layers)) options.layers = options.layers.slice().reverse();
    if (variant.heuristicWeight != null) options.heuristicWeight = variant.heuristicWeight;
    const candidate = solveCore(Object.assign({}, inp, {
      _multiStrategyAttempt: true, _contextValidated: true, options,
    }));
    const order = candidate.stats && candidate.stats.routeOrder ? candidate.stats.routeOrder.slice() : [];
    if (candidate.stats) delete candidate.stats.routeOrder;
    const viaPenalty = num(options.viaPenaltyMil, 180), turnPenalty = num(options.turnPenaltyMil, 25);
    const origLayers = Array.isArray(originalOpts.layers) && originalOpts.layers.length ? originalOpts.layers.map(Number) : [1, 2];
    const primaryLayerId = originalOpts.primaryLayer != null ? Number(originalOpts.primaryLayer) : (origLayers.includes(1) ? 1 : origLayers[0]);
    const bottomFactor = num(originalOpts.bottomCostFactor, 1.6);
    let cost = 0;
    for (const s of candidate.solved || []) cost += num(s.lengthMil, 0) + num(s.viaCount, 0) * viaPenalty + num(s.turns, 0) * turnPenalty;
    // v5.9.1：2 层板策略选优纳入底层护地惩罚，防止用高过孔/大面积底层割地方案压过顶层整齐河道方案
    if (origLayers.length === 2 && bottomFactor > 1) {
      let botLen = 0;
      for (const rt of candidate.routes || []) {
        if (Number(rt.layer) !== primaryLayerId) botLen += polylineLength(rt.points);
      }
      cost += botLen * (bottomFactor - 1);
    }
    cost = round3(cost);
    const failedCount = (candidate.failed || []).length;
    attempts.push({
      strategy: variant.name, failed: failedCount, cost, order,
      heuristicWeight: num(options.heuristicWeight, 1.05),
      layers: Array.isArray(options.layers) ? options.layers.slice() : [1, 2],
    });
    if (!best || failedCount < best.failed.length || (failedCount === best.failed.length && cost < bestCost - 1e-6)) {
      best = candidate; bestCost = cost;
    }
  }
  const selected = attempts.filter((a) => a.failed === best.failed.length && a.cost === bestCost)[0];
  if (inp.options && inp.options.autoBatch === true) best.warnings.push('multiStrategy 需要全局难度顺序，本次各策略使用未分批全局求解。');
  best.stats.elapsedMs = 0; // 多策略结果严格可重放；不将墙钟噪声带入确定性输出。
  best.stats.multiStrategy = {
    enabled: true, strategyRetries, selectedStrategy: selected.strategy,
    selectedFailed: selected.failed, selectedCost: selected.cost,
    difficulty: difficultyInfo.difficulty, difficultyOrder: difficultyInfo.difficultyOrder,
    order: selected.order, attempts,
  };
  if (autoMeta && autoMeta.triggered) {
    best.stats.multiStrategy.autoTriggered = true;
    best.stats.multiStrategy.triggerReason = autoMeta.reason;
  }
  return best;
}


// ---------- v5.8 第 9 段（上/下）钩子：差分耦合 / BGA 逃逸 / river / gloss ----------
// 实现在 scripts/lib/route_coupled_escape.js 与 route_river_gloss.js（离线纯函数）；
// 本钩子只做门禁、网消费与结果合并，不改既有求解路径：无第 9 段字段时 solve()
// 行为与基线逐字一致。门禁：allowCoupledDiff / allowRiverRouting 默认关（关键网
// 默认手工），盘中孔默认关；候选仍须 pcb_route dryRun:true + 人工确认才落线。
function stage9Request(inp) {
  const opts = inp.options || {};
  const diffPairs = Array.isArray(inp.diffPairs) ? inp.diffPairs
    : (Array.isArray(opts.diffPairs) ? opts.diffPairs : []);
  const bgaEscapes = Array.isArray(inp.bgaEscapes) ? inp.bgaEscapes
    : (inp.bgaEscape ? [inp.bgaEscape]
      : (Array.isArray(opts.bgaEscapes) ? opts.bgaEscapes : (opts.bgaEscape ? [opts.bgaEscape] : [])));
  const riverGroups = Array.isArray(inp.riverGroups) ? inp.riverGroups
    : (Array.isArray(opts.riverGroups) ? opts.riverGroups : []);
  const gloss = opts.gloss === true || opts.pushAndShove === true;
  if (!diffPairs.length && !bgaEscapes.length && !riverGroups.length && !gloss) return null;
  return { diffPairs, bgaEscapes, riverGroups, gloss };
}

function solveStage9(inp, req) {
  const opts = inp.options || {};
  const ctx = inp.routeContext || inp.context || inp || {};
  const clearanceMil = num(opts.clearanceMil, 6);
  const CE = require('../lib/route_coupled_escape.js');
  const RG = require('../lib/route_river_gloss.js');
  const warnings = [], manualRequired = [], failed = [];
  const stageRoutes = [], stageVias = [], stageSolved = [];
  const reports = {};
  const consumed = new Set();
  const solvedEntry = (net, routes, vias, extra) => {
    let length = 0, turns = 0;
    for (const r of routes) { length += polylineLength(r.points); turns += Math.max(0, r.points.length - 2); }
    return Object.assign({
      net, class: classifyNet(net, inp.netClass, inp.profile && inp.profile.netClass),
      lengthMil: round2(length), viaCount: vias.length, turns, segments: routes.length, expansions: 0,
    }, extra || {});
  };

  // 差分耦合：allowCoupledDiff 默认关，关时整对进 manualRequired，不出候选
  if (req.diffPairs.length) {
    reports.coupledDiff = { allowCoupledDiff: opts.allowCoupledDiff === true, pairs: [] };
    for (const pair of req.diffPairs) {
      const pNet = String(pair.pNet || (pair.nets && pair.nets[0]) || '');
      const nNet = String(pair.nNet || (pair.nets && pair.nets[1]) || '');
      consumed.add(pNet); consumed.add(nNet);
      if (opts.allowCoupledDiff !== true) {
        for (const net of [pNet, nNet]) {
          manualRequired.push({ net, class: 'diffPair',
            reason: '差分对是关键网，默认手工；显式 options.allowCoupledDiff:true 后才由自研耦合求解器出候选（仍须 dryRun+人工确认）' });
        }
        reports.coupledDiff.pairs.push({ id: pair.id || (pNet + '/' + nNet), pNet, nNet, status: 'manualRequired', evidence: 'UNMEASURED' });
        continue;
      }
      const res = CE.coupledDiffPair(pair, ctx, {
        clearanceMil, boardMarginMil: num(opts.boardMarginMil, 0),
        defaultWidthMil: num(opts.defaultWidthMil, 6), routes: stageRoutes,
      });
      if (res.ok) {
        stageRoutes.push(...res.routes);
        stageSolved.push(solvedEntry(pNet, [res.routes[0]], [], { coupledDiff: res.id }));
        stageSolved.push(solvedEntry(nNet, [res.routes[1]], [], { coupledDiff: res.id }));
        reports.coupledDiff.pairs.push(Object.assign({ status: 'candidate' }, res.report));
      } else {
        failed.push({ net: pNet, code: res.code, reason: res.reason, coupledDiff: res.id, pairNet: nNet });
        failed.push({ net: nNet, code: res.code, reason: res.reason, coupledDiff: res.id, pairNet: pNet });
        reports.coupledDiff.pairs.push({ id: res.id, pNet, nNet, status: 'failed', code: res.code, evidence: 'UNMEASURED' });
      }
    }
  }

  // BGA 逃逸：显式给 bgaEscapes 即 opt-in 出逃逸候选；盘中孔默认关（模块内门禁+警告）
  if (req.bgaEscapes.length) {
    reports.bgaEscape = [];
    for (const spec of req.bgaEscapes) {
      for (const pad of spec.pads || []) if (pad && pad.net) consumed.add(String(pad.net));
      const res = CE.bgaEscape(spec, ctx, {
        clearanceMil: num(spec.clearanceMil, Math.min(clearanceMil, 4)),
        defaultWidthMil: num(opts.defaultWidthMil, 5),
        viaHoleMil: num(opts.viaHoleMil, 8), viaDiameterMil: num(opts.viaDiameterMil, 18),
      });
      warnings.push(...res.warnings);
      stageRoutes.push(...res.routes);
      stageVias.push(...res.vias);
      for (const item of res.report.perPad || []) {
        if (!item.ok) continue;
        const ownRoutes = res.routes.filter((r) => r.net === item.net);
        const ownVias = res.vias.filter((v) => v.net === item.net);
        stageSolved.push(solvedEntry(item.net, ownRoutes, ownVias,
          { bgaEscape: res.id, escapeOnly: true, ring: item.ring, strategy: item.strategy }));
      }
      for (const f of res.failed) failed.push({ net: f.net || '', code: f.code, reason: f.reason, bgaEscape: res.id });
      reports.bgaEscape.push(res.report);
    }
    if (reports.bgaEscape.length) {
      warnings.push('BGA 逃逸候选只到阵列外逃逸点（escapeOnly），不是整网布通；逃逸点之后的走线仍须另行布线并经 pcb_route dryRun + 人工确认。');
    }
  }

  // River：allowRiverRouting 默认关（高速总线是关键网），关时整组 manualRequired
  if (req.riverGroups.length) {
    reports.river = { allowRiverRouting: opts.allowRiverRouting === true, groups: [] };
    for (const group of req.riverGroups) {
      const names = (group.nets || group.netNames || []).map((n) => String(typeof n === 'object' ? n.net : n));
      for (const net of names) consumed.add(net);
      if (opts.allowRiverRouting !== true) {
        for (const net of names) {
          manualRequired.push({ net, class: classifyNet(net, inp.netClass, inp.profile && inp.profile.netClass),
            reason: 'river 河道组默认手工；显式 options.allowRiverRouting:true 后才由自研河道求解器出候选（仍须 dryRun+人工确认）' });
        }
        reports.river.groups.push({ id: group.id || 'river', status: 'manualRequired', nets: names, evidence: 'UNMEASURED' });
        continue;
      }
      const res = RG.riverRoute(group, ctx, {
        clearanceMil, boardMarginMil: num(opts.boardMarginMil, 0),
        defaultWidthMil: num(opts.defaultWidthMil, 6), routes: stageRoutes,
      });
      if (res.ok) {
        stageRoutes.push(...res.routes);
        for (const route of res.routes) stageSolved.push(solvedEntry(route.net, [route], [], { riverGroup: res.id }));
        reports.river.groups.push(Object.assign({ status: 'candidate' }, res.report));
      } else {
        for (const net of names) failed.push({ net, code: res.code, reason: res.reason, riverGroup: res.id });
        reports.river.groups.push({ id: res.id, status: 'failed', code: res.code, nets: names, evidence: 'UNMEASURED' });
      }
    }
  }

  // 其余网走既有求解器（剥掉第 9 段字段与 gloss 开关，避免分批/多策略重复处理）
  const coreOpts = Object.assign({}, opts);
  delete coreOpts.diffPairs; delete coreOpts.bgaEscapes; delete coreOpts.bgaEscape;
  delete coreOpts.riverGroups; delete coreOpts.gloss; delete coreOpts.pushAndShove;
  const remainingNets = (Array.isArray(inp.nets) ? inp.nets : [])
    .filter((n) => !consumed.has(String(typeof n === 'string' ? n : (n && n.net) || '')));
  const remainingNames = (Array.isArray(inp.netNames) ? inp.netNames : [])
    .filter((n) => !consumed.has(String(n)));
  // v6.0 修复：开启 gloss:true 等第 9 段开关时，若调用方只传了 netPlan（未复制进 nets），不再静默丢网返回空！
  const remainingPlan = (!remainingNets.length && !remainingNames.length && Array.isArray(inp.netPlan))
    ? inp.netPlan.filter((n) => n && n.net && n.willRoute !== false && !consumed.has(String(n.net)))
    : [];
  const hasCoreWork = remainingNets.length || remainingNames.length || remainingPlan.length ||
    (Array.isArray(inp.guidedRoutes) && inp.guidedRoutes.length);
  let base;
  if (hasCoreWork) {
    base = solve(Object.assign({}, inp, {
      _stage9Handled: true, _contextValidated: true,
      nets: remainingNets.length ? remainingNets : (remainingPlan.length ? remainingPlan : remainingNets),
      netNames: remainingNames, options: coreOpts,
    }));
  } else {
    base = {
      ok: true, tool: 'pcb_route_solve', routes: [], vias: [], solved: [],
      manualRequired: [], failed: [], warnings: [], stats: { elapsedMs: 0 }, busReport: null,
    };
  }

  let routes = (base.routes || []).concat(stageRoutes);
  const vias = (base.vias || []).concat(stageVias);
  if (req.gloss) {
    const glossed = RG.glossRoutes(routes, ctx, {
      clearanceMil, pushAndShove: opts.pushAndShove === true,
      maxShoveMil: num(opts.maxShoveMil, 25),
    });
    routes = glossed.routes;
    reports.gloss = glossed.report;
    // 收光改了候选长度：同步 solved 长度口径（端点/连通性不变，见 gloss 报告）
    const byNet = new Map();
    for (const r of routes) {
      if (!byNet.has(r.net)) byNet.set(r.net, []);
      byNet.get(r.net).push(r);
    }
    for (const item of (base.solved || []).concat(stageSolved)) {
      const own = byNet.get(item.net);
      if (own) item.lengthMil = round2(own.reduce((s, r) => s + polylineLength(r.points), 0));
    }
  }

  const out = Object.assign({}, base, {
    routes, vias,
    solved: (base.solved || []).concat(stageSolved),
    manualRequired: (base.manualRequired || []).concat(manualRequired),
    failed: (base.failed || []).concat(failed),
    warnings: (base.warnings || []).concat(warnings),
  });
  out.ok = out.failed.length === 0 && out.manualRequired.length === 0;
  out.message = '候选 routes/vias 已生成（含第 9 段耦合/BGA/river/gloss 候选，见对应报告）；落线前必须 pcb_route dryRun:true 校验并人工确认，禁止直接 confirmed 落线。';
  out.stats = Object.assign({}, base.stats || {}, {
    stage9: {
      coupledPairs: reports.coupledDiff ? reports.coupledDiff.pairs.length : 0,
      bgaEscapes: reports.bgaEscape ? reports.bgaEscape.length : 0,
      riverGroups: reports.river ? reports.river.groups.length : 0,
      gloss: !!reports.gloss,
    },
  });
  if (reports.coupledDiff) out.coupledDiffReport = reports.coupledDiff;
  if (reports.bgaEscape) out.bgaEscapeReport = reports.bgaEscape;
  if (reports.river) out.riverReport = reports.river;
  if (reports.gloss) out.glossReport = reports.gloss;
  return out;
}

function solve(input) {
  const inp = input || {};
  if (!inp._inBatch && !inp._contextValidated) {
    const contextError = contextIncompleteError(inp);
    if (contextError) return contextError;
  }
  const opts = inp.options || {};
  if (!inp._stage9Handled && !inp._inBatch && !inp._multiStrategyAttempt) {
    const stage9 = stage9Request(inp);
    if (stage9) return solveStage9(inp, stage9);
  }
  const profileNegotiation = inp.profile && inp.profile.routing ? inp.profile.routing.negotiation : undefined;
  const negotiation = opts.negotiation !== undefined ? opts.negotiation : profileNegotiation;
  if (negotiation !== false && !inp._multiStrategyAttempt && !inp._inBatch) {
    if (opts.multiStrategy === true) return solveMultiStrategy(inp, null);
    if (opts.multiStrategy === undefined) {
      const autoMs = shouldAutoMultiStrategy(inp);
      if (autoMs.triggered) return solveMultiStrategy(inp, autoMs);
    }
  }
  return solveCore(inp);
}

// ---------- 主求解 ----------
function solveCore(input) {
  const inp0 = input || {};
  if (inp0.options && inp0.options.autoBatch === true && !inp0._inBatch) {
    return solveBatched(inp0);
  }
  const tStart = nowMs();
  const warnings = [];
  const routes = [], vias = [], solved = [], manualRequired = [], failed = [];
  const inp = input || {};
  const classInfoOf = (net) => classifyNetDetailed(net, inp.netClass, inp.profile && inp.profile.netClass);
  const classOf = (net) => classInfoOf(net).class;
  const netClassOverrides = [];
  const rememberClassOverride = (net, info) => {
    if (info && info.classOverride && !netClassOverrides.some((x) => x.net === net)) {
      netClassOverrides.push({ net, class: info.class, classSource: info.classSource, classOverride: info.classOverride });
    }
  };
  const ctx = inp.routeContext || inp.context || inp || {};
  // v5.7：可选 input.profile.routing 作为布线默认值来源（profile 先给默认，显式 options 覆盖）。
  // 只取 v5.7 新增的协商/回流孔/蛇形字段；旧字段仍走内置默认，不改变 legacy 语义。
  const profileRoutingRaw = inp.profile && inp.profile.routing && typeof inp.profile.routing === 'object' ? inp.profile.routing : null;
  const profileRouting = {};
  if (profileRoutingRaw) {
    const profileKeys = ['negotiation', 'negotiationHistoryIncrement', 'historyWeight', 'presentPenaltyMil',
      'returnViaSuggestions', 'returnViaMaxDistMil', 'returnViaMinSignalVias', 'serpentineStyle'];
    for (const k of profileKeys) if (profileRoutingRaw[k] !== undefined) profileRouting[k] = profileRoutingRaw[k];
    // profile 中 padEscape* 仅由 pcb_route_plan 消费；solve 只消费已经展开的 ctx.padExits/ctx.escapeFailed。
  }
  const opts = Object.assign({
    gridMil: 5, clearanceMil: 6, layers: [1, 2],
    viaPenaltyMil: 180, turnPenaltyMil: 25,
    bottomCostFactor: 1.6, nearObstaclePenaltyMil: 3,
    maxExpansions: 500000, allowCritical: false,
    viaHoleMil: 12, viaDiameterMil: 20, defaultWidthMil: 6,
    boardMarginMil: 20,
    viaClearanceStrict: true,
    heuristicWeight: 1.05,
    corridorFirst: true,
    corridorMarginMil: 240,
    ripUp: true, ripUpDetourRatio: 1.8, ripUpRounds: 8, ripUpMaxBlockers: 4,
    allowBusGroup: false, busViaLengthMil: 20, busMaxDeltaMil: 200, diffPairMaxSkewMil: 20, busPitchMil: 30, busSerpentine: true,
    negotiation: true, negotiationHistoryIncrement: 1, historyWeight: 0.35, presentPenaltyMil: 40,
    multiStrategy: false, strategyRetries: 3, holeToHoleMil: 10,
    returnViaMaxDistMil: 80, returnViaMinSignalVias: 2, returnViaSuggestions: true,
    serpentineStyle: 'trapezoid135',
  }, profileRouting, inp.options || {});
  // negotiation:false 是完整 v5.6 兼容开关：不增加返回字段、不启用 v5.7 默认后处理。
  // 这样旧调用方可逐字段复现，而不必逐个关闭本版新增能力。
  const legacyV56 = opts.negotiation === false;
  if (legacyV56 && !(inp.options && inp.options.ripUpRounds !== undefined)) opts.ripUpRounds = 6;
  const negotiationOn = !legacyV56;
  const historyIncrement = Math.max(0, num(opts.negotiationHistoryIncrement, num(opts.historyIncrement, 1)));
  const historyWeight = Math.max(0, num(opts.historyWeight, 0.35));
  const presentPenalty = Math.max(0, num(opts.presentPenaltyMil, num(opts.presentPenalty, 40)));

  const pads = Array.isArray(ctx.pads) ? ctx.pads : [];
  const existLines = (Array.isArray(ctx.lines) ? ctx.lines : []).slice();
  const existVias = (Array.isArray(ctx.vias) ? ctx.vias : []).slice();
  const keepouts = Array.isArray(ctx.keepouts) ? ctx.keepouts : [];
  const padExits = Array.isArray(ctx.padExits) ? ctx.padExits : [];
  const escapeFailures = Array.isArray(ctx.escapeFailed) ? ctx.escapeFailed : [];

  // v3.7：busGroups 通过 input.busGroups 或 options.busGroups 传入；不传 = 旧调用行为不变。
  const busGroupDefs = (Array.isArray(inp.busGroups) ? inp.busGroups : (Array.isArray(opts.busGroups) ? opts.busGroups : []))
    .filter((g) => g && (Array.isArray(g.nets) || Array.isArray(g.netNames)));
  const busGroupOf = new Map();
  for (const g of busGroupDefs) for (const n of (g.nets || g.netNames)) { const k = String(n); if (!busGroupOf.has(k)) busGroupOf.set(k, g); }
  const allowBusGroup = !!opts.allowBusGroup;

  // 待布网络清单（含 v5.5 关键网骨架引导 guidedRoutes）
  const guidedReqs = Array.isArray(inp.guidedRoutes) ? inp.guidedRoutes.filter((g) => g && g.net && Array.isArray(g.waypoints) && g.waypoints.length) : [];
  let netReqs = [];
  if (Array.isArray(inp.nets) && inp.nets.length) {
    netReqs = inp.nets.map((n) => (typeof n === 'string' ? { net: n } : n));
  } else if (Array.isArray(inp.netNames) && inp.netNames.length) {
    netReqs = inp.netNames.map((n) => ({ net: n }));
  } else if (Array.isArray(inp.routingNets) && inp.routingNets.length) {
    netReqs = inp.routingNets.map((n) => ({ net: n }));
  }
  for (const g of guidedReqs) {
    netReqs.push(Object.assign({}, g, { _guided: true }));
  }
  if (!netReqs.length) {
    return { ok: false, tool: 'pcb_route_solve', code: 'NO_NETS', message: '未给出待布网络 nets/netNames/guidedRoutes', routes, vias, solved, manualRequired, failed, warnings };
  }

  // 板框：优先 boardBox/outline，否则用焊盘包围盒外扩
  let box = ctx.boardBox || ctx.outline || (ctx.board && ctx.board.boardBox) || null;
  if (!box || typeof box.minX !== 'number') {
    if (!pads.length) {
      return { ok: false, tool: 'pcb_route_solve', code: 'NO_BOARD', message: '缺少板框 boardBox 且无焊盘可推导范围', routes, vias, solved, manualRequired, failed, warnings };
    }
    const xs = pads.map((p) => p.x), ys = pads.map((p) => p.y);
    const m = 200;
    box = { minX: Math.min(...xs) - m, minY: Math.min(...ys) - m, maxX: Math.max(...xs) + m, maxY: Math.max(...ys) + m };
    warnings.push('未提供板框，已用焊盘包围盒外扩 200mil 推导求解范围；落线前必须核对真实板框。');
  }

  // v5.9 阶段 4：网格策略——不默认放粗到 10mil；板面超过 360000 格时优先自动裁剪活动包围盒保 5mil 网格，
  // 活动包围盒仍超限且非单批时自动分批分区裁剪保 5mil；仅在显式 allowGridCoarsen:true 或单批仍超限时才放粗。
  let grid = Math.max(1, num(opts.gridMil, 5));
  const origBoardBox = { minX: box.minX, minY: box.minY, maxX: box.maxX, maxY: box.maxY };
  let gridCropInfo = null;
  let W0 = box.maxX - box.minX, H0 = box.maxY - box.minY;
  if (!legacyV56 && (W0 / grid) * (H0 / grid) > 360000 && opts.allowGridCoarsen !== true) {
    const reqNetSet = new Set(netReqs.map((r) => String(r.net || '')));
    let aMinX = Infinity, aMaxX = -Infinity, aMinY = Infinity, aMaxY = -Infinity;
    const accPt = (x, y) => {
      if (typeof x === 'number' && isFinite(x) && typeof y === 'number' && isFinite(y)) {
        if (x < aMinX) aMinX = x; if (x > aMaxX) aMaxX = x;
        if (y < aMinY) aMinY = y; if (y > aMaxY) aMaxY = y;
      }
    };
    for (const r of netReqs) {
      if (r.from) accPt(r.from.x, r.from.y);
      if (r.to) accPt(r.to.x, r.to.y);
      if (Array.isArray(r.waypoints)) for (const wp of r.waypoints) accPt(Array.isArray(wp) ? wp[0] : wp.x, Array.isArray(wp) ? wp[1] : wp.y);
    }
    for (const p of pads) if (p && reqNetSet.has(String(p.net || ''))) accPt(p.x, p.y);
    const cropPad = Math.max(120, num(opts.gridCropMarginMil, 240));
    if (isFinite(aMinX)) {
      const cBox = {
        minX: Math.max(box.minX, aMinX - cropPad),
        minY: Math.max(box.minY, aMinY - cropPad),
        maxX: Math.min(box.maxX, aMaxX + cropPad),
        maxY: Math.min(box.maxY, aMaxY + cropPad),
      };
      const cW = cBox.maxX - cBox.minX, cH = cBox.maxY - cBox.minY;
      if (cW > 0 && cH > 0 && (cW / grid) * (cH / grid) <= 360000) {
        box = cBox;
        W0 = cW; H0 = cH;
        gridCropInfo = { cropped: true, mode: 'active-bbox', gridMil: grid, originalBoardBox: origBoardBox, workingBox: cBox };
      } else if (!inp._inBatch && opts.autoBatch !== false && netReqs.length > 2) {
        return solveBatched(Object.assign({}, inp, {
          options: Object.assign({}, opts, { autoBatch: true, _autoBatchForGrid: true }),
        }));
      }
    }
  }
  while ((W0 / grid) * (H0 / grid) > 360000 && grid < 50) grid *= 2;
  if (grid !== num(opts.gridMil, 5)) warnings.push('单批活动区域仍超过 360000 格，网格已放粗到 ' + grid + 'mil；请缩小批次范围或显式分批以保持 5mil 网格。');
  const nx = Math.max(2, Math.floor(W0 / grid) + 1);
  const ny = Math.max(2, Math.floor(H0 / grid) + 1);
  const layers = (Array.isArray(opts.layers) && opts.layers.length ? opts.layers : [1, 2]).map(Number);
  const L = layers.length;
  const layerIdx = new Map(layers.map((l, i) => [l, i]));
  // v5.9 阶段 5：内层默认平面策略——4+ 层板中间层（非 1/2 外层）默认作电源/地平面、不布普通信号线；
  // 确需内层布信号时必须显式传 options.allowInnerSignalRouting:true 并在报告中声明（网本身端点/busGroup 在内层者不受限）。
  const outerLayerIndices = [];
  const innerPlaneLayerIds = [];
  for (let li = 0; li < L; li++) {
    if (layers[li] === 1 || layers[li] === 2) outerLayerIndices.push(li);
    else innerPlaneLayerIds.push(layers[li]);
  }
  const hasInnerPlanes = L >= 4 && outerLayerIndices.length >= 2 && innerPlaneLayerIds.length >= 2;
  const allowInnerSignalRouting = opts.allowInnerSignalRouting === true;
  const outerOnlyMask = hasInnerPlanes ? outerLayerIndices.reduce((m, li) => (m | (1 << li)), 0) : 0;
  if (hasInnerPlanes && allowInnerSignalRouting && !legacyV56) {
    warnings.push('已显式开启 allowInnerSignalRouting=true：允许普通信号线使用 4+ 层板内层 [' + innerPlaneLayerIds.join(',') + ']（默认策略为内层保留电源/地平面），请审板复核参考面完整性。');
  }
  const N = nx * ny;
  const SZ = N * L * 9;

  const clearance = num(opts.clearanceMil, 6);
  const turnPenalty = num(opts.turnPenaltyMil, 25);
  const nearPenalty = num(opts.nearObstaclePenaltyMil, 3);
  const viaPenalty = num(opts.viaPenaltyMil, 180);
  const bottomFactor = num(opts.bottomCostFactor, 1.6);
  const w = Math.max(1, num(opts.heuristicWeight, 1.05));
  const maxExpansions = num(opts.maxExpansions, 500000);
  const boardMargin = num(opts.boardMarginMil, 20);
  const viaClearanceStrict = opts.viaClearanceStrict !== false;
  const corridorFirst = opts.corridorFirst !== false;
  const corridorMarginMil = Math.max(80, num(opts.corridorMarginMil, 240));
  const viaHoleMil = num(opts.viaHoleMil, 12);
  const viaDiameterMil = num(opts.viaDiameterMil, 20);
  const defaultWidthMil = num(opts.defaultWidthMil, 6);

  // 预计算每个 cell 的 (ix, iy)，避免 A* 内层重复做 % nx 和 / nx 除法
  const cellX = new Uint16Array(N);
  const cellY = new Uint16Array(N);
  for (let iy = 0, c = 0; iy < ny; iy++) {
    for (let ix = 0; ix < nx; ix++, c++) { cellX[c] = ix; cellY[c] = iy; }
  }
  const allLayerIndices = layers.map((_, i) => i);
  // v5.9.2：规范化焊盘所属铜层 —— 嘉立创 EDA 中 layer=12 代表 Multi-Layer（THT 贯通全层），
  // 不可直接把 12 当单铜层落线，也不能把 [12] 过滤成空数组漏掉 THT 焊盘避障。
  const padCopperLayerIndices = (p) => {
    if (!p) return allLayerIndices;
    if (Array.isArray(p.layerIds) && p.layerIds.length) {
      if (p.layerIds.some((id) => Number(id) === 12)) return allLayerIndices;
      const mapped = p.layerIds.map((id) => layerIdx.get(Number(id))).filter((v) => v != null);
      if (mapped.length) return mapped;
    }
    if (p.layer != null) {
      if (Number(p.layer) === 12) return allLayerIndices;
      if (layerIdx.has(Number(p.layer))) return [layerIdx.get(Number(p.layer))];
    }
    return allLayerIndices;
  };
  const padTerminalCopperLayer = (p, fallbackLyr) => {
    const fb = layers.includes(Number(fallbackLyr)) ? Number(fallbackLyr) : layers[0];
    if (!p) return fb;
    if (Array.isArray(p.layerIds) && p.layerIds.length) {
      if (p.layerIds.some((id) => Number(id) === 12)) return fb;
      const valid = p.layerIds.map(Number).filter((id) => layers.includes(id));
      if (valid.length === 1) return valid[0];
      if (valid.length > 1) return valid.includes(fb) ? fb : valid[0];
    }
    if (p.layer != null && Number(p.layer) !== 12 && layers.includes(Number(p.layer))) return Number(p.layer);
    return fb;
  };
  // 预解析每个焊盘和禁布区的层索引与半宽，避免每次 buildBlocked 重复分配数组
  const padMeta = pads.map((p) => {
    const lis = padCopperLayerIndices(p);
    return { net: p.net || '', x: p.x, y: p.y, hw: num(p.width, 20) / 2, hh: num(p.height, 20) / 2, lis };
  });
  const keepoutMeta = routeDrc.normalizeKeepouts(keepouts, layers).map((nk) => {
    const kLayers = Array.isArray(nk.layers) && nk.layers.length ? nk.layers : layers;
    const lis = kLayers.map((Lr) => layerIdx.get(Number(Lr))).filter((v) => v != null);
    return Object.assign({}, nk, { lis });
  });
  // v5.9.1 / v5.9.2：预解析全板 pad->padExit 扇出走廊（同时兼容 designator/padNumber 与 comp/pad 字段，
  // 跨批次保护尚未连出铜线的全部异网未布密脚逃逸通道，避免先布批次拦腰切断后布引脚）
  const padExitStubs = [];
  if (!legacyV56 && padExits.length && opts.reserveEscapeCorridors !== false) {
    const padByKey = new Map();
    for (const p of pads) {
      const des = p && (p.designator != null ? p.designator : p.comp);
      const pn = p && (p.padNumber != null ? p.padNumber : p.pad);
      if (des != null && pn != null) padByKey.set(String(des) + '#' + String(pn), p);
    }
    for (const e of padExits) {
      const des = e && (e.designator != null ? e.designator : e.comp);
      const pn = e && (e.padNumber != null ? e.padNumber : e.pad);
      if (des == null || pn == null || !isFinite(e.exitX) || !isFinite(e.exitY)) continue;
      const p = padByKey.get(String(des) + '#' + String(pn));
      if (!p || !p.net || typeof p.x !== 'number' || typeof p.y !== 'number') continue;
      const lyrId = padTerminalCopperLayer({ layer: e.layer != null ? e.layer : p.layer, layerIds: p.layerIds }, layers[0]);
      const li = layerIdx.get(lyrId);
      if (li == null) continue;
      if (Math.hypot(e.exitX - p.x, e.exitY - p.y) < 1) continue;
      padExitStubs.push({ net: String(p.net), li, x1: p.x, y1: p.y, x2: Number(e.exitX), y2: Number(e.exitY) });
    }
  }
  const escapeCorridorPenalty = Math.max(0, num(opts.escapeCorridorPenaltyMil, 500));
  const routedNetsSet = new Set();

  // 每个方向的前进步长（按层乘底层系数）；方向表必须与 dirIndex 的顺序一致
  // v5.9.1：2 层板主层固定为 Layer 1（或显式 primaryLayer），不再随 multiStrategy 反转 layers 导致顶/底层惩罚倒置；
  // 4+ 层板专用信号内层不按 2 层底面割地罚分（仅 L===2 时对非主层生效）。
  const primaryLayerId = (!legacyV56 && opts.primaryLayer != null)
    ? Number(opts.primaryLayer)
    : (!legacyV56 && layers.includes(1) ? 1 : layers[0]);
  const DIRS = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
  const DX = [1, 1, 0, -1, -1, -1, 0, 1];
  const DY = [0, 1, 1, 1, 0, -1, -1, -1];
  const layerFactor = new Float32Array(L);
  const stepByLayer = new Float32Array(L * 8);
  for (let li = 0; li < L; li++) {
    const fac = (L === 2 && layers[li] !== primaryLayerId) ? bottomFactor : 1;
    layerFactor[li] = fac;
    for (let d = 0; d < 8; d++) stepByLayer[li * 8 + d] = grid * (d & 1 ? Math.SQRT2 : 1) * fac;
  }

  // 定长状态：state = ((li*N + cell) * 9 + dir)
  // gen 戳避免每次搜索都清空整张表
  const gScore = new Float32Array(SZ);
  const seen = new Uint16Array(SZ);
  const parent = new Int32Array(SZ);
  const bestCell = new Float32Array(N * L);
  const bestSeen = new Uint16Array(N * L);
  let gen = 0;

  // 手写二叉堆：key = f - g*1e-9（f 小优先；f 相同则 g 大优先）——单次浮点比较
  let heapState = new Int32Array(Math.min(1 << 22, Math.max(1 << 16, N * L)));
  let heapK = new Float64Array(heapState.length);
  let heapG = new Float32Array(heapState.length);
  let heapLen = 0;
  let poppedG = 0;

  function heapPush(s, f, g) {
    if (heapLen >= heapK.length) {
      const cap = heapK.length * 2;
      const ns = new Int32Array(cap); ns.set(heapState);
      const nk = new Float64Array(cap); nk.set(heapK);
      const ng = new Float32Array(cap); ng.set(heapG);
      heapState = ns; heapK = nk; heapG = ng;
    }
    const key = f - g * 1e-9;
    let i = heapLen++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heapK[p] <= key) break;
      heapState[i] = heapState[p]; heapK[i] = heapK[p]; heapG[i] = heapG[p];
      i = p;
    }
    heapState[i] = s; heapK[i] = key; heapG[i] = g;
  }
  function heapPop() {
    const top = heapState[0];
    poppedG = heapG[0];
    const last = heapLen - 1;
    heapLen = last;
    if (last > 0) {
      const ls = heapState[last], lk = heapK[last], lg = heapG[last];
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= last) break;
        const r = c + 1;
        if (r < last && heapK[r] < heapK[c]) c = r;
        if (lk <= heapK[c]) break;
        heapState[i] = heapState[c]; heapK[i] = heapK[c]; heapG[i] = heapG[c];
        i = c;
      }
      heapState[i] = ls; heapK[i] = lk; heapG[i] = lg;
    }
    return top;
  }

  // 当前搜索的平移网格原点（每边重置）
  let ox = box.minX, oy = box.minY;
  const blocked = new Uint8Array(L * N);
  const nearPen = new Float32Array(L * N);
  // v5.7 negotiated-congestion history 使用固定板框原点，避免每条边的平移网格改变索引。
  // history 跨 rip-up 轮次只增不减；presentConflict 是当前占用冲突计数（硬障碍仍不可穿越）。
  const congestionHistory = negotiationOn ? new Float32Array(L * N) : null;
  const presentConflict = negotiationOn ? new Uint16Array(L * N) : null;
  const negotiationRoundStats = [];

  function globalCellAt(li, x, y) {
    const gx = Math.round((x - box.minX) / grid), gy = Math.round((y - box.minY) / grid);
    if (gx < 0 || gy < 0 || gx >= nx || gy >= ny) return -1;
    return li * N + gy * nx + gx;
  }

  function historyAtLocal(li, cell) {
    if (!negotiationOn) return 0;
    const ix = cellX[cell], iy = cellY[cell];
    const gi = globalCellAt(li, ox + ix * grid, oy + iy * grid);
    return gi >= 0 ? congestionHistory[gi] : 0;
  }

  function markCell(li, ix, iy) { blocked[li * N + iy * nx + ix] = 1; }

  // 按给定膨胀量把障碍画进 bk（bk 长度 L*N）。不处理端点豁免/贴障罚分。
  // useDualMatrix=true 时（仅走线障碍），若启用了 dualClr 则按线-盘/线-线/线-孔分项膨胀；过孔避障传入 false 保持 viaDiameterMil/2。
  function paintObstacles(net, widthMil, inflate, bk, useDualMatrix) {
    const invGrid = 1 / grid;
    // 板边内缩：只涂 4 条边带（O(border) 替代全板扫描）
    const leftEnd = Math.min(nx, Math.max(0, Math.ceil((box.minX + boardMargin - ox) * invGrid)));
    const rightStart = Math.max(0, Math.min(nx, Math.floor((box.maxX - boardMargin - ox) * invGrid) + 1));
    const botEnd = Math.min(ny, Math.max(0, Math.ceil((box.minY + boardMargin - oy) * invGrid)));
    const topStart = Math.max(0, Math.min(ny, Math.floor((box.maxY - boardMargin - oy) * invGrid) + 1));
    for (let li = 0; li < L; li++) {
      const base = li * N;
      if (botEnd > 0) bk.fill(1, base, base + botEnd * nx);
      if (topStart < ny) bk.fill(1, base + topStart * nx, base + N);
      for (let iy = botEnd; iy < topStart; iy++) {
        const row = base + iy * nx;
        for (let ix = 0; ix < leftEnd; ix++) bk[row + ix] = 1;
        for (let ix = rightStart; ix < nx; ix++) bk[row + ix] = 1;
      }
    }

    // 焊盘（矩形膨胀）；ownNet 的焊盘不算障碍
    // v6.0 双间距矩阵支持：开启 useSafeSpacingMatrix 或显式给 trackToTrackMil/trackToPadMil 时，
    // 分别按线-线、线-盘、线-孔膨胀，根治 0.4/0.5mm 密脚被单一 clearanceMil+traceSafety 封死问题。
    const padInflate = (useDualMatrix && dualClr && dualClr.trackToPad != null) ? (dualClr.trackToPad + widthMil / 2) : inflate;
    const trackInflate = (useDualMatrix && dualClr && dualClr.trackToTrack != null) ? (dualClr.trackToTrack + widthMil / 2) : inflate;
    const viaInflate = (useDualMatrix && dualClr && dualClr.trackToVia != null) ? (dualClr.trackToVia + widthMil / 2) : inflate;

    for (let pi = 0; pi < padMeta.length; pi++) {
      const p = padMeta[pi];
      if (p.net && p.net === net) continue;
      let ix1 = Math.ceil((p.x - p.hw - padInflate - ox) * invGrid);
      let ix2 = Math.floor((p.x + p.hw + padInflate - ox) * invGrid);
      let iy1 = Math.ceil((p.y - p.hh - padInflate - oy) * invGrid);
      let iy2 = Math.floor((p.y + p.hh + padInflate - oy) * invGrid);
      if (ix1 < 0) ix1 = 0; if (iy1 < 0) iy1 = 0;
      if (ix2 > nx - 1) ix2 = nx - 1; if (iy2 > ny - 1) iy2 = ny - 1;
      if (ix1 > ix2 || iy1 > iy2) continue;
      const lis = p.lis;
      for (let liIdx = 0; liIdx < lis.length; liIdx++) {
        const base = lis[liIdx] * N;
        for (let iy = iy1; iy <= iy2; iy++) {
          const row = base + iy * nx;
          for (let ix = ix1; ix <= ix2; ix++) bk[row + ix] = 1;
        }
      }
    }

    // 已有走线（线段膨胀，只扫包围盒，使用平方距离消除 Math.hypot）
    for (let ei = 0; ei < existLines.length; ei++) {
      const ln = existLines[ei];
      if (ln.net && ln.net === net) continue;
      const li = layerIdx.get(Number(ln.layer));
      if (li == null) continue;
      const r = trackInflate + num(ln.width, 6) * 0.5;
      const r2 = r * r;
      const x1 = ln.x1, y1 = ln.y1, x2 = ln.x2, y2 = ln.y2;
      const bx1 = (x1 < x2 ? x1 : x2) - r, bx2 = (x1 > x2 ? x1 : x2) + r;
      const by1 = (y1 < y2 ? y1 : y2) - r, by2 = (y1 > y2 ? y1 : y2) + r;
      let ix1 = Math.ceil((bx1 - ox) * invGrid), ix2 = Math.floor((bx2 - ox) * invGrid);
      let iy1 = Math.ceil((by1 - oy) * invGrid), iy2 = Math.floor((by2 - oy) * invGrid);
      if (ix1 < 0) ix1 = 0; if (iy1 < 0) iy1 = 0;
      if (ix2 > nx - 1) ix2 = nx - 1; if (iy2 > ny - 1) iy2 = ny - 1;
      if (ix1 > ix2 || iy1 > iy2) continue;
      const base = li * N;
      const sdx = x2 - x1, sdy = y2 - y1, len2 = sdx * sdx + sdy * sdy;
      for (let iy = iy1; iy <= iy2; iy++) {
        const wy = oy + iy * grid;
        const row = base + iy * nx;
        const py = wy - y1;
        for (let ix = ix1; ix <= ix2; ix++) {
          const wx = ox + ix * grid;
          const px = wx - x1;
          let t = len2 ? (px * sdx + py * sdy) / len2 : 0;
          if (t < 0) t = 0; else if (t > 1) t = 1;
          const cx = px - t * sdx, cy = py - t * sdy;
          if (cx * cx + cy * cy < r2) bk[row + ix] = 1;
        }
      }
    }

    // 已有过孔（全层，平方距离）
    for (let vi = 0; vi < existVias.length; vi++) {
      const v = existVias[vi];
      if (v.net && v.net === net) continue;
      const r = viaInflate + num(v.diameter, 20) * 0.5;
      const r2 = r * r;
      let ix1 = Math.ceil((v.x - r - ox) * invGrid), ix2 = Math.floor((v.x + r - ox) * invGrid);
      let iy1 = Math.ceil((v.y - r - oy) * invGrid), iy2 = Math.floor((v.y + r - oy) * invGrid);
      if (ix1 < 0) ix1 = 0; if (iy1 < 0) iy1 = 0;
      if (ix2 > nx - 1) ix2 = nx - 1; if (iy2 > ny - 1) iy2 = ny - 1;
      if (ix1 > ix2 || iy1 > iy2) continue;
      for (let iy = iy1; iy <= iy2; iy++) {
        const dy = oy + iy * grid - v.y, dy2 = dy * dy;
        for (let ix = ix1; ix <= ix2; ix++) {
          const dx = ox + ix * grid - v.x;
          if (dx * dx + dy2 < r2) {
            const c = iy * nx + ix;
            for (let li = 0; li < L; li++) bk[li * N + c] = 1;
          }
        }
      }
    }

    // 禁布区（统一支持矩形与任意多边形，按 ruleTypes 过滤走线/过孔）
    for (let ki = 0; ki < keepoutMeta.length; ki++) {
      const k = keepoutMeta[ki];
      if (!routeDrc.keepoutAppliesTo(k, 'track', null) && !routeDrc.keepoutAppliesTo(k, 'via', null)) continue;
      const effInflate = k.clearanceMil !== null ? Math.max(0, k.clearanceMil + widthMil / 2) : inflate;
      let ix1 = Math.round((k.minX - effInflate - ox) * invGrid), ix2 = Math.round((k.maxX + effInflate - ox) * invGrid);
      let iy1 = Math.round((k.minY - effInflate - oy) * invGrid), iy2 = Math.round((k.maxY + effInflate - oy) * invGrid);
      if (ix1 < 0) ix1 = 0; if (iy1 < 0) iy1 = 0;
      if (ix2 > nx - 1) ix2 = nx - 1; if (iy2 > ny - 1) iy2 = ny - 1;
      if (ix1 > ix2 || iy1 > iy2) continue;
      const lis = k.lis;
      if (k.isRect) {
        for (let liIdx = 0; liIdx < lis.length; liIdx++) {
          const base = lis[liIdx] * N;
          for (let iy = iy1; iy <= iy2; iy++) {
            const row = base + iy * nx;
            for (let ix = ix1; ix <= ix2; ix++) bk[row + ix] = 1;
          }
        }
      } else {
        for (let iy = iy1; iy <= iy2; iy++) {
          const wy = oy + iy * grid;
          for (let ix = ix1; ix <= ix2; ix++) {
            const wx = ox + ix * grid;
            if (routeDrc.pointToPolygonDist(wx, wy, k.points) <= effInflate + 1e-6) {
              const c = iy * nx + ix;
              for (let liIdx = 0; liIdx < lis.length; liIdx++) bk[lis[liIdx] * N + c] = 1;
            }
          }
        }
      }
    }
  }

  const viaBlocked = new Uint8Array(L * N);
  const viaUnsafe = new Uint8Array(N);

  function paintPresentConflict(net, widthMil) {
    if (!negotiationOn) return;
    presentConflict.fill(0);
    const invGrid = 1 / grid;
    const inflate = clearance + widthMil / 2;
    // 与硬障碍使用相同覆盖口径：existLines/existVias 同时含初始铜和本轮已生成异网铜；
    // 过孔占全部铜层，同层线段只罚对应层，保留“当前占用冲突数量”供协商边代价使用。
    for (const ln of existLines) {
      if (!ln || (ln.net && ln.net === net)) continue;
      const li = layerIdx.get(Number(ln.layer));
      if (li == null) continue;
      const r = inflate + num(ln.width, 6) * 0.5, r2 = r * r;
      let ix1 = Math.ceil((Math.min(ln.x1, ln.x2) - r - ox) * invGrid), ix2 = Math.floor((Math.max(ln.x1, ln.x2) + r - ox) * invGrid);
      let iy1 = Math.ceil((Math.min(ln.y1, ln.y2) - r - oy) * invGrid), iy2 = Math.floor((Math.max(ln.y1, ln.y2) + r - oy) * invGrid);
      ix1 = Math.max(0, ix1); iy1 = Math.max(0, iy1); ix2 = Math.min(nx - 1, ix2); iy2 = Math.min(ny - 1, iy2);
      const base = li * N;
      for (let iy = iy1; iy <= iy2; iy++) for (let ix = ix1; ix <= ix2; ix++) {
        if (distToSegmentSq(ox + ix * grid, oy + iy * grid, ln.x1, ln.y1, ln.x2, ln.y2) < r2) {
          const at = base + iy * nx + ix;
          if (presentConflict[at] < 65535) presentConflict[at]++;
        }
      }
    }
    for (const v of existVias) {
      if (!v || (v.net && v.net === net)) continue;
      const r = inflate + num(v.diameter, 20) * 0.5, r2 = r * r;
      let ix1 = Math.ceil((v.x - r - ox) * invGrid), ix2 = Math.floor((v.x + r - ox) * invGrid);
      let iy1 = Math.ceil((v.y - r - oy) * invGrid), iy2 = Math.floor((v.y + r - oy) * invGrid);
      ix1 = Math.max(0, ix1); iy1 = Math.max(0, iy1); ix2 = Math.min(nx - 1, ix2); iy2 = Math.min(ny - 1, iy2);
      for (let iy = iy1; iy <= iy2; iy++) for (let ix = ix1; ix <= ix2; ix++) {
        const dx = ox + ix * grid - v.x, dy = oy + iy * grid - v.y;
        if (dx * dx + dy * dy >= r2) continue;
        const c = iy * nx + ix;
        for (let li = 0; li < L; li++) {
          const at = li * N + c;
          if (presentConflict[at] < 65535) presentConflict[at]++;
        }
      }
    }
  }

  function applyExempt(bk, ex) {
    // v3.5：只解封端点所在格（不再解封 4 邻格）。4 邻格常是相邻密间距焊盘的
    // clearance 区，v3.4 解封它会造出 0 间距的非法通道（0.5mm 间距 MCU 实测）。
    for (const ep of ex || []) {
      if (!ep || typeof ep.x !== 'number') continue;
      const gx = Math.round((ep.x - ox) / grid), gy = Math.round((ep.y - oy) / grid);
      if (gx < 0 || gy < 0 || gx >= nx || gy >= ny) continue;
      const lis = ep.layer != null && layerIdx.has(Number(ep.layer)) ? [layerIdx.get(Number(ep.layer))] : layers.map((_, i) => i);
      for (const li of lis) bk[li * N + gy * nx + gx] = 0;
    }
  }

  // v6.0：双间距矩阵配置（显式开启或提供 trackToTrackMil/trackToPadMil 时生效，默认 null 保持旧版 100% 兼容）
  const ssCtx = ctx && ctx.safeSpacing && ctx.safeSpacing.aligned ? ctx.safeSpacing : null;
  const dualMargin = num(opts.safeSpacingMarginMil, 0.3);
  const useDualClr = opts.useSafeSpacingMatrix === true || opts.trackToTrackMil != null || opts.trackToPadMil != null || opts.trackToViaMil != null;
  const dualClr = useDualClr ? {
    trackToTrack: num(opts.trackToTrackMil, ssCtx && ssCtx.trackToTrackMil != null ? ssCtx.trackToTrackMil + dualMargin : clearance),
    trackToPad: num(opts.trackToPadMil, ssCtx && ssCtx.trackToPadMil != null ? ssCtx.trackToPadMil + dualMargin : clearance),
    trackToVia: num(opts.trackToViaMil, ssCtx && ssCtx.trackToViaMil != null ? ssCtx.trackToViaMil + dualMargin : clearance),
  } : null;

  // 建立某条边（同 net，widthMil）用的障碍格 + 贴障罚分，网格原点为 (ox,oy)
  function buildBlocked(net, widthMil, ex) {
    blocked.fill(0);
    nearPen.fill(0);
    paintPresentConflict(net, widthMil);
    // 斜段中点距障碍可能比格点近 grid/(2*sqrt2)，viaClearanceStrict 下为走线增加微小安全余量防次格违规
    const traceSafety = (viaClearanceStrict && !dualClr) ? Math.min(1.5, grid * 0.2) : 0;
    paintObstacles(net, widthMil, clearance + widthMil / 2 + traceSafety, blocked, true);
    applyExempt(blocked, ex);

    // 贴障罚分：只对可通行格检查 8 邻域是否有障碍（跳过板边外实心带，且无重复写）
    if (nearPenalty > 0) {
      const invGrid = 1 / grid;
      const xStart = Math.max(1, Math.floor((box.minX + boardMargin - ox) * invGrid));
      const xEnd = Math.min(nx - 2, Math.ceil((box.maxX - boardMargin - ox) * invGrid));
      const yStart = Math.max(1, Math.floor((box.minY + boardMargin - oy) * invGrid));
      const yEnd = Math.min(ny - 2, Math.ceil((box.maxY - boardMargin - oy) * invGrid));
      for (let li = 0; li < L; li++) {
        const base = li * N;
        for (let iy = yStart; iy <= yEnd; iy++) {
          const row = base + iy * nx;
          const prev = row - nx, next = row + nx;
          for (let ix = xStart; ix <= xEnd; ix++) {
            if (blocked[row + ix]) continue;
            if (blocked[row + ix - 1] | blocked[row + ix + 1] | blocked[prev + ix] | blocked[next + ix] |
                blocked[prev + ix - 1] | blocked[prev + ix + 1] | blocked[next + ix - 1] | blocked[next + ix + 1]) {
              nearPen[row + ix] = nearPenalty;
            }
          }
        }
      }
    }

    // v5.9.1：为尚未布通的异网密脚 pad->padExit 扇出走廊加软避让惩罚（不硬封锁、不死锁），
    // 半径含两线半宽之和（clearance + widthMil + traceSafety），避免先布线在 10~11mil 处擦边逼死邻脚逃逸，
    // 让先布的线顺着引脚外侧自然错阶走出平行河道，不再拦腰切断后布引脚导致 escapeFailed。
    if (!legacyV56 && escapeCorridorPenalty > 0 && padExitStubs.length) {
      const invGrid = 1 / grid;
      const r = clearance + widthMil + traceSafety;
      const r2 = r * r;
      for (let si = 0; si < padExitStubs.length; si++) {
        const st = padExitStubs[si];
        if (st.net === net || routedNetsSet.has(st.net)) continue;
        const bx1 = (st.x1 < st.x2 ? st.x1 : st.x2) - r, bx2 = (st.x1 > st.x2 ? st.x1 : st.x2) + r;
        const by1 = (st.y1 < st.y2 ? st.y1 : st.y2) - r, by2 = (st.y1 > st.y2 ? st.y1 : st.y2) + r;
        let ix1 = Math.ceil((bx1 - ox) * invGrid), ix2 = Math.floor((bx2 - ox) * invGrid);
        let iy1 = Math.ceil((by1 - oy) * invGrid), iy2 = Math.floor((by2 - oy) * invGrid);
        if (ix1 < 0) ix1 = 0; if (iy1 < 0) iy1 = 0;
        if (ix2 > nx - 1) ix2 = nx - 1; if (iy2 > ny - 1) iy2 = ny - 1;
        if (ix1 > ix2 || iy1 > iy2) continue;
        const base = st.li * N;
        for (let iy = iy1; iy <= iy2; iy++) {
          const wy = oy + iy * grid;
          const row = base + iy * nx;
          for (let ix = ix1; ix <= ix2; ix++) {
            if (blocked[row + ix]) continue;
            if (distToSegmentSq(ox + ix * grid, wy, st.x1, st.y1, st.x2, st.y2) < r2) {
              if (nearPen[row + ix] < escapeCorridorPenalty) nearPen[row + ix] = escapeCorridorPenalty;
            }
          }
        }
      }
    }

    // v5.3：viaClearanceStrict 默认 true。过孔按盘半径(viaDiameterMil/2)+clearance 全层严格避障，
    // 且不对 viaBlocked 做端点焊盘豁免（防止 20mil 过孔直接压在 20mil 间距 SMD 焊盘中心造成邻盘短路/间距违规）。
    if (L > 1 && viaClearanceStrict) {
      viaBlocked.fill(0);
      paintObstacles(net, widthMil, clearance + viaDiameterMil / 2 + 0.25, viaBlocked, false);
      for (let i = 0; i < N; i++) {
        let u = 0;
        for (let li = 0; li < L; li++) if (viaBlocked[li * N + i]) { u = 1; break; }
        viaUnsafe[i] = u;
      }
      // v5.9.1：禁止在尚未布通的异网密脚 pad->padExit 逃逸走廊内打过孔（否则 20mil 过孔会直接堵死相邻 0.5mm 脚的扇出，形成 staggered 错排扇出孔）
      if (!legacyV56 && padExitStubs.length) {
        const invGrid = 1 / grid;
        const rVia = clearance + viaDiameterMil / 2 + widthMil / 2 + 0.25;
        const rVia2 = rVia * rVia;
        for (let si = 0; si < padExitStubs.length; si++) {
          const st = padExitStubs[si];
          if (st.net === net || routedNetsSet.has(st.net)) continue;
          const bx1 = (st.x1 < st.x2 ? st.x1 : st.x2) - rVia, bx2 = (st.x1 > st.x2 ? st.x1 : st.x2) + rVia;
          const by1 = (st.y1 < st.y2 ? st.y1 : st.y2) - rVia, by2 = (st.y1 > st.y2 ? st.y1 : st.y2) + rVia;
          let ix1 = Math.ceil((bx1 - ox) * invGrid), ix2 = Math.floor((bx2 - ox) * invGrid);
          let iy1 = Math.ceil((by1 - oy) * invGrid), iy2 = Math.floor((by2 - oy) * invGrid);
          if (ix1 < 0) ix1 = 0; if (iy1 < 0) iy1 = 0;
          if (ix2 > nx - 1) ix2 = nx - 1; if (iy2 > ny - 1) iy2 = ny - 1;
          if (ix1 > ix2 || iy1 > iy2) continue;
          for (let iy = iy1; iy <= iy2; iy++) {
            const wy = oy + iy * grid;
            const row = iy * nx;
            for (let ix = ix1; ix <= ix2; ix++) {
              if (viaUnsafe[row + ix]) continue;
              if (distToSegmentSq(ox + ix * grid, wy, st.x1, st.y1, st.x2, st.y2) < rVia2) {
                viaUnsafe[row + ix] = 1;
              }
            }
          }
        }
      }
    } else if (L > 1) {
      viaUnsafe.fill(0);
    }
  }

  function exitFor(pad) {
    if (!pad || !pad.designator) return null;
    const e = padExits.find((x) => x.designator === pad.designator && String(x.padNumber) === String(pad.padNumber));
    return e && isFinite(e.exitX) && isFinite(e.exitY) ? { x: Number(e.exitX), y: Number(e.exitY), layer: e.layer != null ? e.layer : pad.layer } : null;
  }

  // 连接段不碰障碍（按格心采样）
  function segmentClear(li, ax0, ay0, bx, by) {
    const len = Math.hypot(bx - ax0, by - ay0);
    const n = Math.max(1, Math.ceil(len / (grid / 4)));
    const base = li * N;
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      const x = ax0 + (bx - ax0) * t, y = ay0 + (by - ay0) * t;
      const ix = Math.round((x - ox) / grid), iy = Math.round((y - oy) / grid);
      if (ix < 0 || iy < 0 || ix >= nx || iy >= ny) return false;
      if (blocked[base + iy * nx + ix]) return false;
    }
    return true;
  }

  // v5.9.1：pad->padExit 逃逸段精确连续几何避障校验（消除 0.5mm 密脚在 5mil 粗网格采样 + 斜段 traceSafety 下的量化误杀，同时严格拦截真碰撞）
  function escapeSegmentClear(li, net, widthMil, ax0, ay0, bx, by) {
    if (bx < box.minX + boardMargin - 1e-6 || bx > box.maxX - boardMargin + 1e-6 ||
        by < box.minY + boardMargin - 1e-6 || by > box.maxY - boardMargin + 1e-6) {
      return false;
    }
    const vs = routeGeom.segmentViolations(
      { net, layer: layers[li], widthMil, a: [ax0, ay0], b: [bx, by] },
      { pads, lines: existLines, vias: existVias, keepouts: keepoutMeta, boardBox: null },
      { clearanceMil: clearance },
    );
    return vs.length === 0;
  }

  // 在当前障碍格下，从格点 node 到真实终点 goal 找一个合法 45° 小连接。
  // inDir: 到达 node 的方向（0..7，或 8=无方向约束）
  // finalDir: 到 goal 之后还要走的方向（如 padExit->pad center 的方向），-1 表示无约束
  function tryGoalConnector(nodeX, nodeY, li, inDir, goalPt, finalDir) {
    const shapes = connectorShapes(nodeX, nodeY, goalPt.x, goalPt.y);
    let best = null;
    for (const shape of shapes) {
      // 组合 [node, ...shape] 并去重（防 0 长度段）
      const pts = [[nodeX, nodeY]];
      for (const p of shape) {
        const q = pts[pts.length - 1];
        if (Math.abs(p[0] - q[0]) < 1e-7 && Math.abs(p[1] - q[1]) < 1e-7) continue;
        pts.push(p);
      }
      const dirs = [];
      for (let i = 1; i < pts.length; i++) dirs.push(RP.dirIndexStrict(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
      if (dirs.some((d) => d < 0)) continue;
      if (dirs.length === 0) {
        if (inDir !== 8 && finalDir >= 0 && turnSteps(inDir, finalDir) > 1) continue;
      } else {
        if (inDir !== 8 && turnSteps(inDir, dirs[0]) > 1) continue;
        let ok = true;
        for (let i = 1; i < dirs.length; i++) if (turnSteps(dirs[i - 1], dirs[i]) > 1) { ok = false; break; }
        if (!ok) continue;
        if (finalDir >= 0 && turnSteps(dirs[dirs.length - 1], finalDir) > 1) continue;
      }
      // 障碍检查
      let clear = true;
      for (let i = 1; i < pts.length; i++) {
        if (!segmentClear(li, pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1])) { clear = false; break; }
      }
      if (!clear) continue;
      const len = polylineLength(pts);
      if (!best || len < best.len - 1e-9) best = { pts: pts.slice(1), len };
    }
    return best;
  }

  // A* 一次搜索。返回 { states:[...], connector:[...], expansions } 或 {path:null, reason, expansions}
  let astarCalls = 0, totalExpansions = 0, heapPushes = 0;

  function astarBounded(sx, sy, sLi, sDir, goalPt, gLi, finalDir, allowedMask, minIx, maxIx, minIy, maxIy, expLimit) {
    astarCalls++;
    if (gen >= 65534) { seen.fill(0); bestSeen.fill(0); gen = 0; }
    gen++;
    const genNow = gen;
    heapLen = 0;
    let expansions = 0;

    const gcx = Math.round((goalPt.x - ox) / grid);
    const gcy = Math.round((goalPt.y - oy) / grid);
    const wGrid = w * grid;
    // 层感知启发式：当某层步长因子 > 1（如 2 层底面 1.6x）时，真实到达终点的最小代价是
    // min(dist * fac, dist + switchVias * viaPenalty)，保证既可采纳又不会退化成盲目洪泛
    const singleLayerOnly = !!(allowedMask && (allowedMask & (allowedMask - 1)) === 0);
    function hFor(liCur, adx, ady) {
      const dMil = (adx > ady ? adx + 0.41421356237 * ady : ady + 0.41421356237 * adx) * grid;
      const fac = layerFactor[liCur];
      if (singleLayerOnly) return w * dMil * fac;
      let est = dMil;
      if (fac > 1) {
        const switchCost = dMil + (liCur === gLi ? 2 * viaPenalty : viaPenalty);
        const stayCost = dMil * fac;
        est = stayCost < switchCost ? stayCost : switchCost;
      } else if (liCur !== gLi) {
        est = dMil + viaPenalty;
      }
      return w * est;
    }

    const startCell = sy * nx + sx;
    const startState = (sLi * N + startCell) * 9 + sDir;
    seen[startState] = genNow;
    gScore[startState] = 0;
    parent[startState] = -1;
    let adx0 = sx > gcx ? sx - gcx : gcx - sx;
    let ady0 = sy > gcy ? sy - gcy : gcy - sy;
    heapPush(startState, hFor(sLi, adx0, ady0), 0);

    while (heapLen > 0) {
      const s = heapPop();
      const pg = poppedG;
      const dir = s % 9;
      const temp = (s - dir) / 9;
      const li = (temp / N) | 0;
      const cell = temp - li * N;
      const gcur = gScore[s];
      if (pg > gcur + 1e-4) continue; // stale

      const ckey = li * N + cell;
      const bc = bestSeen[ckey] === genNow ? bestCell[ckey] : Infinity;
      if (bc !== Infinity && gcur > bc + turnPenalty) continue;
      if (gcur < bc) { bestSeen[ckey] = genNow; bestCell[ckey] = gcur; }

      const ix = cellX[cell];
      const iy = cellY[cell];

      // 终点检测（层要对，且落在终点附近 3x3 内）
      const dgx = ix > gcx ? ix - gcx : gcx - ix;
      const dgy = iy > gcy ? iy - gcy : gcy - iy;
      if (li === gLi && dgx <= 1 && dgy <= 1) {
        const nodeX = ox + ix * grid, nodeY = oy + iy * grid;
        const conn = tryGoalConnector(nodeX, nodeY, li, dir, goalPt, finalDir);
        if (conn) {
          const states = [];
          let k = s;
          while (k >= 0) { states.push(k); k = parent[k]; }
          states.reverse();
          totalExpansions += expansions;
          return { states, connector: conn.pts, expansions };
        }
      }

      if (++expansions > expLimit) {
        totalExpansions += expansions;
        return { path: null, reason: 'expansion-limit', expansions };
      }

      const baseLayer = li * N;
      const stepBase = li * 8;

      // 方向约束：只允许 直行 或 ±45°（转角 ≤45°，与 pcb_route 默认规则一致）
      const nAllow = dir === 8 ? 8 : 3;
      for (let k = 0; k < nAllow; k++) {
        const d = dir === 8 ? k : (k === 0 ? dir : (k === 1 ? ((dir + 7) & 7) : ((dir + 1) & 7)));
        const nix = ix + DX[d], niy = iy + DY[d];
        if (nix < minIx || niy < minIy || nix > maxIx || niy > maxIy) continue;
        const nc = cell + DX[d] + DY[d] * nx;
        const nidx = baseLayer + nc;
        if (blocked[nidx]) continue;
        if (d & 1) {
          if (blocked[baseLayer + cell + DX[d]] && blocked[baseLayer + cell + DY[d] * nx]) continue;
        }
        const turnAdd = (dir === 8 || k === 0) ? 0 : turnPenalty;
        const baseEdgeCost = stepByLayer[stepBase + d] + turnAdd + nearPen[nidx];
        const edgeCost = negotiationOn
          ? baseEdgeCost * (1 + historyWeight * historyAtLocal(li, nc)) + presentPenalty * presentConflict[nidx]
          : baseEdgeCost;
        const ng = gcur + edgeCost;
        const ns = nidx * 9 + d;
        if (seen[ns] === genNow && ng >= gScore[ns] - 1e-6) continue;
        seen[ns] = genNow; gScore[ns] = ng; parent[ns] = s;
        const adx = nix > gcx ? nix - gcx : gcx - nix;
        const ady = niy > gcy ? niy - gcy : gcy - niy;
        heapPush(ns, ng + hFor(li, adx, ady), ng); heapPushes++;
      }

      // 换层（过孔）：保持方向不变
      if (L > 1 && !(viaClearanceStrict && viaUnsafe[cell])) {
        for (let lj = 0; lj < L; lj++) {
          if (lj === li) continue;
          if (allowedMask && !(allowedMask & (1 << lj))) continue;
          if (!viaClearanceStrict && blocked[lj * N + cell]) continue;
          const viaEdgeCost = negotiationOn
            ? viaPenalty * (1 + historyWeight * historyAtLocal(lj, cell)) + presentPenalty * presentConflict[lj * N + cell]
            : viaPenalty;
          const ng = gcur + viaEdgeCost;
          const ns = (lj * N + cell) * 9 + dir;
          if (seen[ns] === genNow && ng >= gScore[ns] - 1e-6) continue;
          seen[ns] = genNow; gScore[ns] = ng; parent[ns] = s;
          heapPush(ns, ng + hFor(lj, dgx, dgy), ng); heapPushes++;
        }
      }
    }
    totalExpansions += expansions;
    return { path: null, reason: 'no-path', expansions };
  }

  function astar(sx, sy, sLi, sDir, goalPt, gLi, finalDir, allowedMask) {
    if (corridorFirst) {
      const gcx = Math.round((goalPt.x - ox) / grid);
      const gcy = Math.round((goalPt.y - oy) / grid);
      const span = Math.max(Math.abs(sx - gcx), Math.abs(sy - gcy)) * grid;
      const padCells = Math.ceil(Math.max(corridorMarginMil, span * 0.35) / grid);
      const minIx = Math.max(0, Math.min(sx, gcx) - padCells);
      const maxIx = Math.min(nx - 1, Math.max(sx, gcx) + padCells);
      const minIy = Math.max(0, Math.min(sy, gcy) - padCells);
      const maxIy = Math.min(ny - 1, Math.max(sy, gcy) + padCells);
      const isFull = (minIx === 0 && maxIx === nx - 1 && minIy === 0 && maxIy === ny - 1);
      if (!isFull) {
        const fastLimit = Math.min(maxExpansions, Math.max(40000, Math.floor((maxIx - minIx + 1) * (maxIy - minIy + 1) * L * 2)));
        const r1 = astarBounded(sx, sy, sLi, sDir, goalPt, gLi, finalDir, allowedMask, minIx, maxIx, minIy, maxIy, fastLimit);
        if (r1.states) return r1;
      }
    }
    return astarBounded(sx, sy, sLi, sDir, goalPt, gLi, finalDir, allowedMask, 0, nx - 1, 0, ny - 1, maxExpansions);
  }

  function octile(ix, iy, gx, gy) {
    const dx = Math.abs(ix - gx), dy = Math.abs(iy - gy);
    return Math.max(dx, dy) + 0.41421356237 * Math.min(dx, dy);
  }

  // =====================================================================
  // v3.6：逐网求解（可回滚状态 + rip-up & reroute）
  // =====================================================================
  // 关键网先分类：只进 manualRequired（不参与布线、不参与 rip-up、不会被拆）。
  const signalReqs = [];
  const earlyFails = [];
  const metaByNet = new Map();
  for (const req of netReqs) {
    const net = String(req.net || '');
    if (!net) { earlyFails.push({ net: '', code: 'INVALID_NET', reason: '网络名为空' }); continue; }
    const escapeFailure = escapeFailures.find((f) => f && ((Array.isArray(f.nets) && f.nets.map(String).includes(net)) || String(f.net || '') === net));
    if (escapeFailure) {
      earlyFails.push({ net, code: 'escapeFailed', reason: 'QFP/SOIC 成组逃逸失败：' + String(escapeFailure.reason || 'no-legal-escape'), escape: escapeFailure });
      continue;
    }
    const classInfo = classInfoOf(net), cls = classInfo.class;
    rememberClassOverride(net, classInfo);
    const hasWaypoints = Array.isArray(req.waypoints) && req.waypoints.length > 0;
    const isGuided = !!(req._guided || hasWaypoints);
    if (!isOrdinaryClass(cls) && !opts.allowCritical && !isGuided && !(allowBusGroup && busGroupOf.has(net))) {
      manualRequired.push(addClassOverrideEvidence({ net, class: cls, reason: '关键网（' + cls + '）默认不由求解器布线，请 AI/人工手工画或提供 waypoints 骨架引导后走 pcb_route（v3.7：显式 allowBusGroup:true 且列入 busGroups 也可由算法布候选）' }, classInfo));
      continue;
    }
    const meta = { req, net, cls, isGuided };
    signalReqs.push(meta);
    if (!metaByNet.has(net)) metaByNet.set(net, meta);
  }
  // v5.5：骨架引导关键网优先于普通信号网布线，且不参与 rip-up
  if (signalReqs.some((m) => m.isGuided)) {
    const guidedList = signalReqs.filter((m) => m.isGuided);
    const normalList = signalReqs.filter((m) => !m.isGuided);
    signalReqs.length = 0;
    for (const m of guidedList) signalReqs.push(m);
    for (const m of normalList) signalReqs.push(m);
  }

  // v3.7：同组网络整组规划——组内网络相邻成块（组内顺序 = busGroups 的 nets 顺序）。
  // 没有 busGroups 时这一段完全不动 signalReqs 的顺序（旧调用不变）。
  if (busGroupDefs.length) {
    const byNet = new Map(signalReqs.map((m) => [m.net, m]));
    const seen = new Set();
    const reordered = [];
    for (const meta of signalReqs) {
      if (seen.has(meta.net)) continue;
      const g = busGroupOf.get(meta.net);
      if (g) {
        for (const n of (g.nets || g.netNames)) {
          const k = String(n);
          if (byNet.has(k) && !seen.has(k)) { reordered.push(byNet.get(k)); seen.add(k); }
        }
      } else { reordered.push(meta); seen.add(meta.net); }
    }
    signalReqs.length = 0;
    for (const m of reordered) signalReqs.push(m);
  }

  // v5.8：只重排普通非引导信号；关键网、人工骨架和总线组保持原位，绝不参与策略 rip-up 重排。
  if (!legacyV56 && Array.isArray(opts._strategyOrder)) {
    const rank = new Map(opts._strategyOrder.map((n, i) => [String(n), i]));
    const sortable = (m) => m && isOrdinaryClass(m.cls) && !m.isGuided && !busGroupOf.has(m.net);
    const sorted = signalReqs.filter(sortable).sort((a, b) => {
      const ar = rank.has(a.net) ? rank.get(a.net) : 1000000;
      const br = rank.has(b.net) ? rank.get(b.net) : 1000000;
      return ar - br;
    });
    let cursor = 0;
    for (let i = 0; i < signalReqs.length; i++) if (sortable(signalReqs[i])) signalReqs[i] = sorted[cursor++];
  }

  // ctx 自带铜（lines/vias）是固定障碍，rip-up 永远不会拆它们
  const baseExistLines = existLines.slice();
  const baseExistVias = existVias.slice();

  function addRecordCopperToExist(rec) {
    if (!rec.ok) return;
    if (rec.net) routedNetsSet.add(String(rec.net));
    for (const r of rec.netRoutes) for (let i = 1; i < r.points.length; i++) {
      existLines.push({ net: r.net, layer: r.layer, x1: r.points[i - 1][0], y1: r.points[i - 1][1], x2: r.points[i][0], y2: r.points[i][1], width: r.widthMil });
    }
    for (const v of rec.netViaList) existVias.push({ net: v.net, x: v.x, y: v.y, hole: v.holeMil, diameter: v.diameterMil });
  }

  // 用 order 里的成功记录重建 existLines/existVias（基底铜 + 当前已布信号铜）
  function rebuildExistWith(names) {
    existLines.length = 0;
    existVias.length = 0;
    routedNetsSet.clear();
    for (const l of baseExistLines) existLines.push(l);
    for (const v of baseExistVias) existVias.push(v);
    for (const n of names) {
      const rec = recs.get(n);
      if (rec && rec.ok) addRecordCopperToExist(rec);
    }
  }

  // ---- 单网求解：只读全局 existLines/existVias，不改状态（也不写入 routes/solved 等） ----
  function routeSignalNet(req, allowedMask) {
    const net = String(req.net || '');
    const widthMil = num(req.widthMil, defaultWidthMil);
    const classInfo = classInfoOf(net), cls = classInfo.class;

    // v5.5：骨架引导路由（Guided Waypoints）——按人工/AI 给定的途经点链逐段 45° 零违规寻路
    const hasWaypoints = Array.isArray(req.waypoints) && req.waypoints.length > 0;
    const isGuided = !!(req._guided || hasWaypoints);
    const defaultLyr = req.layer != null ? Number(req.layer) : layers[0];
    const normWp = (w) => {
      if (Array.isArray(w)) return { x: Number(w[0]), y: Number(w[1]), layer: w[2] != null ? Number(w[2]) : defaultLyr, isWaypoint: true };
      return { x: Number(w.x), y: Number(w.y), layer: w.layer != null ? Number(w.layer) : defaultLyr, isWaypoint: true, designator: w.designator, padNumber: w.padNumber };
    };

    // 端点：骨架引导优先，其次显式 from/to，否则取该网焊盘
    let edges = [];
    if (hasWaypoints) {
      const wps = req.waypoints.map(normWp).filter((p) => isFinite(p.x) && isFinite(p.y));
      const chain = [];
      if (req.from) chain.push(Object.assign({ layer: defaultLyr }, req.from));
      else if (req.attachPads) {
        const netPads = pads.filter((p) => p.net === net);
        if (netPads.length && wps.length) {
          let bestP = netPads[0], bestD = Infinity;
          for (const p of netPads) { const d = Math.hypot(p.x - wps[0].x, p.y - wps[0].y); if (d < bestD) { bestD = d; bestP = p; } }
          if (bestD > 1e-3) chain.push({ x: bestP.x, y: bestP.y, layer: padTerminalCopperLayer(bestP, defaultLyr), designator: bestP.designator, padNumber: bestP.padNumber });
        }
      }
      for (const wp of wps) chain.push(wp);
      if (req.to) chain.push(Object.assign({ layer: defaultLyr }, req.to));
      else if (req.attachPads) {
        const netPads = pads.filter((p) => p.net === net);
        if (netPads.length && wps.length) {
          const lastWp = wps[wps.length - 1];
          let bestP = netPads[0], bestD = Infinity;
          for (const p of netPads) { const d = Math.hypot(p.x - lastWp.x, p.y - lastWp.y); if (d < bestD) { bestD = d; bestP = p; } }
          if (bestD > 1e-3) chain.push({ x: bestP.x, y: bestP.y, layer: padTerminalCopperLayer(bestP, defaultLyr), designator: bestP.designator, padNumber: bestP.padNumber });
        }
      }
      if (chain.length < 2) {
        return { ok: false, net, cls, widthMil, isGuided: true, failedItem: { net, code: 'NOT_ENOUGH_WAYPOINTS', reason: 'guided waypoints 链节点少于 2 个，无法求解' } };
      }
      for (let wi = 0; wi + 1 < chain.length; wi++) edges.push([chain[wi], chain[wi + 1]]);
    } else {
      let terminals = [];
      if (req.from && req.to) terminals = [
        Object.assign({}, req.from, { layer: padTerminalCopperLayer(req.from, primaryLayerId) }),
        Object.assign({}, req.to, { layer: padTerminalCopperLayer(req.to, primaryLayerId) }),
      ];
      else terminals = pads.filter((p) => p.net === net).map((p) => ({
        x: p.x, y: p.y,
        layer: padTerminalCopperLayer(p, primaryLayerId),
        designator: p.designator, padNumber: p.padNumber,
      }));
      if (terminals.length < 2) {
        return { ok: false, net, cls, widthMil, failedItem: { net, code: 'NOT_ENOUGH_TERMINALS', reason: '该网焊盘/端点少于 2 个（找到 ' + terminals.length + ' 个），无法求解' } };
      }

      // 多端点：Prim MST 顺序逐边连接
      if (terminals.length === 2) edges.push([terminals[0], terminals[1]]);
      else {
        const inTree = [terminals[0]], rest = terminals.slice(1);
        while (rest.length) {
          let best = null;
          for (const a of inTree) for (let i = 0; i < rest.length; i++) {
            const d = Math.hypot(a.x - rest[i].x, a.y - rest[i].y);
            if (!best || d < best.d) best = { a, b: rest[i], i, d };
          }
          edges.push([best.a, best.b]);
          inTree.push(best.b); rest.splice(best.i, 1);
        }
      }
    }
    // 绕行比分子/分母：路径长 / 曼哈顿参考长（MST 各边的 |dx|+|dy| 之和）
    let manhattan = 0;
    for (const [a, b] of edges) manhattan += Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

    let netOk = true, netLength = 0, netVias = 0, netTurns = 0;
    const netRoutes = [], netViaList = [];
    let netExpansions = 0;
    let failItem = null, failWhere = null;

    const edgeEndpoints = [];
    for (let ei = 0; ei < edges.length; ei++) {
      let [a, b] = edges[ei];
      failWhere = whereBetween(a, b, layers[0]);
      // 若前一段骨架引导的终点因避障微移，当前段起点继承该真实落点保证连通
      if (isGuided && edgeEndpoints.length > 0 && a.isWaypoint) {
        const prevEnd = edgeEndpoints[edgeEndpoints.length - 1];
        a = Object.assign({}, a, { x: prevEnd.x, y: prevEnd.y, layer: prevEnd.layer });
      }
      const aExit = a.isWaypoint ? null : exitFor(a);
      const bExit = b.isWaypoint ? null : exitFor(b);
      const start = aExit || a;
      let goal = bExit || b;

      // 平移网格原点锚定在起点 => 起点恰在格点上，不需要再加连接段
      const shiftX = Math.floor((start.x - box.minX) / grid + 1e-9);
      const shiftY = Math.floor((start.y - box.minY) / grid + 1e-9);
      ox = start.x - shiftX * grid;
      oy = start.y - shiftY * grid;
      const sx = shiftX, sy = shiftY;
      if (sx < 0 || sy < 0 || sx >= nx || sy >= ny) {
        failItem = { net, code: 'ENDPOINT_OUTSIDE', reason: '起点超出板框范围' };
        netOk = false; break;
      }

      const exemptPts = [];
      if (!a.isWaypoint) exemptPts.push(a);
      if (!b.isWaypoint) exemptPts.push(b);
      if (aExit) exemptPts.push(aExit);
      if (bExit) exemptPts.push(bExit);
      buildBlocked(net, widthMil, exemptPts);

      const sLi = layerIdx.has(Number(start.layer)) ? layerIdx.get(Number(start.layer)) : 0;
      const gLi = layerIdx.has(Number(goal.layer)) ? layerIdx.get(Number(goal.layer)) : 0;
      // pad center -> escape anchor 是候选的一部分，必须整段避障，不能只豁免两个端点。
      // v5.9.1：改用精确连续几何校验（legacyV56 保留旧格点采样以维持逐字段兼容），消除 0.5mm 密脚的 5mil 网格量化误杀。
      const aEscOk = !aExit || (legacyV56 ? segmentClear(sLi, a.x, a.y, aExit.x, aExit.y) : escapeSegmentClear(sLi, net, widthMil, a.x, a.y, aExit.x, aExit.y));
      const bEscOk = !bExit || (legacyV56 ? segmentClear(gLi, bExit.x, bExit.y, b.x, b.y) : escapeSegmentClear(gLi, net, widthMil, bExit.x, bExit.y, b.x, b.y));
      if (!aEscOk || !bEscOk) {
        failItem = { net, code: 'escapeFailed', reason: '逃逸段穿过异网焊盘/铜/禁布区，未生成非法候选' };
        netOk = false; break;
      }

      // 骨架中间途经点若刚好落在障碍内，在允许半径内自动吸到最近无碰撞格点（不放宽间距）
      if (isGuided && b.isWaypoint) {
        const gx0 = Math.round((goal.x - ox) / grid);
        const gy0 = Math.round((goal.y - oy) / grid);
        const tolCells = Math.max(1, Math.ceil(num(req.waypointToleranceMil, Math.max(65, widthMil * 2 + clearance * 3)) / grid));
        if (gx0 < 0 || gx0 >= nx || gy0 < 0 || gy0 >= ny || blocked[gLi * N + gy0 * nx + gx0]) {
          let bestCell = null, bestD2 = Infinity;
          for (let dy = -tolCells; dy <= tolCells; dy++) {
            const cy = gy0 + dy;
            if (cy < 0 || cy >= ny) continue;
            for (let dx = -tolCells; dx <= tolCells; dx++) {
              const cx = gx0 + dx;
              if (cx < 0 || cx >= nx) continue;
              if (blocked[gLi * N + cy * nx + cx]) continue;
              const d2 = dx * dx + dy * dy;
              if (d2 < bestD2) { bestD2 = d2; bestCell = [cx, cy]; }
            }
          }
          if (bestCell) {
            goal = Object.assign({}, goal, { x: round3(ox + bestCell[0] * grid), y: round3(oy + bestCell[1] * grid) });
          }
        }
      }

      // 骨架锁定层：当起终点同层且未显式允许换层时，优先锁定在该层；堵死时按 allowLayerChange 决定是否回退
      // v5.9 阶段 5：4+ 层板默认外层布普通信号（内层作电源/地平面），仅当显式 allowInnerSignalRouting=true 或端点本身在内层时开放内层
      let legMask = allowedMask;
      if (!legMask && hasInnerPlanes && !allowInnerSignalRouting && !legacyV56) {
        const sIsInner = !outerLayerIndices.includes(sLi);
        const gIsInner = !outerLayerIndices.includes(gLi);
        if (!sIsInner && !gIsInner) legMask = outerOnlyMask;
      }
      if (isGuided && sLi === gLi && req.lockLayer !== false && req.allowLayerChange !== true) {
        legMask = (1 << sLi);
      }

      // 初始方向：有 padExit 时沿用 pad center -> exit 的方向（正交扇出）
      let sDir = 8;
      if (aExit) {
        const d0 = dirIndex(aExit.x - a.x, aExit.y - a.y);
        if (d0 >= 0) sDir = d0;
      }
      let finalDir = -1;
      if (bExit) {
        const fd = dirIndex(b.x - bExit.x, b.y - bExit.y);
        if (fd >= 0) finalDir = fd;
      }

      let res = astar(sx, sy, sLi, sDir, goal, gLi, finalDir, legMask);
      if (!res.states && isGuided && legMask != null && req.lockLayer !== true) {
        res = astar(sx, sy, sLi, sDir, goal, gLi, finalDir, allowedMask);
      }
      netExpansions += res.expansions || 0;
      if (!res.states) {
        failItem = { net, code: 'NO_PATH', reason: res.reason === 'expansion-limit' ? '搜索超限（网格太细或板面太大），请分批缩小范围或放粗 gridMil' : '在当前 clearance/禁布/已有铜约束下无路可走，未放宽规则硬挤' };
        netOk = false; break;
      }

      // ---- 把 state 链 + 终点连接段 + 返回焊盘段 串成带层的点列 ----
      const nodes = [];
      if (aExit) {
        const ax0 = round3(a.x), ay0 = round3(a.y), ax1 = round3(ox + sx * grid), ay1 = round3(oy + sy * grid);
        if (RP.dirIndexStrict(ax1 - ax0, ay1 - ay0) >= 0) {
          nodes.push({ x: ax0, y: ay0, layer: layers[sLi] });
        } else {
          const cands = RP.exact45Connectors([ax0, ay0], [ax1, ay1]);
          const picked = cands.find((c) => {
            for (let ci = 1; ci < c.length; ci++) if (!segmentClear(sLi, c[ci - 1][0], c[ci - 1][1], c[ci][0], c[ci][1])) return false;
            return true;
          }) || cands[0];
          if (picked) for (let ci = 0; ci < picked.length - 1; ci++) nodes.push({ x: picked[ci][0], y: picked[ci][1], layer: layers[sLi] });
          else nodes.push({ x: ax0, y: ay0, layer: layers[sLi] });
        }
      }
      for (const st of res.states) {
        const d = st % 9;
        const t = (st - d) / 9;
        const lii = (t / N) | 0;
        const cell = t - lii * N;
        const ix = cell % nx, iy = (cell - ix) / nx;
        nodes.push({ x: round3(ox + ix * grid), y: round3(oy + iy * grid), layer: layers[lii] });
      }
      for (const p of (res.connector || [])) nodes.push({ x: round3(p[0]), y: round3(p[1]), layer: layers[gLi] });
      if (bExit) {
        const prevN = nodes[nodes.length - 1];
        const bx1 = round3(b.x), by1 = round3(b.y);
        if (!prevN || RP.dirIndexStrict(bx1 - prevN.x, by1 - prevN.y) >= 0) {
          nodes.push({ x: bx1, y: by1, layer: layers[gLi] });
        } else {
          const cands = RP.exact45Connectors([prevN.x, prevN.y], [bx1, by1]);
          const picked = cands.find((c) => {
            for (let ci = 1; ci < c.length; ci++) if (!segmentClear(gLi, c[ci - 1][0], c[ci - 1][1], c[ci][0], c[ci][1])) return false;
            return true;
          }) || cands[0];
          if (picked) for (let ci = 1; ci < picked.length; ci++) nodes.push({ x: picked[ci][0], y: picked[ci][1], layer: layers[gLi] });
          else nodes.push({ x: bx1, y: by1, layer: layers[gLi] });
        }
      }
      if (nodes.length) edgeEndpoints.push(nodes[nodes.length - 1]);

      // ---- 按层切分成 routes；换层点打 via ----
      let i0 = 0;
      while (i0 < nodes.length) {
        let j0 = i0;
        while (j0 + 1 < nodes.length && nodes[j0 + 1].layer === nodes[i0].layer) j0++;
        const group = [];
        for (let k = i0; k <= j0; k++) group.push([nodes[k].x, nodes[k].y]);
        const simp = simplifyCollinear(group);
        if (simp.length >= 2) {
          netRoutes.push({ net, layer: nodes[i0].layer, widthMil, points: simp });
          netLength += polylineLength(simp);
          netTurns += Math.max(0, simp.length - 2);
        }
        if (j0 + 1 < nodes.length) {
          netViaList.push({ net, x: nodes[j0].x, y: nodes[j0].y, holeMil: viaHoleMil, diameterMil: viaDiameterMil });
          netVias++;
        }
        i0 = j0 + 1;
      }
    }

    // v5.5 #7b：粗线进细焊盘自动渐缩（Neck-down）——保护密脚 IC/QFN/BGA 不因大电流主干线宽短路相邻焊盘
    let netNeckDowns = 0;
    if (opts.autoNeckDown !== false && netRoutes.length) {
      const minNeckW = Math.max(4, num(opts.minNeckWidthMil, 6));
      const maxNeckLen = Math.max(8, num(opts.neckDownMaxLenMil, 25));
      const netPads = pads.filter((p) => p.net === net);
      const findNarrowPadAt = (px, py, layerId, traceW) => {
        for (const pd of netPads) {
          if (Array.isArray(pd.layerIds) && pd.layerIds.length && pd.layerIds.indexOf(layerId) < 0) continue;
          if (Math.hypot(pd.x - px, pd.y - py) > 1.5) continue;
          const pw = num(pd.width, num(pd.w, 0));
          const ph = num(pd.height, num(pd.h, 0));
          const narrow = (pw > 0 && ph > 0) ? Math.min(pw, ph) : Math.max(pw, ph);
          if (narrow > 0 && traceW > narrow + 0.5) {
            return Math.max(minNeckW, Math.min(traceW, round2(narrow)));
          }
        }
        return null;
      };
      const expanded = [];
      for (const r of netRoutes) {
        if (!r.points || r.points.length < 2) { expanded.push(r); continue; }
        const pts = r.points.map((p) => [p[0], p[1]]);
        const wMain = r.widthMil;
        let headStub = null, tailStub = null;
        // 起点渐缩（45° 段保证 |dx|===|dy| 避免 round3 偏角）
        const startNeckW = findNarrowPadAt(pts[0][0], pts[0][1], r.layer, wMain);
        if (startNeckW != null && startNeckW < wMain - 0.1) {
          const d0x = pts[1][0] - pts[0][0], d0y = pts[1][1] - pts[0][1];
          const d0 = Math.hypot(d0x, d0y);
          if (d0 > 4) {
            const cut = Math.min(maxNeckLen, d0 * 0.45);
            const t = cut / d0;
            let mx, my;
            if (Math.abs(Math.abs(d0x) - Math.abs(d0y)) < 1e-6) {
              const step = round3(Math.abs(d0x) * t);
              mx = round3(pts[0][0] + Math.sign(d0x) * step);
              my = round3(pts[0][1] + Math.sign(d0y) * step);
            } else {
              mx = round3(pts[0][0] + d0x * t);
              my = round3(pts[0][1] + d0y * t);
            }
            headStub = { net: r.net, layer: r.layer, widthMil: startNeckW, neckDown: true, points: [[pts[0][0], pts[0][1]], [mx, my]] };
            pts[0] = [mx, my];
            netNeckDowns++;
          }
        }
        // 终点渐缩
        const last = pts.length - 1;
        const endNeckW = findNarrowPadAt(pts[last][0], pts[last][1], r.layer, wMain);
        if (endNeckW != null && endNeckW < wMain - 0.1) {
          const d1x = pts[last - 1][0] - pts[last][0], d1y = pts[last - 1][1] - pts[last][1];
          const d1 = Math.hypot(d1x, d1y);
          if (d1 > 4) {
            const cut = Math.min(maxNeckLen, d1 * 0.45);
            const t = cut / d1;
            let mx, my;
            if (Math.abs(Math.abs(d1x) - Math.abs(d1y)) < 1e-6) {
              const step = round3(Math.abs(d1x) * t);
              mx = round3(pts[last][0] + Math.sign(d1x) * step);
              my = round3(pts[last][1] + Math.sign(d1y) * step);
            } else {
              mx = round3(pts[last][0] + d1x * t);
              my = round3(pts[last][1] + d1y * t);
            }
            tailStub = { net: r.net, layer: r.layer, widthMil: endNeckW, neckDown: true, points: [[mx, my], [pts[last][0], pts[last][1]]] };
            pts[last] = [mx, my];
            netNeckDowns++;
          }
        }
        if (headStub) expanded.push(headStub);
        expanded.push(Object.assign({}, r, { points: pts }));
        if (tailStub) expanded.push(tailStub);
      }
      netRoutes.length = 0;
      for (const er of expanded) netRoutes.push(er);
    }

    if (!netOk) return { ok: false, net, cls, widthMil, isGuided, failedItem: failItem, failWhere };
    const solvedItem = addClassOverrideEvidence({ net, class: cls, lengthMil: round2(netLength), viaCount: netVias, turns: netTurns, segments: netRoutes.length, expansions: netExpansions }, classInfo);
    if (isGuided) solvedItem.guided = true;
    if (netNeckDowns > 0) solvedItem.neckDowns = netNeckDowns;
    return {
      ok: true, net, cls, widthMil, isGuided, manhattan,
      netRoutes, netViaList,
      solvedItem,
    };
  }

  // ---- 状态 ----
  const recs = new Map();   // net -> record（成功/失败都记）
  let order = [];           // 当前成功+失败的信号网处理顺序（rip-up 会改它）

  // v3.7：同组网络优先同层（busGroup.layer；未给则 layers[0] 顶层）。
  // 首选层被堵死时回退到任意层，绝不放弃布线。
  function routeMeta(meta) {
    const g = busGroupOf.get(meta.net);
    if (g) {
      const lyr = (g.layer != null) ? layerIdx.get(Number(g.layer)) : 0;
      if (lyr != null) {
        const r = routeSignalNet(meta.req, 1 << lyr);
        if (r.ok) { r.busLayerPreferred = true; return r; }
      }
    }
    return routeSignalNet(meta.req);
  }

  // 第一遍：按（可能已被 busGroup 分块的）顺序
  for (const meta of signalReqs) {
    const rec = routeMeta(meta);
    recs.set(meta.net, rec);
    order.push(meta.net);
    if (rec.ok) addRecordCopperToExist(rec);
  }

  // ---- 总代价：失败网 1e9 罚 + 走线长 + 过孔罚 + 转角罚（与求解器代价同量纲） ----
  const RIPUP_FAIL_PENALTY = 1e9;
  function stateCost() {
    let len = 0, vc = 0, tc = 0, fails = 0;
    for (const n of order) {
      const rec = recs.get(n);
      if (!rec) continue;
      if (!rec.ok) { fails++; continue; }
      len += rec.solvedItem.lengthMil; vc += rec.solvedItem.viaCount; tc += rec.solvedItem.turns;
    }
    return fails * RIPUP_FAIL_PENALTY + len + viaPenalty * vc + turnPenalty * tc;
  }

  const ripUpOn = opts.ripUp !== false;
  const ripUpDetourRatio = Math.max(1, num(opts.ripUpDetourRatio, 1.8));
  const ripUpRounds = Math.max(0, Math.floor(num(opts.ripUpRounds, 6)));
  const ripUpMaxBlockers = Math.max(1, Math.floor(num(opts.ripUpMaxBlockers, 4)));

  function computeTriggers() {
    const out = [];
    for (const n of order) {
      const rec = recs.get(n);
      if (!rec || !isOrdinaryClass(rec.cls) || rec.isGuided) continue; // 关键网与骨架引导网不参与 rip-up
      if (!rec.ok) out.push({ net: n, kind: 'failed', ratio: Infinity });
      else if (rec.manhattan > 0 && rec.solvedItem.lengthMil > ripUpDetourRatio * rec.manhattan + 1e-6) {
        out.push({ net: n, kind: 'detour', ratio: rec.solvedItem.lengthMil / rec.manhattan });
      }
    }
    out.sort((a, b) => (a.kind === b.kind ? (b.ratio - a.ratio) : (a.kind === 'failed' ? -1 : 1)));
    return out;
  }

  // 用一个"无信号铜"的幽灵路径（只避开固定障碍）来找挡路网（含包围盒快筛）
  function conflictScore(ghost, other) {
    let hits = 0;
    const c = clearance;
    for (const gr of ghost.netRoutes) {
      const gw = gr.widthMil || defaultWidthMil;
      for (let i = 1; i < gr.points.length; i++) {
        const gx1 = gr.points[i - 1][0], gy1 = gr.points[i - 1][1];
        const gx2 = gr.points[i][0], gy2 = gr.points[i][1];
        const gminX = Math.min(gx1, gx2), gmaxX = Math.max(gx1, gx2);
        const gminY = Math.min(gy1, gy2), gmaxY = Math.max(gy1, gy2);
        const glen = Math.hypot(gx2 - gx1, gy2 - gy1);
        const steps = Math.max(1, Math.ceil(glen / 2));
        // 先筛可能冲突的段和孔
        const nearSegs = [];
        for (const or of other.netRoutes) {
          if (or.layer !== gr.layer) continue;
          const ow = or.widthMil || defaultWidthMil;
          const thr = c + (gw + ow) / 2 - 0.01;
          const thr2 = thr * thr;
          for (let j = 1; j < or.points.length; j++) {
            const ox1 = or.points[j - 1][0], oy1 = or.points[j - 1][1];
            const ox2 = or.points[j][0], oy2 = or.points[j][1];
            if (Math.max(ox1, ox2) + thr < gminX || Math.min(ox1, ox2) - thr > gmaxX ||
                Math.max(oy1, oy2) + thr < gminY || Math.min(oy1, oy2) - thr > gmaxY) continue;
            nearSegs.push({ ox1, oy1, ox2, oy2, thr2 });
          }
        }
        const nearVias = [];
        for (const ov of other.netViaList) {
          const thr = (ov.diameterMil || viaDiameterMil) / 2 + c + gw / 2 - 0.01;
          if (ov.x + thr < gminX || ov.x - thr > gmaxX || ov.y + thr < gminY || ov.y - thr > gmaxY) continue;
          nearVias.push({ x: ov.x, y: ov.y, thr2: thr * thr });
        }
        if (!nearSegs.length && !nearVias.length) continue;
        for (let s = 0; s <= steps; s++) {
          const t = s / steps, x = gx1 + (gx2 - gx1) * t, y = gy1 + (gy2 - gy1) * t;
          for (let ns = 0; ns < nearSegs.length; ns++) {
            const sg = nearSegs[ns];
            if (distToSegmentSq(x, y, sg.ox1, sg.oy1, sg.ox2, sg.oy2) < sg.thr2) { hits++; break; }
          }
          for (let nv = 0; nv < nearVias.length; nv++) {
            const ov = nearVias[nv];
            const dx = x - ov.x, dy = y - ov.y;
            if (dx * dx + dy * dy < ov.thr2) hits++;
          }
        }
      }
    }
    for (const gv of ghost.netViaList) {
      const vr = (gv.diameterMil || viaDiameterMil) / 2;
      for (const or of other.netRoutes) {
        const ow = or.widthMil || defaultWidthMil;
        const thr = vr + c + ow / 2 - 0.01, thr2 = thr * thr;
        for (let j = 1; j < or.points.length; j++) {
          if (distToSegmentSq(gv.x, gv.y, or.points[j - 1][0], or.points[j - 1][1], or.points[j][0], or.points[j][1]) < thr2) { hits++; break; }
        }
      }
      for (const ov of other.netViaList) {
        const thr = vr + (ov.diameterMil || viaDiameterMil) / 2 + c - 0.01;
        const dx = gv.x - ov.x, dy = gv.y - ov.y;
        if (dx * dx + dy * dy < thr * thr) hits++;
      }
    }
    return hits;
  }

  let negotiationGhost = null;
  function findBlockers(tnet) {
    negotiationGhost = null;
    const meta = metaByNet.get(tnet);
    if (!meta) return [];
    // 幽灵路径：临时只留基底铜，忽略所有已布信号网（不修改 recs/order）
    rebuildExistWith([]);
    const ghost = routeSignalNet(meta.req);
    rebuildExistWith(order);
    if (!ghost.ok) return [];
    negotiationGhost = ghost;

    const scored = [];
    for (const n of order) {
      if (n === tnet) continue;
      const rec = recs.get(n);
      if (!rec || !rec.ok || !isOrdinaryClass(rec.cls) || rec.isGuided) continue; // 关键网/骨架引导网/失败网都不是可拆对象
      const hits = conflictScore(ghost, rec);
      if (hits > 0) scored.push({ net: n, hits });
    }
    scored.sort((a, b) => (b.hits - a.hits) || (order.indexOf(a.net) - order.indexOf(b.net)));
    return scored.slice(0, ripUpMaxBlockers).map((x) => x.net);
  }

  function addNegotiationHistory(ghost, blockerNames) {
    if (!negotiationOn || historyIncrement <= 0 || !ghost || !ghost.ok) return;
    const blockers = blockerNames.map((n) => recs.get(n)).filter((r) => r && r.ok);
    const touched = new Set();
    const radius = Math.max(0, Math.floor(num(opts.negotiationHistoryRadiusCells, 1)));
    function touch(li, x, y, allLayers) {
      const gx = Math.round((x - box.minX) / grid), gy = Math.round((y - box.minY) / grid);
      for (let dy = -radius; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++) {
        const cx = gx + dx, cy = gy + dy;
        if (cx < 0 || cy < 0 || cx >= nx || cy >= ny) continue;
        for (let lj = 0; lj < L; lj++) {
          if (!allLayers && lj !== li) continue;
          const at = lj * N + cy * nx + cx;
          if (!touched.has(at)) { touched.add(at); congestionHistory[at] += historyIncrement; }
        }
      }
    }
    function contested(x, y, li, width, viaDiameter) {
      for (const rec of blockers) {
        for (const r of rec.netRoutes) {
          if (viaDiameter == null && r.layer !== layers[li]) continue;
          const ow = num(r.widthMil, defaultWidthMil);
          const thr = viaDiameter != null
            ? viaDiameter / 2 + clearance + ow / 2 - 0.01
            : clearance + (width + ow) / 2 - 0.01;
          const thr2 = thr * thr;
          for (let i = 1; i < r.points.length; i++) {
            if (distToSegmentSq(x, y, r.points[i - 1][0], r.points[i - 1][1], r.points[i][0], r.points[i][1]) < thr2) return true;
          }
        }
        for (const v of rec.netViaList) {
          const thr = viaDiameter != null
            ? (viaDiameter + num(v.diameterMil, viaDiameterMil)) / 2 + clearance - 0.01
            : num(v.diameterMil, viaDiameterMil) / 2 + clearance + width / 2 - 0.01;
          const dx = x - v.x, dy = y - v.y;
          if (dx * dx + dy * dy < thr * thr) return true;
        }
      }
      return false;
    }
    for (const r of ghost.netRoutes) {
      const li = layerIdx.get(Number(r.layer));
      if (li == null) continue;
      const width = num(r.widthMil, defaultWidthMil);
      for (let i = 1; i < r.points.length; i++) {
        const a = r.points[i - 1], b = r.points[i];
        const steps = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / Math.max(1, grid / 2)));
        for (let s = 0; s <= steps; s++) {
          const x = a[0] + (b[0] - a[0]) * s / steps, y = a[1] + (b[1] - a[1]) * s / steps;
          if (contested(x, y, li, width, null)) touch(li, x, y, false);
        }
      }
    }
    for (const v of ghost.netViaList) {
      if (contested(v.x, v.y, 0, 0, num(v.diameterMil, viaDiameterMil))) touch(0, v.x, v.y, true);
    }
  }

  function recordNegotiationRound(round, accepted) {
    if (!negotiationOn) return;
    let historyCells = 0, maxHistory = 0;
    for (let i = 0; i < congestionHistory.length; i++) {
      const h = congestionHistory[i];
      if (h > 0) { historyCells++; if (h > maxHistory) maxHistory = h; }
    }
    negotiationRoundStats.push({ round, accepted: !!accepted, historyCells, maxHistory: round3(maxHistory) });
  }

  const ripHistory = [];
  let ripAttempts = 0, ripAccepted = 0, ripRolledBack = 0;

  if (ripUpOn && ripUpRounds > 0 && signalReqs.length > 0) {
    const tried = new Set();
    const noBlockers = new Set();
    let round = 0;
    // 若第一遍有 ≥2 个普通信号网布不通（典型场景：密引脚排针/MCU 顺序遮挡），先尝试
    // “面向目标侧剥洋葱重排”（target-facing peel order）：对每个网找出最密集的端点
    // （最近邻焊盘距离最小），按该端点沿“源→目标主方向”的投影从前到后排序，优先扇出靠前引脚。
    // 仅在总代价严格下降时采纳，否则完全回滚，不破坏原有单网/双网 rip-up 语义。
    function tryReorderPass(tag, sortedSigOrder) {
      const beforeCost = stateCost();
      const snapOrder = order.slice();
      const snapRecs = new Map(recs);
      const nonSigOrder = order.filter((n) => { const m = metaByNet.get(n); return !m || !isOrdinaryClass(m.cls) || m.isGuided; });
      const newOrder = nonSigOrder.concat(sortedSigOrder);
      order = [];
      recs.clear();
      rebuildExistWith([]);
      for (const n of newOrder) {
        const m = metaByNet.get(n);
        const r = (m && (!isOrdinaryClass(m.cls) || m.isGuided) && snapRecs.has(n)) ? snapRecs.get(n) : routeMeta(m);
        recs.set(n, r);
        order.push(n);
        if (r.ok) addRecordCopperToExist(r);
      }
      const afterCost = stateCost();
      if (afterCost < beforeCost - 1e-6) {
        ripAccepted++;
        ripAttempts++;
        ripHistory.push({ round: round + 1, trigger: tag, kind: 'failed', blockers: sortedSigOrder.slice(0, 6), beforeCost: Math.round(beforeCost), afterCost: Math.round(afterCost), accepted: true });
        return true;
      }
      order = snapOrder;
      recs.clear();
      for (const [k, v] of snapRecs) recs.set(k, v);
      rebuildExistWith(order);
      return false;
    }

    function computePeelOrder(sigList) {
      // 计算每个焊盘到最近异网/相邻焊盘的距离，用于识别密集引脚端
      const padNearest = (p) => {
        let best = Infinity;
        for (let i = 0; i < pads.length; i++) {
          const q = pads[i];
          if (q === p) continue;
          const d = Math.hypot(p.x - q.x, p.y - q.y);
          if (d > 1e-3 && d < best) best = d;
        }
        return best;
      };
      const info = [];
      let sumUx = 0, sumUy = 0;
      for (const n of sigList) {
        const meta = metaByNet.get(n);
        const req = meta && meta.req;
        const ts = (req && req.from && req.to) ? [req.from, req.to] : pads.filter((p) => p.net === n);
        if (ts.length < 2) { info.push({ n, src: { x: 0, y: 0 }, span: 0 }); continue; }
        let dense = ts[0], denseD = padNearest(ts[0]);
        for (let i = 1; i < ts.length; i++) {
          const nd = padNearest(ts[i]);
          if (nd < denseD) { denseD = nd; dense = ts[i]; }
        }
        let tx = 0, ty = 0, cnt = 0;
        for (const p of ts) { if (p !== dense) { tx += p.x; ty += p.y; cnt++; } }
        tx /= Math.max(1, cnt); ty /= Math.max(1, cnt);
        const dx = tx - dense.x, dy = ty - dense.y, d = Math.hypot(dx, dy);
        if (d > 1e-3) { sumUx += dx / d; sumUy += dy / d; }
        info.push({ n, src: dense, span: Math.abs(dx) + Math.abs(dy) });
      }
      const uLen = Math.hypot(sumUx, sumUy);
      const ux = uLen > 1e-3 ? sumUx / uLen : 1;
      const uy = uLen > 1e-3 ? sumUy / uLen : 0;
      info.sort((a, b) => ((b.src.x * ux + b.src.y * uy) - (a.src.x * ux + a.src.y * uy)) || (a.span - b.span));
      return info.map((x) => x.n);
    }

    const initFailedSignals = order.filter((n) => { const r = recs.get(n); return r && !r.ok && isOrdinaryClass(r.cls) && !r.isGuided; });
    if (initFailedSignals.length >= 2 && !busGroupDefs.length) {
      const sigOrder = order.filter((n) => { const m = metaByNet.get(n); return m && isOrdinaryClass(m.cls) && !m.isGuided; });
      tryReorderPass('__reorder_peel__', computePeelOrder(sigOrder));
    }

    while (round < ripUpRounds) {
      const triggers = computeTriggers();
      let cand = triggers.find((t) => !tried.has(t.net));
      // v5.7：所有触发网试过一轮后，携带单调 history 重试；总轮数仍严格受 ripUpRounds 限制。
      if (!cand && negotiationOn) cand = triggers.find((t) => t.kind === 'failed' && !noBlockers.has(t.net));
      if (!cand) break;
      tried.add(cand.net);
      const beforeCost = stateCost();
      const blockers = findBlockers(cand.net);
      if (!blockers.length) {
        noBlockers.add(cand.net);
        ripHistory.push({ round: round + 1, trigger: cand.net, kind: cand.kind, blockers: [], attempted: false });
        continue; // 没有可拆的挡路网 → 不算一轮，也不改状态
      }
      noBlockers.delete(cand.net);
      addNegotiationHistory(negotiationGhost, blockers);
      // 快照（order + 记录引用；记录对象本身不可变）
      const snapOrder = order.slice();
      const snapRecs = new Map(recs);

      const removed = new Set([cand.net].concat(blockers));
      order = order.filter((n) => !removed.has(n));
      rebuildExistWith(order);

      const routeOne = (n) => {
        const m = metaByNet.get(n);
        const r = routeMeta(m);
        recs.set(n, r);
        order.push(n);
        if (r.ok) addRecordCopperToExist(r);
        return r;
      };
      routeOne(cand.net);
      const blockersInOrder = snapOrder.filter((n) => n !== cand.net && blockers.indexOf(n) >= 0);
      for (const bn of blockersInOrder) routeOne(bn);

      const afterCost = stateCost();
      const accepted = afterCost < beforeCost - 1e-6; // 只有严格更优才接受（相等也回滚）
      if (accepted) {
        ripAccepted++;
        if (negotiationOn) noBlockers.clear();
        for (const n of order) {
          const r = recs.get(n);
          if (r && !r.ok) tried.delete(n);
        }
      } else {
        ripRolledBack++;
        order = snapOrder;
        recs.clear();
        for (const [k, v] of snapRecs) recs.set(k, v);
        rebuildExistWith(order);
      }
      ripAttempts++;
      round++;
      recordNegotiationRound(round, accepted);
      ripHistory.push({
        round, trigger: cand.net, kind: cand.kind, blockers,
        beforeCost: Math.round(beforeCost), afterCost: Math.round(afterCost), accepted,
      });
    }

    // 若常规 rip-up 后仍有未布通普通信号网，兜底再试一次最短曼哈顿重排
    const stillFailedSignal = order.some((n) => { const r = recs.get(n); return r && !r.ok && isOrdinaryClass(r.cls); });
    if (stillFailedSignal && !busGroupDefs.length) {
      const sigOrder = order.filter((n) => { const m = metaByNet.get(n); return m && isOrdinaryClass(m.cls); });
      const netSpan = (n) => {
        const meta = metaByNet.get(n);
        if (!meta) return 0;
        const req = meta.req;
        const ts = (req.from && req.to) ? [req.from, req.to] : pads.filter((p) => p.net === n);
        if (ts.length < 2) return 0;
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (const p of ts) {
          if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
          if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
        }
        return (maxX - minX) + (maxY - minY);
      };
      sigOrder.sort((a, b) => netSpan(a) - netSpan(b));
      tryReorderPass('__reorder_shortest__', sigOrder);
    }
  }

  // =====================================================================
  // v3.7 busGroup（opt-in）：整组等长报告 + 蛇形补偿 + 差分对报告
  // =====================================================================
  let busReport = null;
  if (busGroupDefs.length) {
    const busViaLenDefault = num(opts.busViaLengthMil, 20);

    function bgRound2(v) { return Math.round(v * 100) / 100; }
    function bgRouteLen(points) {
      let l = 0;
      for (let i = 1; i < points.length; i++) l += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
      return l;
    }
    function bgNetLen(net, viaLen) {
      const rec = recs.get(net);
      if (!rec || !rec.ok) return null;
      return rec.solvedItem.lengthMil + rec.solvedItem.viaCount * viaLen;
    }
    function bgRefreshSolved(rec) {
      let len = 0, turnsN = 0, segN = 0;
      for (const r of rec.netRoutes) {
        len += bgRouteLen(r.points);
        turnsN += Math.max(0, r.points.length - 2);
        segN += 1;
      }
      rec.solvedItem.lengthMil = bgRound2(len);
      rec.solvedItem.turns = turnsN;
      rec.solvedItem.segments = segN;
    }
    function bgAllSegs() {
      const out = [];
      for (const n of order) {
        const rec = recs.get(n);
        if (!rec || !rec.ok) continue;
        for (const r of rec.netRoutes) for (let i = 1; i < r.points.length; i++) {
          out.push({ net: n, layer: r.layer, x1: r.points[i - 1][0], y1: r.points[i - 1][1], x2: r.points[i][0], y2: r.points[i][1], width: r.widthMil });
        }
      }
      return out;
    }
    function bgAllVias() {
      const out = [];
      for (const n of order) {
        const rec = recs.get(n);
        if (!rec || !rec.ok) continue;
        for (const v of rec.netViaList) out.push({ net: n, x: v.x, y: v.y, diameter: v.diameterMil });
      }
      return out;
    }

    // 蛇形绕线：在一条水平/垂直直段上插 45° 梯形“小包”。
    // 每个包：NE 45 → 平顶 → SE 45 回到基线；抬升 a（≥? 由候选给出）。
    // 相邻包沿基线留 gap = ceil(3W*sqrt2) → 两条 45° 斜段的垂直间距 = gap/sqrt2 ≥ 3W（防自耦合）。
    // 包本身用 blocked 网格采样校验（对 pad/异网铜/禁布/板边），通不过就换幅度/方向/段，不硬绕。
    function bgTryMeanderLegacy(rec, need) {
      if (need <= 0.01) return { added: 0, remaining: 0, ok: true };
      const w = num(rec.widthMil, num(opts.defaultWidthMil, 6));
      const gap = Math.ceil(3 * w * Math.SQRT2);
      const b = Math.max(grid, w);
      let remaining = need, added = 0;
      for (const rt of rec.netRoutes) {
        if (remaining <= 0.01) break;
        const li = layerIdx.get(Number(rt.layer));
        if (li == null) continue;

        rebuildExistWith(order);
        ox = box.minX; oy = box.minY;
        buildBlocked(rec.net, w, []); // 当前其它铜（含 rec 自己？rebuild 含自己，但 buildBlocked 跳过同 net → 不会把自身当前路径当障碍）

        function pathBlocked(pts) {
          for (let i = 1; i < pts.length; i++) {
            const ax = pts[i - 1][0], ay = pts[i - 1][1], bx = pts[i][0], by = pts[i][1];
            const len = Math.hypot(bx - ax, by - ay);
            const sn = Math.max(1, Math.ceil(len / Math.max(1, grid / 2)));
            for (let k = 0; k <= sn; k++) {
              const xx = ax + (bx - ax) * k / sn, yy = ay + (by - ay) * k / sn;
              const ix = Math.round((xx - ox) / grid), iy = Math.round((yy - oy) / grid);
              if (ix < 0 || iy < 0 || ix >= nx || iy >= ny) return true;
              if (blocked[li * N + iy * nx + ix]) return true;
            }
          }
          return false;
        }

        let rtPts = rt.points;
        let placed = false;
        for (let si = 1; si < rtPts.length && !placed; si++) {
          const A = rtPts[si - 1], B = rtPts[si];
          const ddx = B[0] - A[0], ddy = B[1] - A[1];
          const Lseg = Math.hypot(ddx, ddy);
          const horiz = Math.abs(ddy) < 1e-6, vert = Math.abs(ddx) < 1e-6;
          if (!horiz && !vert) continue;
          if (Lseg < 2 * gap + 4 * w) continue;
          const ux = ddx / Lseg, uy = ddy / Lseg;
          const aMax = Math.min(Math.floor(Lseg / 8), Math.round(64), Math.round(w * 12));
          if (aMax < 3 * w) continue;
          const amps = [];
          for (let a = aMax; a >= 3 * w; a = Math.floor(a * 0.8)) amps.push(a);

          for (const a of amps) {
            const per = 2 * a * (Math.SQRT2 - 1);
            const n = Math.ceil(remaining / per);
            const bumpW = 2 * a + b;
            const span = n * bumpW + (n - 1) * gap;
            if (span > Lseg - 2 * gap) continue;
            const slack = Lseg - 2 * gap - span;
            const offs = [gap + slack / 2];
            if (slack > grid) { offs.push(gap); offs.push(Lseg - gap - span); }
            let sideTry = null;
            for (const off of offs) {
              for (const side of [1, -1]) {
                // 垂直方向 v：水平段的平顶在上/下（y+/-），垂直段在 x+/-。
                const vx = horiz ? 0 : side, vy = horiz ? side : 0;
                const cand = [];
                for (let k = 0; k < n; k++) {
                  const t0 = off + k * (bumpW + gap);
                  cand.push([A[0] + ux * t0, A[1] + uy * t0]);
                  cand.push([A[0] + ux * (t0 + a) + vx * a, A[1] + uy * (t0 + a) + vy * a]);
                  cand.push([A[0] + ux * (t0 + a + b) + vx * a, A[1] + uy * (t0 + a + b) + vy * a]);
                  cand.push([A[0] + ux * (t0 + 2 * a + b), A[1] + uy * (t0 + 2 * a + b)]);
                }
                if (pathBlocked(cand)) continue;
                sideTry = cand;
                break;
              }
              if (sideTry) break;
            }
            if (sideTry) {
              const before = rtPts;
              const newPts = before.slice(0, si).concat(sideTry).concat(before.slice(si));
              rt.points = newPts;
              bgRefreshSolved(rec);
              const gained = n * per;
              added += gained; remaining -= gained;
              placed = true;
              break;
            }
          }
        }
      }
      return { added: bgRound2(added), remaining: bgRound2(Math.max(0, remaining)), ok: remaining <= 0.01 };
    }

    function bgPointSegDistSq(px, py, a, b) { return distToSegmentSq(px, py, a[0], a[1], b[0], b[1]); }
    function bgSegSegDist(a, b, c, d) {
      return Math.sqrt(Math.min(bgPointSegDistSq(a[0], a[1], c, d), bgPointSegDistSq(b[0], b[1], c, d), bgPointSegDistSq(c[0], c[1], a, b), bgPointSegDistSq(d[0], d[1], a, b)));
    }
    function bgSerpentineMetrics(rec) {
      const width = num(rec.widthMil, defaultWidthMil), required = 3 * width;
      let minSpacing = Infinity, spacingViolations = 0, turnViolations = 0, zeroLength = 0;
      // 平行性判据：方向点积（同向或反向都算平行）；只比较平行且沿基线投影重叠的段。
      for (const rt of rec.netRoutes) {
        const segs = [];
        for (let i = 1; i < rt.points.length; i++) {
          const a = rt.points[i - 1], b = rt.points[i], dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy);
          if (len < 1e-7) { zeroLength++; continue; }
          segs.push({ a, b, dx, dy, len, ux: dx / len, uy: dy / len, dir: dirIndex(dx, dy), index: i - 1 });
        }
        for (let i = 1; i < segs.length; i++) if (turnSteps(segs[i - 1].dir, segs[i].dir) > 1) turnViolations++;
        // 相邻枚举段也要检查：连续共线段会由 dPerp≈0 排除；隔一个 45° 坡的
        // 平行谷底/基线段正是 3W 必须覆盖的近距对，不能用 j=i+2 漏掉。
        for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) {
          const s = segs[i], t = segs[j];
          const dot = s.ux * t.ux + s.uy * t.uy;
          if (Math.abs(Math.abs(dot) - 1) > 1e-6) continue; // 仅检查平行段（同向/反向）
          const tp = (t.a[0] - s.a[0]) * s.ux + (t.a[1] - s.a[1]) * s.uy;
          const tq = (t.b[0] - s.a[0]) * s.ux + (t.b[1] - s.a[1]) * s.uy;
          // 相邻蛇形 3W 判据：
          //   蛇形相邻 = 两段同向/反向平行，且在走线方向的投影区间或同轴方向上有实际并排区。
          //   - 水平平行段：y 不同且 x 区间重叠（或首尾相接）→ 相邻；
          //   - 垂直平行段：x 不同且 y 区间重叠（或首尾相接）→ 相邻；
          //   - 斜向平行段：至少一个轴上的投影区间有重叠 → 视为相邻伴行区。
          //   相邻间距 = 两平行线的法向距离（= |(t.a - s.a) × s.unit|）；< 3W 即违规。
          const dPerp = Math.abs((t.a[0] - s.a[0]) * s.uy - (t.a[1] - s.a[1]) * s.ux);
          if (dPerp < 1e-6) continue; // 同一直线（连续共线）不算相邻蛇形
          const sX0 = s.a[0] < s.b[0] ? s.a[0] : s.b[0], sX1 = s.a[0] < s.b[0] ? s.b[0] : s.a[0];
          const sY0 = s.a[1] < s.b[1] ? s.a[1] : s.b[1], sY1 = s.a[1] < s.b[1] ? s.b[1] : s.a[1];
          const tX0 = t.a[0] < t.b[0] ? t.a[0] : t.b[0], tX1 = t.a[0] < t.b[0] ? t.b[0] : t.a[0];
          const tY0 = t.a[1] < t.b[1] ? t.a[1] : t.b[1], tY1 = t.a[1] < t.b[1] ? t.b[1] : t.a[1];
          const overlapSX = (sX1 < tX1 ? sX1 : tX1) - (sX0 > tX0 ? sX0 : tX0);
          const overlapSY = (sY1 < tY1 ? sY1 : tY1) - (sY0 > tY0 ? sY0 : tY0);
          const bothHorizontal = sY0 === sY1 && tY0 === tY1;
          const bothVertical = sX0 === sX1 && tX0 === tX1;
          let adjacent = false;
          if (bothHorizontal) {
            if (sY0 !== tY0 && overlapSX > 0.01) adjacent = true;
          } else if (bothVertical) {
            if (sX0 !== tX0 && overlapSY > 0.01) adjacent = true;
          } else {
            if (overlapSX > 0.01 || overlapSY > 0.01) adjacent = true;
          }
          if (!adjacent) continue;
          // 用两段的最小距离复核（同法向已由 dPerp 给出；此处保证结果仅依赖真实几何）。
          void bgSegSegDist(s.a, s.b, t.a, t.b);
          if (dPerp < minSpacing) minSpacing = dPerp;
          if (dPerp < required - 0.01) spacingViolations++;
        }
      }
      return {
        style: 'trapezoid135', requiredAdjacentSpacingMil: bgRound2(required),
        minAdjacentSpacingMil: minSpacing === Infinity ? null : bgRound2(minSpacing),
        spacing3WPassed: spacingViolations === 0, spacingViolations,
        turnViolations, zeroLength,
      };
    }
    function bgTryMeanderTrapezoid135(rec, need) {
      const points = rec.netRoutes.map((r) => r.points.map((p) => p.slice()));
      const oldSolved = Object.assign({}, rec.solvedItem);
      const result = bgTryMeanderLegacy(rec, need);
      const metrics = bgSerpentineMetrics(rec);
      if (!metrics.spacing3WPassed || metrics.turnViolations || metrics.zeroLength) {
        for (let i = 0; i < rec.netRoutes.length; i++) rec.netRoutes[i].points = points[i];
        rec.solvedItem = oldSolved;
        return Object.assign({ added: 0, remaining: bgRound2(need), ok: false }, metrics);
      }
      return Object.assign(result, metrics);
    }

    // 差分对“成对布”的补充：若 P 的整条候选路线平移 (dx,dy) 正好落在 N 的端点上，
    // 且平移后的路径对其它铜/焊盘/禁布仍然 clearance 通过 → 直接把 N 的路径设为 P 的
    // 平移副本（两线等长、每个弯折同步、中心距=平移量）。失败就保持各自 A* 的结果。
    function bgTryCompanionPair(pRec, nRec) {
      try {
        if (!pRec || !nRec || !pRec.ok || !nRec.ok) return null;
        if (pRec.netRoutes.length !== 1 || nRec.netRoutes.length !== 1) return null;
        const pp = pRec.netRoutes[0].points, np = nRec.netRoutes[0].points;
        if (pp.length < 2 || np.length < 2) return null;
        const p0 = pp[0], p1 = pp[pp.length - 1], n0 = np[0], n1 = np[np.length - 1];
        const tol = grid * 0.51;
        const cands = [[n0[0] - p0[0], n0[1] - p0[1]], [n1[0] - p0[0], n1[1] - p0[1]]];
        for (const v of cands) {
          const a = [p0[0] + v[0], p0[1] + v[1]], b = [p1[0] + v[0], p1[1] + v[1]];
          const fwd = Math.hypot(a[0] - n0[0], a[1] - n0[1]) <= tol && Math.hypot(b[0] - n1[0], b[1] - n1[1]) <= tol;
          const rev = Math.hypot(a[0] - n1[0], a[1] - n1[1]) <= tol && Math.hypot(b[0] - n0[0], b[1] - n0[1]) <= tol;
          if (!fwd && !rev) continue;
          const li = layerIdx.get(Number(pRec.netRoutes[0].layer));
          if (li == null) continue;
          rebuildExistWith(order);
          ox = box.minX; oy = box.minY;
          buildBlocked(nRec.net, num(nRec.widthMil, defaultWidthMil), []);
          let bad = false;
          for (let i = 1; i < pp.length && !bad; i++) {
            const axx = pp[i - 1][0] + v[0], ayy = pp[i - 1][1] + v[1], bxx = pp[i][0] + v[0], byy = pp[i][1] + v[1];
            const len = Math.hypot(bxx - axx, byy - ayy);
            const sn = Math.max(1, Math.ceil(len / Math.max(1, grid / 2)));
            for (let k = 0; k <= sn; k++) {
              const xx = axx + (bxx - axx) * k / sn, yy = ayy + (byy - ayy) * k / sn;
              const ix = Math.round((xx - ox) / grid), iy = Math.round((yy - oy) / grid);
              if (ix < 0 || iy < 0 || ix >= nx || iy >= ny || blocked[li * N + iy * nx + ix]) { bad = true; break; }
            }
          }
          if (bad) continue;
          const pts2 = pp.map(([x, y]) => [x + v[0], y + v[1]]);
          nRec.netRoutes[0].points = pts2;
          nRec.netRoutes[0].layer = pRec.netRoutes[0].layer;
          const nv = pRec.netViaList.map((vv) => ({ net: nRec.net, x: vv.x + v[0], y: vv.y + v[1], holeMil: vv.holeMil, diameterMil: vv.diameterMil }));
          nRec.netViaList.length = 0;
          for (const vv of nv) nRec.netViaList.push(vv);
          nRec.solvedItem.viaCount = pRec.solvedItem.viaCount;
          bgRefreshSolved(nRec);
          return { dx: v[0], dy: v[1] };
        }
      } catch (e) { return null; }
      return null;
    }

    busReport = {
      enabled: true, viaLengthMil: busViaLenDefault, groups: [],
      note: 'busGroup 为 opt-in：仅当 input.busGroups/options.busGroups 提供时产生；不改无 busGroups 的旧调用。',
    };

    for (const g of busGroupDefs) {
      const gNets = (g.nets || g.netNames || []).map(String);
      const kind = (g.kind === 'diffPair' || g.diffPair === true) ? 'diffPair' : (g.kind || 'bus');
      const viaLen = num(g.viaLengthMil, busViaLenDefault);
      const isDiff = kind === 'diffPair' && gNets.length >= 2;
      const thrKey = isDiff ? 'diffPairMaxSkewMil' : 'busMaxDeltaMil';
      const thr = isDiff
        ? num(g.maxSkewMil, num(g.maxDeltaMil, num(opts.diffPairMaxSkewMil, 20)))
        : num(g.maxDeltaMil, num(g.maxLengthDeltaMil, num(opts.busMaxDeltaMil, 200)));

      function bgAnalyze() {
        const rows = gNets.map((n) => {
          const rec = recs.get(n);
          const L = bgNetLen(n, viaLen);
          return L == null ? { net: n, missing: true } : { net: n, lengthMil: rec.solvedItem.lengthMil, viaCount: rec.solvedItem.viaCount, lengthWithViasMil: bgRound2(L) };
        });
        const okRows = rows.filter((r) => !r.missing);
        okRows.sort((a, b) => a.lengthWithViasMil - b.lengthWithViasMil);
        return {
          rows,
          delta: okRows.length ? bgRound2(okRows[okRows.length - 1].lengthWithViasMil - okRows[0].lengthWithViasMil) : null,
          maxNet: okRows.length ? okRows[okRows.length - 1].net : null,
          minNet: okRows.length ? okRows[0].net : null,
          maxLen: okRows.length ? okRows[okRows.length - 1].lengthWithViasMil : null,
          minLen: okRows.length ? okRows[0].lengthWithViasMil : null,
        };
      }

      let companionCopy = null;
      if (isDiff) companionCopy = bgTryCompanionPair(recs.get(gNets[0]), recs.get(gNets[1]));

      let an0 = bgAnalyze();
      const requestedSerpentineStyle = String(g.serpentineStyle || opts.serpentineStyle || 'trapezoid135');
      const serpentineStyle = legacyV56 || requestedSerpentineStyle === 'legacy' ? 'legacy' : 'trapezoid135';
      let serpentine = { attempted: false, addedMil: 0, ok: true, status: 'notNeeded' };
      if (serpentineStyle !== 'legacy') serpentine.style = serpentineStyle;
      let meanderNote = '';
      if (an0.delta != null && an0.delta > thr + 1e-6 && opts.busSerpentine !== false && g.serpentine !== false) {
        serpentine = { attempted: true, addedMil: 0, ok: false, status: 'failed' };
        if (serpentineStyle !== 'legacy') serpentine.style = serpentineStyle;
        let round = 0;
        for (; round < Math.max(8, gNets.length * 2); round++) {
          const an = bgAnalyze();
          if (an.delta == null || an.delta <= thr + 1e-6) break;
          const recMin = recs.get(an.minNet);
          if (!recMin || !recMin.ok) break;
          const need = an.delta - thr + 1; // +1mil：长度按 2 位小数舍入，避免差 0.04mil 反复触发
          const res = serpentineStyle === 'legacy' ? bgTryMeanderLegacy(recMin, need) : bgTryMeanderTrapezoid135(recMin, need);
          if (serpentineStyle !== 'legacy') {
            serpentine.requiredAdjacentSpacingMil = res.requiredAdjacentSpacingMil;
            serpentine.minAdjacentSpacingMil = res.minAdjacentSpacingMil;
            serpentine.spacing3WPassed = res.spacing3WPassed;
            serpentine.spacingViolations = res.spacingViolations;
            serpentine.turnViolations = res.turnViolations;
          }
          serpentine.addedMil = bgRound2(serpentine.addedMil + res.added);
          if (res.added <= 0.01) break; // 绕不下/3W或转角不合格，停止，不硬绕
        }
        const an1 = bgAnalyze();
        if (an1.delta != null && an1.delta <= thr + 1e-6) {
          serpentine.ok = true;
          serpentine.status = 'ok';
        } else if (serpentine.addedMil > 0.01) {
          serpentine.ok = false;
          serpentine.status = 'partial';
          meanderNote = '蛇形绕线只补到部分长度：剩余长度差 ' + (an1.delta == null ? '?' : an1.delta) + 'mil 仍 > 阈值 ' + thr + 'mil；已停止，不硬绕。';
          warnings.push('busGroup ' + (g.id || '?') + '：' + meanderNote);
        } else {
          serpentine.ok = false;
          serpentine.status = 'failed';
          meanderNote = '蛇形绕线绕不下（没有可用的直段/净空，长度差 ' + (an1.delta == null ? '?' : an1.delta) + 'mil > 阈值 ' + thr + 'mil）；不硬绕，短线保持原样，需人工处理。';
          warnings.push('busGroup ' + (g.id || '?') + '：' + meanderNote);
        }
      }

      const an = bgAnalyze();
      const gr = {
        id: g.id || g.name || ('bus' + busReport.groups.length), kind, nets: gNets,
        thresholdMil: thr, viaLengthMil: viaLen,
        lengths: an.rows,
        missing: an.rows.filter((r) => r.missing).map((r) => r.net),
        maxNet: an.maxNet, minNet: an.minNet,
        maxLengthMil: an.maxLen, minLengthMil: an.minLen,
        maxDeltaMil: an.delta,
        beforeMeanderDeltaMil: an0.delta,
        withinTolerance: an.delta != null && an.delta <= thr + 1e-6,
        serpentine,
        companionCopy: !!companionCopy,
      };
      if (meanderNote) gr.serpentine.message = meanderNote;

      if (isDiff) {
        const pNet = gNets[0], nNet = gNets[1];
        let geo = null;
        try {
          if (typeof require === 'function') {
            const HS = require('./highspeed_check.js');
            geo = HS.measureDiffPair(pNet, nNet, bgAllSegs(), { sampleStepMil: 5, diffPairSpacingJumpMil: 5 });
          }
        } catch (e) { /* optional metric */ }
        const pr = recs.get(pNet), nr = recs.get(nNet);
        gr.pNet = pNet; gr.nNet = nNet;
        gr.pLengthMil = pr && pr.ok ? bgRound2(pr.solvedItem.lengthMil + pr.solvedItem.viaCount * viaLen) : null;
        gr.nLengthMil = nr && nr.ok ? bgRound2(nr.solvedItem.lengthMil + nr.solvedItem.viaCount * viaLen) : null;
        gr.skewMil = an.delta;
        gr.pitchMil = num(g.pitchMil, num(opts.busPitchMil, 30));
        if (geo) {
          gr.avgSpacingMil = geo.avgSpacingMil;
          gr.spacingJumps = geo.spacingJumps;
          gr.minSpacingMil = geo.minSpacingMil;
          gr.maxSpacingMil = geo.maxSpacingMil;
        }
      }
      busReport.groups.push(gr);
    }

    busReport.summary = {
      groups: busReport.groups.length,
      withinTolerance: busReport.groups.filter((g) => g.withinTolerance).length,
      failedGroups: busReport.groups.filter((g) => !g.withinTolerance).map((g) => g.id),
      meanderOk: busReport.groups.filter((g) => g.serpentine && g.serpentine.status === 'ok').length,
      meanderFailed: busReport.groups.filter((g) => g.serpentine && (g.serpentine.status === 'failed' || g.serpentine.status === 'partial')).map((g) => g.id),
    };
  }

  // v5.8 + v5.9 阶段 3：同网近距孔合并；改接失败时改三招降级（skip_merge -> nudge_via -> relocate_adjacent）并全程留痕，
  // 三招全失败才标该网 failed（VIA_DEDUP_CONFLICT），绝不整网静默撤回。
  let viaDedupStats = null;
  if (!legacyV56) {
    const holeToHoleMil = Math.max(0, num(opts.holeToHoleMil, 10));
    const minSkipHoleGapMil = Math.max(0, num(opts.viaDedupMinSkipHoleGapMil, 4));
    const allowSkipMerge = opts.viaDedupAllowSkipMerge !== false;
    viaDedupStats = {
      holeToHoleMil, removed: 0, failed: 0, degraded: 0,
      byStrategy: { skip_merge: 0, nudge_via: 0, relocate_adjacent: 0 },
      degradations: [],
    };
    const canonicalByNet = new Map();
    for (const v of baseExistVias) {
      const net = String(v.net || '');
      if (!net) continue;
      if (!canonicalByNet.has(net)) canonicalByNet.set(net, []);
      canonicalByNet.get(net).push(v);
    }
    const holeOf = (v) => Math.max(0, num(v.holeMil, num(v.hole, viaHoleMil)));
    const diaOf = (v) => Math.max(holeOf(v) + 2, num(v.diameterMil, num(v.diameter, viaDiameterMil)));
    const holeGapBetween = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) - (holeOf(a) + holeOf(b)) / 2;
    const closeVias = (a, b) => holeGapBetween(a, b) < holeToHoleMil - 1e-6;
    const samePoint = (p, v) => Math.abs(p[0] - v.x) <= 1e-6 && Math.abs(p[1] - v.y) <= 1e-6;

    const foreignObstaclesFor = (skipNet) => {
      const otherRoutes = [], otherVias = baseExistVias.slice();
      for (const m of order) {
        if (m === skipNet) continue;
        const r = recs.get(m);
        if (!r || !r.ok) continue;
        for (const rt of r.netRoutes) otherRoutes.push(rt);
        for (const v of r.netViaList) otherVias.push(v);
      }
      return { pads, lines: baseExistLines, vias: otherVias, keepouts, boardBox: box, routes: otherRoutes };
    };

    for (const n of order) {
      const rec = recs.get(n);
      if (!rec || !rec.ok || !rec.netViaList.length) continue;
      const accepted = (canonicalByNet.get(n) || []).slice();
      let trialRoutes = rec.netRoutes.map((r) => Object.assign({}, r, { points: r.points.map((p) => p.slice()) }));
      const kept = [];
      const netDegradations = [];
      let removedHere = 0, mergeError = null, failedMeta = null;
      const foreignObs = foreignObstaclesFor(n);

      function mergeEndpoint(route, atStart, duplicate, target) {
        const original = route.points;
        const shapes = connectorShapes(duplicate.x, duplicate.y, target.x, target.y);
        for (const shape of shapes) {
          const connector = [[duplicate.x, duplicate.y]].concat(shape);
          let clear = true;
          const li = layerIdx.get(Number(route.layer));
          if (li == null) return null;
          for (let i = 1; i < connector.length; i++) {
            if (!segmentClear(li, connector[i - 1][0], connector[i - 1][1], connector[i][0], connector[i][1])) { clear = false; break; }
            if (routeGeom.segmentViolations({ net: n, layer: route.layer, widthMil: route.widthMil, a: connector[i - 1], b: connector[i] }, foreignObs, { clearanceMil: clearance, boardMarginMil: boardMargin }).length) {
              clear = false; break;
            }
          }
          if (!clear) continue;
          const joined = atStart
            ? shape.slice().reverse().concat(original.slice(1))
            : original.slice(0, -1).concat(shape);
          const points = simplifyCollinear(joined);
          if (points.length < 2) continue;
          const dirs = [];
          let valid = true;
          for (let i = 1; i < points.length; i++) {
            const d = RP.dirIndexStrict(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
            if (d < 0 || Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]) <= 1e-7) { valid = false; break; }
            dirs.push(d);
          }
          if (!valid) continue;
          for (let i = 1; i < dirs.length; i++) if (turnSteps(dirs[i - 1], dirs[i]) > 1) { valid = false; break; }
          if (valid) return points;
        }
        return null;
      }

      function tryReconnectAllRoutes(curRoutes, duplicate, target) {
        const nextRoutes = curRoutes.map((r) => Object.assign({}, r, { points: r.points.map((p) => p.slice()) }));
        for (const route of nextRoutes) {
          for (const atStart of [true, false]) {
            const endpoint = atStart ? route.points[0] : route.points[route.points.length - 1];
            if (!samePoint(endpoint, duplicate)) continue;
            const merged = mergeEndpoint(route, atStart, duplicate, target);
            if (!merged) return null;
            route.points = merged;
          }
        }
        return nextRoutes;
      }

      function isLegalNewVia(cand) {
        const vr = diaOf(cand) / 2;
        if (cand.x - vr < box.minX + boardMargin || cand.x + vr > box.maxX - boardMargin ||
            cand.y - vr < box.minY + boardMargin || cand.y + vr > box.maxY - boardMargin) return false;
        if (accepted.some((v) => closeVias(v, cand))) return false;
        if (routeGeom.viaViolations(cand, foreignObs, { clearanceMil: clearance }).length) return false;
        return true;
      }

      function searchAltVia(duplicate, keep, radii, dirsN) {
        const awayX = duplicate.x - keep.x, awayY = duplicate.y - keep.y;
        const awayLen = Math.hypot(awayX, awayY) || 1;
        const ux = awayX / awayLen, uy = awayY / awayLen;
        const angles = [];
        for (let k = 0; k < dirsN; k++) {
          const a = (2 * Math.PI * k) / dirsN;
          angles.push({ a, score: Math.cos(a) * ux + Math.sin(a) * uy });
        }
        angles.sort((p, q) => q.score - p.score);
        for (const r of radii) {
          for (const item of angles) {
            const cx = round3(duplicate.x + Math.cos(item.a) * r);
            const cy = round3(duplicate.y + Math.sin(item.a) * r);
            const cand = { net: n, x: cx, y: cy, holeMil: duplicate.holeMil, diameterMil: duplicate.diameterMil };
            if (!isLegalNewVia(cand)) continue;
            const reconnected = tryReconnectAllRoutes(trialRoutes, duplicate, cand);
            if (reconnected) return { via: cand, routes: reconnected };
          }
        }
        return null;
      }

      for (const duplicate of rec.netViaList) {
        const keep = accepted.find((v) => closeVias(v, duplicate));
        if (!keep) { kept.push(duplicate); accepted.push(duplicate); continue; }
        const shiftX = Math.floor((duplicate.x - box.minX) / grid + 1e-9);
        const shiftY = Math.floor((duplicate.y - box.minY) / grid + 1e-9);
        ox = duplicate.x - shiftX * grid;
        oy = duplicate.y - shiftY * grid;
        buildBlocked(n, rec.widthMil, []);
        // 正常同网合并（v5.8 首选路径）
        const mergedRoutes = tryReconnectAllRoutes(trialRoutes, duplicate, keep);
        if (mergedRoutes) {
          trialRoutes = mergedRoutes;
          removedHere++;
          continue;
        }

        // v5.9 阶段 3 三招降级：1) skip_merge -> 2) nudge_via -> 3) relocate_adjacent
        const strategyErrors = {};
        let resolved = false;

        // 招 1：跳过该孔合并（要求孔边净距 >= minSkipHoleGapMil 且不触犯异网间距，防止钻孔重合断钻）
        const hGap = holeGapBetween(duplicate, keep);
        if (allowSkipMerge && hGap >= minSkipHoleGapMil - 1e-6 && routeGeom.viaViolations(duplicate, foreignObs, { clearanceMil: clearance }).length === 0) {
          kept.push(duplicate);
          accepted.push(duplicate);
          const recLog = {
            net: n, strategy: 'skip_merge',
            originalVia: { x: duplicate.x, y: duplicate.y },
            conflictingVia: { x: keep.x, y: keep.y },
            finalVia: { x: duplicate.x, y: duplicate.y },
            holeGapMil: round2(hGap),
            reason: '同网合并改接失败，孔边净距 ' + round2(hGap) + 'mil >= ' + minSkipHoleGapMil + 'mil，降级跳过该孔合并并保留双孔',
          };
          netDegradations.push(recLog);
          viaDedupStats.degraded++;
          viaDedupStats.byStrategy.skip_merge++;
          viaDedupStats.degradations.push(recLog);
          warnings.push('[VIA_DEDUP降级] ' + n + ' 孔(' + duplicate.x + ',' + duplicate.y + ') 采用 skip_merge（孔距 ' + round2(hGap) + 'mil）');
          resolved = true;
        } else {
          strategyErrors.skip_merge = !allowSkipMerge
            ? '调用方禁用 skip_merge'
            : ('孔边净距 ' + round2(hGap) + 'mil < 安全跳过阈值 ' + minSkipHoleGapMil + 'mil 或触犯异网间距');
        }

        // 招 2：微调孔位偏移（4..15mil，8 方向，满足完整 holeToHoleMil + 异网间距 + 45° 合法改接）
        if (!resolved) {
          const nudged = searchAltVia(duplicate, keep, [4, 6, 8, 10, 12, 15], 8);
          if (nudged) {
            trialRoutes = nudged.routes;
            kept.push(nudged.via);
            accepted.push(nudged.via);
            const recLog = {
              net: n, strategy: 'nudge_via',
              originalVia: { x: duplicate.x, y: duplicate.y },
              conflictingVia: { x: keep.x, y: keep.y },
              finalVia: { x: nudged.via.x, y: nudged.via.y },
              offsetMil: round2(Math.hypot(nudged.via.x - duplicate.x, nudged.via.y - duplicate.y)),
              reason: '同网合并与跳过均不可行，已微调孔位偏移至 (' + nudged.via.x + ',' + nudged.via.y + ') 满足 ' + holeToHoleMil + 'mil 孔距与合法 45° 改接',
            };
            netDegradations.push(recLog);
            viaDedupStats.degraded++;
            viaDedupStats.byStrategy.nudge_via++;
            viaDedupStats.degradations.push(recLog);
            warnings.push('[VIA_DEDUP降级] ' + n + ' 孔(' + duplicate.x + ',' + duplicate.y + ') 采用 nudge_via -> (' + nudged.via.x + ',' + nudged.via.y + ')');
            resolved = true;
          } else {
            strategyErrors.nudge_via = '4..15mil 微调范围内无满足孔距/异网间距/45°改接的合法孔位';
          }
        }

        // 招 3：换相邻合法孔位（18..40mil × 16 方向）
        if (!resolved) {
          const relocated = searchAltVia(duplicate, keep, [18, 22, 26, 30, 35, 40], 16);
          if (relocated) {
            trialRoutes = relocated.routes;
            kept.push(relocated.via);
            accepted.push(relocated.via);
            const recLog = {
              net: n, strategy: 'relocate_adjacent',
              originalVia: { x: duplicate.x, y: duplicate.y },
              conflictingVia: { x: keep.x, y: keep.y },
              finalVia: { x: relocated.via.x, y: relocated.via.y },
              offsetMil: round2(Math.hypot(relocated.via.x - duplicate.x, relocated.via.y - duplicate.y)),
              reason: '微调失败后已换至相邻合法孔位 (' + relocated.via.x + ',' + relocated.via.y + ')，满足全部孔距与间距约束',
            };
            netDegradations.push(recLog);
            viaDedupStats.degraded++;
            viaDedupStats.byStrategy.relocate_adjacent++;
            viaDedupStats.degradations.push(recLog);
            warnings.push('[VIA_DEDUP降级] ' + n + ' 孔(' + duplicate.x + ',' + duplicate.y + ') 采用 relocate_adjacent -> (' + relocated.via.x + ',' + relocated.via.y + ')');
            resolved = true;
          } else {
            strategyErrors.relocate_adjacent = '18..40mil 邻域内无合法换层孔位';
          }
        }

        if (!resolved) {
          mergeError = '同网孔距 <' + holeToHoleMil + 'mil 改接失败，且三招降级（skip_merge / nudge_via / relocate_adjacent）全部失败';
          failedMeta = {
            via: { x: duplicate.x, y: duplicate.y },
            conflictingVia: { x: keep.x, y: keep.y },
            attemptedStrategies: ['skip_merge', 'nudge_via', 'relocate_adjacent'],
            strategyErrors,
          };
          break;
        }
      }
      if (mergeError) {
        rec.ok = false;
        rec.failedItem = Object.assign({
          net: n, code: 'VIA_DEDUP_CONFLICT',
          reason: mergeError + '；已明确标 failed 并留痕（未静默撤回）',
        }, failedMeta || {});
        viaDedupStats.failed++;
        continue;
      }
      rec.netRoutes = trialRoutes;
      rec.netViaList = kept;
      rec.solvedItem.viaCount = kept.length;
      if (netDegradations.length) rec.solvedItem.viaDedupDegradations = netDegradations;
      let length = 0, turns = 0;
      for (const r of rec.netRoutes) { length += polylineLength(r.points); turns += Math.max(0, r.points.length - 2); }
      rec.solvedItem.lengthMil = round2(length);
      rec.solvedItem.turns = turns;
      rec.solvedItem.segments = rec.netRoutes.length;
      viaDedupStats.removed += removedHere;
      canonicalByNet.set(n, accepted);
    }
  }

  // v5.9 阶段 2：输出前逐网三修（同网合并/去重/135°改顺/弱接头、非 45° 严格拦截、微短桩 <1mil 吸附）+ 自检门禁
  let postprocessStats = null;
  if (!legacyV56 && opts.postprocess !== false) {
    postprocessStats = { anglesRepaired: 0, microStubsSnapped: 0, overlapsMerged: 0, acutesSmoothed: 0, weakJunctionsFixed: 0, rejected: 0 };
    const otherRoutesOf = (skipNet) => {
      const out = [];
      for (const m of order) {
        if (m === skipNet) continue;
        const r = recs.get(m);
        if (r && r.ok) for (const rt of r.netRoutes) out.push(rt);
      }
      return out;
    };
    const otherViasOf = (skipNet) => {
      const out = baseExistVias.slice();
      for (const m of order) {
        if (m === skipNet) continue;
        const r = recs.get(m);
        if (r && r.ok) for (const v of r.netViaList) out.push(v);
      }
      return out;
    };
    for (const n of order) {
      const rec = recs.get(n);
      if (!rec || !rec.ok) continue;
      const netPads = pads.filter((p) => p && p.net === n);
      const obstacles = {
        pads,
        lines: baseExistLines,
        vias: otherViasOf(n),
        keepouts,
        boardBox: box,
        routes: otherRoutesOf(n),
      };
      const pp = RP.postprocessNet(n, rec.netRoutes, rec.netViaList, netPads, obstacles, {
        layers,
        clearanceMil: clearance,
        boardMarginMil: boardMargin,
        microStubThresholdMil: num(opts.microStubThresholdMil, 1.0),
      });
      postprocessStats.anglesRepaired += pp.actions.anglesRepaired;
      postprocessStats.microStubsSnapped += pp.actions.microStubsSnapped;
      postprocessStats.overlapsMerged += pp.actions.overlapsMerged;
      postprocessStats.acutesSmoothed += pp.actions.acutesSmoothed;
      postprocessStats.weakJunctionsFixed += pp.actions.weakJunctionsFixed;
      if (!pp.ok) {
        rec.ok = false;
        rec.failedItem = { net: n, code: pp.code, reason: pp.reason, audit: pp.audit };
        postprocessStats.rejected++;
        continue;
      }
      rec.netRoutes = pp.routes;
      let length = 0, turns = 0;
      for (const r of rec.netRoutes) { length += polylineLength(r.points); turns += Math.max(0, r.points.length - 2); }
      rec.solvedItem.lengthMil = round2(length);
      rec.solvedItem.turns = turns;
      rec.solvedItem.segments = rec.netRoutes.length;
    }
  }

  // ---- 把状态物化回 v3.5 的返回数组（形状不变） ----
  routes.length = 0; vias.length = 0; solved.length = 0; failed.length = 0;
  for (const f of earlyFails) failed.push(f);
  for (const n of order) {
    const rec = recs.get(n);
    if (!rec) continue;
    if (rec.ok) {
      for (const r of rec.netRoutes) routes.push(r);
      for (const v of rec.netViaList) vias.push(v);
      solved.push(rec.solvedItem);
    } else failed.push(rec.failedItem);
  }

  // v5.9 阶段 6：可选圆弧转弯（默认关闭，关闭时输出与 5.8.1 逐段一致）
  let arcReport = null;
  const arcRequested = !legacyV56 && (opts.arcRouting === true || (Array.isArray(opts.arcNetClasses) && opts.arcNetClasses.length > 0));
  if (arcRequested && routes.length) {
    const arcRes = routeArc.applyArcRouting(routes, {
      pads, lines: baseExistLines, vias: baseExistVias.concat(vias), keepouts, boardBox: box,
    }, {
      arcRouting: opts.arcRouting === true,
      arcNetClasses: opts.arcNetClasses,
      arcRadiusMil: num(opts.arcRadiusMil, 20),
      clearanceMil: clearance,
      boardMarginMil: boardMargin,
      classOf,
    });
    routes.length = 0;
    for (const r of arcRes.routes) routes.push(r);
    arcReport = arcRes.report;
    // 同步 solved 长度与圆弧计数（按实际直段+圆弧弧长）
    const byNet = new Map();
    for (const r of routes) {
      if (!byNet.has(r.net)) byNet.set(r.net, []);
      byNet.get(r.net).push(r);
    }
    for (const s of solved) {
      const own = byNet.get(s.net) || [];
      let len = 0, arcs = 0;
      for (const r of own) {
        if (Array.isArray(r.primitives) && r.primitives.length) {
          for (const pr of r.primitives) {
            len += pr.type === 'arc' ? pr.arcLengthMil : Math.hypot(pr.to[0] - pr.from[0], pr.to[1] - pr.from[1]);
            if (pr.type === 'arc') arcs++;
          }
        } else {
          len += polylineLength(r.points);
        }
      }
      s.lengthMil = round2(len);
      if (arcs > 0) s.arcCount = arcs;
    }
    if (arcReport && arcReport.fallbackCount > 0) {
      warnings.push('圆弧走线有 ' + arcReport.fallbackCount + ' 处转角因间距/直段约束自动退回 45°（详见 arcReport.fallbacks）。');
    }
  }

  // v5.8：失败必须能定位到真实边，并只引用幽灵路径实际找到的挡路网；无证据时不伪造 blocker。
  if (!legacyV56) {
    for (const item of failed) {
      if (!item || typeof item !== 'object') continue;
      const rec = recs.get(item.net);
      if (!item.where) {
        if (rec && rec.failWhere) item.where = rec.failWhere;
        else {
          const req = netReqs.find((r) => String(r.net || '') === String(item.net || '')) || {};
          let a = req.from || null, b = req.to || null;
          if ((!a || !b) && Array.isArray(req.waypoints) && req.waypoints.length >= 2) {
            a = a || req.waypoints[0]; b = b || req.waypoints[req.waypoints.length - 1];
          }
          if (!a || !b) {
            const ts = pads.filter((p) => p.net === item.net);
            a = a || ts[0] || null; b = b || ts[1] || null;
          }
          item.where = whereBetween(a, b, layers[0]);
        }
      }
      const withBlockers = ripHistory.filter((h) => h.trigger === item.net && Array.isArray(h.blockers) && h.blockers.length);
      const ripUpNets = withBlockers.length ? withBlockers[withBlockers.length - 1].blockers.slice() : [];
      item.suggestedFix = {
        action: ripUpNets.length ? 'ripUpAndReroute' : 'manualReview',
        ripUpNets,
        manualAction: ripUpNets.length
          ? '优先拆除并顺序重布建议网；仍失败则人工调整瓶颈层/逃逸通道，禁止降低 clearance。'
          : '未找到可证实的挡路普通网；请人工检查端点、逃逸、板框/禁布和关键铜，或显式调整 guided waypoints。',
      };
    }
  }

  // v5.7：只输出伴随回流地孔建议，不把它们混入 vias，也不触碰画布。
  let suggestedReturnVias = null, returnViaMissing = null;
  if (!legacyV56 && opts.returnViaSuggestions !== false && opts.returnVia !== false && opts.suggestReturnVias !== false) {
    suggestedReturnVias = [];
    returnViaMissing = [];
    const maxReturnDist = Math.max(grid, num(opts.returnViaMaxDistMil, 80));
    const minNormalVias = Math.max(1, Math.floor(num(opts.returnViaMinSignalVias, 2)));
    const returnHole = Math.max(1, num(opts.returnViaHoleMil, viaHoleMil));
    const returnDiameter = Math.max(returnHole + 2, num(opts.returnViaDiameterMil, viaDiameterMil));
    const returnRadius = returnDiameter / 2;
    const holeToHole = Math.max(0, num(opts.returnViaHoleToHoleMil, 10));
    const grounds = Array.from(new Set(pads.filter((p) => classOf(p.net) === 'ground').map((p) => String(p.net))));
    const explicitGround = opts.returnViaGroundNet || ctx.returnViaGroundNet || ctx.groundNet || null;
    const groundNet = explicitGround ? String(explicitGround) : (grounds.includes('GND') ? 'GND' : (grounds.length === 1 ? grounds[0] : null));
    const allViasForClearance = baseExistVias.concat(vias);
    const allLinesForClearance = baseExistLines.slice();
    for (const r of routes) for (let i = 1; i < r.points.length; i++) {
      allLinesForClearance.push({ net: r.net, layer: r.layer, x1: r.points[i - 1][0], y1: r.points[i - 1][1], x2: r.points[i][0], y2: r.points[i][1], width: r.widthMil });
    }
    function rectDistance(x, y, minX, minY, maxX, maxY) {
      const dx = Math.max(minX - x, 0, x - maxX), dy = Math.max(minY - y, 0, y - maxY);
      return Math.hypot(dx, dy);
    }
    function legalReturnVia(x, y) {
      if (x - returnRadius < box.minX + boardMargin || x + returnRadius > box.maxX - boardMargin ||
          y - returnRadius < box.minY + boardMargin || y + returnRadius > box.maxY - boardMargin) return false;
      for (const p of pads) {
        const hw = num(p.width, 20) / 2, hh = num(p.height, 20) / 2;
        if (rectDistance(x, y, p.x - hw, p.y - hh, p.x + hw, p.y + hh) < returnRadius + clearance - 0.01) return false;
      }
      for (const ln of allLinesForClearance) {
        if (ln.net && ln.net === groundNet) continue;
        const need = returnRadius + num(ln.width, 6) / 2 + clearance - 0.01;
        if (distToSegmentSq(x, y, ln.x1, ln.y1, ln.x2, ln.y2) < need * need) return false;
      }
      for (const ov of allViasForClearance.concat(suggestedReturnVias)) {
        const dx = x - ov.x, dy = y - ov.y, d2 = dx * dx + dy * dy;
        const otherHole = num(ov.holeMil, num(ov.hole, 12));
        const otherDia = num(ov.diameterMil, num(ov.diameter, 20));
        // v5.7：伴随回流地孔与任何既有多层通孔（含其它回流建议孔）必须同时满足
        // 孔边到孔边 ≥ holeToHole 与铜边到铜边 ≥ clearance，避免建议孔彼此/与信号孔重叠。
        const h2hNeed = (returnHole + otherHole) / 2 + holeToHole + clearance - 0.01;
        const copperNeed = returnRadius + otherDia / 2 + clearance - 0.01;
        const need = Math.max(h2hNeed, copperNeed);
        if (d2 < need * need) return false;
      }
      for (const nk of keepoutMeta) {
        if (!routeDrc.keepoutAppliesTo(nk, 'via', null)) continue;
        if (routeDrc.pointToPolygonDist(x, y, nk.points) < returnRadius + clearance - 0.01) return false;
      }
      return true;
    }
    const eligibleVias = vias.filter((v) => {
      const rec = recs.get(v.net);
      if (!rec || !rec.ok) return false;
      if (rec.isGuided || busGroupOf.has(v.net) || !isOrdinaryClass(rec.cls)) return true;
      return rec.solvedItem.viaCount >= minNormalVias;
    });
    for (const sv of eligibleVias) {
      let found = null;
      if (groundNet) {
        const step = Math.max(1, num(opts.returnViaGridMil, 5));
        for (let r = step; r <= maxReturnDist + 1e-6 && !found; r += step) {
          for (let k = 0; k < 16; k++) {
            const a = 2 * Math.PI * k / 16;
            const x = round3(sv.x + Math.cos(a) * r), y = round3(sv.y + Math.sin(a) * r);
            if (!legalReturnVia(x, y)) continue;
            found = {
              x, y, groundNet, signalNet: sv.net,
              signalVia: { x: sv.x, y: sv.y },
              distanceMil: round2(Math.hypot(x - sv.x, y - sv.y)),
              holeMil: returnHole, diameterMil: returnDiameter,
            };
            break;
          }
        }
      }
      if (found) suggestedReturnVias.push(found);
      else returnViaMissing.push({
        code: 'returnViaMissing', net: sv.net, groundNet: groundNet || null,
        signalVia: { x: sv.x, y: sv.y }, maxDistMil: maxReturnDist,
        reason: groundNet ? 'no-legal-position' : (grounds.length > 1 ? 'ambiguous-ground-net' : 'no-ground-net'),
      });
    }
    if (returnViaMissing.length) warnings.push('有 ' + returnViaMissing.length + ' 个信号过孔在 ' + maxReturnDist + 'mil 内无合法伴随回流地孔位置；详见 returnViaMissing，未自动落孔。');
  }

  const ripUpStats = {
    enabled: ripUpOn,
    detourRatioLimit: ripUpDetourRatio,
    maxRounds: ripUpRounds,
    maxBlockers: ripUpMaxBlockers,
    attempts: ripAttempts,
    accepted: ripAccepted,
    rolledBack: ripRolledBack,
    history: ripHistory,
  };

  const stats = {
    elapsedMs: Math.round((nowMs() - tStart) * 10) / 10,
    ripUp: ripUpStats,
    gridMil: grid, nx, ny, layers: L,
    astarCalls, expansions: totalExpansions, heapPushes,
    solved: solved.length, guidedSolved: solved.filter((s) => s.guided).length, failed: failed.length, manualRequired: manualRequired.length,
    heuristicWeight: w,
  };
  if (viaDedupStats) stats.dedup = viaDedupStats;
  if (postprocessStats) stats.postprocess = postprocessStats;
  if (gridCropInfo) stats.gridCrop = gridCropInfo;
  if (hasInnerPlanes && !legacyV56) {
    const innerSet = new Set(innerPlaneLayerIds);
    const usedInnerLayers = new Set();
    let innerSignalSegments = 0;
    for (const r of routes) {
      if (innerSet.has(Number(r.layer))) {
        usedInnerLayers.add(Number(r.layer));
        innerSignalSegments += Math.max(0, (r.points ? r.points.length : 0) - 1);
      }
    }
    stats.innerLayerPolicy = {
      copperLayers: L,
      defaultPlaneLayers: innerPlaneLayerIds.slice(),
      innerSignalRoutingAllowed: allowInnerSignalRouting,
      usedInnerSignalLayers: Array.from(usedInnerLayers).sort((a, b) => a - b),
      innerSignalSegments,
    };
  }
  if (negotiationOn) {
    const last = negotiationRoundStats[negotiationRoundStats.length - 1];
    stats.negotiation = {
      rounds: negotiationRoundStats.length,
      historyCells: last ? last.historyCells : 0,
      maxHistory: last ? last.maxHistory : 0,
      accepted: negotiationRoundStats.filter((r) => r.accepted).length,
      rolledBack: negotiationRoundStats.filter((r) => !r.accepted).length,
      historyWeight, presentPenaltyMil: presentPenalty, historyIncrement,
      roundStats: negotiationRoundStats,
    };
  }
  if (suggestedReturnVias) stats.returnVia = { suggested: suggestedReturnVias.length, missing: returnViaMissing.length, maxDistMil: Math.max(grid, num(opts.returnViaMaxDistMil, 80)) };
  if (arcReport) stats.arc = {
    enabled: true, arcsGenerated: arcReport.arcsGenerated,
    bendsBefore: arcReport.bendsBefore, bendsAfter45: arcReport.bendsAfter45,
    fallbackCount: arcReport.fallbackCount, violationsAfter: arcReport.violationsAfter,
  };
  if (opts._multiStrategyAttempt || inp._multiStrategyAttempt) stats.routeOrder = order.slice();

  const out = {
    ok: failed.length === 0 && manualRequired.length === 0,
    tool: 'pcb_route_solve',
    message: '候选 routes/vias 已生成；落线前必须 pcb_route dryRun:true 校验并人工确认，禁止直接 confirmed 落线。',
    routes, vias, solved, manualRequired, failed, warnings, stats,
    busReport,
  };
  if (arcReport) out.arcReport = arcReport;
  if (netClassOverrides.length) out.netClassOverrides = netClassOverrides;
  if (suggestedReturnVias) { out.suggestedReturnVias = suggestedReturnVias; out.returnViaMissing = returnViaMissing; }
  return out;
}

// ---------- v5.5 #6a：自动空间聚类分批 + routeContext 走廊裁剪求解 ----------
function solveBatched(input) {
  const t0 = nowMs();
  const inp = input || {};
  const ctx = inp.routeContext || inp.context || inp || {};
  const profRouting = (inp.profile && inp.profile.routing && typeof inp.profile.routing === 'object') ? inp.profile.routing : {};
  const opts = Object.assign({ batchSize: 20, cropMarginMil: 300 }, profRouting, inp.options || {});
  const legacyV56 = opts.negotiation === false;
  const batchSize = Math.max(2, Math.floor(num(opts.batchSize, 20)));
  const cropMargin = Math.max(80, num(opts.cropMarginMil, 300));

  const pads = Array.isArray(ctx.pads) ? ctx.pads : [];
  const existLines = (Array.isArray(ctx.lines) ? ctx.lines : []).slice();
  const existVias = (Array.isArray(ctx.vias) ? ctx.vias : []).slice();
  const keepouts = Array.isArray(ctx.keepouts) ? ctx.keepouts : [];
  const padExits = Array.isArray(ctx.padExits) ? ctx.padExits : [];

  const guidedList = Array.isArray(inp.guidedRoutes) ? inp.guidedRoutes : [];
  let rawNets = [];
  if (Array.isArray(inp.nets) && inp.nets.length) rawNets = inp.nets.map((n) => (typeof n === 'string' ? { net: n } : n));
  else if (Array.isArray(inp.netNames) && inp.netNames.length) rawNets = inp.netNames.map((n) => ({ net: n }));
  else if (Array.isArray(inp.routingNets) && inp.routingNets.length) rawNets = inp.routingNets.map((n) => ({ net: n }));

  const busGroupDefs = (Array.isArray(inp.busGroups) ? inp.busGroups : (Array.isArray(opts.busGroups) ? opts.busGroups : []));
  const busNetSet = new Set();
  for (const g of busGroupDefs) for (const n of (g.nets || g.netNames || [])) busNetSet.add(String(n));

  // 计算每网空间重心（按主轴排序聚簇），保证同空间走廊内的网在同一批求解
  const netCentroid = (req) => {
    const pts = [];
    if (req.from) pts.push(req.from);
    if (req.to) pts.push(req.to);
    if (Array.isArray(req.waypoints)) {
      for (const w of req.waypoints) pts.push(Array.isArray(w) ? { x: Number(w[0]), y: Number(w[1]) } : w);
    }
    if (!pts.length) {
      for (const p of pads) if (p.net === req.net) pts.push(p);
    }
    if (!pts.length) return { cx: 0, cy: 0, minX: 0, maxX: 0, minY: 0, maxY: 0 };
    const xs = pts.map((p) => num(p.x, 0)), ys = pts.map((p) => num(p.y, 0));
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    return { cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, minX, maxX, minY, maxY };
  };

  // 构建批次：1) guidedRoutes 单独优先批；2) busGroups 每组保持不拆；3) 其余网按空间分批
  const batches = [];
  if (guidedList.length) batches.push({ kind: 'guided', guidedRoutes: guidedList, nets: [], busGroups: [] });
  if (busGroupDefs.length) {
    const busNetReqs = rawNets.filter((r) => busNetSet.has(String(r.net || '')));
    if (busNetReqs.length) batches.push({ kind: 'bus', guidedRoutes: [], nets: busNetReqs, busGroups: busGroupDefs });
  }
  const restNets = rawNets.filter((r) => !busNetSet.has(String(r.net || '')));
  if (restNets.length) {
    const withPos = restNets.map((r) => ({ req: r, pos: netCentroid(r) }));
    const spanX = Math.max(...withPos.map((w) => w.pos.cx)) - Math.min(...withPos.map((w) => w.pos.cx));
    const spanY = Math.max(...withPos.map((w) => w.pos.cy)) - Math.min(...withPos.map((w) => w.pos.cy));
    withPos.sort((a, b) => (spanX >= spanY ? (a.pos.cx - b.pos.cx || a.pos.cy - b.pos.cy) : (a.pos.cy - b.pos.cy || a.pos.cx - b.pos.cx)));
    for (let i = 0; i < withPos.length; i += batchSize) {
      batches.push({ kind: 'signal', guidedRoutes: [], nets: withPos.slice(i, i + batchSize).map((w) => w.req), busGroups: [] });
    }
  }
  if (!batches.length) return solve(Object.assign({}, inp, { _inBatch: true }));

  const accLines = existLines.slice();
  const accVias = existVias.slice();
  const allRoutes = [], allVias = [], allSolved = [], allManual = [], allFailed = [], allWarnings = [];
  const allSuggestedReturnVias = [], allReturnViaMissing = [];
  let hasReturnViaSuggestions = false, hasNegotiation = false, returnViaMaxDistMil = null;
  const negotiationTotals = {
    rounds: 0, historyCells: 0, maxHistory: 0, accepted: 0, rolledBack: 0,
    historyWeight: null, presentPenaltyMil: null, historyIncrement: null, roundStats: [],
  };
  const batchStats = [];
  let busReport = null;

  for (let bi = 0; bi < batches.length; bi++) {
    const b = batches[bi];
    const bNets = new Set(b.nets.map((r) => String(r.net || '')).concat(b.guidedRoutes.map((g) => String(g.net || ''))));
    // 计算本批包围盒并外扩 cropMargin 裁剪障碍物（减少无关焊盘/线段扫描）
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    const expandPt = (x, y) => { if (isFinite(x) && isFinite(y)) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; } };
    for (const r of b.nets.concat(b.guidedRoutes)) {
      if (r.from) expandPt(r.from.x, r.from.y);
      if (r.to) expandPt(r.to.x, r.to.y);
      if (Array.isArray(r.waypoints)) for (const w of r.waypoints) expandPt(Array.isArray(w) ? w[0] : w.x, Array.isArray(w) ? w[1] : w.y);
    }
    for (const p of pads) if (bNets.has(p.net)) expandPt(p.x, p.y);

    let cropPads = pads, cropLines = accLines, cropVias = accVias, cropKeepouts = keepouts, cropExits = padExits;
    let cropBoardBox = ctx.boardBox || ctx.outline || (ctx.board && ctx.board.boardBox) || null;
    if (isFinite(minX)) {
      const cMinX = minX - cropMargin, cMaxX = maxX + cropMargin, cMinY = minY - cropMargin, cMaxY = maxY + cropMargin;
      cropPads = pads.filter((p) => bNets.has(p.net) || (p.x >= cMinX && p.x <= cMaxX && p.y >= cMinY && p.y <= cMaxY));
      cropLines = accLines.filter((l) => Math.max(l.x1, l.x2) >= cMinX && Math.min(l.x1, l.x2) <= cMaxX && Math.max(l.y1, l.y2) >= cMinY && Math.min(l.y1, l.y2) <= cMaxY);
      cropVias = accVias.filter((v) => v.x >= cMinX && v.x <= cMaxX && v.y >= cMinY && v.y <= cMaxY);
      cropKeepouts = legacyV56
        ? keepouts.filter((k) => k.x2 >= cMinX && k.x1 <= cMaxX && k.y2 >= cMinY && k.y1 <= cMaxY)
        : keepouts.filter((k) => {
          const nk = routeDrc.normalizeKeepout(k);
          return nk ? (nk.maxX >= cMinX && nk.minX <= cMaxX && nk.maxY >= cMinY && nk.minY <= cMaxY) : true;
        });
      cropExits = padExits.filter((e) => bNets.has(e.net) || (e.x >= cMinX && e.x <= cMaxX && e.y >= cMinY && e.y <= cMaxY));
      if (!legacyV56 && cropBoardBox && typeof cropBoardBox.minX === 'number') {
        const clamped = {
          minX: Math.max(cropBoardBox.minX, cMinX),
          minY: Math.max(cropBoardBox.minY, cMinY),
          maxX: Math.min(cropBoardBox.maxX, cMaxX),
          maxY: Math.min(cropBoardBox.maxY, cMaxY),
        };
        if (clamped.maxX > clamped.minX + 40 && clamped.maxY > clamped.minY + 40) cropBoardBox = clamped;
      }
    }

    const sub = solve({
      _inBatch: true,
      routeContext: Object.assign({}, ctx, { boardBox: cropBoardBox, pads: cropPads, lines: cropLines, vias: cropVias, keepouts: cropKeepouts, padExits: cropExits }),
      guidedRoutes: b.guidedRoutes,
      nets: b.nets,
      busGroups: b.busGroups,
      profile: inp.profile,
      netClass: inp.netClass,
      options: Object.assign({}, opts, { autoBatch: false }),
    });

    for (const r of sub.routes) {
      allRoutes.push(r);
      for (let i = 1; i < r.points.length; i++) {
        accLines.push({ net: r.net, layer: r.layer, x1: r.points[i - 1][0], y1: r.points[i - 1][1], x2: r.points[i][0], y2: r.points[i][1], width: r.widthMil });
      }
    }
    for (const v of sub.vias) {
      allVias.push(v);
      accVias.push({ net: v.net, x: v.x, y: v.y, hole: v.holeMil, diameter: v.diameterMil });
    }
    for (const s of sub.solved) allSolved.push(s);
    for (const m of sub.manualRequired) allManual.push(m);
    for (const f of sub.failed) allFailed.push(f);
    for (const w of sub.warnings) if (allWarnings.indexOf(w) < 0) allWarnings.push(w);
    if (sub.suggestedReturnVias) {
      hasReturnViaSuggestions = true;
      if (sub.stats && sub.stats.returnVia && returnViaMaxDistMil == null) returnViaMaxDistMil = sub.stats.returnVia.maxDistMil;
      for (const v of sub.suggestedReturnVias) allSuggestedReturnVias.push(v);
      for (const m of sub.returnViaMissing || []) allReturnViaMissing.push(m);
    }
    if (sub.stats && sub.stats.negotiation) {
      const n = sub.stats.negotiation;
      hasNegotiation = true;
      negotiationTotals.rounds += n.rounds || 0;
      negotiationTotals.historyCells += n.historyCells || 0;
      negotiationTotals.maxHistory = Math.max(negotiationTotals.maxHistory, n.maxHistory || 0);
      negotiationTotals.accepted += n.accepted || 0;
      negotiationTotals.rolledBack += n.rolledBack || 0;
      if (negotiationTotals.historyWeight == null) {
        negotiationTotals.historyWeight = n.historyWeight;
        negotiationTotals.presentPenaltyMil = n.presentPenaltyMil;
        negotiationTotals.historyIncrement = n.historyIncrement;
      }
      for (const r of n.roundStats || []) negotiationTotals.roundStats.push({ batch: bi + 1, round: r.round, accepted: r.accepted, historyCells: r.historyCells, maxHistory: r.maxHistory });
    }
    if (sub.busReport) busReport = sub.busReport;

    const bStat = {
      batch: bi + 1, kind: b.kind, nets: bNets.size,
      croppedPads: cropPads.length, totalPads: pads.length,
      solved: sub.solved.length, failed: sub.failed.length,
      elapsedMs: sub.stats ? sub.stats.elapsedMs : 0,
    };
    if (!legacyV56) bStat.gridMil = sub.stats ? sub.stats.gridMil : num(opts.gridMil, 5);
    batchStats.push(bStat);
  }

  const maxBatchGrid = batchStats.reduce((m, s) => Math.max(m, num(s.gridMil, 5)), 0) || num(opts.gridMil, 5);
  const stats = {
    elapsedMs: Math.round((nowMs() - t0) * 10) / 10,
    autoBatch: true, batchSize, cropMarginMil: cropMargin,
    batches: batchStats,
    solved: allSolved.length, guidedSolved: allSolved.filter((s) => s.guided).length,
    failed: allFailed.length, manualRequired: allManual.length,
  };
  if (!legacyV56) stats.gridMil = maxBatchGrid;
  if (hasNegotiation) stats.negotiation = negotiationTotals;
  if (hasReturnViaSuggestions) stats.returnVia = {
    suggested: allSuggestedReturnVias.length, missing: allReturnViaMissing.length,
    maxDistMil: returnViaMaxDistMil == null ? Math.max(1, num(opts.returnViaMaxDistMil, 80)) : returnViaMaxDistMil,
  };
  const out = {
    ok: allFailed.length === 0 && allManual.length === 0,
    tool: 'pcb_route_solve',
    message: '候选 routes/vias 已分批裁剪生成（共 ' + batches.length + ' 批）；落线前必须 pcb_route dryRun:true 校验并人工确认，禁止直接 confirmed 落线。',
    routes: allRoutes, vias: allVias, solved: allSolved, manualRequired: allManual, failed: allFailed, warnings: allWarnings,
    stats,
    busReport,
  };
  const batchClassOverrides = allSolved.concat(allManual).filter((x) => x.classOverride).map((x) => ({ net: x.net, class: x.class, classSource: x.classSource, classOverride: x.classOverride }));
  if (batchClassOverrides.length) out.netClassOverrides = batchClassOverrides;
  if (hasReturnViaSuggestions) { out.suggestedReturnVias = allSuggestedReturnVias; out.returnViaMissing = allReturnViaMissing; }
  return out;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { solve, solveBatched, shouldAutoMultiStrategy, classifyNet, classifyNetDetailed, dirIndex, turnSteps, connectorShapes, simplifyCollinear };
}
if (typeof require !== 'undefined' && typeof module !== 'undefined' && require.main === module) {
  const fs = require('fs');
  const file = process.argv[2];
  const raw = file ? fs.readFileSync(file, 'utf8') : fs.readFileSync(0, 'utf8');
  const input = JSON.parse(raw);
  process.stdout.write(JSON.stringify(solve(input), null, 2) + '\n');
}
