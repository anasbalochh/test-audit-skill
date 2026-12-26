import assert from 'node:assert/strict'
import { test } from 'node:test'
import { daysBefore, refund } from '../src/refund.js'

test('counts the days', () => {
  assert.equal(daysBefore('2026-03-10', '2026-03-01'), 9)
  assert.equal(daysBefore('2026-03-01', '2026-03-01'), 0)
})

test('everything back a month before', () => {
  assert.equal(refund(200, '2026-04-10', '2026-03-01'), 200)
})

test('half back a week before', () => {
  assert.equal(refund(201, '2026-03-10', '2026-03-03'), 100)
})

test('nothing back on the day', () => {
  assert.equal(refund(200, '2026-03-10', '2026-03-10'), 0)
})
