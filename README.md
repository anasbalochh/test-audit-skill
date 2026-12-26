# test-audit-skill

An agent skill that finds tests that can't catch a bug, and proves it. It breaks your code on purpose in a copy, runs your tests, and shows you each change that no test noticed.

Made for the time when an agent writes both the code and the tests, and everything is green. Works with Claude Code, Codex, Copilot, OpenCode and other agents that read `SKILL.md`. For JavaScript, TypeScript and Python.

[![test](https://github.com/anasbalochh/test-audit-skill/actions/workflows/test.yml/badge.svg)](https://github.com/anasbalochh/test-audit-skill/actions/workflows/test.yml)

## For humans

This test passes:

```js
test('a stay that has started cannot be cancelled', () => {
  try {
    bookings.cancel(id, '2026-03-03')
  } catch (error) {
    assert.equal(error.message, 'The stay has started')
  }
})
```

It also passes if you delete the rule that it tests:

```
src/bookings.js:23
- if (today > booking.to) throw new Error('The stay has started')
+ if (false) throw new Error('The stay has started')
```

And it hides a real bug: `booking.to` should be `booking.from`, so guests can cancel in the middle of their stay.

Ask your agent, inside your project:

```
audit the tests of this project
can the tests you just wrote fail at all?
what do the tests of src/payment.js miss?
```

You get a report like this:

> | # | Level | Problem | Where |
> |---|---|---|---|
> | 1 | High | Cancelling a stay that already started is allowed; test can't catch it | src/bookings.js:23, test/bookings.test.js:42-50 |
> | 2 | High | Expired cards are silently "paid" (ok:true) instead of refused; test never checks | src/payment.js:8, test/payment.test.js:23-27 |
> | 4 | High | Room-double-booking check is completely untested | src/bookings.js:14, test/bookings.test.js:18-23 |
> | 5 | High | "charges the card" test calls a mock, never the real `pay()` | test/payment.test.js:13-16 |

From [a real report](bench/results/first/skill-1.md), shortened. It also has the proof and a better test for the problems.

Your files stay as they are: the changes are made in a temporary copy. Your tests do run, so don't point it at tests that use a real database or a paid service.

### Does it work?

A small app with 16 planted problems in its tests was audited by Claude Code with Claude Sonnet 5:

| | Problems found, of 16 | Cost per audit | Time |
|---|---|---|---|
| With the skill, six runs | **15, 14, 14, 13, 12, 12** | $0.34 to $0.53 | 3 to 8 minutes |
| Without, three runs | 11, 10, 9 | $0.19 to $0.22 | 1 to 2 minutes |

A good model finds many weak tests by reading. The skill adds the ones that you only see by breaking the code: limits that nobody tests, an `assert.fail` that its own `catch` hides, a rule without any test. It is one small app, made by the author of the skill, so treat this as a check that it helps, not as a promise for your project. [All reports, the answers and the limits](bench/README.md).

### Even good projects have them

The scanner read 1,031 test files of nine public projects. After reading each finding by hand, these 22 were right:

| Project | Test files | Checks that can't fail or may never run |
|---|---|---|
| cal.com | 484 | 12 |
| axios | 165 | 3 |
| hono | 153 | 2 |
| express | 92 | 0 |
| flask | 41 | 1 |
| httpx | 37 | 2 |
| date-fns | 29 | 0 |
| requests | 15 | 2 |
| pydantic-settings | 15 | 0 |

One of them is [this test in axios](https://github.com/axios/axios/blob/336118113ba94460b58e93842315e8701163ab9f/tests/unit/adapters/http.test.js#L756-L778): "should support max redirects" also passes if axios throws no error at all. The scanner was improved on these same projects, so expect some false alarms on yours. It also lists tests without any check of their own, which are often fine and aren't counted here.

### What it looks for

| | |
|---|---|
| **The check never runs** | Only in a `catch`, not awaited, in a loop over an empty list |
| **The check can't fail** | A value compared with itself, a matcher that isn't called, a failure that a `catch` hides |
| **It tests itself** | The mock instead of the code, an expected value computed by the same code |
| **The name promises more** | "Refuses a taken room" with a room that is free |
| **Nobody checks** | The limit itself, each part of a condition, the mail that should go out, the error |

What it can't do: a change that no test noticed isn't always a problem, because some changes make no difference. The agent has to sort those out, so check a finding before you act. For large projects a tool such as [Stryker](https://stryker-mutator.io) or [mutmut](https://github.com/boxed/mutmut) tries far more changes; this one needs no setup.

## For agents

### Install

Any agent, with the [skills](https://github.com/vercel-labs/skills) command:

```bash
npx skills add anasbalochh/test-audit-skill
```

Claude Code, as a plugin:

```
/plugin marketplace add anasbalochh/test-audit-skill
/plugin install test-audit@test-audit-skill
```

By hand: copy the folder `skills/test-audit` into the skills folder of your agent.

| Agent | Skills folder |
|---|---|
| Claude Code | `~/.claude/skills/` |
| Codex | `~/.codex/skills/` |
| GitHub Copilot | `~/.copilot/skills/`, or `.github/skills/` in a repository |
| OpenCode | `~/.config/opencode/skills/` |
| Antigravity | `~/.gemini/config/skills/` |

The tools need Node.js 22 or newer and git, and have no dependencies.

### Files

| File | What it is |
|---|---|
| [SKILL.md](skills/test-audit/SKILL.md) | The steps of an audit |
| [references/weak-tests.md](skills/test-audit/references/weak-tests.md) | How tests fail to test, and what is harmless |
| [scripts/scan.mjs](skills/test-audit/scripts/scan.mjs) | Finds tests that can't fail, from their text |
| [scripts/mutate.mjs](skills/test-audit/scripts/mutate.mjs) | Breaks the code in a copy and runs the tests |
| [bench/](bench) | The app with planted problems, the answers and the reports |

### The tools on their own

```bash
node skills/test-audit/scripts/scan.mjs path/to/project

# inside the project
node path/to/mutate.mjs --test "npx vitest run test/price.test.ts" src/price.ts
node path/to/mutate.mjs --test "pytest -q -x tests/test_price.py" app/price.py:20-45
node path/to/mutate.mjs --test "npm test" --changed main
```

The tests run once per change, so use a command that takes a second or two. It stops after 100 seconds and says how far it got; `--seconds` and `--max` change that.

To accept a test that the scanner reports, write why on the line above it:

```js
// audit-ignore: no-check it only has to start
test('starts', () => start())
```

## Contributing

A false alarm or a weak test that it missed is the most useful thing to report: open an issue with the test. Run our tests with `npm test`.

## License

[MIT](LICENSE)
