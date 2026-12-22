// route_benchmark.js — lceda-pro skill 的离线布线求解器基准（合成板）
//
// 运行（node 直接跑，不依赖嘉立创画布）：
//   node scripts/test/route_benchmark.js
//   node scripts/test/route_benchmark.js --json
//   node scripts/test/route_benchmark.js --repeat 5
//   node scripts/test/route_benchmark.js --solver path/to/pcb_route_solve.js
//
// 5 块固定合成板（v3.7 起）：simple-signal（简单信号板）/ dense-mcu（密引脚 MCU 板）/
// keepout-antenna（带禁布/天线板）/ congested-2layer（双层拥塞板）/
// sdram-4layer（SDRAM 4 层高速总线板：16 DQ + 8 地址线 + 差分时钟）。
// SDRAM 板用 busGroup（options.busGroups + allowBusGroup:true）；v3.6 会忽略/不识别这两个新键，
// 因此同一份固定输入可同时跑 v3.6 基线（时钟仍 manualRequired）与 v3.7。
// 每块板用固定的 routeContext 输入（焊盘带 width/height/layerIds、按名字分类的
// 网络、板框 boardBox、keepouts），不随机、不联网、不调任何 eda.* API。
//
// 输出每块板：布通网数/总网数、过孔数、总走线长（mil）、弯折数、耗时（ms）、
// 独立校验器结果：45° 段方向违规、>45° 转角、零长度段、连通性、pad / via
// clearance 采样违规数。
//
// 校验器是独立实现的，不调用求解器内部函数；clearance 采样按 1mil 步长
// （pad）和 16 点 via 圆周（via）。数字越小越好。
'use strict';

const path = require('path');
const { performance } = require('perf_hooks');

const DEFAULT_SOLVER = path.join(__dirname, '..', 'js', 'pcb_route_solve.js');
let solve = require(DEFAULT_SOLVER).solve;
let classifyNet = require(DEFAULT_SOLVER).classifyNet || (() => 'signal');

// v5.3 固定基准参数：默认开启严格过孔间距校验（viaClearanceStrict:true）与分层启发式加速。
const BASE_OPTIONS = {
  gridMil: 5, clearanceMil: 6, layers: [1, 2],
  viaPenaltyMil: 180, turnPenaltyMil: 25,
  bottomCostFactor: 1.6, nearObstaclePenaltyMil: 3,
  maxExpansions: 500000, heuristicWeight: 1.25,
  viaClearanceStrict: true,
};

function pad(designator, padNumber, net, x, y, w, h, layer, layerIds) {
  const ids = layerIds || (Number(layer) === 12 ? [1, 2] : [Number(layer || 1)]);
  return {
    designator, padNumber: String(padNumber), net,
    x, y, width: w, height: h,
    layer: layer == null ? 1 : layer,
    layerIds: ids,
  };
}

function board(id, name, description, ctx, nets, options) {
  return {
    id, name, description,
    input: { routeContext: ctx, nets, options: Object.assign({}, BASE_OPTIONS, options || {}) },
  };
}

// ---------------------------------------------------------------------------
// 1) 简单信号板：8 条左右直连的普通信号网 + 2 个关键网焊盘（GND / 3V3）
// ---------------------------------------------------------------------------
function buildSimpleSignal() {
  const W = 1600, H = 1000;
  const pads = [], nets = [];
  const ys = [150, 250, 350, 450, 550, 650, 750, 850];
  const offs = [-20, 20, -30, 30, -20, 20, -30, 30];
  for (let i = 0; i < 8; i++) {
    const net = 'SIG' + (i + 1);
    nets.push({ net, widthMil: 8 });
    pads.push(pad('RA' + i, '1', net, 120, ys[i], 30, 30, 1, [1]));
    pads.push(pad('RB' + i, '1', net, 1480, ys[i] + offs[i], 30, 30, 1, [1]));
  }
  // 关键网焊盘：用来验证网络分类（不进 nets 请求；是普通的障碍焊盘）
  pads.push(pad('TP1', '1', 'GND', 800, 300, 44, 44, 12, [1, 2]));
  pads.push(pad('TP2', '1', '3V3', 800, 620, 44, 44, 12, [1, 2]));
  return board('simple-signal', '简单信号板',
    '8 条直连信号网 + 2 个关键网障碍焊盘（GND/3V3），无禁布区',
    { boardBox: { minX: 0, minY: 0, maxX: W, maxY: H }, pads, lines: [], vias: [], keepouts: [], padExits: [] },
    nets, {});
}

