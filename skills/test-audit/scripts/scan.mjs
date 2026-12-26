#!/usr/bin/env node
// Finds tests that pass whatever the code does. It only reads files.
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { closing, isTestFile, languageOf, lineCounter, mask } from './code.mjs'

export const RULES = {
  'always-true': ['high', 'This check passes whatever the code does.'],
  'not-awaited': ['high', 'The check runs after the test has ended, so its failure is lost or lands in another test.'],
  'no-check': ['medium', 'No check in the test itself. It only fails if the code throws, or if a helper in another file checks.'],
  'unfinished-check': ['high', 'The matcher is missing or never called, so nothing is compared.'],
  'check-only-in-catch': ['high', "If the code doesn't throw, no check runs and the test passes."],
  'check-swallowed': ['high', 'The check is inside a try, and the catch hides its failure.'],
  'mocks-its-subject': ['high', 'The module that this file should test is replaced by a mock.'],
  'only': ['high', 'All other tests in this file are skipped.'],
  'skipped': ['low', "This test doesn't run."],
  'weak-check': ['low', 'It only checks that there is some value. Almost any wrong result passes.'],
}

const HELP = `Usage: node scan.mjs [folder or file ...] [--json]

Finds JavaScript, TypeScript and Python tests that can't fail. It runs nothing.
To accept one, put this on the line above:  // audit-ignore: rule-name because …`

