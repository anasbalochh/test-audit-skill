import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { apply, audit, changedLines, changes, choose, copyProject } from '../skills/test-audit/scripts/mutate.mjs'

const folders = []
after(() => folders.forEach((folder) => rmSync(folder, { recursive: true, force: true })))
function project(files) {
  const root = mkdtempSync(path.join(tmpdir(), 'test-audit-test-'))
  folders.push(root)
  for (const [file, text] of Object.entries(files)) mkdirSync(path.dirname(path.join(root, file)), { recursive: true }), writeFileSync(path.join(root, file), text)
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: root })
  return root
}
const after1 = (source, language = 'js') => changes(source, language).map((change) => apply(source, change))
const command = `"${process.execPath}" --test`

test('JavaScript changes', () => {
  assert.deepEqual(after1('if (a >= b) x = 1'), ['if (false) x = 1', 'if (a > b) x = 1'])
  assert.deepEqual(after1('  return a + b;'), ['  return undefined;', '  return a - b;'])
  assert.deepEqual(after1('  await save(user);\n'), ['  void 0;\n'])
  assert.deepEqual(after1("  throw new Error('no');\n"), ['  void 0;\n'])
  assert.deepEqual(after1('f({ deep: true })'), ['void 0', 'f({ deep: false })'])
  assert.deepEqual(after1('const a = b ?? c'), ['const a = b && c'])
})

test('JavaScript that stays as it is', () => {
  for (const source of ["import { a } from 'b'", 'const x: Map<string, A> = new Map()', "const s = 'a' + b", '// a + b', 'const f = (a = -1) => a', 'console.log(a)', 'type A = B<C> extends D ? 1 : 2', 'foo(\n  a,\n)', 'const a =\n  run(b)\n    .then(c)', 'type T = { a: true }']) {
    assert.deepEqual(after1(source), [], source)
  }
})

test('Python changes', () => {
  assert.deepEqual(after1('def f(a):\n    if a > 1 and b:\n        raise ValueError(a)\n    return a // 2\n', 'py').map((text, i, all) => text), [
    'def f(a):\n    if False:\n        raise ValueError(a)\n    return a // 2\n',
    'def f(a):\n    if a >= 1 and b:\n        raise ValueError(a)\n    return a // 2\n',
    'def f(a):\n    if a > 1 or b:\n        raise ValueError(a)\n    return a // 2\n',
    'def f(a):\n    if a > 1 and b:\n        pass\n    return a // 2\n',
    'def f(a):\n    if a > 1 and b:\n        raise ValueError(a)\n    return None\n',
    'def f(a):\n    if a > 1 and b:\n        raise ValueError(a)\n    return a * 2\n',
  ])
  assert.deepEqual(after1("def f(*args, **kwargs):\n    x = 'a + b'\n    logger.info(x)\n", 'py'), [])
})

test('choose spreads over lines and keeps the order', () => {
  const list = Array.from({ length: 30 }, (_, i) => ({ file: 'a', line: i >> 1, i }))
  const chosen = choose(list, 10)
  assert.equal(chosen.length, 10)
  assert.equal(new Set(chosen.map(({ line }) => line)).size, 10)
  assert.deepEqual(chosen, [...chosen].sort((a, b) => a.i - b.i))
  assert.equal(choose(list, 20).length, 20)
})

test('lines from a diff', () => {
  assert.deepEqual(changedLines('+++ b/a.js\n@@ -1 +2,3 @@\n@@ -9,2 +12 @@\n+++ b/b.js\n@@ -4,2 +3,0 @@\n+++ /dev/null\n@@ -1 +0,0 @@'), { 'a.js': [[2, 4], [12, 12]] })
})

const SHOP = {
  'package.json': '{ "type": "module" }',
  'price.js': "export function total(price, count) {\n  if (count >= 10) return price * count * 0.9\n  return price * count\n}\n",
  'unused.js': 'export const a = (b) => {\n  return b + 1\n}\n',
  'price.test.js': "import assert from 'node:assert/strict'\nimport { test } from 'node:test'\nimport { total } from './price.js'\ntest('total', () => { assert.equal(total(2, 3), 6) })\n",
}

