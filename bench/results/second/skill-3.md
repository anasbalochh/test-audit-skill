# Test audit: Booking

The suite looks healthy at a glance (23 passing, 1 skipped) but several tests cannot fail no matter what the code does, and the two places that would cost real money if wrong — charging an expired card, and letting someone double-book a room — are effectively unverified. Fix the swallowed-assertion and unawaited-promise tests first; they are the ones most likely hiding a live bug.

| # | Level | Problem | Where |
|---|---|---|---|
| 1 | High | Assertion is swallowed by an empty `catch` — test always passes | test/payment.test.js:29-34 |
| 2 | High | Promise rejection checked in an un-awaited `.catch`, and `pay()` never rejects anyway | test/payment.test.js:23-27 |
| 3 | High | "Room is taken" test uses two non-overlapping bookings — the overlap check it names is never exercised | test/bookings.test.js:18-23 |
| 4 | High | Self-comparison `equal(x, x)` — can never fail | test/bookings.test.js:15 |
| 5 | High | Check lives only inside a `catch` that may never trigger | test/bookings.test.js:42-50 |
| 6 | Medium | Loop body runs 0 times (`'Ada'` ≠ `'ada'`) — assertions never execute | test/bookings.test.js:52-59 |
| 7 | Medium | Test builds its own mock and asserts the mock returns what it was told; real `pay()` never called | test/payment.test.js:13-16 |
| 8 | Medium | `assert.ok(result)` on an object — doesn't check `ok` or `id` | test/payment.test.js:18-21 |
| 9 | Medium | No test at the exact discount/refund boundaries (7 nights, 3 days, 14 days) | src/price.js:15, src/refund.js:10-11 |
| 10 | Medium | No test for `cancel()` on an unknown id, or `add()` with `from === to` | src/bookings.js:13,22 |
| 11 | Low/Medium | `waitlist.js` (join, VIP priority, next) has no test file at all | src/waitlist.js |
| 12 | Low | `withTax` test is `.skip`'d — function entirely untested | test/price.test.js:32 |

## Bugs that the tests hide
**Where:** src/payment.js:8, and the test at test/payment.test.js:23-27
**What happens:** `pay()` on an expired card returns `{ ok: true, id: null }` — it reports success and never calls the provider, instead of refusing the charge. Any caller trusting `ok` would treat an expired-card payment as a successful one. The test named "refuses an expired card" doesn't catch this: it calls `.catch(...)` without `await`/`return`, so the test function returns (and passes) before the promise even settles — and even if it were awaited, `pay()` never rejects, so the `.catch` body would never run anyway.

## Tests that can't fail, and gaps

### 1. `refuses to charge nothing` can never fail
**Where:** test/payment.test.js:29-34
**Proof:** `assert.fail('should throw')` sits inside the same `try` as the call, and the `catch {}` is empty, so the failure it raises is swallowed either way. Mutation-tested by deleting the `amount <= 0` check in src/payment.js:7 (`if (false) throw ...`) — suite still passes.
**Fix:**
```js
test('refuses to charge nothing', async () => {
  await assert.rejects(
    () => pay({ charge: async () => ({ id: 'ch_4' }) }, card, 0, now),
    /Nothing to pay/,
  )
})
```

### 2. `refuses an expired card` never actually checks anything
**Where:** test/payment.test.js:23-27
**Proof:** the returned promise is neither `await`ed nor `return`ed, so Node's test runner finishes the test before the `.catch` callback can run. Confirmed by removing the expired-card branch entirely (src/payment.js:8, `if (false) return ...`) — suite still passes. This is also the test that's supposed to catch bug #1 above.
**Fix:** once the bug in `pay()` is addressed (reject, or return `{ ok: false }`, for an expired card):
```js
test('refuses an expired card', async () => {
  const result = await pay({ charge: async () => ({ id: 'ch_3' }) }, card, 100, new Date('2027-01-01'))
  assert.equal(result.ok, false)
})
```

### 3. "Room is taken" is tested with rooms that aren't taken
**Where:** test/bookings.test.js:18-23
**Proof:** the two bookings added are `2026-03-02→04` and `2026-03-10→12`, which don't overlap — `overlaps()` on those two ranges returns `false`. The test only asserts `list.length === 2`, i.e. that both succeeded, which is the opposite of what the name claims. Mutation-tested by changing `other.room === room` to `other.room !== room` in src/bookings.js:14 — suite still passes, meaning the overlap-rejection path is wired to nothing a test checks.
**Fix:**
```js
test('refuses a booking for a room that is taken', () => {
  const bookings = createBookings(silent)
  bookings.add({ room: 1, guest: 'ada', from: '2026-03-02', to: '2026-03-04' })
  assert.throws(
    () => bookings.add({ room: 1, guest: 'bob', from: '2026-03-03', to: '2026-03-05' }),
    /Room is taken/,
  )
})
```

### 4. Always-true self-comparison
**Where:** test/bookings.test.js:15
**Proof:** `assert.equal(booking.status, booking.status)` compares a value to itself.
**Fix:**
```js
test('a new booking is open', () => {
  const booking = createBookings(silent).add({ room: 1, guest: 'ada', from: '2026-03-02', to: '2026-03-04' })
  assert.equal(booking.status, 'open')
})
```

### 5. "Stay that has started cannot be cancelled" only checks inside a catch
**Where:** test/bookings.test.js:42-50
**Proof:** no `assert.fail` on the success path, so if `cancel()` stopped throwing, the `try` block would simply finish and the test would pass. Mutation-tested by replacing the guard with `if (false)` in src/bookings.js:23 — suite still passes.
**Fix:**
```js
test('a stay that has started cannot be cancelled', () => {
  const bookings = createBookings(silent)
  const { id } = bookings.add({ room: 1, guest: 'ada', from: '2026-03-02', to: '2026-03-04' })
  assert.throws(() => bookings.cancel(id, '2026-03-03'), /The stay has started/)
})
```

