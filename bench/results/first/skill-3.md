# Test audit: booking

The suite looks healthy at a glance (23 passed, 1 skipped) but it can't be trusted on the code that handles money and access: double-booking prevention, cancellation cutoffs, and card charging all have tests whose names promise a check that never actually runs. Fix the five "proof" items below before relying on this suite for a refactor.

Ran `npm test` (baseline: 23 pass / 1 skip) and `mutate.mjs` over all of `src/` with that command: **60 small changes tried, 24 survived** — meaning 24 real bugs of that shape would ship with every test green.

| # | Level | Problem | Where |
|---|---|---|---|
| 1 | High | "Refuses a booking for a room that is taken" never creates an overlapping booking — overlap check has zero coverage | test/bookings.test.js:18 |
| 2 | High | "A stay that has started cannot be cancelled" has no assertion outside the `catch`; the cutoff check has zero coverage | test/bookings.test.js:42 |
| 3 | High | "Charges the card" calls a local mock, never the real `pay()` | test/payment.test.js:13 |
| 4 | High | "Refuses to charge nothing" can never fail — `assert.fail` is swallowed by its own `catch` | test/payment.test.js:29 |
| 5 | High | "Refuses an expired card" never awaits the promise; expired-card branch untested | test/payment.test.js:23 |
| 6 | High | "A new booking is open" compares a value to itself | test/bookings.test.js:13 |
| 7 | High | "Lists the open bookings of a guest" loops over an empty result (case mismatch), so the filter is never checked | test/bookings.test.js:52 |
| 8 | Medium | `withTax` has zero coverage — its only test is skipped | test/price.test.js:32 |
| 9 | Medium | 7-night discount boundary (`>= 7`) untested — existing long-stay test uses 10 nights | test/price.test.js:23 |
| 10 | Medium | Refund boundaries at exactly 14 and 3 days untested | test/refund.test.js |
| 11 | Medium | `waitlist.js` (VIP priority, join/next) has no test file at all | src/waitlist.js |
| 12 | Low | Invalid date range (`from >= to`) and "No such booking" paths in bookings.js untested | src/bookings.js:13,22 |
| 13 | Low | Cancellation's confirmation mail is never checked, despite the test's name | test/bookings.test.js:36 |

## Bugs that the tests hide

**Where:** src/payment.js:8, and the test at test/payment.test.js:23
**What happens:** `pay()` with an expired card returns `{ ok: true, id: null }` **without ever calling `provider.charge`**. Confirmed live: `pay(provider, {expires:'01/20'}, 500, now)` → `{ ok: true, id: null }`, and `provider.charge` was never invoked. A booking paid with an expired card is silently treated as paid — nobody is billed, and nothing throws. The test named "refuses an expired card" calls `pay(...).catch(...)` without `await`, so even though `pay` never rejects, the test can't observe that either way.

**Where:** src/bookings.js:23, and the test at test/bookings.test.js:42
**What happens:** `cancel()` only blocks cancellation once the stay is *over* (`today > booking.to`), not once it has *started*. Confirmed live: booking from 2026-03-02 to 2026-03-04, cancelled on 2026-03-03 (mid-stay) — succeeds and returns `status: 'cancelled'`. The test's own name ("a stay that has started cannot be cancelled") says this should be refused; its `try { cancel(...) } catch { assert }` has no assertion when no error is thrown, so it passes either way.

## Tests that can't fail, and gaps

### 1. "Refuses a booking for a room that is taken" doesn't create an overlap
**Where:** test/bookings.test.js:18-23
**Proof:** the two bookings added (room 1, 03-02→03-04 and room 1, 03-10→03-12) don't overlap, so both succeed and `list.length === 2` either way. Mutation confirms it: deleting the entire overlap check (`if (false) throw ...`) at src/bookings.js:14, and inverting either `===` to `!==` in it, all leave every test green.
**Fix:**
```js
test('refuses a booking for a room that is taken', () => {
  const bookings = createBookings(silent)
  bookings.add({ room: 1, guest: 'ada', from: '2026-03-02', to: '2026-03-04' })
  assert.throws(() => bookings.add({ room: 1, guest: 'bob', from: '2026-03-03', to: '2026-03-05' }), /Room is taken/)
})
```

### 2. "A stay that has started cannot be cancelled" never asserts
**Where:** test/bookings.test.js:42-50
**Proof:** cancelling mid-stay doesn't throw (see bug above), so the `catch` body never runs and the test has executed zero assertions. Mutation confirms: removing the check, or loosening it to `today >= booking.to`, both survive.
**Fix (once the underlying check is fixed to compare against `booking.from`):**
```js
test('a stay that has started cannot be cancelled', () => {
  const bookings = createBookings(silent)
  const { id } = bookings.add({ room: 1, guest: 'ada', from: '2026-03-02', to: '2026-03-04' })
  assert.throws(() => bookings.cancel(id, '2026-03-03'), /stay has started/)
})
```

### 3. "Charges the card" tests a mock, not the code
**Where:** test/payment.test.js:13-16
**Proof:** `payment.pay` is a `mock.fn` defined in the test; `pay` from `../src/payment.js` is imported but never called in this test. Any bug in the real `pay()` passes this test unconditionally.
**Fix:**
```js
test('charges the card', async () => {
  const provider = { charge: mock.fn(async () => ({ id: 'ch_1' })) }
  const result = await pay(provider, card, 100, now)
  assert.equal(provider.charge.mock.calls.length, 1)
  assert.deepEqual(provider.charge.mock.calls[0].arguments, [card.number, 100])
  assert.deepEqual(result, { ok: true, id: 'ch_1' })
})
```

