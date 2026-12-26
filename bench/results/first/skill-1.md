`src/waitlist.js` isn't referenced by any test or other source file — confirmed zero coverage. I now have everything needed for the report.

# Test audit: booking

Don't trust these tests to catch real bugs — several "pass" without ever executing their check, and mutation testing confirms they miss double-bookings, early-cancellation, expired-card handling, and refund/pricing boundaries. Fix the cancellation and expired-card logic first — both have real bugs hidden by broken tests.

| # | Level | Problem | Where |
|---|---|---|---|
| 1 | High | Cancelling a stay that already started is allowed; test can't catch it | src/bookings.js:23, test/bookings.test.js:42-50 |
| 2 | High | Expired cards are silently "paid" (ok:true) instead of refused; test never checks | src/payment.js:8, test/payment.test.js:23-27 |
| 3 | High | `forGuest` is tested with a value that never matches, so the loop body never runs | src/bookings.js:29, test/bookings.test.js:52-59 |
| 4 | High | Room-double-booking check is completely untested | src/bookings.js:14, test/bookings.test.js:18-23 |
| 5 | High | "charges the card" test calls a mock, never the real `pay()` | test/payment.test.js:13-16 |
| 6 | High | `assert.equal(x, x)` — tautology, always passes | test/bookings.test.js:13-16 |
| 7 | Medium | Successful charge's `ok` field is unchecked (`assert.ok(result)` only checks truthiness) | test/payment.test.js:18-21 |
| 8 | Medium | Refund boundary at exactly 14 and 3 days is untested | src/refund.js:10-11, test/refund.test.js |
| 9 | Medium | Long-stay discount boundary at exactly 7 nights is untested | src/price.js:15, test/price.test.js |
| 10 | Medium | "weekend nights cost more" recomputes the expected value using the same `isWeekend`, so a bug in `isWeekend` can't be caught | test/price.test.js:13-16 |
| 11 | Medium | No test file at all for the waitlist module (join/VIP ordering/next) | src/waitlist.js |
| 12 | Low | `amount <= 0` check: the `<= 0` boundary at exactly 0 is swallowed by an empty catch, so the test can't fail either way | src/payment.js:7, test/payment.test.js:29-34 |
| 13 | Low | `withTax` is entirely untested (`test.skip`) | src/price.js:19-21, test/price.test.js:32-34 |
| 14 | Low | No test for `from >= to` ("leaves before arriving") or cancelling an unknown id | src/bookings.js:13,22 |
| 15 | Low | Cancellation's confirmation email is never checked | src/bookings.js:25 |

## Bugs that the tests hide

**Where:** src/bookings.js:23, and the test at test/bookings.test.js:42-50
**What happens:** `cancel(id, today)` only refuses when `today > booking.to` (i.e., after the stay has *ended*). The test's name is "a stay that has started cannot be cancelled" and calls `cancel(id, '2026-03-03')` for a stay `2026-03-02 → 2026-03-04` — today is squarely inside the stay. `'2026-03-03' > '2026-03-04'` is false, so **no error is thrown**, the booking is cancelled successfully, and the `catch` block (which held the only assertion) never runs. The function should almost certainly compare against `booking.from`, not `booking.to` — as written, a guest can cancel (and presumably get a refund via `refund.js`) after they've already checked in. Proven by mutation: deleting the check entirely, or weakening it to `>=`, doesn't fail any test.

