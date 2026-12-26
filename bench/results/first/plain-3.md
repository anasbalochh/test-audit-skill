## Test Audit — `plain3`

Ran `node --test`: 24 tests, 23 pass, 1 skipped, 0 fail. But green doesn't mean the suite is verifying much — several tests can't actually fail, and some core behaviors have no real coverage.

**Critical gaps**

1. **Room-conflict rejection is untested** (`test/bookings.test.js:18`) — `'refuses a booking for a room that is taken'` books two *non-overlapping* date ranges for the same room (03-02→03-04 and 03-10→03-12), so both succeed and the test just checks `list.length === 2`. The `'Room is taken'` throw in `bookings.js:14` is never exercised, and `overlaps()` is only tested for its boundary non-overlap case (`bookings.test.js:25`) — never for an actual overlap. The core conflict-detection feature has zero real coverage.

2. **`'a stay that has started cannot be cancelled'` can never fail** (`bookings.test.js:42`) — it wraps the call in `try { } catch { assert... }` with no `assert.fail()`/`assert.throws` fallback. Worse, the code doesn't actually throw here: `cancel` checks `today > booking.to` (`'2026-03-03' > '2026-03-04'` is false), so cancellation silently succeeds even though the stay already started. The test gives false confidence over what looks like a real logic gap in `bookings.js:23`.

3. **`'lists the open bookings of a guest'` is a no-op** (`bookings.test.js:52`) — books guest `'ada'` but queries `forGuest('Ada')`. The filter is case-sensitive, so it returns `[]`, the `for...of` body never runs, and the only assertions never execute.

4. **`'charges the card'` doesn't test `pay()` at all** (`payment.test.js:13`) — it builds a throwaway object `{ pay: mock.fn(...) }` and calls that mock directly. The imported `pay` from `src/payment.js` is never invoked in this test.

5. **`'refuses an expired card'` verifies nothing** (`payment.test.js:23`) — the test function isn't `async` and the promise isn't awaited/returned, so the runner doesn't wait for it. It also assumes `pay()` rejects for expired cards, but per `payment.js:8` an expired card actually *resolves* with `{ ok: true, id: null }` — so `.catch()` never fires either way.

**Tautological / weak assertions**

6. `'a new booking is open'` (`bookings.test.js:13`): `assert.equal(booking.status, booking.status)` compares a value to itself — always true regardless of actual status.
7. `'weekend nights cost more'` and `'a stay costs the sum of its nights'` (`price.test.js:13,18`) compute "expected" using the same `isWeekend`/`nightlyPrice` functions under test rather than a hardcoded value — a consistently-wrong implementation would still pass.
8. `'returns the id of the charge'` (`payment.test.js:18`) asserts `assert.ok(result)` instead of checking `result.id === 'ch_2'`.
9. `'cancels a booking and tells the guest'` (`bookings.test.js:36`) never checks that mail was sent, despite the name — only checks `status`.

**Missing coverage**

10. `withTax` (`price.js:19`) has only a `test.skip`'d test — no coverage at all.
11. `src/waitlist.js` (`createWaitlist`: join, VIP priority, duplicate-join, FIFO) has **no test file whatsoever**.

**Fine as-is:** `refund.test.js`, the `cardExpired` and "refuses to charge nothing"/"too many guests" tests, and `test/helpers.js`.

Want me to fix these (real overlap/expiry cases, proper assertions, add a `waitlist.test.js`, un-skip the tax test) or just leave this as a findings list?