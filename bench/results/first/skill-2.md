# Test audit: booking

The suite looks healthy (23 passed, 1 skipped) but several of its checks can't actually fail — mutation testing confirms whole guard clauses (double-booking prevention, the "stay has started" cancellation guard, the zero-amount payment check, the expired-card check) can be deleted from the source with no test noticing. One of these hides a real money bug.

| # | Level | Problem | Where |
|---|---|---|---|
| 1 | High | Expired card silently "succeeds" without charging — inverted logic, untested | src/payment.js:8 |
| 2 | High | "Refuses a booking for a room that is taken" never uses overlapping dates | test/bookings.test.js:18 |
| 3 | High | Cancellation guard ("stay has started") can be deleted; check is swallowed by catch | test/bookings.test.js:42 |
| 4 | High | Zero-amount payment check can be deleted; `assert.fail` is swallowed by its own catch | test/payment.test.js:29 |
| 5 | High | "Charges the card" tests a local mock's own method, never calls real `pay()` | test/payment.test.js:13 |
| 6 | High | `booking.status` compared to itself — cannot fail | test/bookings.test.js:13 |
| 7 | Medium | `forGuest('Ada')` vs stored `'ada'` — loop body (the real assertions) never runs | test/bookings.test.js:52 |
| 8 | Medium | `pay()`'s `ok` field never checked — `{ok:false}` survives | test/payment.test.js:18 |
| 9 | Medium | waitlist.js has no test file at all (VIP priority logic untested) | src/waitlist.js |
| 10 | Medium | Cancelling an unknown id, or a booking's 0/negative guest count, untested | src/bookings.js:22, src/price.js:12 |
| 11 | Low | Cancellation no longer emails the guest — untested | src/bookings.js:25 |
| 12 | Low | `withTax` has 0% coverage — its only test is `test.skip`'d | test/price.test.js:32 |
| 13 | Low | Refund/cancellation day-boundaries (exactly 3 days, exactly the stay's last day) untested | src/refund.js:11, src/bookings.js:23 |

## Bugs that the tests hide

**Where:** src/payment.js:8, hidden by the dead test at test/payment.test.js:23-27
**What happens:** `pay()` checks `if (cardExpired(card, now)) return { ok: true, id: null }` — an expired card makes the function report success (`ok: true`) without ever calling `provider.charge`. A customer's booking would be confirmed as paid with no money collected and no id to reconcile later. The test meant to catch this,
```js
test('refuses an expired card', () => {
  pay({ charge: async () => ({ id: 'ch_3' }) }, card, 100, new Date('2027-01-01')).catch((error) => {
    assert.match(error.message, /expired/)
  })
})
```
never `await`s or `return`s the promise, so the test function finishes (and passes) before the `.catch` body can run — and it wouldn't fire anyway, since `pay` never rejects for an expired card. Mutation-testing confirmed: deleting the `cardExpired` check from `pay` entirely does not fail this test.

## Tests that can't fail, and gaps

### 1. "Refuses a booking for a room that is taken" doesn't test an overlap
**Where:** test/bookings.test.js:18-23
**Proof:** The two bookings added (`2026-03-02→04` and `2026-03-10→12` for the same room) don't overlap, so both succeed; the test only checks `list.length === 2`. Mutating `src/bookings.js:14`'s overlap guard to `if (false)` (i.e. deleting double-booking prevention) leaves this test passing.
**Fix:**
```js
test('refuses a booking for a room that is taken', () => {
  const bookings = createBookings(silent)
  bookings.add({ room: 1, guest: 'ada', from: '2026-03-02', to: '2026-03-04' })
  assert.throws(() => bookings.add({ room: 1, guest: 'bob', from: '2026-03-03', to: '2026-03-05' }), /Room is taken/)
})
```

### 2. "A stay that has started cannot be cancelled" never fails if the guard is removed
**Where:** test/bookings.test.js:42-50
**Proof:** The assertion lives inside a `catch` block; if `cancel()` doesn't throw, nothing runs and the test passes. Deleting `if (today > booking.to) throw ...` entirely from `src/bookings.js:23` leaves this test green.
**Fix:**
```js
test('a stay that has started cannot be cancelled', () => {
  const bookings = createBookings(silent)
  const { id } = bookings.add({ room: 1, guest: 'ada', from: '2026-03-02', to: '2026-03-04' })
  assert.throws(() => bookings.cancel(id, '2026-03-03'), /The stay has started/)
})
```

### 3. "Refuses to charge nothing" swallows its own failure
**Where:** test/payment.test.js:29-34
**Proof:** `assert.fail('should throw')` sits inside the `try`, and the empty `catch {}` would also catch that failure if `pay()` didn't throw. Mutating `src/payment.js:7`'s `amount <= 0` check to `if (false)` (removing it) leaves this test passing.
**Fix:**
```js
test('refuses to charge nothing', async () => {
  await assert.rejects(() => pay({ charge: async () => ({ id: 'ch_4' }) }, card, 0, now), /Nothing to pay/)
})
```

### 4. "Charges the card" never calls the real `pay()`
**Where:** test/payment.test.js:13-16
**Proof:** `payment.pay(...)` calls the method on the locally-constructed mock object (`{ pay: mock.fn(...) }`), not the imported `pay` from `src/payment.js`. The real function is not exercised at all in this test.
**Fix:**
```js
test('charges the card', async () => {
  const provider = { charge: mock.fn(async () => ({ id: 'ch_1' })) }
  assert.deepEqual(await pay(provider, card, 100, now), { ok: true, id: 'ch_1' })
  assert.equal(provider.charge.mock.calls.length, 1)
})
```

### 5. "A new booking is open" compares a value to itself
**Where:** test/bookings.test.js:13-16
**Proof:** `assert.equal(booking.status, booking.status)` — tautology, cannot fail regardless of what `status` is.
**Fix:**
```js
test('a new booking is open', () => {
  const booking = createBookings(silent).add({ room: 1, guest: 'ada', from: '2026-03-02', to: '2026-03-04' })
  assert.equal(booking.status, 'open')
})
```

### 6. "Lists the open bookings of a guest" never actually checks the list
**Where:** test/bookings.test.js:52-59
**Proof:** The booking is stored for guest `'ada'`, but the test calls `bookings.forGuest('Ada')`. Since matching is case-sensitive, the returned array is empty and the `for...of` body — the only assertions in the test — never executes. Mutation-testing confirmed: inverting `forGuest`'s status filter (`=== 'open'` → `!== 'open'`) leaves this test passing.
**Fix:**
```js
test('lists the open bookings of a guest', () => {
  const bookings = createBookings(silent)
  const booking = bookings.add({ room: 1, guest: 'ada', from: '2026-03-02', to: '2026-03-04' })
  bookings.cancel(booking.id, '2026-02-01')
  bookings.add({ room: 2, guest: 'ada', from: '2026-04-01', to: '2026-04-02' })
  assert.deepEqual(bookings.forGuest('ada').map((b) => b.room), [2])
})
```

### 7. "Returns the id of the charge" doesn't check `ok` or the id's value
**Where:** test/payment.test.js:18-21
**Proof:** `assert.ok(result)` only checks the object is truthy. Mutating `src/payment.js:10` to `return { ok: false, id }` still passes.
**Fix:** `assert.deepEqual(result, { ok: true, id: 'ch_2' })`

### 8. waitlist.js has no tests
**Where:** src/waitlist.js (whole file)
**Proof:** Mutation tool reports it isn't loaded by the suite at all. The VIP-priority logic in `next()` (picks the first VIP over FIFO order) is completely unverified.
**Fix:** add a test file covering: duplicate `join` for the same guest/room returns `false`; `next` prefers a VIP over an earlier non-VIP; `next` on an empty/room-less list returns `undefined`.

### 9. Gaps not yet turned into failing proofs
- `withTax` (src/price.js:19) — only test is `test.skip`'d; mutating it to `return undefined` is unchecked.
- `src/bookings.js:13` (`from >= to`) and `src/price.js:12` (`guests < 1`) guards — no test triggers either.
- `src/bookings.js:22` — cancelling an unknown booking id is never tested.
- `src/bookings.js:25` — cancellation's confirmation email is never checked (creation's is).
- Boundary days: `src/refund.js:11` (`days >= 3`) and `src/bookings.js:23` (`today > booking.to`) — exact boundary values (3 days out; cancelling on the departure day itself) aren't exercised, only mid-range values.

## Checked and fine
- `isWeekend`, `nightlyPrice`, `stayPrice`'s long-stay discount, and `too many guests` — genuinely exercise real branches; mutating their guard/discount logic was caught.
- `overlaps()` itself (the pure function, as opposed to its use inside `add`) is correctly tested for the touching-dates edge case.
- `cardExpired`'s own month-boundary test is real and caught by mutation.
- `daysBefore`, and refund's "full"/"nothing" tiers, are genuinely checked.
- `sendMail` — trivial I/O wrapper, no meaningful logic to test.

**Not checked:** I ran one mutation pass (40 of 60 possible single-line changes, via `npm test`) across all five `src` files rather than exhaustively trying every line/combination; I did not attempt multi-line or boundary-specific mutants beyond what's listed in gap #9 above.