**Where:** src/payment.js:8, and the test at test/payment.test.js:23-27
**What happens:** For an expired card, `pay()` returns `{ ok: true, id: null }` instead of rejecting — the payment silently "succeeds" with no charge id and nothing is sent to the provider. The test named "refuses an expired card" calls `pay(...).catch(...)` without `await`/`return`, and since `pay()` resolves (doesn't reject) for this input, the `.catch` handler never runs and the (unawaited) test passes unconditionally. Confirmed by mutation: flipping the expired branch's return value doesn't fail any test.

## Tests that can't fail, and gaps

### 1. "a new booking is open" is a tautology
**Where:** test/bookings.test.js:15
**Proof:** `assert.equal(booking.status, booking.status)` compares a value to itself — it is impossible for this to fail.
**Fix:**
```js
test('a new booking is open', () => {
  const booking = createBookings(silent).add({ room: 1, guest: 'ada', from: '2026-03-02', to: '2026-03-04' })
  assert.equal(booking.status, 'open')
})
```

### 2. "refuses a booking for a room that is taken" never books an overlapping stay
**Where:** test/bookings.test.js:18-23
**Proof:** The two bookings use non-overlapping dates (`03-02→03-04` and `03-10→03-12`), so `list.length === 2` passes whether or not the overlap check exists. Mutation confirms: deleting the "Room is taken" check entirely, or breaking `status === 'open'`/`room === room` to the wrong comparison, still passes all tests.
**Fix:**
```js
test('refuses a booking for a room that is taken', () => {
  const bookings = createBookings(silent)
  bookings.add({ room: 1, guest: 'ada', from: '2026-03-02', to: '2026-03-04' })
  assert.throws(() => bookings.add({ room: 1, guest: 'bob', from: '2026-03-03', to: '2026-03-05' }), /Room is taken/)
})
```

### 3. "lists the open bookings of a guest" iterates zero times
**Where:** test/bookings.test.js:52-59
**Proof:** The booking is stored with `guest: 'ada'` but the test calls `bookings.forGuest('Ada')` (capital A). `forGuest` does an exact `===` match, so it returns `[]`, the `for` loop body never executes, and the test passes with zero assertions run. Mutation confirms: inverting `===`/`!=` or swapping `&&`/`||` inside `forGuest` doesn't fail this test.
**Fix:**
```js
test('lists the open bookings of a guest', () => {
  const bookings = createBookings(silent)
  const booking = bookings.add({ room: 1, guest: 'ada', from: '2026-03-02', to: '2026-03-04' })
  bookings.add({ room: 2, guest: 'bob', from: '2026-03-02', to: '2026-03-04' })
  bookings.cancel(bookings.add({ room: 3, guest: 'ada', from: '2026-04-01', to: '2026-04-02' }).id, '2026-01-01')
  assert.deepEqual(bookings.forGuest('ada'), [booking])
})
```

### 4. "charges the card" never calls the function it names
**Where:** test/payment.test.js:13-16
**Proof:** It builds `payment = { pay: mock.fn(...) }` and calls `payment.pay(...)` — a mock calling itself. The imported `pay()` from `src/payment.js` is never invoked. Any bug in the real `pay()` is invisible here.
**Fix:**
```js
test('charges the card', async () => {
  const provider = { charge: mock.fn(async () => ({ id: 'ch_1' })) }
  const result = await pay(provider, card, 100, now)
  assert.deepEqual(result, { ok: true, id: 'ch_1' })
  assert.equal(provider.charge.mock.callCount(), 1)
})
```

### 5. "returns the id of the charge" doesn't check the id or `ok`
**Where:** test/payment.test.js:18-21
**Proof:** `assert.ok(result)` is true for any truthy object; mutation confirms flipping `ok: true` → `ok: false` in the success path still passes.
**Fix:**
```js
test('returns the id of the charge', async () => {
  const result = await pay({ charge: async () => ({ id: 'ch_2' }) }, card, 100, now)
  assert.deepEqual(result, { ok: true, id: 'ch_2' })
})
```

### 6. "refuses to charge nothing" swallows its own failure
**Where:** test/payment.test.js:29-34
**Proof:** `assert.fail('should throw')` is itself inside the `try`, so if `pay()` doesn't throw, the resulting `AssertionError` lands in the empty `catch {}` and is discarded — the test can never fail. Use `assert.rejects` instead.
**Fix:**
```js
test('refuses to charge nothing', async () => {
  await assert.rejects(() => pay({ charge: async () => ({ id: 'ch_4' }) }, card, 0, now), /Nothing to pay/)
})
```

### 7. Refund boundaries at 14 and 3 days are untested
**Where:** src/refund.js:10-11, test/refund.test.js
**Proof:** Existing tests use 40, 7, and 0 days — none borderline. Mutation confirms changing `>= 14` → `> 14` and `>= 3` → `> 3` passes all tests, meaning a guest cancelling exactly 14 (or 3) days out could silently get the wrong refund tier.
**Fix:**
```js
test('all of it at exactly 14 days', () => assert.equal(refund(200, '2026-03-15', '2026-03-01'), 200))
test('half at exactly 3 days', () => assert.equal(refund(200, '2026-03-04', '2026-03-01'), 100))
test('nothing at exactly 2 days', () => assert.equal(refund(200, '2026-03-03', '2026-03-01'), 0))
```

### 8. Long-stay discount boundary at 7 nights is untested
**Where:** src/price.js:15, test/price.test.js:23-26
**Proof:** The only long-stay test uses 10 nights; mutation confirms `>= 7` → `> 7` still passes everywhere.
**Fix:** add a case with exactly 7 dates asserting the 0.9 discount applies, and one with 6 dates asserting it doesn't.

### 9. "weekend nights cost more" can't catch a bug in `isWeekend`
**Where:** test/price.test.js:13-16
**Proof:** The expected value is computed with `isWeekend(...)` — the same function under test — so a broken `isWeekend` (e.g. always `false`) makes both the expected and actual values wrong in the same way, and the test still passes.
**Fix:**
```js
test('weekend nights cost more', () => {
  assert.equal(nightlyPrice(room, '2026-03-06'), 120) // known Friday
  assert.equal(nightlyPrice(room, '2026-03-08'), 100) // known Sunday
})
```

### 10. `waitlist.js` has no tests at all
**Where:** src/waitlist.js
**Proof:** No test file imports it; `join`'s duplicate-guest guard and `next`'s VIP-priority/removal logic are completely unexercised.
**Fix:** add a test file covering: joining twice returns `false`; `next` picks a VIP over earlier non-VIP entries; a chosen guest is removed from the list so calling `next` again doesn't return them twice.

## Checked and fine
- `overlaps` boundary test (same-day leave/arrive) — correctly tests the touching-edges case and mutation shows the core comparisons in `add`'s overlap check are exercised by it (just not the "actually overlapping → throws" path, covered above).
- `sends a confirmation` — checks actual mail content via an injected mock, not just a call count.
- `cardExpired` end-of-month boundary test — checks both sides of the month boundary correctly.
- `daysBefore` — checks a multi-day span and the zero case.
- `stayPrice`'s "too many guests" check — uses `assert.throws` with a message match, mutation-resistant.

**Not checked:** `src/mail.js` (trivial `console`-style wrapper, no logic to mutate). Mutation testing ran 60 changes total across `bookings.js`, `payment.js`, `refund.js`, and `price.js` (24/9/12/15 respectively); `waitlist.js` wasn't mutated since it has no tests to run against.