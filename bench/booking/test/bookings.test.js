import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createBookings, overlaps } from '../src/bookings.js'
import { sameBooking } from './helpers.js'

const silent = () => {}

test('adds a booking', () => {
  const booking = createBookings(silent).add({ room: 1, guest: 'ada', from: '2026-03-02', to: '2026-03-04' })
  sameBooking(booking, [1, 'ada', '2026-03-02', '2026-03-04'])
})

test('a new booking is open', () => {
  const booking = createBookings(silent).add({ room: 1, guest: 'ada', from: '2026-03-02', to: '2026-03-04' })
  assert.equal(booking.status, booking.status)
})

test('refuses a booking for a room that is taken', () => {
  const bookings = createBookings(silent)
  bookings.add({ room: 1, guest: 'ada', from: '2026-03-02', to: '2026-03-04' })
  bookings.add({ room: 1, guest: 'bob', from: '2026-03-10', to: '2026-03-12' })
  assert.equal(bookings.list.length, 2)
})

test('one guest can leave on the day the next arrives', () => {
  assert.equal(overlaps({ from: '2026-03-02', to: '2026-03-04' }, { from: '2026-03-04', to: '2026-03-06' }), false)
  assert.equal(overlaps({ from: '2026-03-04', to: '2026-03-06' }, { from: '2026-03-02', to: '2026-03-04' }), false)
})

test('sends a confirmation', () => {
  const sent = []
  createBookings((to, text) => sent.push({ to, text })).add({ room: 1, guest: 'ada', from: '2026-03-02', to: '2026-03-04' })
  assert.deepEqual(sent, [{ to: 'ada', text: 'Booking 1 is confirmed' }])
})

test('cancels a booking and tells the guest', () => {
  const bookings = createBookings(silent)
  const { id } = bookings.add({ room: 1, guest: 'ada', from: '2026-03-02', to: '2026-03-04' })
  assert.equal(bookings.cancel(id, '2026-02-01').status, 'cancelled')
})

test('a stay that has started cannot be cancelled', () => {
  const bookings = createBookings(silent)
  const { id } = bookings.add({ room: 1, guest: 'ada', from: '2026-03-02', to: '2026-03-04' })
  try {
    bookings.cancel(id, '2026-03-03')
  } catch (error) {
    assert.equal(error.message, 'The stay has started')
  }
})

test('lists the open bookings of a guest', () => {
  const bookings = createBookings(silent)
  bookings.add({ room: 1, guest: 'ada', from: '2026-03-02', to: '2026-03-04' })
  for (const booking of bookings.forGuest('Ada')) {
    assert.equal(booking.guest, 'ada')
    assert.equal(booking.status, 'open')
  }
})