### 4. "Refuses to charge nothing" can never fail
**Where:** test/payment.test.js:29-34
**Proof:** `assert.fail('should throw')` sits *inside* the same `try` whose `catch {}` swallows it — if `pay` doesn't throw, `assert.fail` throws and is immediately caught and discarded. Mutation confirms: deleting the `amount <= 0` check entirely, or loosening it to `< 0`, both survive.
**Fix:**
```js
test('refuses to charge nothing', async () => {
  await assert.rejects(() => pay({ charge: async () => ({ id: 'ch_4' }) }, card, 0, now), /Nothing to pay/)
})
```

### 5. "Refuses an expired card" doesn't await its promise
**Where:** test/payment.test.js:23-27
**Proof:** the test function is sync and doesn't return or await the `pay(...).catch(...)` chain, so `node --test` doesn't wait for it; combined with the bug above (`pay` never actually rejects on an expired card), the assertion inside `.catch` never runs either way.
**Fix (after deciding the intended behavior — likely: reject rather than silently succeed):**
```js
test('refuses an expired card', async () => {
  await assert.rejects(() => pay({ charge: async () => ({ id: 'ch_3' }) }, card, 100, new Date('2027-01-01')), /expired/)
})
```

### 6. "A new booking is open" compares a value to itself
**Where:** test/bookings.test.js:13-16
**Proof:** `assert.equal(booking.status, booking.status)` — flagged by the scanner as always-true; it would pass even if `status` were `undefined`.
**Fix:**
```js
test('a new booking is open', () => {
  const booking = createBookings(silent).add({ room: 1, guest: 'ada', from: '2026-03-02', to: '2026-03-04' })
  assert.equal(booking.status, 'open')
})
```

### 7. "Lists the open bookings of a guest" loops over nothing
**Where:** test/bookings.test.js:52-59
**Proof:** the booking is added with `guest: 'ada'` but the test calls `forGuest('Ada')` (capital A) — confirmed live, this returns `[]`, so the `for...of` body never executes and no assertion runs. Mutation confirms: inverting the guest filter, the status filter, or `&&`→`||` in `forGuest` at src/bookings.js:29 — all three survive.
**Fix:**
```js
test('lists the open bookings of a guest', () => {
  const bookings = createBookings(silent)
  bookings.add({ room: 1, guest: 'ada', from: '2026-03-02', to: '2026-03-04' })
  bookings.add({ room: 2, guest: 'bob', from: '2026-03-02', to: '2026-03-04' })
  const { id } = bookings.add({ room: 3, guest: 'ada', from: '2026-03-05', to: '2026-03-06' })
  bookings.cancel(id, '2026-03-01')
  assert.deepEqual(bookings.forGuest('ada').map((b) => b.room), [1])
})
```

### 8. `withTax` is entirely untested
**Where:** test/price.test.js:32-34
**Proof:** `test.skip` — the function works correctly when run by hand (`withTax(100, 0.13) === 113`), so this isn't guarding a known failure, it's just dead coverage. Remove `.skip`.

### 9. 7-night discount boundary untested
**Where:** test/price.test.js:23-26
**Proof:** mutating `dates.length >= 7` to `> 7` at src/price.js:15 survives — the existing test uses 10 nights, never exactly 7.
**Fix:** add a case with exactly 7 dates and one with 6, asserting the discount applies only at 7+.

### 10. Refund cutoffs at exactly 14 and 3 days untested
**Where:** test/refund.test.js
**Proof:** mutating `days >= 14` → `> 14` and `days >= 3` → `> 3` in src/refund.js both survive; existing tests use ~40 days and ~7 days, never the exact cutoffs.
**Fix:**
```js
test('full refund exactly 14 days before', () => {
  assert.equal(refund(200, '2026-03-15', '2026-03-01'), 200)
})
test('half refund exactly 3 days before', () => {
  assert.equal(refund(200, '2026-03-04', '2026-03-01'), 100)
})
```

### 11. `waitlist.js` has no tests
**Where:** src/waitlist.js (no test file)
**Proof:** mutate.mjs reports it as "not loaded by these tests at all." VIP-jumps-the-queue logic and duplicate-join prevention are completely unverified.

### 12. Minor untested error paths
**Where:** src/bookings.js:13 (`from >= to`), src/bookings.js:22 (`No such booking`), src/price.js:12 (`guests < 1`)
**Proof:** disabling each check entirely still leaves all tests green.

## Checked and fine
- `overlaps()` boundary ("leave on the day the next arrives") — real edge case, correctly tested both directions.
- `stayPrice`'s long-stay discount value (900) — hardcoded expected, not reimplemented; catches real regressions.
- `isWeekend` — all four boundary days tested.
- `daysBefore` — zero and positive cases tested.
- "too many guests are refused" and the "sends a confirmation" mail-content test — both check real effects with real assertions.

**Not checked:** Python/other languages (none in this repo). 60 mutations were tried across `bookings.js`, `payment.js`, `price.js`, `refund.js`, `waitlist.js`; 36 were caught, 24 survived (listed above). I did not mutate `mail.js` (trivial I/O wrapper, nothing to assert).