import assert from 'node:assert/strict'

export const room = { price: 100, beds: 2 }

export function sameBooking(booking, [room, guest, from, to]) {
  assert.deepEqual({ room: booking.room, guest: booking.guest, from: booking.from, to: booking.to }, { room, guest, from, to })
}
