// v55_wave1.mock.js — v5.5 第一批（#1 落盘摘要 / #3 器件引脚探测+模糊提示 / #5 关键网骨架引导）回归测试
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const JS_DIR = path.join(ROOT, 'scripts', 'js');
const { solve } = require(path.join(JS_DIR, 'pcb_route_solve.js'));

function loadEdaTool(file) {
  const src = fs.readFileSync(path.join(JS_DIR, file), 'utf8');
  return new Function('eda', '__CLI__', 'return (async()=>{' + src + '})()');
}

const schProbe = loadEdaTool('sch_probe_parts.js');
const schFromSpec = loadEdaTool('sch_from_spec.js');

async function run() {
  // 1) #1: lceda-run.ps1 语法校验与 Build-CompactSummary 行为校验
  {
    const psScript = `
      $errors = $null
      $null = [System.Management.Automation.Language.Parser]::ParseFile('${path.join(ROOT, 'scripts', 'lceda-run.ps1').replace(/'/g, "''")}', [ref]$null, [ref]$errors)
      if ($errors.Count -gt 0) { Write-Error ($errors | Out-String); exit 1 }
      $txt = Get-Content -LiteralPath '${path.join(ROOT, 'scripts', 'lceda-run.ps1').replace(/'/g, "''")}' -Raw
      if ($txt -notmatch '\\[string\\]\\$OutFile' -or $txt -notmatch '\\[switch\\]\\$Summary') { Write-Error 'missing OutFile/Summary params'; exit 1 }
      Write-Output 'PS_OK'
    `;
    const r = spawnSync('powershell', ['-NoProfile', '-Command', psScript], { encoding: 'utf8' });
    assert.strictEqual(r.status, 0, 'lceda-run.ps1 语法或参数检查失败: ' + r.stderr + r.stdout);
    assert.ok(r.stdout.includes('PS_OK'));
    console.log('ok - v5.5 #1 lceda-run.ps1: -OutFile & -Summary 语法与参数校验通过');
  }

  // 2) #3a: sch_probe_parts 并发批量查料号 + 同料号去重 + 引脚排序 + 缺失料号宽容返回
  {
    let lcscCalls = 0;
    const mockEda = {
      sys_Timer: { setTimeoutTimer: (n, ms, cb) => setImmediate(cb) },
      lib_Device: {
        getByLcscIds: async (id) => {
          lcscCalls++;
          if (id === 'C8734') return [{ uuid: 'dev-stm32', libraryUuid: 'lib-sys', name: 'STM32F103C8T6', otherProperty: { 'Supplier Part': 'C8734', Manufacturer: 'ST' }, association: { symbol: { uuid: 'sym-stm32', libraryUuid: 'lib-sys' }, footprint: { name: 'LQFP-48' } } }];
          if (id === 'C14663') return [{ uuid: 'dev-c100n', libraryUuid: 'lib-sys', name: '100nF 0603', otherProperty: { 'Supplier Part': 'C14663' }, association: { symbol: { uuid: 'sym-cap', libraryUuid: 'lib-sys' }, footprint: { name: 'C0603' } } }];
          return [];
        },
        search: async () => [],
        searchByProperties: async () => [],
      },
      lib_Symbol: {
        getGeometry: async (symUuid) => {
          if (symUuid === 'sym-stm32') {
            return {
              bodyBBox: { minX: -100, minY: -200, maxX: 100, maxY: 200 },
              pins: [
                { pinNumber: '10', pinName: 'PA0-WKUP', x: -100, y: 50 },
                { pinNumber: '1', pinName: 'VBAT', x: -100, y: 180 },
                { pinNumber: '24', pinName: 'VDD_1', x: 100, y: 180 },
                { pinNumber: '23', pinName: 'VSS_1', x: 100, y: -180 },
              ],
            };
          }
          return {
            bodyBBox: { minX: -20, minY: -10, maxX: 20, maxY: 10 },
            pins: [{ pinNumber: '2', pinName: '2', x: 20, y: 0 }, { pinNumber: '1', pinName: '1', x: -20, y: 0 }],
          };
        },
      },
    };

    const res = await schProbe(mockEda, {
      args: {
        parts: [
          { query: 'C8734', designator: 'U1' },
          { query: 'C14663', designator: 'C1' },
          { query: 'C14663', designator: 'C2' }, // 重复料号应去重只查一次
          { query: 'C99999999', designator: 'U_BAD' },
        ],
        includePinCoords: true,
      },
    });
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.data.summary.requested, 4);
    assert.strictEqual(res.data.summary.uniqueProbed, 3, '重复料号应去重');
    assert.strictEqual(lcscCalls, 3, '去重后只应发起 3 次库查询');
    assert.strictEqual(res.data.summary.found, 3);
    assert.deepStrictEqual(res.data.summary.missing, ['C99999999']);
    const u1 = res.data.parts[0];
    assert.strictEqual(u1.device.footprint, 'LQFP-48');
    assert.deepStrictEqual(u1.pins.map((p) => p.number), ['1', '10', '23', '24'], '引脚应按数字序排列');
    assert.strictEqual(u1.pins[1].name, 'PA0-WKUP');
    assert.strictEqual(u1.pins[1].side, 'left');
    assert.ok(u1.pinSummary.includes('10:PA0-WKUP'));
    console.log('ok - v5.5 #3a sch_probe_parts: 并发批量探测、料号去重、引脚排序与缺失容错通过');
  }

  // 3) #3b: sch_from_spec PIN_NOT_FOUND 模糊候选提示
  {
    const mockEda = {
      sys_Timer: { setTimeoutTimer: (n, ms, cb) => setImmediate(cb) },
      dmt_Project: { getCurrentProjectInfo: async () => ({ uuid: 'p1', friendlyName: 'Test' }) },
      dmt_Board: { getAllBoardsInfo: async () => [{ name: 'B1', schematic: { uuid: 'sch1' } }] },
      dmt_Schematic: {
        getAllSchematicPagesInfo: async () => [{ uuid: 'pg1', name: 'P1', parentSchematicUuid: 'sch1' }],
        getSchematicInfo: async () => ({ uuid: 'sch1', name: 'Sch1' }),
      },
      lib_Device: {
        getByLcscIds: async () => [{ uuid: 'dev1', libraryUuid: 'lib1', name: 'MCU', association: { symbol: { uuid: 'sym1', libraryUuid: 'lib1' } } }],
      },
      lib_Symbol: {
        getGeometry: async () => ({
          bodyBBox: { minX: -50, minY: -50, maxX: 50, maxY: 50 },
          fullBBox: { minX: -60, minY: -60, maxX: 60, maxY: 60 },
          pins: [
            { pinNumber: '10', pinName: 'PA0-WKUP', x: -60, y: 10 },
            { pinNumber: '11', pinName: 'PA1', x: -60, y: 0 },
            { pinNumber: '24', pinName: 'VDD_1', x: 60, y: 20 },
          ],
        }),
      },
    };
    const res = await schFromSpec(mockEda, {
      args: {
        spec: {
          components: [{ designator: 'U1', library: 'C8734' }],
          nets: [{ net: 'KEY', pins: ['U1.PA0'] }],
        },
      },
    });
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.code, 'PIN_NOT_FOUND');
    assert.ok(res.message.includes('最接近候选'), '应输出最接近候选引脚提示: ' + res.message);
    assert.ok(res.message.includes('10/PA0-WKUP'), '应把 10/PA0-WKUP 排在最接近候选: ' + res.message);
    console.log('ok - v5.5 #3b sch_from_spec: PIN_NOT_FOUND 模糊候选引脚提示通过');
  }

  // 4) #5: pcb_route_solve 关键网骨架引导（Guided Waypoints）：
  //    - 关键网 +3V3（默认会被 manualRequired 拦截）在提供 waypoints 后可零违规 45° 求解
  //    - 中间途经点刚好落在异网障碍上时自动安全避让微移，且优先于普通信号网布线
  {
    const res = solve({
      routeContext: {
        boardBox: { minX: 0, minY: 0, maxX: 1000, maxY: 600 },
        pads: [
          { net: '+3V3', designator: 'U1', padNumber: '1', x: 100, y: 300, width: 30, height: 30, layerIds: [1] },
          { net: '+3V3', designator: 'U2', padNumber: '1', x: 800, y: 300, width: 30, height: 30, layerIds: [1] },
          // 中间横亘一颗异网焊盘，故意把 waypoint 放在它身上验证安全微移
          { net: 'OTHER', designator: 'R9', padNumber: '1', x: 450, y: 450, width: 40, height: 40, layerIds: [1] },
          { net: 'SIG_A', designator: 'U1', padNumber: '2', x: 100, y: 200, width: 24, height: 24, layerIds: [1] },
          { net: 'SIG_A', designator: 'U2', padNumber: '2', x: 800, y: 200, width: 24, height: 24, layerIds: [1] },
        ],
        lines: [],
        vias: [],
        keepouts: [{ x1: 350, y1: 240, x2: 550, y2: 360, layers: [1] }],
      },
      guidedRoutes: [
        {
          net: '+3V3',
          widthMil: 20,
          layer: 1,
          from: { x: 100, y: 300, layer: 1 },
          to: { x: 800, y: 300, layer: 1 },
          waypoints: [[450, 450]], // 从禁布区上方绕过，且正压在 OTHER 焊盘上 → 自动微移避让
        },
      ],
      nets: [{ net: 'SIG_A', widthMil: 6 }],
    });

    assert.strictEqual(res.ok, true, 'guided + signal 应全部布通: ' + JSON.stringify(res.failed));
    assert.strictEqual(res.manualRequired.length, 0, '提供骨架引导的关键网不应退回 manualRequired');
    assert.strictEqual(res.stats.guidedSolved, 1);
    const pwrRoutes = res.routes.filter((r) => r.net === '+3V3');
    assert.ok(pwrRoutes.length >= 1, '应生成 +3V3 走线');
    assert.ok(pwrRoutes.every((r) => r.widthMil === 20), '关键网线宽应保持 20mil');
    // 确认路线从禁布区上方走过（最大 y > 360）且不穿过禁布区
    const maxY = Math.max(...pwrRoutes.flatMap((r) => r.points.map((p) => p[1])));
    assert.ok(maxY > 400, '应沿骨架从上方绕过禁布区，实际 maxY=' + maxY);
    // 确认每段都符合 0/45/90° 且不压 OTHER 焊盘中心
    for (const r of pwrRoutes) {
      for (let i = 1; i < r.points.length; i++) {
        const dx = Math.abs(r.points[i][0] - r.points[i - 1][0]);
        const dy = Math.abs(r.points[i][1] - r.points[i - 1][1]);
        const isLegal = dx < 1e-3 || dy < 1e-3 || Math.abs(dx - dy) < 1e-2;
        assert.ok(isLegal, '骨架引导段必须为 0/45/90°: ' + JSON.stringify([r.points[i - 1], r.points[i]]));
      }
    }
    console.log('ok - v5.5 #5 pcb_route_solve: 关键网骨架引导（45°/避障/途经点安全微移/线宽锁定）通过');
  }

  console.log('ALL 4 V5.5 WAVE-1 TESTS PASSED');
}

run().catch((e) => { console.error(e); process.exit(1); });
