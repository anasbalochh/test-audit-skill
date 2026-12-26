## Test Audit — `plain2` (booking)

Ran the suite: **23 pass, 1 skip, 0 fail** — but passing is misleading. Several tests pass without actually exercising the behavior they claim to test.

### Tests that pass without testing anything (false confidence)

1. **`bookings.test.js: "a new booking is open"`** (line 15) — asserts `booking.status === booking.status`, i.e. compares a value to itself. Always true regardless of implementation. Should be `assert.equal(booking.status, 'open')`.

2. **`bookings.test.js: "refuses a booking for a room that is taken"`** (lines 18-23) — the two bookings use non-overlapping dates (Mar 2-4 and Mar 10-12), so the "room taken" rejection path never fires; both adds succeed and `list.length === 2` trivially passes. The test name promises conflict-refusal behavior that is never exercised.

3. **`bookings.test.js: "a stay that has started cannot be cancelled"`** (lines 42-50) — wraps `cancel()` in try/catch but has no `assert.fail()` after the call and no assertion outside the catch. If `cancel` stopped throwing entirely, this test would still pass silently.

4. **`bookings.test.js: "lists the open bookings of a guest"`** (lines 52-59) — booking is added with guest `'ada'`, but `forGuest('Ada')` (capital A) is called. Since `forGuest` does exact string match, it returns an empty array, so the `for` loop body (containing the actual assertions) never runs. Zero coverage disguised as a passing test.

5. **`payment.test.js: "charges the card"`** (lines 13-16) — doesn't call the imported `pay` function at all. It builds a local ad-hoc mock object `{ pay: mock.fn(...) }` and asserts the mock's own canned return value against itself. `src/payment.js` is untouched by this test.

6. **`payment.test.js: "refuses an expired card"`** (lines 23-27) — not `async`, doesn't `await`/`return` the promise, and relies on `.catch()`. But looking at `src/payment.js:8`, an expired card causes `pay()` to **resolve** with `{ ok: true, id: null }`, not reject — so `.catch()` never fires, and since the test function itself doesn't wait for the promise, Node moves on before it even settles. The test currently passes for two independent reasons that have nothing to do with correctness.

### Real bug this masks

`src/payment.js:6-11` — `pay()` silently treats an expired card as a *successful* payment (`{ ok: true, id: null }`) instead of throwing/rejecting. Given the test named "refuses an expired card" and the `cardExpired` helper's existence, this looks like the intended behavior is rejection, but the implementation (and the broken test) let it slip through. Worth confirming with whoever owns this file.

### Weak assertions

- **`payment.test.js: "returns the id of the charge"`** (line 20) — `assert.ok(result)` only checks truthiness, not that `result.id === 'ch_2'` or `result.ok === true`.
- **`price.test.js: "weekend nights cost more"`** and **`"a stay costs the sum of its nights"`** — expected values are computed by calling the *same* source functions (`isWeekend`, `nightlyPrice`) the test is supposed to validate, rather than a hard-coded expectation. A broken multiplier or weekend rule could still pass if the test and implementation break the same way for the one case tested (the literal `1.2` in the price test is the one independent part — a genuine multiplier bug would still be caught there, but weekend-detection bugs would not be).

### Coverage gaps

- **`src/mail.js`** and **`src/waitlist.js`** have no test files at all — `createWaitlist()`'s VIP-priority logic and `join`/`next` behavior are completely untested.
- **`withTax`** (`src/price.js:19`) is only covered by a `test.skip`'d case (`price.test.js:32`) — it has zero active coverage.
- `refund.js`'s boundary at exactly 14 days and exactly 3 days isn't tested (only comfortably-inside-range values and the "0 days" edge are covered).

### Summary

Of the 24 tests, at least **6 are vacuous** (pass no matter what the implementation does) due to self-comparison, non-overlapping test data, missing failure assertions, a case-sensitivity typo, testing a mock instead of the real function, and an un-awaited promise. One real behavioral question (does an expired card get silently "paid" or rejected?) is hidden behind one of these broken tests. Two modules (`mail.js`, `waitlist.js`) and one function (`withTax`) have no active coverage.