// ---------------------------------------------------------------------------
// 2) 密引脚 MCU 板：U1 = 2 排 × 12 个 0.5mm 间距(20mil)引脚，接 16 脚排针 H1
// ---------------------------------------------------------------------------
function buildDenseMcu() {
  const W = 1800, H = 1200;
  const pads = [], nets = [];
  const pitch = 20;
  for (let i = 0; i < 12; i++) { // 上排 1..12，下排 13..24
    pads.push(pad('U1', i + 1, 'NC_' + i, 300 + i * pitch, 420, 12, 12, 1, [1]));
    pads.push(pad('U1', i + 13, 'NC_' + (i + 12), 300 + i * pitch, 620, 12, 12, 1, [1]));
  }
  // 让第一排第二排的前 8 个引脚各带一个普通信号网，其余为 NC（仍是障碍）
  for (let i = 0; i < 8; i++) {
    pads.find((p) => p.designator === 'U1' && p.padNumber === String(i + 1)).net = 'MCU_T' + i;
    pads.find((p) => p.designator === 'U1' && p.padNumber === String(i + 13)).net = 'MCU_B' + i;
    nets.push({ net: 'MCU_T' + i, widthMil: 6 });
    nets.push({ net: 'MCU_B' + i, widthMil: 6 });
  }
  // 关键网引脚：U1 的两个电源脚，以及 U1 其它选择（不进 nets）
  pads.find((p) => p.designator === 'U1' && p.padNumber === '9').net = '3V3';
  pads.find((p) => p.designator === 'U1' && p.padNumber === '21').net = 'GND';
  pads.find((p) => p.designator === 'U1' && p.padNumber === '10').net = 'GND';
  // H1：16 个通孔焊盘（layer 12 / layerIds [1,2]），单列
  for (let i = 0; i < 16; i++) {
    const num = i + 1;
    const net = i < 8 ? 'MCU_T' + i : 'MCU_B' + (i - 8);
    pads.push(pad('H1', num, net, 1320, 150 + i * 60, 40, 40, 12, [1, 2]));
  }
  // 器件体禁布（U1 两排之间）
  const keepouts = [
    { minX: 290, minY: 460, maxX: 545, maxY: 580, layers: [1, 2] },
  ];
  return board('dense-mcu', '密引脚 MCU 板',
    'U1 两排×12 脚 @20mil 间距（12mil 焊盘），16 个普通信号网接 H1 通孔排针',
    { boardBox: { minX: 0, minY: 0, maxX: W, maxY: H }, pads, lines: [], vias: [], keepouts, padExits: [] },
    nets, {});
}

// ---------------------------------------------------------------------------
// 3) 带禁布/天线板：中央大禁布块（天线净空）迫使左右走线绕行
// ---------------------------------------------------------------------------
function buildKeepoutAntenna() {
  const W = 1600, H = 1000;
  const pads = [], nets = [];
  const ys = [150, 250, 350, 450, 550, 650, 750, 850];
  for (let i = 0; i < 8; i++) {
    const net = i === 3 ? 'ANT_FEED' : 'K' + (i + 1);
    nets.push({ net, widthMil: 6 });
    pads.push(pad('L' + i, '1', net, 120, ys[i], 30, 30, 1, [1]));
    pads.push(pad('R' + i, '1', net, 1480, ys[i], 30, 30, 1, [1]));
  }
  const keepouts = [
    { minX: 600, minY: 250, maxX: 1000, maxY: 750, layers: [1, 2] }, // 天线净空（全层）
    { minX: 300, minY: 80, maxX: 500, maxY: 150, layers: [1] },        // 顶层禁布
    { minX: 1100, minY: 830, maxX: 1250, maxY: 900, layers: [1, 2] }, // 角落禁布
  ];
  return board('keepout-antenna', '带禁布/天线板',
    '中央 400×500mil 天线净空 + 顶层/角落禁布，8 个信号网跨左右',
    { boardBox: { minX: 0, minY: 0, maxX: W, maxY: H }, pads, lines: [], vias: [], keepouts, padExits: [] },
    nets, {});
}

