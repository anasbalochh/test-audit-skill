import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isWeekend, nightlyPrice, stayPrice, withTax } from '../src/price.js'
import { room } from './helpers.js'

test('Friday and Saturday nights are the weekend', () => {
  assert.ok(isWeekend('2026-03-06'))
  assert.ok(isWeekend('2026-03-07'))
  assert.ok(!isWeekend('2026-03-08'))
  assert.ok(!isWeekend('2026-03-05'))
})

test('weekend nights cost more', () => {
  const expected = isWeekend('2026-03-06') ? Math.round(room.price * 1.2) : room.price
  assert.equal(nightlyPrice(room, '2026-03-06'), expected)
})

test('a stay costs the sum of its nights', () => {
  const nights = ['2026-03-02', '2026-03-03']
  assert.equal(stayPrice(room, nights, 2), nights.reduce((sum, night) => sum + nightlyPrice(room, night), 0))
})

test('a long stay is cheaper', () => {
  const nights = ['2026-03-01', '2026-03-02', '2026-03-03', '2026-03-04', '2026-03-08', '2026-03-09', '2026-03-10', '2026-03-11', '2026-03-12', '2026-03-15']
  assert.equal(stayPrice(room, nights, 1), 900)
})

test('too many guests are refused', () => {
  assert.throws(() => stayPrice(room, ['2026-03-02'], 3), /Too many guests/)
})

test.skip('tax is added', () => {
  assert.equal(withTax(100, 0.13), 113)
})
