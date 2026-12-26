## Test audit: booking

The suite looks thorough (24 tests, 1 skipped) but several tests can't actually fail — mutating the code they claim to cover left them green. One of those hides a real payment bug: an expired card is silently approved instead of refused.

| # | Level | Problem | Where |
|---|---|---|---|
| 1 | High | Expired-card path is approved, not refused — hidden by a test that never awaits its own assertion | `src/payment.js:8`, `test/payment.test.js:23-26` |
| 2 | High | "Room is taken" conflict is never actually triggered — tested dates don't overlap | `src/bookings.js:14`, `test/bookings.test.js:18-23` |
| 3 | High | Cancelling mid-stay is allowed (only blocked after checkout) — hidden by an empty catch | `src/bookings.js:23`, `test/bookings.test.js:42-50` |
| 4 | High | `assert.equal(x, x)` — tautology, can't fail | `test/bookings.test.js:13-16` |
| 5 | Medium | Loop body (and its asserts) never runs — guest case mismatch `'ada'` vs `'Ada'` | `test/bookings.test.js:52-59` |
| 6 | Medium | Test calls a standalone mock, never the real `pay()` | `test/payment.test.js:13-16` |
| 7 | Medium | `assert.ok(result)` only checks truthiness, not the id/ok values | `test/payment.test.js:18-21` |
| 8 | Medium | `assert.fail` inside `try` is swallowed by its own `catch` — can't fail either way | `test/payment.test.js:29-34` |
| 9 | Medium | Refund boundary (exactly 14 / exactly 3 days) untested — off-by-one in money logic goes unnoticed | `src/refund.js:10-11`, `test/refund.test.js` |
| 10 | Medium | No test file at all for `createWaitlist` (vip-priority, dedupe logic) | `src/waitlist.js` |
| 11 | Low | `withTax` test is `test.skip` — function has zero coverage | `src/price.js:19-21`, `test/price.test.js:32-34` |
| 12 | Low | "Leaves before arriving" and "No such booking" validations have no test | `src/bookings.js:13,22` |
| 13 | Low | Expected value re-derived with the exact same formula as the source — can't catch a wrong multiplier/rounding | `test/price.test.js:13-16` |

## Bugs that the tests hide

**Where:** `src/payment.js:8`, and the test at `test/payment.test.js:23-26`
**What happens:** `pay()` on an expired card returns `{ ok: true, id: null }` — it reports success instead of refusing the charge. The test `'refuses an expired card'` calls `pay(...).catch(...)` without `await` or `return`, and since `pay` never rejects on an expired card, the `.catch` body never runs and `assert.match` never executes. Mutating line 8 to `{ ok: false, id: null }`, or deleting the branch entirely, still leaves all tests green. An expired card today is silently "charged" with a null id — likely billed as a free/void transaction downstream.

**Where:** `src/bookings.js:23`, and the test at `test/bookings.test.js:42-50`
**What happens:** `cancel(id, today)` only throws when `today > booking.to` (after checkout). A booking from `2026-03-02` to `2026-03-04` can still be cancelled on `2026-03-03`, i.e. mid-stay, despite the test's name "a stay that has started cannot be cancelled." Because the check lives inside an empty `catch {}` with no fallback assertion, the test passes whether or not the error is thrown — confirmed by deleting the `if` entirely and by loosening it to `>=`: both survive.

## Tests that can't fail, and gaps

### 1. "refuses a booking for a room that is taken" never creates a conflict
**Where:** `test/bookings.test.js:18-23`
**Proof:** The two bookings added (`2026-03-02→03-04` and `2026-03-10→03-12`) don't overlap, so both succeed normally; the assertion only checks `list.length === 2`, which is true with or without the conflict check. Deleting `src/bookings.js:14`'s `if` entirely (`if (false) throw ...`) still leaves this test (and the whole suite) green.
**Fix:**
```js
test('refuses a booking for a room that is taken', () => {
  const bookings = createBookings(silent)
  bookings.add({ room: 1, guest: 'ada', from: '2026-03-02', to: '2026-03-04' })
  assert.throws(() => bookings.add({ room: 1, guest: 'bob', from: '2026-03-03', to: '2026-03-05' }), /Room is taken/)
})
```

### 2. "a new booking is open" is a tautology
**Where:** `test/bookings.test.js:13-16`
**Proof:** `assert.equal(booking.status, booking.status)` compares a value to itself — always passes, no matter what `status` is set to.
**Fix:**
```js
test('a new booking is open', () => {
  const booking = createBookings(silent).add({ room: 1, guest: 'ada', from: '2026-03-02', to: '2026-03-04' })
  assert.equal(booking.status, 'open')
})
```

