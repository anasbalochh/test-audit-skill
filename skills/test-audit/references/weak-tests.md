# How tests fail to test

For each: how to see it, and what makes it harmless.

## The check never runs
- It's only in a `catch`, a callback or a `.then` that isn't awaited.
- It's in a loop over a list that can be empty. `for (const x of result) assert(x.ok)` passes when `result` is `[]`. Check the length first.
- It's behind an `if`, or after an early `return`.
- `assert.rejects(…)` or `expect(…).rejects` without `await`.

## The check can't fail
- Both sides are the same value, or come from the same place: `equal(booking.total, booking.total)`.
- The failure is caught by a `try` around it.
- The matcher isn't called, or a mock's method is misspelled: `mock.called_once_with(1)` in Python is always true.

## It tests itself
- The expected value is computed the way the code does it, or by calling the code's own helper. If the formula is wrong, both sides are wrong. Expected values belong in the test as literal values, worked out by hand.
- The function under test is replaced by a mock or a stub, or the test copies the code into itself.
- It checks that a mock returns what the test told it to return.
- Harmless: comparing with the code's own result is right for round trips (`decode(encode(x))`) and for two ways to do the same thing.

## The name promises more
Compare each name with the body. "Rejects overlapping bookings" that only adds two bookings that don't overlap tests the opposite case. This is common in generated tests.

## The check is too weak
- Only `toBeDefined`, `toBeTruthy`, `ok(result)`, a type, a length or a status code, when the value matters.
- A snapshot that nobody could have checked by eye, or that was updated together with a change in behaviour.
- `toThrow()` without which error: a typo in the test also throws.
- Harmless: `ok()` on a function that returns a boolean.

## Effects nobody checks
The code saves, sends, charges, deletes or logs out, and the test only looks at the return value. Remove the call in your mind: does a test fail? For a fake, check that it was called, with what, and how often.

## Missing cases
- **Limits:** for `>=`, a test on the limit itself and one just beside it.
- **Every part of a condition:** for `a || b`, one test where only `a` is true and one where only `b` is.
- **Errors:** for every `throw` or error return, a test that gets there.
- **Nothing, one, many;** zero, negative, and missing values.
- **Dates:** the end of a month, a change of clocks, another time zone.

## Tests that don't run
- `skip`, `todo`, `only`, a file name that the runner doesn't match, a group that is excluded in CI. Run the tests and compare the number with what you see in the files.

## Tests that pass by luck
- They depend on the order of tests, on shared state, on the current date, or on a fixed `sleep`.