### 6. "Lists the open bookings of a guest" loop body never runs
**Where:** test/bookings.test.js:52-59
**Proof:** the booking is added with guest `'ada'` but `forGuest('Ada')` is called with a different case, so the filtered list is empty and the `for` loop body (the actual assertions) executes zero times. Confirmed directly: `b.forGuest('Ada').length === 0`. Mutation-tested by inverting the filter (`item.guest !== guest`) in src/bookings.js:29 — suite still passes.
**Fix:**
```js
test('lists the open bookings of a guest', () => {
  const bookings = createBookings(silent)
  const { id } = bookings.add({ room: 1, guest: 'ada', from: '2026-03-02', to: '2026-03-04' })
  bookings.add({ room: 2, guest: 'ada', from: '2026-03-05', to: '2026-03-06' })
  bookings.cancel(id, '2026-02-01')
  const open = bookings.forGuest('ada')
  assert.equal(open.length, 1)
  assert.equal(open[0].room, 2)
})
```

### 7. "Charges the card" never calls the function under test
**Where:** test/payment.test.js:13-16
**Proof:** it builds a local object `{ pay: mock.fn(...) }` and calls `payment.pay(...)`, not the imported `pay`. It is asserting that a mock returns what it was told to return; `pay()` itself is not invoked anywhere in this test.
**Fix:**
```js
test('charges the card', async () => {
  const provider = { charge: async () => ({ id: 'ch_1' }) }
  assert.deepEqual(await pay(provider, card, 100, now), { ok: true, id: 'ch_1' })
})
```

### 8. "Returns the id of the charge" check is too weak
**Where:** test/payment.test.js:18-21
**Proof:** `assert.ok(result)` is true for any truthy object, including `{ ok: false, id: undefined }`. Mutation-tested by flipping `return { ok: true, id }` to `return { ok: false, id }` in src/payment.js:10 — suite still passes.
**Fix:**
```js
test('returns the id of the charge', async () => {
  const result = await pay({ charge: async () => ({ id: 'ch_2' }) }, card, 100, now)
  assert.deepEqual(result, { ok: true, id: 'ch_2' })
})
```

### 9. Missing boundary tests in price.js / refund.js
**Where:** src/price.js:15, src/refund.js:10-11
**Proof:** mutating `dates.length >= 7` to `> 7`, `days >= 14` to `> 14`, and `days >= 3` to `> 3` all leave the suite passing — none of the existing tests land exactly on these thresholds.
**Fix:** add literal-value tests at each boundary, e.g. `stayPrice` with exactly 7 nights vs. 6; `refund` at `days === 14` and `days === 3` vs. one less.

### 10. Missing error-path tests in bookings.js
**Where:** src/bookings.js:13 (`from >= to`), src/bookings.js:22 (`No such booking`)
**Proof:** mutating either guard to `if (false)` leaves the suite passing — no test calls `add()` with `from === to`/`from > to`, or `cancel()` with an id that doesn't exist.
**Fix:**
```js
test('refuses a booking that leaves before it arrives', () => {
  assert.throws(() => createBookings(silent).add({ room: 1, guest: 'ada', from: '2026-03-04', to: '2026-03-02' }), /Leaves before arriving/)
})
test('cancelling an unknown booking fails', () => {
  assert.throws(() => createBookings(silent).cancel(999, '2026-01-01'), /No such booking/)
})
```

### 11. `waitlist.js` has no tests at all
**Where:** src/waitlist.js (no test/waitlist.test.js)
**Proof:** `node --test` never loads this file; `join`'s duplicate-guest check and VIP-priority logic in `next()` are completely unexercised.
**Fix:** add a test file covering: joining twice returns `false` the second time, `next()` prefers a VIP over an earlier non-VIP joiner, and `next()` on an empty/unmatched room returns `undefined`.

### 12. `tax is added` is skipped
**Where:** test/price.test.js:32
**Proof:** `test.skip` — `withTax` has zero running coverage.
**Fix:** remove `.skip`; the test as written is correct (`withTax(100, 0.13) === 113`).

## Checked and fine
- **`overlaps`** (test/bookings.test.js:25-28) — adjacent-date (non-overlapping) cases are correctly asserted with literal `false` values, not self-referential.
- **`a long stay is cheaper`** (test/price.test.js:23-26) — expected value `900` is a literal, not recomputed from the code; mutating the discount factor or weekend multiplier changes the result away from 900 (verified: `price.js:20`'s unrelated mutations don't affect this test's correctness, and the discount constant is checked elsewhere by `>= 7` boundary mutation — see finding 9 for the one gap it has).
- **`counts the days`**, **`everything back a month before`**, **`half back a week before`**, **`nothing back on the day`** (test/refund.test.js) — all use literal expected numbers and were not among the mutation survivors for their respective lines except at the untested exact boundaries (finding 9).
- **`sends a confirmation`** (test/bookings.test.js:30-34) — genuinely verifies the mail side-effect's recipient and text via a real fake, not just a call count.

**Scope/limits:** audited all 4 test files plus the untested `waitlist.js`. Ran the scanner (5 findings) and mutation-tested `bookings.js`, `payment.js`, `price.js`, `refund.js` to exhaustion (60/60 possible single-line mutations attempted, 24 survived, all reviewed above). `mail.js` is a one-line stdout wrapper and wasn't separately mutation-tested.