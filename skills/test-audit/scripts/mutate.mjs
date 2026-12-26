#!/usr/bin/env node
// Proves which code the tests don't check: makes one small change at a time in a copy of the project and runs the tests.
import { execFileSync, spawn } from 'node:child_process'
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { isTestFile, languageOf, lineCounter, mask } from './code.mjs'

const HELP = `Usage: node mutate.mjs --test "<command>" [file[:from-to] ...] [options]

Run it in the project folder. It copies the project to a temporary folder, makes one small change at a time
there, and runs the tests. A change that no test notices is code that isn't really tested.
Your files are never touched. JavaScript, TypeScript and Python.

  --test <command>   The command that runs the tests, as narrow and fast as possible
  --changed <ref>    Use the lines that changed since this git ref, instead of naming files
  --max <n>          At most this many changes (default 100), spread over the files
  --timeout <s>      Longest time for one run (default: 3 times the first run, at least 10)
  --seconds <n>      Stop after this time and report what was found so far (default 100)
  --json             Print JSON`

// Folders that git ignores and that the tests need. They are linked, not copied.
const LINKED = ['node_modules', '.venv', 'venv', '.yarn', '.pnpm-store']

const SWAPS = {
  js: [
    ['===', '!=='], ['!==', '==='], ['==', '!='], ['!=', '=='], ['<=', '<'], ['>=', '>'], ['<', '<='], ['>', '>='],
    ['&&', '||'], ['||', '&&'], ['??', '&&'], ['+', '-'], ['-', '+'], ['*', '/'], ['/', '*'], ['%', '*'], ['+=', '-='], ['-=', '+='],
  ],
  py: [
    ['==', '!='], ['!=', '=='], ['<=', '<'], ['>=', '>'], ['<', '<='], ['>', '>='],
    ['and', 'or'], ['or', 'and'], ['+', '-'], ['-', '+'], ['*', '/'], ['/', '*'], ['//', '*'], ['%', '*'], ['+=', '-='], ['-=', '+='],
  ],
}
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')