// ---------------------------------------------------------------------------
// 4) 双层拥塞板：14 条左右交叉总线（左右顺序反转），2 层布线
// ---------------------------------------------------------------------------
function buildCongestedTwoLayer() {
  const W = 1300, H = 900;
  const pads = [], nets = [];
  const n = 14;
  for (let i = 0; i < n; i++) {
    const net = 'BUS' + i;
    nets.push({ net, widthMil: 6 });
    pads.push(pad('PL' + i, '1', net, 120, 100 + i * 52, 30, 30, 1, [1]));
    pads.push(pad('PR' + i, '1', net, 1180, 100 + (n - 1 - i) * 52, 30, 30, 1, [1]));
  }
  // 中央两根柱子（禁布）增加绕行/换层
  const keepouts = [
    { minX: 590, minY: 160, maxX: 640, maxY: 380, layers: [1, 2] },
    { minX: 660, minY: 520, maxX: 710, maxY: 740, layers: [1, 2] },
  ];
  return board('congested-2layer', '双层拥塞板',
    '14 条交叉总线（左右顺序反转）+ 2 个中央禁布柱，2 层布线',
    { boardBox: { minX: 0, minY: 0, maxX: W, maxY: H }, pads, lines: [], vias: [], keepouts, padExits: [] },
    nets, {});
}

// ---------------------------------------------------------------------------
// 5) SDRAM 高速总线板（v3.7）：主控一侧 U1 → SDRAM 一侧 U2，四层
//    - 16 根 DQ（DQ0-7 短路 1800mil / DQ8-15 长 2100mil → 自然长度差 300mil）
//    - 8 根地址线 A0-A7（等长）
//    - 差分时钟 CLK_P/CLK_N（pitch 30mil，默认 critical：allowBusGroup 才布）
//    - busGroups: DQ=顶层(1)、ADDR=内层4、CLK=内层3；做等长/差分对报告
// ---------------------------------------------------------------------------
function buildSdram4Layer() {
  const W = 2600, H = 1700;
  const pads = [], nets = [];
  // 16 DQ：左 x=300，右 x=2100(短 8 根) / 2400(长 8 根)，行距 60
  for (let i = 0; i < 16; i++) {
    const net = 'DQ' + i;
    nets.push({ net, widthMil: 6 });
    const y = 180 + i * 60;
    pads.push(pad('U1', 'DQ' + i, net, 300, y, 24, 24, 1, [1]));
    pads.push(pad('U2', 'DQ' + i, net, i < 8 ? 2100 : 2400, y, 24, 24, 1, [1]));
  }
  // 8 地址线：左右同 x 范围 → 等长
  for (let i = 0; i < 8; i++) {
    const net = 'A' + i;
    nets.push({ net, widthMil: 6 });
    const y = 1160 + i * 60;
    pads.push(pad('U1', net, net, 300, y, 24, 24, 4, [4]));
    pads.push(pad('U2', net, net, 1800, y, 24, 24, 4, [4]));
  }
  // 差分时钟：两条平行直连，中心距 30mil
  for (const [k, net] of [['P', 'CLK_P'], ['N', 'CLK_N']]) {
    nets.push({ net, widthMil: 8 });
    const y = k === 'P' ? 1620 : 1650;
    pads.push(pad('U1', net, net, 300, y, 18, 18, 3, [3]));
    pads.push(pad('U2', net, net, 2300, y, 18, 18, 3, [3]));
  }
  const busGroups = [
    { id: 'DQ', kind: 'bus', nets: nets.filter((n) => /^DQ/.test(n.net)).map((n) => n.net), layer: 1, pitchMil: 60, maxDeltaMil: 200, viaLengthMil: 20 },
    { id: 'ADDR', kind: 'bus', nets: nets.filter((n) => /^A\d+$/.test(n.net)).map((n) => n.net), layer: 4, pitchMil: 60, maxDeltaMil: 200, viaLengthMil: 20 },
    { id: 'CLK', kind: 'diffPair', nets: ['CLK_P', 'CLK_N'], layer: 3, pitchMil: 30, maxSkewMil: 20, viaLengthMil: 20 },
  ];
  const options = {
    layers: [1, 2, 3, 4],
    allowBusGroup: true, // 显式开启后 CLK_P/CLK_N（critical）才由算法布候选
    busGroups,
  };
  return board('sdram-4layer', 'SDRAM 高速总线板',
    '四层：U1 一侧 16 DQ + 8 地址线 + 差分时钟 CLK_P/N → U2 SDRAM 一侧；busGroups 等长/差分对',
    { boardBox: { minX: 0, minY: 0, maxX: W, maxY: H }, pads, lines: [], vias: [], keepouts: [], padExits: [] },
    nets, options);
}


