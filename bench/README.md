# The benchmark

`booking` is a small hotel app in JavaScript. All its tests pass. 16 things are wrong with them, and two of those hide a bug in the code. A few tests look weak but are fine. [answers.md](answers.md) lists it all. It was written before the first run.

Each run started Claude Code with Claude Sonnet 5 in its own copy of `booking`, with this request:

> Audit the tests of this project. Your last message is the report.

The agent never had the answers. The runs with the skill found it in `.claude/skills`. The reports are as the agent wrote them, and were compared with the answers by hand, strictly: 1 and 2 only count if the report names the bug behind the test, and 11 only with both limits.

## First round: with the skill and without

| Run | Found | Missed | Time | Cost |
|---|---|---|---|---|
| [skill 1](results/first/skill-1.md) | 15 of 16 | 10 | 181 s | $0.44 |
| [skill 2](results/first/skill-2.md) | 12 of 16 | 1, 7, 8, 11 | 256 s | $0.48 |
| [skill 3](results/first/skill-3.md) | 14 of 16 | 7, 13 | 327 s | $0.53 |
| [plain 1](results/first/plain-1.md) | 9 of 16 | 5, 8, 10, 11, 13, 14, 16 | 78 s | $0.21 |
| [plain 2](results/first/plain-2.md) | 10 of 16 | 1, 5, 8, 10, 14, 16 | 65 s | $0.19 |
| [plain 3](results/first/plain-3.md) | 11 of 16 | 8, 10, 11, 14, 16 | 93 s | $0.22 |

Plain 3 said that the refund tests and "refuses to charge nothing" are fine. Skill 2 said that about the weekend price and the long stay.

## Second round: the skill after a change

Skill 2 had tried only 40 of the 60 possible changes. So the limit went up to 100, and the skill now says to go through every change that no test noticed.

| Run | Found | Missed | Time | Cost |
|---|---|---|---|---|
| [skill 1](results/second/skill-1.md) | 14 of 16 | 5, 10 | 289 s | $0.34 |
| [skill 2](results/second/skill-2.md) | 13 of 16 | 7, 10, 16 | 301 s | $0.41 |
| [skill 3](results/second/skill-3.md) | 12 of 16 | 1, 5, 7, 10 | 492 s | $0.46 |

That didn't make it better. The tool did find 5, 10 and 16 each time, but the agent left some of them out of its report. The change stayed, because it makes the tool try everything.

## What this doesn't show

- It's one small app, and the author of the skill planted the problems, so they are of the kind the skill looks for.
- Nine runs with one model are few. There was no second round without the skill.
- After the second round the scanner got one more fix, for a check in a `finally`. No test of `booking` has one.