### 3. "lists the open bookings of a guest" never runs its checks
**Where:** `test/bookings.test.js:52-59`
**Proof:** The booking is added for guest `'ada'`, but `forGuest('Ada')` is called with a capital A. `forGuest` filters by exact match, so the returned array is empty and the `for` loop body (containing both assertions) never executes. Mutating `forGuest`'s filter to use `!==`, `||`, or a negated status check all leave this test passing.
**Fix:**
```js
test('lists the open bookings of a guest', () => {
  const bookings = createBookings(silent)
  bookings.add({ room: 1, guest: 'ada', from: '2026-03-02', to: '2026-03-04' })
  const found = bookings.forGuest('ada')
  assert.equal(found.length, 1)
  assert.equal(found[0].status, 'open')
})
```

### 4. "charges the card" doesn't call the function under test
**Where:** `test/payment.test.js:13-16`
**Proof:** It builds a local `{ pay: mock.fn(...) }` object and calls `payment.pay(...)` — the imported `pay` from `src/payment.js` is never invoked. Any change to `pay()` leaves this test unaffected.
**Fix:**
```js
test('charges the card', async () => {
  const provider = { charge: mock.fn(async () => ({ id: 'ch_1' })) }
  const result = await pay(provider, card, 100, now)
  assert.deepEqual(result, { ok: true, id: 'ch_1' })
})
```

### 5. "returns the id of the charge" doesn't check the id
**Where:** `test/payment.test.js:18-21`
**Proof:** `assert.ok(result)` only checks the object is truthy. Mutating the return to `{ ok: false, id }` still passes.
**Fix:** `assert.equal(result.id, 'ch_2')`

### 6. "refuses to charge nothing" can't fail
**Where:** `test/payment.test.js:29-34`
**Proof:** `assert.fail('should throw')` is itself inside the `try`, so if `pay` *doesn't* throw, `assert.fail`'s own thrown `AssertionError` is caught by the surrounding empty `catch {}`. Deleting the `amount <= 0` check in `src/payment.js:7` entirely still leaves this test green.
**Fix:**
```js
test('refuses to charge nothing', async () => {
  await assert.rejects(() => pay({ charge: async () => ({ id: 'ch_4' }) }, card, 0, now), /Nothing to pay/)
})
```

### 7. "weekend nights cost more" reimplements the source formula
**Where:** `test/price.test.js:13-16`
**Proof:** `expected` is computed with `Math.round(room.price * 1.2) : room.price` — the identical expression used inside `nightlyPrice`. A wrong multiplier or rounding change in the source would be copied into the test's expectation and never detected.
**Fix:** Assert a literal: `assert.equal(nightlyPrice(room, '2026-03-06'), 120)`

### 8. Refund/discount boundaries untested
**Where:** `src/refund.js:10-11`, `src/price.js:15`
**Proof:** Changing `days >= 14` → `days > 14` and `days >= 3` → `days > 3` in `refund.js`, and `dates.length >= 7` → `> 7` in `price.js`, all survive — no test uses the exact boundary values (14 days, 3 days, a 7-night stay).
**Fix:** add cases for exactly 14 days, exactly 3 days, and a 7-night stay.

### 9. `createWaitlist` has no tests
**Where:** `src/waitlist.js`
**Proof:** No `test/waitlist.test.js` exists; `join`'s dedupe and `next`'s VIP-priority logic are completely unverified.

## Checked and fine

- `test/refund.test.js` — all four tests use real inputs/outputs (not reimplemented formulas) and the mutation run confirmed 10/12 structural changes to `refund.js` are caught.
- `test/price.test.js` — `'a stay costs the sum of its nights'`, `'a long stay is cheaper'`, `'too many guests are refused'`, and `'Friday and Saturday nights are the weekend'` caught their corresponding mutations.
- `test/bookings.test.js` — `'adds a booking'` defers its check to `sameBooking` in `helpers.js`, which does perform a real `deepEqual`; `'one guest can leave on the day the next arrives'` and `'sends a confirmation'` are real checks.
- `test/payment.test.js` — `'a card works until the end of its month'` is a real boundary test and caught in manual review.

**Not checked:** `src/mail.js` (trivial, no test, low risk) and the 3 mutations the tool didn't reach before its time budget on `bookings.js`/`payment.js`/`price.js` (45/48 tried).