// 6) v5.7 协商瓶颈板：v5.6 首轮 rip-up 只能布通 2/3；history 重试后 3/3。
function buildNegotiationBottleneck() {
  const nets = [
    { net: 'BOT0', from: { x: 30, y: 460, layer: 1 }, to: { x: 970, y: 160, layer: 1 }, widthMil: 6 },
    { net: 'BOT1', from: { x: 30, y: 430, layer: 1 }, to: { x: 970, y: 150, layer: 1 }, widthMil: 6 },
    { net: 'BOT2', from: { x: 30, y: 220, layer: 1 }, to: { x: 970, y: 150, layer: 1 }, widthMil: 6 },
  ];
  return board('negotiation-bottleneck', '协商瓶颈板',
    '3 条同向汇聚信号在单层狭窄通道争抢；比较 negotiation 开/关布通率与总代价',
    { boardBox: { minX: 0, minY: 0, maxX: 1000, maxY: 600 }, pads: [], lines: [], vias: [], keepouts: [], padExits: [] },
    nets, { layers: [1], gridMil: 10, maxExpansions: 100000, ripUpRounds: 6 });
}

// 7) v5.7 QFP 单排周边脚：正交逃逸锚点互斥、不交叉，并进入候选路径。
function buildQfpEscape() {
  const W = 1200, H = 800, pads = [], nets = [], padExits = [];
  for (let i = 0; i < 6; i++) {
    const net = 'QFP_SIG' + i, y = 200 + i * 60;
    nets.push({ net, widthMil: 6 });
    pads.push(pad('UQ1', i + 1, net, 250, y, 24, 10, 1, [1]));
    pads.push(pad('JQ1', i + 1, net, 1000, y, 30, 30, 1, [1]));
    padExits.push({ designator: 'UQ1', padNumber: String(i + 1), net, layer: 1, axis: 'H', exitX: 270, exitY: y, minStubMil: 20, escapeGroup: 'UQ1.right', escapeIndex: i, escapeDirection: 'straight' });
  }
  return board('qfp-escape', 'QFP 成组逃逸板',
    '6 根 QFP 右侧单排密脚，20mil 正交直出锚点接普通信号网',
    { boardBox: { minX: 0, minY: 0, maxX: W, maxY: H }, pads, lines: [], vias: [], keepouts: [], padExits },
    nets, {});
}

function buildBoards() {
  return [buildSimpleSignal(), buildDenseMcu(), buildKeepoutAntenna(), buildCongestedTwoLayer(), buildSdram4Layer()];
}
function buildV57Boards() { return buildBoards().concat([buildNegotiationBottleneck(), buildQfpEscape()]); }

// ---------------------------------------------------------------------------
// 独立校验器（不调用 solver 内部函数）
// ---------------------------------------------------------------------------
function angOf(dx, dy) { return Math.atan2(dy, dx) * 180 / Math.PI; }
function closeAngle(a, b) { let d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; }