const CHECK = /\b(?:expect|assert|should|verif|ensure|validate|check|must|throws|rejects|raises|warns|approve|fail(?=\())\w*|\b[a-z]\w*(?:Expect|Assert|Should|Check|Verify)\w*|_(?:assert|check|verify|expect)\w*|\b(?:toMatch|toThrow|matchSnapshot|snapshot)\w*|\bt\.(?:is|not|deepEqual|true|false|truthy|falsy|same|equal|equals|ok|notOk|pass|like|regex|snapshot|end|plan|throws)\b|\bdone\b|\bpytest\.\w+\(/i

function scanJs(text, code, report) {
  const helpers = new Set()
  for (const match of code.matchAll(/\b(?:function\s+([\w$]+)|(?:const|let|var)\s+([\w$]+)\s*=\s*(?:async\s*)?(?:function\b|\([^()]*\)\s*(?::[^=]+)?=>|[\w$]+\s*=>))/g)) {
    const open = code.indexOf('{', match.index + match[0].length)
    if (open > 0 && CHECK.test(code.slice(match.index, closing(code, open)))) helpers.add(match[1] ?? match[2])
  }
  for (const match of code.matchAll(/(?<![.\w$])(fit|xit|xtest|it|test)((?:\.\w+)*)\s*(?=[(`])/g)) {
    if (match[2].includes('describe') || /\b(function|const|let|var|import|\{|,)\s*$/.test(code.slice(0, match.index).slice(-12))) continue
    let open = match.index + match[0].length
    if (/\.each\b/.test(match[2])) {
      open = code[open] === '`' ? code.indexOf('`', open + 1) + 1 : closing(code, open)
      open += /^\s*/.exec(code.slice(open))[0].length
    }
    if (code[open] !== '(') continue
    const end = closing(code, open), at = match.index
    const inner = code.slice(open + 1, end - 1)
    const title = /^\s*(['"`])([\s\S]*?)\1\s*,/.exec(inner)
    if (!title) continue
    const start = open + 1 + title.index + title[0].length
    const name = text.slice(open + 1, start).trim().replace(/,$/, '').replace(/\s+/g, ' ').slice(0, 90)
    const body = code.slice(start, end - 1)
    if (!/=>|\bfunction\b/.test(body)) continue
    if (/\.only\b/.test(match[2]) || match[1] === 'fit') report('only', at, name)
    if (/\.(skip|todo|fixme)\b/.test(match[2]) || match[1][0] === 'x') { report('skipped', at, name); continue }
    checkJsBody(text, code, start, end - 1, at, name, helpers, report)
  }
  for (const match of code.matchAll(/(?<![.\w$])(?:describe|suite|context)\.only\b|(?<![.\w$])fdescribe\b/g)) report('only', match.index, 'a whole group')
}

function checkJsBody(text, code, start, end, at, name, helpers, report) {
  const body = code.slice(start, end)
  const calls = [...body.matchAll(/([\w$]+)\s*\(/g)].map((match) => match[1])
  if (!CHECK.test(body) && !calls.some((call) => helpers.has(call)) && !text.slice(start, end).includes('@ts-expect-error')) return report('no-check', at, name)

  const checks = [...body.matchAll(/(?<![.\w$])expect\s*\(/g)].map((match) => {
    const from = match.index, open = from + match[0].length - 1, close = closing(body, open)
    let to = close
    const chain = []
    for (let part; (part = /^\s*\??\.\s*([\w$]+)/.exec(body.slice(to))); ) {
      to += part[0].length
      const call = /^\s*\(/.exec(body.slice(to))
      chain.push(part[1] + (call ? '()' : ''))
      if (call) to = closing(body, to + call[0].length - 1)
    }
    const original = text.slice(start, end)
    return { from, to, chain, value: original.slice(open + 1, close - 1).trim(), args: original.slice(close, to) }
  })
  for (const { from, to, chain, value, args } of checks) {
    const before = body.slice(0, from).trimEnd(), after = body.slice(to)
    const last = chain.at(-1)
    if (!last || /^(toBe|toEqual|toStrictEqual|toHave\w+|toMatch\w*|toThrow\w*|toContain\w*|toBe\w+|not|resolves|rejects)$/.test(last)) {
      // expect(value.should.be.true) has its check inside
      if (/^\s*(;|\n|\}|$)/.test(after) && !/[(,=]$/.test(before) && !/\.should\b/.test(value)) report('unfinished-check', start + from, name)
      continue
    }
    if (/^(resolves|rejects)/.test(chain[0]) && !/(\bawait|\breturn|=>|[([,=?:]|\bvoid)$/.test(before) && !/^\s*\.(then|catch)\b/.test(after)) report('not-awaited', start + from, name)
    const wanted = /\.(toBe|toEqual|toStrictEqual)\s*\(([\s\S]*)\)$/.exec(args)
    const literal = /^(true|false|null|undefined|\d+|'[^']*'|"[^"]*")$/
    if (wanted && !chain.includes('not') && wanted[2].trim() === value && (literal.test(value) || (wanted[1] === 'toBe' ? /^[\w$]+$/ : /^[\w$.]+$/).test(value))) report('always-true', start + from, name)
    else if (value === 'true' && last === 'toBeTruthy()') report('always-true', start + from, name)
  }
  for (const match of body.matchAll(/\bassert(?:\.(?:equal|strictEqual|deepEqual|deepStrictEqual|ok))?\s*\(/g)) {
    const inner = text.slice(start + match.index + match[0].length, start + closing(body, match.index + match[0].length - 1) - 1).trim()
    if (/^true$/.test(inner) || /^([\w$.]+)\s*,\s*\1$/.test(inner)) report('always-true', start + match.index, name)
  }
  for (const match of body.matchAll(/\bassert\.(?:rejects|doesNotReject)\s*\(/g)) {
    const after = body.slice(closing(body, match.index + match[0].length - 1))
    if (!/(\bawait|\breturn|=>|[([,=?:]|\bvoid)$/.test(body.slice(0, match.index).trimEnd()) && !/^\s*\.(then|catch)\b/.test(after)) report('not-awaited', start + match.index, name)
  }
  for (const match of body.matchAll(/\btry\s*\{/g)) {
    const close = closing(body, match.index + match[0].length - 1)
    const handler = /^\s*catch\s*(?:\([^)]*\)\s*)?\{/.exec(body.slice(close))
    if (!handler) continue
    const open = close + handler[0].length - 1
    // A check in the finally still counts
    const last = body.slice(closing(body, open))
    if (/^\s*finally\b/.test(last) && CHECK.test(last)) continue
    if (/(?<![.\w$])(?:expect|assert)\s*[.(]/.test(body.slice(match.index, close)) && !/\b(fail|throw|expect|assert|should|done|reject|return|exit)\b|=/.test(body.slice(open, closing(body, open)))) report('check-swallowed', start + match.index, name)
  }
  for (const match of body.matchAll(/\bcatch\s*(?:\([^)]*\)\s*)?\{/g)) {
    const open = match.index + match[0].length - 1, close = closing(body, open)
    const outside = body.slice(0, match.index) + body.slice(close)
    if (CHECK.test(body.slice(open, close)) && !CHECK.test(outside.replace(/\bcheck\w*/gi, '')) && !/\bfail\b|\bthrow\b|\bdone\b|\bassertions\b/.test(outside) && !calls.some((call) => helpers.has(call))) report('check-only-in-catch', start + match.index, name)
  }
  if (checks.length && !/\bassert\b/.test(body) && !calls.some((call) => helpers.has(call)) && checks.every(({ chain }) => chain.length === 1 && /^(toBeDefined|toBeTruthy)\(\)$/.test(chain[0]))) report('weak-check', at, name)
}

function scanPy(text, code, report) {
  const lines = code.split('\n'), starts = []
  for (let i = 0, at = 0; i < lines.length; at += lines[i].length + 1, i++) starts.push(at)
  const functions = []
  for (const [index, line] of lines.entries()) {
    const match = /^(\s*)(?:async\s+)?def\s+(\w+)\s*\(/.exec(line)
    if (!match) continue
    // The signature can take several lines
    const open = starts[index] + line.indexOf('(')
    const after = code.indexOf(':', closing(code, open))
    let last = index + 1
    while (last < lines.length && (starts[last] <= after || !lines[last].trim() || /^\s*/.exec(lines[last])[0].length > match[1].length)) last++
    const end = last < lines.length ? starts[last] : code.length
    let first = index
    while (first > 0 && /^\s*(@|\)|["'\w].*[,(]\s*$|\S.*\)\s*$)/.test(lines[first - 1]) && lines[first - 1].trim() && !/^\s*(def|class|return|assert)\b/.test(lines[first - 1]) && /^\s*/.exec(lines[first - 1])[0].length >= match[1].length) first--
    // A function inside a test isn't a test, whatever its name
    const nested = functions.some((other) => starts[index] < other.end)
    functions.push({ nested, name: match[2], at: starts[index], start: after + 1, end, decorators: code.slice(starts[first], starts[index]) })
  }
  const helpers = new Set(functions.filter(({ name, start, end }) => !name.startsWith('test') && CHECK.test(code.slice(start, end))).map(({ name }) => name))
  for (const { name, at, start, end, decorators, nested } of functions) {
    if (nested || !/^test(_|[A-Z]|$)/.test(name) || /fixture/.test(decorators)) continue
    const body = code.slice(start, end)
    if (/@(?:pytest\.mark\.|unittest\.)?skip\b/.test(decorators)) { report('skipped', at, name); continue }
    if (!body.trim().replace(/^("""|''')\s*\1/, '').replace(/\b(pass|\.\.\.)/g, '').trim()) { report('no-check', at, name); continue }
    const calls = [...body.matchAll(/(\w+)\s*\(/g)].map((match) => match[1])
    if (!CHECK.test(body) && !calls.some((call) => helpers.has(call))) { report('no-check', at, name); continue }
    for (const match of body.matchAll(/^[ \t]*assert\s+([^\n]+?)\s*$/gm)) {
      const from = start + match.index + match[0].indexOf('assert')
      const original = text.slice(from + 6, start + match.index + match[0].length).trim()
      if (/^(True|1)$/.test(original) || /^([\w.]+)\s*(==|is)\s*\1$/.test(original)) report('always-true', from, name)
      // assert (value, "message") is a tuple, and a tuple is true
      else if (match[1].startsWith('(') && closing(match[1], 0) === match[1].length && topComma(match[1])) report('always-true', from, name)
      else if (/^[\w.]*\bassert_\w+$/.test(original)) report('unfinished-check', from, name)
    }
    for (const match of body.matchAll(/self\.(assertTrue\(\s*True\s*\)|assert(?:Equal|Is)\(\s*([\w.]+)\s*,\s*\2\s*\))/g)) report('always-true', start + match.index, name)
    for (const match of body.matchAll(/^[ \t]*(?:assert\s+)?[\w.]+\.(called_once_with|called_with|has_calls|called_once\b(?=\s*\()|assert_called\w*|assert_not_called|assert_awaited\w*)[ \t]*(\(?)/gm)) {
      const real = match[1].startsWith('assert_')
      if (real ? !match[2] && /^[ \t]*(\n|$)/.test(body.slice(match.index + match[0].length)) : match[2]) report('unfinished-check', start + match.index + match[0].search(/\S/), name)
    }
    for (const match of body.matchAll(/^([ \t]*)except\b[^\n]*:[ \t]*\n/gm)) {
      const rest = body.slice(match.index + match[0].length).split('\n')
      let size = 0
      while (size < rest.length && (!rest[size].trim() || /^[ \t]*/.exec(rest[size])[0].length > match[1].length)) size++
      const attempt = body.slice(0, match.index).split(new RegExp(`^${match[1]}try:`, 'm')).at(-1)
      if (/^\s*except\s*(Exception|BaseException|AssertionError)?\b[^\n]*:/.test(match[0]) && !/except\s+(?!Exception|BaseException|AssertionError)\w/.test(match[0]) && /^[ \t]*(assert\b|self\.assert)/m.test(attempt) && /^\s*(pass|\.\.\.)?\s*$/.test(rest.slice(0, size).join('\n'))) report('check-swallowed', start + match.index, name)
      const inside = rest.slice(0, size).join('\n'), outside = body.slice(0, match.index) + rest.slice(size).join('\n')
      if (CHECK.test(inside) && !CHECK.test(outside.replace(/\bcheck\w*/gi, '')) && !/\bfail\b|\braise\b/.test(outside)) report('check-only-in-catch', start + match.index, name)
    }
  }
}

function topComma(text) {
  let depth = 0
  for (const c of text) {
    if ('([{'.includes(c)) depth++
    else if (')]}'.includes(c)) depth--
    else if (c === ',' && depth === 1) return true
  }
  return false
}

export function scanText(file, text) {
  text = text.replaceAll('\r\n', '\n')
  const language = languageOf(file), code = mask(text, language), lineOf = lineCounter(text), lines = text.split('\n')
  const found = []
  const report = (rule, offset, test) => {
    const line = lineOf(offset)
    if ([lines[line - 1], lines[line - 2]].some((content) => new RegExp(`audit-ignore:?[^\\n]*\\b${rule}(?![\\w-])`).test(content ?? ''))) return
    found.push({ rule, severity: RULES[rule][0], file, line, test })
  }
  if (language === 'py') scanPy(text, code, report)
  else {
    scanJs(text, code, report)
    const subject = path.posix.basename(file).replace(/[._-](test|spec|cy)?\.?[cm]?[jt]sx?$/, '').replace(/[._-](test|spec)$/, '')
    for (const match of code.matchAll(/\b(?:jest|vi)\.mock\s*\(/g)) {
      const target = /^\s*['"](\.{1,2}\/[^'"]+|@\/[^'"]+)['"]\s*(\)|,)/.exec(text.slice(match.index + match[0].length))
      if (!target || path.posix.basename(target[1]).replace(/\.[cm]?[jt]sx?$/, '') !== subject) continue
      // Another module with the same name can be the subject
      const others = [...text.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g)].filter((item) => item[1] !== target[1] && path.posix.basename(item[1]).replace(/\.[cm]?[jt]sx?$/, '') === subject)
      if (others.length) continue
      const whole = text.slice(match.index, closing(code, match.index + match[0].length - 1))
      if (!/requireActual|importActual|importOriginal|spy\s*:\s*true/.test(whole)) report('mocks-its-subject', match.index, subject)
    }
  }
  return found
}

const SKIP = new Set(['node_modules', 'vendor', 'dist', 'build', 'venv', '__pycache__', 'coverage', 'site-packages'])
export function findTests(root, folder = '') {
  try {
    const list = execFileSync('git', ['ls-files', '-z', '-co', '--exclude-standard'], { cwd: path.join(root, folder), encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] }).split('\0').filter(Boolean)
    return list.filter((file) => languageOf(file) && isTestFile(file) && !file.split('/').some((part) => SKIP.has(part))).sort()
  } catch {}
  const files = []
  for (const entry of readdirSync(path.join(root, folder), { withFileTypes: true })) {
    const item = folder ? `${folder}/${entry.name}` : entry.name
    if (entry.isDirectory()) { if (!SKIP.has(entry.name) && !entry.name.startsWith('.')) files.push(...findTests(root, item)) }
    else if (languageOf(item) && isTestFile(item)) files.push(item)
  }
  return files
}

export function scan(root, files = findTests(root)) {
  const problems = []
  let tests = 0
  for (const file of files) {
    let text
    try { text = readFileSync(path.join(root, file), 'utf8') } catch { continue }
    if (text.length > 1e6) continue
    tests++
    problems.push(...scanText(file, text))
  }
  const order = Object.keys(RULES)
  problems.sort((a, b) => order.indexOf(a.rule) - order.indexOf(b.rule) || a.file.localeCompare(b.file) || a.line - b.line)
  return { files: tests, problems }
}

export function print({ files, problems }) {
  const out = [`${files} test files read.`]
  for (const rule of new Set(problems.map((item) => item.rule))) {
    const list = problems.filter((item) => item.rule === rule), [severity, why] = RULES[rule]
    out.push('', `${severity.toUpperCase()}  ${rule} (${list.length})`, `  ${why}`, ...list.map(({ file, line, test }) => `  ${file}:${line}  ${test}`))
  }
  if (!problems.length) out.push('', files ? 'No test that can\'t fail was found.' : 'No JavaScript, TypeScript or Python tests found.')
  return out.join('\n')
}

if (process.argv[1] && import.meta.filename === path.resolve(process.argv[1])) {
  try {
    const { values, positionals } = parseArgs({ allowPositionals: true, options: { json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' } } })
    if (values.help) console.log(HELP)
    else {
      const files = positionals.filter((item) => languageOf(item)), folder = positionals.find((item) => !languageOf(item)) ?? '.'
      const result = scan(path.resolve(folder), files.length ? files : undefined)
      console.log(values.json ? JSON.stringify(result, null, 2) : print(result))
    }
  } catch (error) { console.error(error.message); process.exitCode = 2 }
}
