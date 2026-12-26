import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mask } from '../skills/test-audit/scripts/code.mjs'
import { scanText } from '../skills/test-audit/scripts/scan.mjs'

const js = (body, file = 'a.test.js') => scanText(file, body).map(({ rule }) => rule)
const it = (body) => js(`it('works', async () => {\n${body}\n})`)
const py = (body, file = 'test_a.py') => scanText(file, body).map(({ rule }) => rule)

test('mask hides text and keeps offsets', () => {
  const same = (source, language, expected) => { assert.equal(mask(source, language).length, source.length); assert.equal(mask(source, language), expected) }
  same("a('it(') // it(\nb", 'js', "a('   ')       \nb")
  same('x = `a ${b + `c`} d`', 'js', 'x = `  ${b + ` `}  `')
  same('x = /[/"]/g; y = a / b / c', 'js', 'x = /     g; y = a / b / c')
  same('<p>don\'t</p>; f("x")', 'js', '<p>don\'t</p>; f(" ")')
  same('(<C {...{ a: 1 }} />).x(); f()', 'js', '(<C {...{ a: 1 }} />).x(); f()')
  same("a = 'it' # x\nb = '''\nq'''", 'py', "a = '  '    \nb = '''\n '''")
})

const BAD = [
  ['no-check', 'run(1)'],
  ['always-true', 'expect(true).toBe(true)'],
  ['always-true', 'expect(result).toEqual(result)'],
  ['always-true', 'run(); assert(true)'],
  ['always-true', 'assert.equal(a, a)'],
  ['not-awaited', 'expect(run()).rejects.toThrow()'],
  ['unfinished-check', 'expect(run(1))'],
  ['unfinished-check', 'expect(run(1)).toBeNull;'],
  ['unfinished-check', 'expect(run(1)).not;'],
  ['check-only-in-catch', "try { await run() } catch (error) { expect(error.message).toBe('no') }"],
  ['weak-check', 'expect(run(1)).toBeDefined()'],
  ['not-awaited', 'assert.rejects(run())'],
  ['check-swallowed', 'try { expect(run(1)).toBe(2) } catch {}'],
  ['check-swallowed', 'try { assert.equal(run(1), 2) } catch (error) { console.log(error) }'],
]
for (const [rule, body] of BAD) test(`${rule}: ${body}`, () => assert.deepEqual(it(body), [rule]))

const GOOD = [
  'expect(run(1)).toBe(2)',
  "await expect(run()).rejects.toThrow('no')",
  'return expect(run()).resolves.toBe(1)',
  'await Promise.all([expect(a()).resolves.toBe(1), expect(b()).resolves.toBe(2)])',
  'const done = late ? expect(a).rejects.toBe(e) : expect(a).resolves.toBe(1)\nawait done',
  "expect.assertions(1)\ntry { await run() } catch (error) { expect(error.message).toBe('no') }",
  "try { await run(); expect.fail('should throw') } catch (error) { expect(error.message).toBe('no') }",
  'expect(run(1)).to.be.true',
  'await assert.rejects(run())',
  'try { expect(run(1)).toBe(2) } finally { stop() }',
  'try { await run(); assert.fail() } catch {} finally { assert.equal(code, 1) }',
  'try { expect(run(1)).toBe(2) } catch (error) { stop(); throw error }',
  'expect(ctx.now).toBe(ctx.now)',
  'expect(run(1)).toBeDefined()\nexpect(run(1).a).toBe(1)',
  'cy.get("a").should("exist")',
  '// @ts-expect-error a number is needed\nrun("a")',
]
for (const body of GOOD) test(`fine: ${body.split('\n')[0]}`, () => assert.deepEqual(it(body), []))

test('helpers, tables, groups and accepted tests', () => {
  assert.deepEqual(js("const same = (a) => { expect(a).toBe(1) }\nit('works', () => { same(run()) })"), [])
  assert.deepEqual(js("it.each([[1], [2]])('works %s', (n) => { run(n) })"), ['no-check'])
  assert.deepEqual(js("it.only('works', () => { expect(run()).toBe(1) })"), ['only'])
  assert.deepEqual(js("describe.only('group', () => { it('works', () => { expect(run()).toBe(1) }) })"), ['only'])
  assert.deepEqual(js("it.skip('works', () => { run() })\nxit('works', () => {})"), ['skipped', 'skipped'])
  assert.deepEqual(js("// audit-ignore: no-check a smoke test\nit('works', () => { run() })"), [])
  assert.deepEqual(js("const x = \"it('no', () => { run() })\""), [])
})

test('a mock of the module under test', () => {
  assert.deepEqual(js("jest.mock('../price')\n", 'src/price.test.ts'), ['mocks-its-subject'])
  assert.deepEqual(js("vi.mock('./api')\n", 'src/price.test.ts'), [])
  assert.deepEqual(js("vi.mock('./price', async () => ({ ...(await vi.importActual('./price')), now: vi.fn() }))\n", 'src/price.test.ts'), [])
  assert.deepEqual(js("import { a } from './price'\nvi.mock('../price')\n", 'src/price.test.ts'), [])
})

const PY_BAD = [
  ['no-check', 'def test_a():\n    run()\n'],
  ['no-check', 'def test_a():\n    """Later"""\n    pass\n'],
  ['always-true', 'def test_a():\n    run()\n    assert True\n'],
  ['always-true', 'def test_a():\n    assert (run() == 1, "wrong")\n'],
  ['always-true', 'def test_a():\n    assert result == result\n'],
  ['unfinished-check', 'def test_a():\n    run()\n    sender.called_once_with(1)\n    assert x == 1\n'],
  ['unfinished-check', 'def test_a():\n    run()\n    sender.assert_called_once\n'],
  ['check-only-in-catch', 'def test_a():\n    try:\n        run()\n    except ValueError as error:\n        assert str(error) == "no"\n'],
  ['check-swallowed', 'def test_a():\n    try:\n        assert run() == 1\n    except Exception:\n        pass\n'],
  ['skipped', '@pytest.mark.skip(reason="later")\ndef test_a():\n    run()\n'],
]
for (const [rule, body] of PY_BAD) test(`Python ${rule}: ${JSON.stringify(body)}`, () => assert.deepEqual(py(body), [rule]))

test('Python tests that are fine', () => {
  assert.deepEqual(py('def test_a(\n    client,\n) -> None:\n    assert run() == 1\n\n\ndef test_b():\n    with pytest.raises(ValueError):\n        run()\n'), [])
  assert.deepEqual(py('class TestA(TestCase):\n    def test_a(self):\n        self.assertEqual(run(), 1)\n\n    def test_b(self):\n        sender.assert_called_once_with(1)\n'), [])
  assert.deepEqual(py('def check(a):\n    assert a\n\n\ndef test_a():\n    check(run())\n'), [])
  assert.deepEqual(py('def test_a():\n    @app.route("/")\n    def test_index():\n        return "x"\n\n    assert run() == 1\n'), [])
  assert.deepEqual(py('def test_a():\n    assert (\n        run() == 1\n    )\n    assert (a == 1) and (b, c)\n'), [])
  assert.deepEqual(py('def test_a():\n    try:\n        run()\n        assert False\n    except ValueError as error:\n        assert error.args\n'), [])
})