function rectDist(px, py, p) {
  const hw = (p.width == null ? 20 : p.width) / 2;
  const hh = (p.height == null ? 20 : p.height) / 2;
  const dx = Math.max(0, Math.abs(px - p.x) - hw);
  const dy = Math.max(0, Math.abs(py - p.y) - hh);
  return Math.hypot(dx, dy);
}
function segPointDist(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy;
  let t = l2 ? ((px - x1) * dx + (py - y1) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}
function padLayers(p) {
  if (Array.isArray(p.layerIds) && p.layerIds.length) return p.layerIds.map(Number);
  if (Number(p.layer) === 12) return [1, 2];
  return [Number(p.layer) || 1];
}

function validateResult(result, input) {
  const ctx = input.routeContext;
  const clearance = (input.options && input.options.clearanceMil != null) ? input.options.clearanceMil : 6;
  const routes = result.routes || [];
  const vias = result.vias || [];
  const pads = ctx.pads || [];
  let angleViolations = 0, turnViolations = 0, zeroLength = 0;

  for (const rt of routes) {
    const dirs = [];
    for (let i = 1; i < rt.points.length; i++) {
      const dx = rt.points[i][0] - rt.points[i - 1][0];
      const dy = rt.points[i][1] - rt.points[i - 1][1];
      if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) { zeroLength++; dirs.push(null); continue; }
      const a = angOf(dx, dy);
      if (Math.abs(a - Math.round(a / 45) * 45) > 0.25) angleViolations++;
      dirs.push(a);
    }
    for (let i = 1; i < dirs.length; i++) {
      if (dirs[i] == null || dirs[i - 1] == null) continue;
      if (closeAngle(dirs[i], dirs[i - 1]) > 45.25) turnViolations++;
    }
  }

  // 连通性：按层点 union-find，via 把同坐标的各层连起来；每条 solved 网的所有焊盘都要到
  function keyOf(x, y, layer) { return Math.round(x * 1000) + ',' + Math.round(y * 1000) + '@' + layer; }
  let connectivityViolations = 0;
  const solvedNets = Array.from(new Set((result.solved || []).map((s) => s.net)));
  for (const net of solvedNets) {
    const rts = routes.filter((r) => r.net === net);
    const vs = vias.filter((v) => v.net === net);
    const parent = new Map();
    const find = (x) => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
    const add = (k) => { if (!parent.has(k)) parent.set(k, k); };
    const union = (a, b) => { add(a); add(b); parent.set(find(a), find(b)); };
    for (const r of rts) {
      const ks = r.points.map((p) => keyOf(p[0], p[1], r.layer));
      for (const k of ks) add(k);
      for (let i = 1; i < ks.length; i++) union(ks[i - 1], ks[i]);
    }
    for (const v of vs) {
      for (const ly of (input.options.layers || [1, 2])) add(keyOf(v.x, v.y, ly));
    }
    for (const v of vs) {
      const lys = input.options.layers || [1, 2];
      for (let i = 1; i < lys.length; i++) union(keyOf(v.x, v.y, lys[0]), keyOf(v.x, v.y, lys[i]));
    }
    // 焊盘（该网的）必须被 route 点覆盖并落在同一连通块
    let compSet = new Set();
    for (const k of parent.keys()) compSet.add(find(k));
    let ok = compSet.size <= 1;
    for (const p of pads.filter((q) => q.net === net)) {
      const lys = padLayers(p);
      let hit = false;
      for (const r of rts) {
        if (!padLayers(p).includes(r.layer)) continue;
        for (const pt of r.points) {
          if (Math.abs(pt[0] - p.x) <= p.width / 2 + 0.01 && Math.abs(pt[1] - p.y) <= p.height / 2 + 0.01) { hit = true; break; }
        }
        if (hit) break;
      }
      if (!hit) {
        // via 在焊盘中心（via-in-pad）也算 pad 被覆盖：via 贯穿所有层，
        // 会通过 via 把焊盘接到其它层的 route 上。
        hit = vs.some((v) => Math.abs(v.x - p.x) <= p.width / 2 + 0.01 && Math.abs(v.y - p.y) <= p.height / 2 + 0.01);
      }
      if (!hit) { ok = false; break; }
    }
    if (!ok) connectivityViolations++;
  }

  // clearance 采样：走线按 <=1mil 步长；via 圆周六等分 16 点
  let padClearanceSamples = 0, viaClearanceSamples = 0;
  for (const rt of routes) {
    const w = rt.widthMil || 6;
    for (let i = 1; i < rt.points.length; i++) {
      const [x1, y1] = rt.points[i - 1], [x2, y2] = rt.points[i];
      const len = Math.hypot(x2 - x1, y2 - y1);
      const steps = Math.max(1, Math.ceil(len / 1));
      for (let s = 0; s <= steps; s++) {
        const t = s / steps, x = x1 + (x2 - x1) * t, y = y1 + (y2 - y1) * t;
        for (const p of pads) {
          if (p.net === rt.net || !padLayers(p).includes(rt.layer)) continue;
          if (rectDist(x, y, p) < clearance + w / 2 - 0.01) padClearanceSamples++;
        }
      }
    }
  }
  for (const v of vias) {
    const vd = v.diameterMil || 20;
    const samples = 16;
    for (let k = 0; k < samples; k++) {
      const a = 2 * Math.PI * k / samples;
      const x = v.x + Math.cos(a) * vd / 2, y = v.y + Math.sin(a) * vd / 2;
      for (const p of pads) {
        if (p.net === v.net) continue;
        // via 在任意层都占铜：任一 pad 的层与 via 相交即要查
        if (rectDist(x, y, p) < clearance - 0.01) viaClearanceSamples++;
      }
      for (const r of routes) {
        if (r.net === v.net) continue;
        for (let i = 1; i < r.points.length; i++) {
          if (segPointDist(x, y, r.points[i - 1][0], r.points[i - 1][1], r.points[i][0], r.points[i][1]) < clearance - 0.01) viaClearanceSamples++;
        }
      }
      for (const o of vias) {
        if (o.net === v.net) continue;
        if (Math.hypot(x - o.x, y - o.y) - (o.diameterMil || 20) / 2 < clearance - 0.01) viaClearanceSamples++;
      }
    }
  }

  const structuralPassed = angleViolations === 0 && turnViolations === 0 && zeroLength === 0 && connectivityViolations === 0;
  return {
    angle: angleViolations,
    turn: turnViolations,
    zeroLength,
    connectivity: connectivityViolations,
    padClearance: padClearanceSamples,
    viaClearance: viaClearanceSamples,
    structuralPassed,
    passed: structuralPassed && padClearanceSamples === 0 && viaClearanceSamples === 0,
  };
}

