// v5.8 第4段：一致性扫描器的正/反向离线证明；只修改临时副本。
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { spawnSync } = require('child_process');
const ROOT = path.resolve(__dirname, '..', '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lceda-v58-consistency-'));
let passed = 0;
function run() {
  const r = spawnSync(process.execPath, ['scripts/test/check_consistency.js'], { cwd: tmp, encoding: 'utf8' });
  return { code: r.status, output: String(r.stdout || '') + String(r.stderr || '') };
}
function test(name, fn) { fn(); passed += 1; console.log('ok - ' + name); }
try {
  fs.cpSync(ROOT, tmp, { recursive: true });
  const target = path.join(tmp, 'references', 'api.md');
  const original = fs.readFileSync(target, 'utf8');
  const clean = run();
  test('临时干净副本一致性退出码 0', () => assert.strictEqual(clean.code, 0, clean.output));
  fs.appendFileSync(target, '\n[故意植入死链](v58-intentionally-missing.md)\n');
  const withDead = run();
  test('植入 Markdown 死链后扫描非零且指出目标', () => {
    assert.notStrictEqual(withDead.code, 0, withDead.output);
    assert.ok(/v58-intentionally-missing\.md/.test(withDead.output), withDead.output);
  });
  fs.writeFileSync(target, original);
  const removed = run();
  test('移除死链后恢复退出码 0', () => assert.strictEqual(removed.code, 0, removed.output));
  fs.appendFileSync(target, '\n```sh\npython scripts/pcb_calc.py width\n```\n');
  const withScript = run();
  test('植入失效 Python 脚本引用后扫描非零', () => {
    assert.notStrictEqual(withScript.code, 0, withScript.output);
    assert.ok(/pcb_calc\.py/.test(withScript.output), withScript.output);
  });
  fs.writeFileSync(target, original);
  const restored = run();
  test('移除失效脚本引用后再次恢复退出码 0', () => assert.strictEqual(restored.code, 0, restored.output));
  console.log('ALL ' + passed + ' V5.8 CONSISTENCY FIXTURE TESTS PASSED');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
