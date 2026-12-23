// lceda-pro skill / doc_consistency.js (v5.8 第4段)
// 全包 Markdown 相对链接与失效脚本引用扫描；零依赖、只读。
'use strict';
const fs = require('fs');
const path = require('path');

function walk(dir, out) {
  const result = out || [];
  if (!fs.existsSync(dir)) return result;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, result);
    else if (entry.isFile()) result.push(full);
  }
  return result;
}
function markdownFiles(root) {
  return walk(root).filter((f) => f.toLowerCase().endsWith('.md')).sort();
}
function sourceFiles(root) {
  const files = ['SKILL.md', 'tools.json', 'skill.yaml', 'THIRD-PARTY-NOTICES.md'].map((f) => path.join(root, f));
  // v5.8 8.5 返工：扫描范围补 examples/ 与根目录 CHANGES/DELIVERY 类文件。
  for (const entry of fs.existsSync(root) ? fs.readdirSync(root) : []) {
    if (/^(CHANGES|DELIVERY)/i.test(entry)) files.push(path.join(root, entry));
  }
  for (const rel of ['references', 'guide', 'rules', 'scripts/js', 'examples']) files.push(...walk(path.join(root, rel)));
  files.push(...walk(path.join(root, 'scripts')).filter((f) => f.endsWith('.ps1')));
  return [...new Set(files)].filter((f) => fs.existsSync(f) && /\.(?:md|json|yaml|yml|js|ps1)$/i.test(f)).sort();
}
function cleanTarget(raw) {
  let target = String(raw || '').trim();
  if (target.startsWith('<') && target.endsWith('>')) target = target.slice(1, -1);
  target = target.replace(/\s+["'][^"']*["']\s*$/, '').trim();
  target = target.split('#')[0].split('?')[0];
  if (!target || /^(?:https?:|mailto:|tel:|data:|file:|#)/i.test(target)) return null;
  if (/^(?:[a-z]+:)?[\\/]/i.test(target) || target.includes('*') || target.includes('<') || target.includes('${')) return null;
  try { return decodeURIComponent(target); } catch (e) { return target; }
}
function scanMarkdownLinks(root) {
  const missing = [];
  for (const file of markdownFiles(root)) {
    const text = fs.readFileSync(file, 'utf8');
    const candidates = [];
    const inline = /!?\[[^\]]*\]\(([^)]+)\)/g;
    const definition = /^\s*\[[^\]]+\]:\s*(\S+)(?:\s+.*)?$/gm;
    let m;
    while ((m = inline.exec(text))) candidates.push(m[1]);
    while ((m = definition.exec(text))) candidates.push(m[1]);
    for (const raw of candidates) {
      const target = cleanTarget(raw);
      if (!target) continue;
      const resolved = path.resolve(path.dirname(file), target);
      if (!fs.existsSync(resolved)) missing.push({ file: path.relative(root, file).replace(/\\/g, '/'), target, resolved });
    }
  }
  return missing;
}
const SCRIPT_NAMES = ['check.ps1', 'pcb_calc.py', 'pcb_kelvin.py', 'pcb_route_gate.py', 'pcb_spacing.py', 'pcb_style.py', 'place_check.py', 'place_opt.py', 'place_to_cli.py', 'sch_pages.py'];
function scanScriptReferences(root) {
  const hits = [];
  for (const file of sourceFiles(root)) {
    const text = fs.readFileSync(file, 'utf8');
    for (const name of SCRIPT_NAMES) {
      const escaped = name.replace(/\./g, '\\.');
      // pcb_spacing.py 允许作为无路径的移植来源名称；其它 9 个文件名本身即失效引用。
      const pattern = name === 'pcb_spacing.py' ? new RegExp('scripts[\\\\/]' + escaped) : new RegExp('(?:scripts[\\\\/])?\\b' + escaped + '\\b');
      if (pattern.test(text)) hits.push({ file: path.relative(root, file).replace(/\\/g, '/'), name });
    }
  }
  return hits;
}
module.exports = { walk, markdownFiles, sourceFiles, scanMarkdownLinks, scanScriptReferences, SCRIPT_NAMES };