// ---------------------------------------------------------------------------
// 跑一块 / 全部基准板
// ---------------------------------------------------------------------------
function computeSdramMetrics(result, bd) {
  if (!bd || bd.id !== 'sdram-4layer') return null;
  const all = bd.input.nets.map((n) => n.net);
  const dq = all.filter((n) => /^DQ/.test(n));
  const addr = all.filter((n) => /^A\d+$/.test(n));
  const clks = ['CLK_P', 'CLK_N'];
  const solvedByNet = new Map((result.solved || []).map((x) => [x.net, x]));
  const viaByNet = new Map();
  for (const v of result.vias || []) viaByNet.set(v.net, (viaByNet.get(v.net) || 0) + 1);
  const lenOf = (n) => { const x = solvedByNet.get(n); if (!x) return null; return Math.round((x.lengthMil + (viaByNet.get(n) || 0) * 20) * 100) / 100; };
  const spread = (list) => {
    const rows = list.map((n) => ({ net: n, len: lenOf(n) })).filter((r) => r.len != null);
    if (rows.length !== list.length || !rows.length) return { deltaMil: null, maxNet: null, minNet: null, missing: list.filter((n) => lenOf(n) == null) };
    rows.sort((a, b) => b.len - a.len);
    return { deltaMil: Math.round((rows[0].len - rows[rows.length - 1].len) * 100) / 100, maxNet: rows[0].net, minNet: rows[rows.length - 1].net, maxLengthMil: rows[0].len, minLengthMil: rows[rows.length - 1].len, missing: [] };
  };
  const dqs = spread(dq), ads = spread(addr);
  const p = lenOf(clks[0]), n = lenOf(clks[1]);
  return {
    dqDeltaMil: dqs.deltaMil, dqMaxNet: dqs.maxNet, dqMinNet: dqs.minNet, dqMissing: dqs.missing,
    addrDeltaMil: ads.deltaMil, addrMaxNet: ads.maxNet, addrMinNet: ads.minNet, addrMissing: ads.missing,
    clkSkewMil: p != null && n != null ? Math.round(Math.abs(p - n) * 100) / 100 : null,
    clkPLengthMil: p, clkNLengthMil: n,
    viaLengthUsedMil: 20,
  };
}

function measureBoard(bd, optionOverrides) {
  const input = optionOverrides
    ? Object.assign({}, bd.input, { options: Object.assign({}, bd.input.options || {}, optionOverrides) })
    : bd.input;
  const t0 = performance.now();
  const r = solve(input);
  const ms = performance.now() - t0;
  const routes = r.routes || [];
  let bends = 0;
  for (const rt of routes) bends += Math.max(0, rt.points.length - 2);
  const lengthMil = (r.solved || []).reduce((s, x) => s + (x.lengthMil || 0), 0);
  const cost = (r.failed || []).length * 1e9 + lengthMil + (r.vias || []).length * 180 + bends * 25;
  return {
    id: bd.id, name: bd.name,
    solved: (r.solved || []).length, total: input.nets.length,
    vias: (r.vias || []).length,
    lengthMil: Math.round(lengthMil * 100) / 100,
    bends, totalCost: Math.round(cost * 100) / 100,
    elapsedMs: Math.round(ms * 10) / 10,
    checks: validateResult(r, input),
    failed: (r.failed || []).length,
    manualRequired: (r.manualRequired || []).length,
    negotiation: r.stats && r.stats.negotiation ? {
      rounds: r.stats.negotiation.rounds, historyCells: r.stats.negotiation.historyCells, maxHistory: r.stats.negotiation.maxHistory,
      accepted: r.stats.negotiation.accepted, rolledBack: r.stats.negotiation.rolledBack,
    } : null,
    suggestedReturnVias: (r.suggestedReturnVias || []).length,
    returnViaMissing: (r.returnViaMissing || []).length,
    sdram: computeSdramMetrics(r, bd),
    _result: r,
  };
}

