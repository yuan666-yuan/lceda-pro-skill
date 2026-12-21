import { readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const name = 'lceda-pro-skill'
export const inject = ['skills']

const HERE = dirname(fileURLToPath(import.meta.url))

export function apply(ctx) {
  if (ctx.skills === undefined) return
  let dispose
  let disposed = false
  ctx.effect(() => {
    loadSkill()
      .then((skill) => {
        if (disposed || skill === undefined) return
        dispose = ctx.skills.register(skill)
      })
      .catch((e) => ctx.logger?.warn?.('lceda-pro-skill register failed: %o', e))
    return () => {
      disposed = true
      dispose?.()
    }
  })
}

async function loadSkill() {
  const dir = resolve(HERE, 'skills/lceda-pro')
  const raw = await readFile(join(dir, 'SKILL.md'), 'utf8')
  const { name, description, body } = parseFrontmatter(raw)
  return {
    name: name || 'lceda-pro',
    description: description || '',
    content: body,
    source: 'bundled',
    path: join(dir, 'SKILL.md'),
    resourceBase: { kind: 'directory', path: dir },
  }
}

function parseFrontmatter(raw) {
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/)
  if (!m) return { name: '', description: '', body: raw }
  const head = m[1]
  const pick = (key) => {
    const line = head.split(/\r?\n/).find((l) => l.startsWith(key + ':'))
    if (!line) return ''
    let v = line.slice(key.length + 1).trim()
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      try { v = JSON.parse(v) } catch { v = v.slice(1, -1) }
    }
    return v
  }
  return { name: pick('name'), description: pick('description'), body: m[2] }
}
