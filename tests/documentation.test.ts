import assert from 'node:assert/strict'
import { test } from 'node:test'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, dirname, resolve, relative, sep, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const markdown = (folder: string) =>
  readdirSync(folder)
    .filter((name) => name.endsWith('.md'))
    .map((name) => join(folder, name))
const read = (f: string) => readFileSync(f, 'utf8')
const pages = [...markdown(root), ...markdown(join(root, 'docs'))]
const headings = new Map(
  pages.map((file) => [
    file,
    new Set(
      [...read(file).matchAll(/^#{1,6} (.+)$/gm)].map(([, name]) =>
        name
          .trim()
          .toLowerCase()
          .replace(/[^\p{L}\p{N} _-]/gu, '')
          .replace(/ /g, '-'),
      ),
    ),
  ]),
)

test('document links, image paths and section targets work on a case-sensitive checkout', () => {
  for (const file of pages) {
    const links = read(file).matchAll(/(?:\]\(|\b(?:src|href)=")([^)"\s]+)[)"]/g)
    for (const [, url] of links) {
      if (/^(?:https?:|mailto:)/.test(url)) continue
      const [path, hash] = url.split('#')
      const target = path ? resolve(dirname(file), decodeURIComponent(path)) : file
      const ref = relative(root, target)
      const label = relative(root, file) + ' → ' + url
      assert.ok(!isAbsolute(ref) && !ref.startsWith('..') && existsSync(target), label)
      let cursor = root
      for (const part of ref.split(sep)) {
        assert.ok(readdirSync(cursor).includes(part), label)
        cursor = join(cursor, part)
      }
      if (hash && target.endsWith('.md'))
        assert.ok(headings.get(target)?.has(decodeURIComponent(hash)), label)
    }
  }
})

test('documented npm tasks and local Node commands have a project entry point', () => {
  const { scripts } = JSON.parse(read(join(root, 'package.json')))
  for (const file of pages) {
    for (const [, task] of read(file).matchAll(/\bnpm run ([\w:-]+)/g))
      assert.ok(Object.hasOwn(scripts, task), relative(root, file) + ' → ' + task)
    for (const [, path] of read(file).matchAll(
      /\bnode (?:--[\w-]+ )*((?:tests|scripts)\/[\w.-]+\.(?:ts|mjs))/g,
    ))
      assert.ok(existsSync(join(root, path)), relative(root, file) + ' → ' + path)
  }
})
