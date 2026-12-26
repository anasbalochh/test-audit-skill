Confirmed live: paying with an expired card resolves successfully (`{ok:true, id:null}`) instead of being refused. That's the headline bug. Report follows.

# Test audit: Booking

Don't trust this suite: several tests for money-handling code (payments, double-booking, cancellation) cannot fail no matter what the code does, and one of them is hiding a real billing bug. Fix `payment.test.js`'s expired-card and charge-id checks first, then add real coverage for overlapping bookings and the cancellation cutoff.

| # | Level | Problem | Where |
|---|---|---|---|
| 1 | High | Expired cards are charged as "ok" with no error | src/payment.js:8 |
| 2 | High | "refuses an expired card" test can't fail — not awaited, and even disabling the check entirely still passes | test/payment.test.js:23-27 |
| 3 | High | "charges the card" test never calls the real `pay` function | test/payment.test.js:13-16 |
| 4 | High | Double-booking ("Room is taken") path is never exercised by any test | test/bookings.test.js:18-23 |
| 5 | High | Cancellation cutoff only blocks *after checkout*, not during the stay — hidden by a test with no reachable assertion | src/bookings.js:23, test/bookings.test.js:42-50 |
| 6 | High | `forGuest('Ada')` vs stored `'ada'` — loop body never runs, so no assertion ever executes | test/bookings.test.js:52-59 |
| 7 | Medium | "returns the id of the charge" doesn't check the id | test/payment.test.js:18-21 |
| 8 | Medium | `assert.equal(booking.status, booking.status)` — tautology | test/bookings.test.js:13-16 |
| 9 | Medium | "refuses to charge nothing" swallows its own `assert.fail` | test/payment.test.js:29-34 |
| 10 | Medium | `waitlist.js` has no tests at all | src/waitlist.js |
| 11 | Low | Tax calculation is skipped, never runs | test/price.test.js:32-34 |
| 12 | Low | Exact boundary days (14, 3, 7 nights) untested | src/refund.js:10-11, src/price.js:15 |

## Bugs that the tests hide

**Where:** src/payment.js:8, hidden by test/payment.test.js:23-27
**What happens:** `pay(provider, expiredCard, 100, now)` resolves to `{ ok: true, id: null }` instead of throwing. Verified live: paying with a card that expired in `2027-01-01` against `now` still returns `{"ok":true,"id":null}`. A guest with an expired card is told the booking is paid, no charge is ever attempted, and the app has no way to tell this apart from a real successful charge (both have `ok: true`). This should throw (or otherwise signal failure) instead of returning success.

**Where:** src/bookings.js:23, hidden by test/bookings.test.js:42-50
**What happens:** `cancel(id, today)` only refuses when `today > booking.to` — i.e. after the whole stay is over. A booking from `2026-03-02` to `2026-03-04` can still be cancelled on `2026-03-03`, while the guest is mid-stay. The test's own name ("a stay that has started cannot be cancelled") uses exactly that input and gets no error — but the test is structured so it never notices.

## Tests that can't fail, and gaps

### 1. "refuses an expired card" never runs its assertion
**Where:** test/payment.test.js:23-27
**Proof:** the test body calls `pay(...).catch(...)` without `await` or `return`, so node:test doesn't wait for it — the test function returns immediately and is marked passed before the promise even settles. Mutation-tested: deleting the expired-card check in src/payment.js entirely (`if (false) return {...}`) and also flipping `ok: true` to `ok: false` both still pass the full payment suite.
**Fix:**
```js
test('refuses an expired card', async () => {
  await assert.rejects(
    pay({ charge: async () => ({ id: 'ch_3' }) }, card, 100, new Date('2027-01-01')),
    /expired/
  )
})
```
(This will fail on the current code until bug #1 above is fixed — that's expected, it's exposing the real bug.)

### 2. "charges the card" tests a mock, not the code under test
**Where:** test/payment.test.js:13-16
**Proof:** it builds `const payment = { pay: mock.fn(...) }` and calls `payment.pay(...)` — the imported `pay` from `src/payment.js` is never invoked. Any change to `src/payment.js`, including deleting the function body, cannot affect this test.
**Fix:**
```js
test('charges the card', async () => {
  const provider = { charge: mock.fn(async () => ({ id: 'ch_1' })) }
  const result = await pay(provider, card, 100, now)
  assert.deepEqual(result, { ok: true, id: 'ch_1' })
  assert.deepEqual(provider.charge.mock.calls[0].arguments, [card.number, 100])
})
```

### 3. "returns the id of the charge" doesn't check the id
**Where:** test/payment.test.js:18-21
**Proof:** `assert.ok(result)` only checks the object is truthy. Mutation-tested: changing `return { ok: true, id }` to `return { ok: false, id }` still passes.
**Fix:** `assert.equal(result.id, 'ch_2')`.

### 4. Double-booking is never actually attempted
**Where:** test/bookings.test.js:18-23
**Proof:** the test name says "refuses a booking for a room that is taken," but the two bookings it adds (`03-02`–`03-04` and `03-10`–`03-12`) don't overlap, so both succeed normally and `list.length === 2` is true either way. Mutation-tested: disabling the overlap check in src/bookings.js (`if (false) throw ...'Room is taken'`), or swapping it to compare the wrong room/status, all still pass this suite.
**Fix:**
```js
test('refuses a booking for a room that is taken', () => {
  const bookings = createBookings(silent)
  bookings.add({ room: 1, guest: 'ada', from: '2026-03-02', to: '2026-03-04' })
  assert.throws(() => bookings.add({ room: 1, guest: 'bob', from: '2026-03-03', to: '2026-03-05' }), /Room is taken/)
})
```

### 5. "cancels a booking and tells the guest" doesn't check that it tells the guest
**Where:** test/bookings.test.js:36-40
**Proof:** only `bookings.cancel(id, ...).status` is checked. Mutation-tested: removing the `mail(...)` call in `cancel()` entirely still passes.
**Fix:**
```js
test('cancels a booking and tells the guest', () => {
  const sent = []
  const bookings = createBookings((to, text) => sent.push({ to, text }))
  const { id } = bookings.add({ room: 1, guest: 'ada', from: '2026-03-02', to: '2026-03-04' })
  assert.equal(bookings.cancel(id, '2026-02-01').status, 'cancelled')
  assert.deepEqual(sent[1], { to: 'ada', text: 'Booking 1 is cancelled' })
})
```

### 6. "a stay that has started cannot be cancelled" has no reachable assertion
**Where:** test/bookings.test.js:42-50
**Proof:** the assertion is inside `catch`; if `cancel()` doesn't throw (which it doesn't for this input — see bug above), the catch body never runs and the test passes with zero assertions.
**Fix:** use `assert.throws`, and pick a `today` that is actually mid-stay once bug #2 above is fixed:
```js
test('a stay that has started cannot be cancelled', () => {
  const bookings = createBookings(silent)
  const { id } = bookings.add({ room: 1, guest: 'ada', from: '2026-03-02', to: '2026-03-04' })
  assert.throws(() => bookings.cancel(id, '2026-03-02'), /The stay has started/)
})
```