/** Every small change that can be made to a file: { line, start, end, text, kind }. */
export function changes(source, language) {
  const code = mask(source, language)
  const lineOf = lineCounter(source)
  const list = []
  const add = (start, end, text, kind) => { if (source.slice(start, end) !== text) list.push({ line: lineOf(start), start, end, text, kind }) }
  const each = (pattern, run) => { for (const match of code.matchAll(pattern)) run(match, match.index) }

  for (const [from, to] of SWAPS[language]) {
    // Operators need space around them: that leaves out generics, JSX, unary signs and default arguments
    each(new RegExp(`(?<=[\\w)\\]'"\`]\\s+)${escape(from)}(?=\\s+[\\w('"\`[!$~{-])`, 'g'), (_, at) => {
      const line = source.slice(source.lastIndexOf('\n', at) + 1, at)
      if (language === 'js' && '<>'.includes(from) && /\b(type|interface|extends|infer)\b/.test(line)) return
      if (/^\s*(import|export \*|from|type|interface|@)\b/.test(line)) return
      const nearString = /['"`]\s*$/.test(source.slice(0, at).slice(-8)) || /^\s*[fr]?['"`]/.test(source.slice(at + from.length, at + from.length + 8))
      if (nearString && '+-*/%'.includes(from[0])) return
      add(at, at + from.length, to, 'operator')
    })
  }
  if (language === 'js') {
    each(/\b(true|false)\b(?!\s*[:=(])/g, (match, at) => {
      // Not in types
      const line = code.slice(code.lastIndexOf('\n', at) + 1).split('\n')[0]
      if (/^\s*(export\s+)?(type|interface|declare)\b|^\s*(readonly\s+)?\w+\??:\s*(true|false);?\s*$/.test(line)) return
      if (!/[.\w|:]\s*$/.test(code.slice(0, at).slice(-3)) || /[({,]\s*\w+:\s*$/.test(code.slice(0, at).slice(-60))) add(at, at + match[0].length, match[0] === 'true' ? 'false' : 'true', 'boolean') })
    each(/^[ \t]*(?:\} else )?if \(/gm, (match, at) => {
      const open = at + match[0].length - 1
      let depth = 0, end = open
      for (; end < code.length; end++) { if (code[end] === '(') depth++; else if (code[end] === ')' && !--depth) break }
      add(open + 1, end, 'false', 'condition')
    })
    each(/^[ \t]*return\b[ \t]+([^\n]+?);?[ \t]*$/gm, (match, at) => {
      const start = at + match[0].indexOf(match[1])
      const open = (match[1].match(/[([{]/g) ?? []).length, close = (match[1].match(/[)\]}]/g) ?? []).length
      if (open === close && !/^(null|undefined|void 0)$/.test(match[1]) && !/[,=>&|+?:]$/.test(match[1]) && !/^\s*[.?:&|+]/.test(code.slice(at + match[0].length + 1).split('\n')[0])) add(start, start + match[1].length, 'undefined', 'return')
    })
    each(/^[ \t]*(throw\b[^\n]*?|(?:await\s+)?(?!return\b|if\b|for\b|while\b|switch\b|catch\b|function\b|super\b|import\b|describe\b|constructor\b)[A-Za-z_$][\w$]*(?:\??\.[\w$#]+)*\([^\n]*\));?[ \t]*$/gm, (match, at) => {
      const start = at + match[0].indexOf(match[1]), text = match[1]
      if ((text.match(/[([{]/g) ?? []).length !== (text.match(/[)\]}]/g) ?? []).length) return
      if (/^(console|debug|log|logger|this\.log|this\.logger)\b/.test(text) || /^\s*[.?:&|+]/.test(code.slice(at + match[0].length + 1).split('\n')[0])) return
      if (/[=(,&|?:+]\s*$|=>\s*$|\bcase\b.*$/.test(code.slice(0, at).trimEnd().slice(-20)) && !/[)}]\s*$/.test(code.slice(0, at).trimEnd().slice(-1))) return
      add(start, start + text.length, 'void 0', text.startsWith('throw') ? 'throw' : 'call')
    })
  } else {
    each(/\b(True|False)\b/g, (match, at) => add(at, at + match[0].length, match[0] === 'True' ? 'False' : 'True', 'boolean'))
    each(/^[ \t]*(?:el)?if ([^\n]+):[ \t]*$/gm, (match, at) => { if (!/TYPE_CHECKING|__name__/.test(match[1])) add(at + match[0].indexOf(match[1], 2), at + match[0].indexOf(match[1], 2) + match[1].length, 'False', 'condition') })
    const balanced = (text) => (text.match(/[([{]/g) ?? []).length === (text.match(/[)\]}]/g) ?? []).length
    each(/^[ \t]*return ([^\n]+?)[ \t]*$/gm, (match, at) => { if (match[1] !== 'None' && balanced(match[1])) add(at + match[0].indexOf(match[1]), at + match[0].indexOf(match[1]) + match[1].length, 'None', 'return') })
    each(/^[ \t]*(raise\b[^\n]*|(?:await )?(?!return\b|if\b|for\b|while\b|print\b|super\b|with\b|assert\b|del\b|yield\b)[A-Za-z_]\w*(?:\.\w+)*\([^\n]*\))[ \t]*$/gm, (match, at) => {
      if (!balanced(match[1]) || /^(log|logger|logging|warnings)\b/.test(match[1])) return
      if (/[=(,\[{\\]$|\b(and|or|not|in|return)$/.test(code.slice(0, at).trimEnd())) return
      const start = at + match[0].indexOf(match[1])
      add(start, start + match[1].length, 'pass', match[1].startsWith('raise') ? 'throw' : 'call')
    })
  }
  return list.sort((a, b) => a.start - b.start || a.end - b.end)
}

/** Pick at most `max`: first one per line, spread evenly, then the rest. */
export function choose(list, max) {
  if (list.length <= max) return list
  const seen = new Set(), first = [], rest = []
  for (const item of list) {
    const key = `${item.file}:${item.line}`
    if (seen.has(key)) rest.push(item)
    else seen.add(key), first.push(item)
  }
  const spread = (items, count) => (items.length <= count ? items : Array.from({ length: count }, (_, i) => items[Math.floor((i * items.length) / count)]))
  const chosen = spread(first, max)
  return [...chosen, ...spread(rest, max - chosen.length)].sort((a, b) => list.indexOf(a) - list.indexOf(b))
}

export const apply = (source, { start, end, text }) => source.slice(0, start) + text + source.slice(end)

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] })
}

/** Copy what git knows, with uncommitted work, and link the installed packages. */
export function copyProject(root, target) {
  const links = []
  let files
  try { files = git(root, 'ls-files', '-z', '-co', '--exclude-standard').split('\0').filter(Boolean) } catch { throw new Error('This folder is not in a git repository') }
  for (const file of files) {
    const from = path.join(root, file)
    if (!existsSync(from) || lstatSync(from).isDirectory()) continue
    mkdirSync(path.dirname(path.join(target, file)), { recursive: true })
    cpSync(from, path.join(target, file), { dereference: true })
  }
  const folders = new Set(['', ...files.map((file) => path.posix.dirname(file)).filter((folder) => folder !== '.')])
  for (const folder of folders) for (const name of LINKED) {
    const from = path.join(root, folder, name), to = path.join(target, folder, name)
    if (existsSync(from) && statSync(from).isDirectory() && !existsSync(to)) symlinkSync(from, to, 'junction'), links.push(to)
  }
  return () => {
    // The links go first, so that nothing behind them can be deleted
    for (const link of links) try { unlinkSync(link) } catch { rmSync(link) }
    if (links.some((link) => existsSync(link))) throw new Error(`Could not remove the links in ${target}. Delete that folder by hand, links first.`)
    rmSync(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}

function run(command, cwd, timeout) {
  return new Promise((resolve) => {
    const start = Date.now()
    const windows = process.platform === 'win32'
    const { NODE_TEST_CONTEXT, ...env } = process.env
    const child = spawn(command, { cwd, shell: true, detached: !windows, env: { ...env, CI: '1', PYTHONDONTWRITEBYTECODE: '1' }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    let output = '', timedOut = false
    const keep = (data) => { output = (output + data).slice(-4000) }
    child.stdout.on('data', keep), child.stderr.on('data', keep)
    const timer = setTimeout(() => {
      timedOut = true
      try { if (windows) execFileSync('taskkill', ['/pid', child.pid, '/t', '/f'], { stdio: 'ignore' }); else process.kill(-child.pid, 'SIGKILL') } catch {}
    }, timeout)
    child.on('close', (code) => { clearTimeout(timer); resolve({ passed: code === 0 && !timedOut, timedOut, output, time: Date.now() - start }) })
    child.on('error', (error) => { clearTimeout(timer); resolve({ passed: false, output: String(error), time: 0 }) })
  })
}

/** Lines that a branch changed, from git's diff: { file: [[from, to], …] } */
export function changedLines(diff) {
  const result = {}
  let file
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ ')) file = line.startsWith('+++ b/') ? line.slice(6).trim() : undefined
    const hunk = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/.exec(line)
    if (hunk && file && hunk[2] !== '0') (result[file] ??= []).push([Number(hunk[1]), Number(hunk[1]) + Number(hunk[2] ?? 1) - 1])
  }
  return result
}

export async function audit(root, { test, targets, max = 100, timeout, seconds = Infinity, onProgress = () => {} }) {
  const end = Date.now() + seconds * 1000
  const parent = mkdtempSync(path.join(tmpdir(), 'test-audit-'))
  const target = path.join(parent, path.basename(root))
  mkdirSync(target)
  const clean = copyProject(root, target)
  let stopped = false
  const stop = () => { stopped = true }
  process.once('SIGINT', stop), process.once('SIGTERM', stop)
  try {
    const first = await run(test, target, (timeout ?? 600) * 1000)
    if (!first.passed) return { error: `The tests ${first.timedOut ? 'took too long' : 'fail'} before anything was changed, in a copy of the project. Fix that or use a narrower command first.`, output: first.output }
    const limit = timeout ? timeout * 1000 : Math.max(10000, first.time * 3)
    const untested = [], all = []
    for (const { file, ranges } of targets) {
      const source = readFileSync(path.join(target, file), 'utf8')
      const language = languageOf(file)
      // If even a broken file passes, the tests don't load it, or they load another copy of it
      writeFileSync(path.join(target, file), `)]} this is not code\n${source}`)
      const broken = await run(test, target, limit)
      writeFileSync(path.join(target, file), source)
      onProgress(file)
      if (broken.passed) { untested.push(file); continue }
      const list = changes(source, language).filter(({ line }) => !ranges || ranges.some(([from, to]) => line >= from && line <= to))
      all.push(...list.map((item) => ({ ...item, file })))
    }
    const chosen = choose(all, max), survived = []
    let noticed = 0, tried = 0
    // In big steps through the code, so that an early stop still saw all of it
    const step = Math.max(1, Math.ceil(chosen.length / 8))
    const order = Array.from({ length: step }, (_, i) => chosen.filter((_, j) => j % step === i)).flat()
    for (const change of order) {
      if (stopped || Date.now() > end) break
      tried++
      const place = path.join(target, change.file)
      const source = readFileSync(place, 'utf8')
      const after = apply(source, change)
      writeFileSync(place, after)
      const result = await run(test, target, limit)
      writeFileSync(place, source)
      if (result.passed) survived.push({ file: change.file, line: change.line, kind: change.kind, before: source.split('\n')[change.line - 1].trim(), after: after.split('\n')[change.line - 1].trim() })
      else noticed++
      onProgress(`${tried}/${chosen.length}`)
    }
    survived.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line)
    return { possible: all.length, tried, outOfTime: tried < chosen.length, noticed, survived, untested, seconds: Math.round(first.time / 100) / 10 }
  } finally {
    process.off('SIGINT', stop), process.off('SIGTERM', stop)
    clean()
    if (readdirSync(parent).length === 0) rmSync(parent, { recursive: true, force: true })
  }
}

export function print({ error, output, possible, tried, noticed, survived, untested, outOfTime, seconds }) {
  if (error) return `${error}\n\n${output.trim()}`
  const out = [`${tried} changes tried${possible > tried ? ` of ${possible} possible` : ''}: the tests noticed ${noticed} and missed ${survived.length}.`]
  if (outOfTime) out.push(`Out of time: one run of the tests takes ${seconds} s. Use a narrower test command, fewer lines, or a higher --seconds.`)
  if (untested.length) out.push('', 'Not loaded by these tests at all, or the tests use another copy of it (for example an installed package):', ...untested.map((file) => `  ${file}`))
  if (survived.length) out.push('', 'The tests still pass with each of these changes:')
  for (const { file, line, before, after } of survived) out.push('', `  ${file}:${line}`, `  - ${before}`, `  + ${after}`)
  return out.join('\n')
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { test: { type: 'string' }, changed: { type: 'string' }, max: { type: 'string', default: '100' }, timeout: { type: 'string' }, seconds: { type: 'string', default: '100' }, json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' } } })
  if (values.help) return console.log(HELP)
  if (!values.test) throw new Error('Say how to run the tests: --test "npm test". See --help')
  const max = Number(values.max), timeout = values.timeout && Number(values.timeout)
  const seconds = Number(values.seconds)
  if (!(max > 0) || !(seconds > 0) || (values.timeout && !(timeout > 0))) throw new Error('--max, --seconds and --timeout must be numbers above 0')
  const root = process.cwd()
  let targets = positionals.map((item) => {
    const match = /^(.*?)(?::(\d+)(?:-(\d+))?)?$/.exec(item)
    return { file: path.relative(root, path.resolve(root, match[1])).replaceAll('\\', '/'), ranges: match[2] && [[Number(match[2]), Number(match[3] ?? match[2])]] }
  })
  if (values.changed) {
    let diff
    try { diff = git(root, 'diff', '--relative', '--unified=0', '--no-color', '--no-ext-diff', '--src-prefix=a/', '--dst-prefix=b/', git(root, 'merge-base', values.changed, 'HEAD').trim()) } catch { throw new Error(`Git doesn't know "${values.changed}"`) }
    targets = Object.entries(changedLines(diff)).map(([file, ranges]) => ({ file, ranges })).filter(({ file }) => languageOf(file) && !isTestFile(file))
    for (const file of git(root, 'ls-files', '-z', '-o', '--exclude-standard').split('\0')) if (languageOf(file) && !isTestFile(file)) targets.push({ file })
  }
  for (const { file } of targets) {
    if (file.startsWith('..') || !existsSync(path.join(root, file))) throw new Error(`No such file in this project: ${file}`)
    if (!languageOf(file)) throw new Error(`Only JavaScript, TypeScript and Python: ${file}`)
  }
  if (!targets.length) throw new Error(values.changed ? `No code changed since ${values.changed}` : 'Name the files to check, or use --changed main')
  const result = await audit(root, { test: values.test, targets, max, timeout, seconds, onProgress: (text) => process.stderr.isTTY && process.stderr.write(`\r${text}   `) })
  console.log(values.json ? JSON.stringify(result, null, 2) : print(result))
  if (result.error) process.exitCode = 2
}

if (process.argv[1] && import.meta.filename === path.resolve(process.argv[1])) main().catch((error) => { console.error(error.message); process.exitCode = 2 })