test('finds what the tests miss, and leaves the project alone', async () => {
  const root = project(SHOP)
  const before = readdirSync(tmpdir()).filter((name) => name.startsWith('test-audit-') && !name.startsWith('test-audit-test-'))
  const result = await audit(root, { test: command, targets: [{ file: 'price.js' }, { file: 'unused.js' }] })
  assert.deepEqual(result.untested, ['unused.js'])
  assert.ok(result.noticed >= 2)
  assert.ok(result.survived.length >= 2)
  assert.ok(result.survived.every(({ line }) => line === 2), JSON.stringify(result.survived))
  assert.equal(readFileSync(path.join(root, 'price.js'), 'utf8'), SHOP['price.js'])
  assert.deepEqual(readdirSync(tmpdir()).filter((name) => name.startsWith('test-audit-') && !name.startsWith('test-audit-test-')), before)
})

test('says so if the tests fail from the start', async () => {
  const root = project({ ...SHOP, 'price.test.js': "throw new Error('broken')" })
  const result = await audit(root, { test: command, targets: [{ file: 'price.js' }] })
  assert.match(result.error, /fail before anything was changed/)
})

test('a change that never ends counts as noticed', async () => {
  const root = project({ 'package.json': '{ "type": "module" }', 'a.js': 'export function f(n) {\n  let i = 0\n  while (i < n) {\n    i += 1\n  }\n  return i\n}\n', 'a.test.js': "import assert from 'node:assert/strict'\nimport { f } from './a.js'\nassert.equal(f(3), 3)\n" })
  const result = await audit(root, { test: command, targets: [{ file: 'a.js', ranges: [[4, 4]] }], timeout: 3 })
  assert.deepEqual([result.tried, result.noticed], [1, 1])
})

test('out of time: reports what it has', async () => {
  const root = project(SHOP)
  const result = await audit(root, { test: command, targets: [{ file: 'price.js' }], seconds: 0.001 })
  assert.deepEqual([result.tried, result.outOfTime, result.survived], [0, true, []])
})

test('installed packages are linked, and cleaning up never deletes them', () => {
  const root = project({ ...SHOP, '.gitignore': 'node_modules\n.env\n', '.env': 'SECRET=1', 'node_modules/dep/index.js': 'module.exports = 1', 'app/a.js': '1', 'app/node_modules/dep/index.js': 'module.exports = 2' })
  const parent = mkdtempSync(path.join(tmpdir(), 'test-audit-test-'))
  folders.push(parent)
  const target = path.join(parent, 'copy')
  const clean = copyProject(root, target)
  assert.equal(readFileSync(path.join(target, 'node_modules/dep/index.js'), 'utf8'), 'module.exports = 1')
  assert.equal(readFileSync(path.join(target, 'app/node_modules/dep/index.js'), 'utf8'), 'module.exports = 2')
  assert.equal(existsSync(path.join(target, '.env')), false)
  clean()
  assert.equal(existsSync(target), false)
  assert.equal(readFileSync(path.join(root, 'node_modules/dep/index.js'), 'utf8'), 'module.exports = 1')
  assert.equal(readFileSync(path.join(root, 'app/node_modules/dep/index.js'), 'utf8'), 'module.exports = 2')
})

test('the command', () => {
  const root = project(SHOP)
  execFileSync('git', ['add', '-A'], { cwd: root })
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'one'], { cwd: root })
  writeFileSync(path.join(root, 'price.js'), SHOP['price.js'].replace('0.9', '0.8'))
  const script = path.resolve(import.meta.dirname, '../skills/test-audit/scripts/mutate.mjs')
  const run = (...args) => spawnSync(process.execPath, [script, ...args], { cwd: root, encoding: 'utf8' })
  const changed = run('--test', command, '--changed', 'main', '--json')
  assert.equal(changed.status, 0, changed.stderr)
  assert.deepEqual([...new Set(JSON.parse(changed.stdout).survived.map(({ line }) => line))], [2])
  assert.match(run('--test', command, 'price.js:3').stdout, /the tests noticed 2 and missed 0/)
  for (const args of [[], ['--test', command], ['--test', command, 'nope.js'], ['--test', command, 'package.json'], ['--test', command, '--changed', 'nope'], ['--test', command, 'price.js', '--max', '0']]) assert.equal(run(...args).status, 2, args.join(' '))
})
