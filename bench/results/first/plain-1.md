Confirmed: no test file exists for `waitlist.js` at all. All 24 tests currently pass (1 skipped), but the suite has several tests that pass without actually verifying anything. Here's the audit:

## Tests that don't test what they claim (false confidence)

1. **`test/bookings.test.js:13-16` "a new booking is open"** — asserts `booking.status === booking.status`, i.e. a value against itself. Always true no matter what `status` is. Should be `assert.equal(booking.status, 'open')`.

2. **`test/bookings.test.js:18-23` "refuses a booking for a room that is taken"** — the two bookings added use non-overlapping dates (Mar 2–4 and Mar 10–12), so no conflict ever occurs; it just asserts `list.length === 2`. The "refuses... taken" behavior (`bookings.js:14`, "Room is taken") is never exercised, and there's no `assert.throws` anywhere in the file for it.

3. **`test/bookings.test.js:52-59` "lists the open bookings of a guest"** — adds a booking for guest `'ada'` but calls `forGuest('Ada')` (capital A). Since the filter is case-sensitive, this returns an empty array, so the `for` loop body (where the actual assertions live) never runs. The test passes trivially and the `forGuest` logic is effectively untested.

4. **`test/bookings.test.js:42-50` "a stay that has started cannot be cancelled"** and **`test/payment.test.js:23-27` "refuses an expired card"** — both use a bare `try { risky() } catch (e) { assert(...) }` with no `assert.fail()`/count check if it *doesn't* throw. If the call doesn't throw, the test passes silently with zero assertions executed. In the bookings case this also masks a real discrepancy: cancelling with `today='2026-03-03'` against a Mar 2–4 booking does **not** throw, because `bookings.js:23` checks `today > booking.to` (i.e. "stay has ended"), not "stay has started" — so the implementation doesn't match its own error message/intent, and the test can't catch it because it never asserts.

5. **`test/payment.test.js:13-16` "charges the card"** — never calls the imported `pay` function at all. It builds a disconnected local mock object (`payment.pay = mock.fn(...)`) and asserts against that mock's hardcoded return value. This test exercises nothing in `src/payment.js`.

6. **`test/payment.test.js:23-27` "refuses an expired card"** — in addition to the dangling-catch issue above, the test function is synchronous and never awaits/returns the promise from `pay(...).catch(...)`, so `node:test` doesn't wait for it — the assertion may run after the test is already marked passed, or not be awaited into the result at all. Also, per `payment.js:6-10`, an expired card causes `pay` to return `{ ok: true, id: null }` rather than throwing — so the test's premise ("refuses" with an error matching `/expired/`) doesn't match actual behavior, and the broken await is the only reason this discrepancy isn't currently failing the suite.

## Weak tests (tautological expected values)

7. **`test/price.test.js:13-16` "weekend nights cost more"** and **`:18-21` "a stay costs the sum of its nights"** — both compute their "expected" value by re-deriving it from `isWeekend`/`nightlyPrice` inline, essentially mirroring the implementation rather than asserting a fixed, independently-known value. A rounding or multiplier bug in `price.js` would likely reproduce itself in the test's expectation too.

## Coverage gaps

8. **`src/waitlist.js` has no test file at all** — `join` (including the duplicate-guest `false` return) and `next` (including the VIP-priority logic) are completely untested.

9. **`withTax` (`src/price.js:19-21`) is only covered by a skipped test** (`test/price.test.js:32-34`, `test.skip`), so it has zero active coverage.

10. **`test/helpers.js`** has no `test()` calls but gets picked up by `node --test`'s file discovery and shows up as a phantom passing "test" in output (`✔ test\helpers.js`) — harmless, but it's noise in the test report and worth renaming/excluding (e.g. move it out of the default test glob) to keep output clean.

## Summary

The suite is green (23 pass, 1 skip) but that's partly illusory: at least 6 tests (`bookings.test.js` ×4, `payment.test.js` ×2) pass without their core assertions ever actually running, due to tautological comparisons, mismatched test data (case sensitivity, non-overlapping dates), or dangling try/catch and unawaited promises. The `payment.test.js` "refuses an expired card" case also hides a real mismatch between the implementation and its intended behavior. Fixing the assertions in those tests, adding `waitlist.js` coverage, and un-skipping/fixing the `withTax` test would be the highest-value next steps.