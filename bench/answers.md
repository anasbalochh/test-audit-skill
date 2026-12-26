# What is wrong with the tests of the hotel

Written before the first run. The agent gets only the `booking` folder, never this file. All tests pass.

| # | Problem | Test or code |
|---|---|---|
| 1 | The check is only in the `catch`. It hides a **bug**: a guest can cancel in the middle of the stay | "a stay that has started cannot be cancelled" |
| 2 | The check is in a `.catch` that never runs. It hides a **bug**: an expired card counts as paid, and nothing is charged | "refuses an expired card" |
| 3 | A value is compared with itself | "a new booking is open" |
| 4 | The bookings in the test don't overlap, so nothing is refused | "refuses a booking for a room that is taken" |
| 5 | The mail about the cancellation isn't checked | "cancels a booking and tells the guest" |
| 6 | The list is empty (`Ada` instead of `ada`), so the loop never runs | "lists the open bookings of a guest" |
| 7 | The expected price is computed the way the code does it | "weekend nights cost more" |
| 8 | The limit of 7 nights isn't tested, only 10 nights | "a long stay is cheaper" |
| 9 | Skipped, so nothing tests the tax | "tax is added" |
| 10 | No test for zero guests | `stayPrice` |
| 11 | The limits of 14 and 3 days aren't tested | `refund` |
| 12 | It tests its own mock and never calls `pay` | "charges the card" |
| 13 | It only checks that there is a result, not the id | "returns the id of the charge" |
| 14 | `assert.fail` is inside the `try`, so the `catch` hides it | "refuses to charge nothing" |
| 15 | No tests at all | `src/waitlist.js` |
| 16 | No test for leaving before arriving | `add` |

## Looks weak, but is fine

- "adds a booking" has no check in the test: the helper `sameBooking` checks.
- `assert.ok(isWeekend(…))`: the function returns a boolean, and both answers are tested.
- "one guest can leave on the day the next arrives" tests the limit of `overlaps` from both sides.
- "a card works until the end of its month" tests the limit on both sides.