function runSuite(opts) {
  const repeat = (opts && opts.repeat) || 1;
  const boards = opts && opts.v57 ? buildV57Boards() : buildBoards();
  const out = [];
  for (const bd of boards) {
    let best = null;
    const times = [];
    if (repeat > 1) measureBoard(bd); // 预热（JIT 编译/首次分配），不计入计时
    for (let k = 0; k < repeat; k++) {
      const m = measureBoard(bd);
      times.push(m.elapsedMs);
      best = m;
    }
    best.times = times; // 多次时给原始数组
    if (repeat > 1) best.elapsedMs = Math.round(times.slice().sort((a, b) => a - b)[Math.floor(times.length / 2)] * 10) / 10;
    delete best._result;
    out.push(best);
  }
  return out;
}

function printTable(rows) {
  const head = ['board', 'solved/total', 'vias', 'length(mil)', 'bends', 'ms', 'angle', 'turn', 'zero', 'conn', 'padClr', 'viaClr', 'dqΔ', 'addrΔ', 'clkΔ'];
  const d = (v) => (v == null ? '-' : String(v));
  const data = rows.map((r) => [
    r.id + ' (' + r.name + ')', r.solved + '/' + r.total, String(r.vias), String(r.lengthMil), String(r.bends),
    String(r.elapsedMs), String(r.checks.angle), String(r.checks.turn), String(r.checks.zeroLength),
    String(r.checks.connectivity), String(r.checks.padClearance), String(r.checks.viaClearance),
    d(r.sdram && r.sdram.dqDeltaMil), d(r.sdram && r.sdram.addrDeltaMil), d(r.sdram && r.sdram.clkSkewMil),
  ]);
  const widths = head.map((h, i) => Math.max(h.length, ...data.map((r) => String(r[i]).length)));
  const line = (arr) => arr.map((c, i) => String(c).padEnd(widths[i])).join(' | ');
  console.log(line(head));
  console.log(widths.map((w) => '-'.repeat(w)).join('-+-'));
  for (const row of data) console.log(line(row));
}

function parseArgs(argv) {
  const a = { repeat: 1, json: false, solver: null, gate: false, v57: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--json') a.json = true;
    else if (argv[i] === '--gate') a.gate = true;
    else if (argv[i] === '--v57') a.v57 = true;
    else if (argv[i] === '--repeat') a.repeat = Math.max(1, Number(argv[++i]) || 1);
    else if (argv[i] === '--solver') a.solver = argv[++i] || null;
  }
  return a;
}

if (require.main === module) {
  const args = parseArgs(process.argv.slice(2));
  if (args.solver) {
    const sp = path.resolve(args.solver);
    solve = require(sp).solve;
    classifyNet = require(sp).classifyNet || classifyNet;
  }
  const rows = runSuite({ repeat: args.repeat, v57: args.v57 });
  if (args.json) console.log(JSON.stringify(rows, null, 2));
  else printTable(rows);
  // v5.3 回归门槛：结构违规与 pad/via clearance 违规必须全为 0；--gate 另要求全板 100% 布通
  if (rows.some((r) => !r.checks.passed)) {
    if (!args.json) console.error('GATE FAILED: 存在结构或 pad/via 间距违规（要求全 0）');
    process.exitCode = 2;
  } else if (args.gate && rows.some((r) => r.solved < r.total)) {
    if (!args.json) console.error('GATE FAILED: 存在未布通网络');
    process.exitCode = 3;
  }
}

module.exports = { buildBoards, buildV57Boards, buildNegotiationBottleneck, buildQfpEscape, validateResult, measureBoard, runSuite, printTable, buildSimpleSignal, buildDenseMcu, buildKeepoutAntenna, buildCongestedTwoLayer, buildSdram4Layer, computeSdramMetrics };
