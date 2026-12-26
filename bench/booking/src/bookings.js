import { sendMail } from './mail.js'

export function overlaps(a, b) {
  return a.from < b.to && b.from < a.to
}

export function createBookings(mail = sendMail) {
  const list = []
  let next = 1
  return {
    list,
    add({ room, guest, from, to }) {
      if (from >= to) throw new Error('Leaves before arriving')
      if (list.some((other) => other.status === 'open' && other.room === room && overlaps(other, { from, to }))) throw new Error('Room is taken')
      const booking = { id: next++, room, guest, from, to, status: 'open' }
      list.push(booking)
      mail(guest, `Booking ${booking.id} is confirmed`)
      return booking
    },
    cancel(id, today) {
      const booking = list.find((item) => item.id === id)
      if (!booking) throw new Error('No such booking')
      if (today > booking.to) throw new Error('The stay has started')
      booking.status = 'cancelled'
      mail(booking.guest, `Booking ${id} is cancelled`)
      return booking
    },
    forGuest(guest) {
      return list.filter((item) => item.guest === guest && item.status === 'open')
    },
  }
}
