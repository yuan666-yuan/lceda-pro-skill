// check_consistency.js (v5.4.1) — 清单、版本号、脚本注册、文档纯净度与精简结构自动检查
// 运行：node scripts/test/check_consistency.js
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { scanMarkdownLinks, scanScriptReferences } = require('../lib/doc_consistency.js');

const ROOT = path.resolve(__dirname, '..', '..');
let passed = 0;

function test(name, fn) {
  try { fn(); passed++; console.log('ok - ' + name); }
  catch (e) { console.error('FAIL - ' + name + ': ' + e.message); process.exitCode = 1; }
}

const toolsJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools.json'), 'utf8'));
const skillYaml = fs.readFileSync(path.join(ROOT, 'skill.yaml'), 'utf8');
const skillMd = fs.readFileSync(path.join(ROOT, 'SKILL.md'), 'utf8');
const jsFiles = fs.readdirSync(path.join(ROOT, 'scripts', 'js'))
  .filter((f) => f.endsWith('.js'))
  .map((f) => f.replace(/\.js$/, ''))
  .sort();

test('版本号一致：tools.json / skill.yaml / SKILL.md 与描述无旧版残留', () => {
  const v = toolsJson.version;
  const majorMinor = v.split('.').slice(0, 2).join('.');
  const ym = skillYaml.match(/^version:\s*(\S+)/m);
  assert.ok(ym, 'skill.yaml 缺少 version 字段');
  assert.strictEqual(ym[1].replace(/['"]/g, ''), v, 'skill.yaml version 与 tools.json 不一致');
  assert.ok(skillMd.includes('v' + v) || skillMd.includes('v' + majorMinor), 'SKILL.md 未体现当前版本 v' + v);
  assert.ok(toolsJson.description.includes('v' + majorMinor), 'tools.json description 未更新到 v' + majorMinor);
  assert.ok(!/（v5\.[01234]\b/.test(toolsJson.description), 'tools.json description 存在过时版本标号');
});

test('包署名与命名纯净度：不含外部技能名残留（cz_pcb_design）', () => {
  const checkFiles = [
    'SKILL.md', 'tools.json', 'skill.yaml',
    'references/design-record.md', 'references/electrical-audit.md', 'references/manufacturing-signoff.md',
    'scripts/js/sch_probe_parts.js',
    'scripts/js/pcb_junction_audit.js', 'scripts/js/pcb_delivery_check.js',
    'scripts/js/pcb_review.js', 'scripts/js/pcb_stitch.js', 'scripts/js/pcb_pour.js',
  ];
  for (const rel of checkFiles) {
    const txt = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.ok(!/cz_pcb_design/i.test(txt), rel + ' 中存在外部技能标识残留');
  }
});

test('工具清单全对齐：tools.json === skill.yaml === scripts/js/*.js', () => {
  const tjNames = toolsJson.tools.map((t) => t.name).sort();
  const syNames = [];
  const lines = skillYaml.split(/\r?\n/);
  let inTools = false;
  for (const ln of lines) {
    if (/^tools:\s*$/.test(ln)) { inTools = true; continue; }
    if (inTools && /^[a-zA-Z]/.test(ln)) { inTools = false; }
    if (inTools) {
      const m = ln.match(/^\s{2}-\s*name:\s*(\S+)/);
      if (m) syNames.push(m[1].trim());
    }
  }
  syNames.sort();

  assert.deepStrictEqual(tjNames, jsFiles, 'tools.json 工具名与 scripts/js/*.js 不一致');
  assert.deepStrictEqual(syNames, jsFiles, 'skill.yaml 工具名与 scripts/js/*.js 不一致');
  assert.strictEqual(new Set(tjNames).size, tjNames.length, 'tools.json 存在重复工具名');
  assert.strictEqual(new Set(syNames).size, syNames.length, 'skill.yaml 存在重复工具名');

  for (const t of toolsJson.tools) {
    assert.ok(t.script && fs.existsSync(path.join(ROOT, t.script)), 'tools.json 脚本不存在: ' + t.name + ' -> ' + t.script);
  }
});

test('SKILL.md 体积精简（≤14KB）、无自相矛盾、引用路径均存在', () => {
  const bytes = Buffer.byteLength(skillMd, 'utf8');
  assert.ok(bytes <= 14 * 1024, 'SKILL.md 超过 14KB 上限：当前 ' + bytes + ' bytes');
  assert.ok(!/仍取决于官方引擎/.test(skillMd), 'SKILL.md 存在与禁用官方自动布线冲突的旧表述');
  assert.ok(!/只检查高速网络的过孔数/.test(skillMd), 'SKILL.md 存在与 v3.7 高速检查冲突的旧表述');

  const refRe = /`((?:references|guide|rules|scripts|examples|format)\/[A-Za-z0-9._\-\/]+\.(?:md|json|js|ps1|sh|py))`/g;
  let m;
  const missing = [];
  while ((m = refRe.exec(skillMd)) !== null) {
    const rel = m[1];
    if (rel.includes('*') || rel.includes('<')) continue;
    if (!fs.existsSync(path.join(ROOT, rel))) missing.push(rel);
  }
  assert.deepStrictEqual(missing, [], 'SKILL.md 引用了不存在的文件: ' + missing.join(', '));
});

test('包体结构与 Python 离线链完整：无冗余遗留目录，45 个 .py 与 README.md 就绪', () => {
  const forbidden = [
    'YYY-SKILL.md', 'YYY-README.md',
    'VERSION-HISTORY.md',
    'agents', 'assets', 'user-guide', 'format',
    'references/classes', 'references/interfaces', 'references/enums', 'references/types',
  ];
  for (const rel of forbidden) {
    assert.ok(!fs.existsSync(path.join(ROOT, rel)), '存在已应清理的冗余路径: ' + rel);
  }
  assert.ok(fs.existsSync(path.join(ROOT, 'README.md')), '缺少 README.md');
  const pyFiles = fs.readdirSync(path.join(ROOT, 'scripts')).filter((f) => f.endsWith('.py'));
  assert.strictEqual(pyFiles.length, 45, 'scripts/ 下 .py 数量应为 45，实际: ' + pyFiles.length);
});

test('全包 Markdown 相对链接零死链', () => {
  const missing = scanMarkdownLinks(ROOT);
  assert.deepStrictEqual(missing.map((x) => x.file + ' -> ' + x.target), [], '发现不存在的 Markdown 相对链接');
});

test('失效脚本引用清零（10 个旧 Python/检查脚本名）', () => {
  const hits = scanScriptReferences(ROOT);
  assert.deepStrictEqual(hits.map((x) => x.file + ' -> ' + x.name), [], '发现指向包内不存在脚本的引用');
});

test('大参考文档已拆分：_quick-reference.md 与 guide/cli-for-ai.md 为轻量索引（≤8KB）', () => {
  const qrSize = fs.statSync(path.join(ROOT, 'references', '_quick-reference.md')).size;
  const cliSize = fs.statSync(path.join(ROOT, 'guide', 'cli-for-ai.md')).size;
  assert.ok(qrSize <= 8192, '_quick-reference.md 未拆分瘦身: ' + qrSize + ' bytes');
  assert.ok(cliSize <= 8192, 'guide/cli-for-ai.md 未拆分瘦身: ' + cliSize + ' bytes');
  assert.ok(fs.readdirSync(path.join(ROOT, 'references', 'quick-ref')).length >= 5, 'references/quick-ref 分片缺失');
  assert.ok(fs.readdirSync(path.join(ROOT, 'guide', 'cli-for-ai')).length >= 5, 'guide/cli-for-ai 分片缺失');
});

if (process.exitCode) console.error('CONSISTENCY CHECKS FAILED');
else console.log('ALL ' + passed + ' CONSISTENCY CHECKS PASSED');