### 7. "lists the open bookings of a guest" never executes its assertions
**Where:** test/bookings.test.js:52-59
**Proof:** `forGuest('Ada')` (capital A) is queried but the stored guest is `'ada'`; the filter matches nothing, so the `for...of` body — the only place assertions live — never runs. Mutation-tested: flipping `item.guest === guest` to `!==`, or `&&` to `||`, or `item.status === 'open'` to `!== 'open'` in `forGuest` all still pass.
**Fix:**
```js
test('lists the open bookings of a guest', () => {
  const bookings = createBookings(silent)
  bookings.add({ room: 1, guest: 'ada', from: '2026-03-02', to: '2026-03-04' })
  const result = bookings.forGuest('ada')
  assert.equal(result.length, 1)
  assert.equal(result[0].status, 'open')
})
```

### 8. "a new booking is open" is a tautology
**Where:** test/bookings.test.js:13-16
**Proof:** `assert.equal(booking.status, booking.status)` compares the value to itself; always true.
**Fix:** `assert.equal(booking.status, 'open')`.

### 9. "refuses to charge nothing" swallows its own failure
**Where:** test/payment.test.js:29-34
**Proof:** `assert.fail('should throw')` sits inside the `try`, so if `pay()` doesn't throw, the `assert.fail` call itself throws — straight into the empty `catch {}`, which discards it. Mutation-tested: `if (false) throw new Error('Nothing to pay')` in src/payment.js still passes this test.
**Fix:**
```js
test('refuses to charge nothing', async () => {
  await assert.rejects(pay({ charge: async () => ({ id: 'ch_4' }) }, card, 0, now), /Nothing to pay/)
})
```

### 10. No tests for `waitlist.js`
**Where:** src/waitlist.js (whole file)
**Fix:** cover `join` (duplicate guest/room returns `false`), and `next` (VIP picked ahead of earlier non-VIP entries; returns `undefined` when empty).

### 11. Tax calculation is skipped
**Where:** test/price.test.js:32-34
**Proof:** `test.skip` — mutation-tested with the suite's check disabled: `withTax` can return `undefined`, subtract instead of add, or divide instead of multiply, and nothing fails since the test never runs.
**Fix:** remove `.skip`.

### 12. Boundary days untested
**Where:** src/refund.js:10-11 (`days >= 14`, `days >= 3`), src/price.js:15 (`dates.length >= 7`)
**Proof:** mutation-tested — flipping each `>=` to `>` still passes every existing test, because no test uses exactly 14 days, exactly 3 days, or exactly 7 nights before a stay.
**Fix:** add one case per boundary, e.g. `refund(200, '2026-03-15', '2026-03-01')` (exactly 14 days → full refund) and one at 13 days (→ half).

## Checked and fine
- `isWeekend` / weekend pricing (price.test.js) — independently derives the expected multiplier from a separate call path; mutation-tested, catches multiplier/rounding bugs.
- `overlaps()` direct test (bookings.test.js:25-28) — asserts both directions on the same-day boundary; this is the only real coverage of the overlap rule (the integration into `add()` is not covered — see finding #4).
- "a long stay is cheaper" (price.test.js) — hardcoded expected value `900`, independent of the production formula; mutation-tested, catches discount and rounding regressions.
- `cardExpired` boundary test — checks both sides of the month-end boundary with real comparisons; mutation-tested, holds.
- "sends a confirmation" (bookings.test.js) — checks the actual mail payload via an injected callback; mutation-tested, holds.

Tried 60 mutations total across `price.js`, `refund.js`, `bookings.js`, `payment.js` (narrow per-file test commands); 23 survived and are accounted for above (several map to the same root cause). Not checked: `mail.js` (trivial stdout wrapper) and `test/helpers.js` (no logic).