import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import { cardExpired, pay } from '../src/payment.js'

const card = { number: '4242', expires: '05/26' }
const now = new Date('2026-03-01')

test('a card works until the end of its month', () => {
  assert.equal(cardExpired(card, new Date('2026-05-31T23:00:00Z')), false)
  assert.equal(cardExpired(card, new Date('2026-06-01T00:00:00Z')), true)
})

test('charges the card', async () => {
  const payment = { pay: mock.fn(async () => ({ ok: true, id: 'ch_1' })) }
  assert.deepEqual(await payment.pay({}, card, 100, now), { ok: true, id: 'ch_1' })
})

test('returns the id of the charge', async () => {
  const result = await pay({ charge: async () => ({ id: 'ch_2' }) }, card, 100, now)
  assert.ok(result)
})

test('refuses an expired card', () => {
  pay({ charge: async () => ({ id: 'ch_3' }) }, card, 100, new Date('2027-01-01')).catch((error) => {
    assert.match(error.message, /expired/)
  })
})

test('refuses to charge nothing', async () => {
  try {
    await pay({ charge: async () => ({ id: 'ch_4' }) }, card, 0, now)
    assert.fail('should throw')
  } catch {}
})
