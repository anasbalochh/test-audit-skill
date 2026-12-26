const WEEKEND = [5, 6]

export function isWeekend(date) {
  return WEEKEND.includes(new Date(date).getUTCDay())
}

export function nightlyPrice(room, date) {
  return isWeekend(date) ? Math.round(room.price * 1.2) : room.price
}

export function stayPrice(room, dates, guests) {
  if (guests < 1) throw new Error('At least one guest')
  if (guests > room.beds) throw new Error('Too many guests')
  let total = dates.reduce((sum, date) => sum + nightlyPrice(room, date), 0)
  if (dates.length >= 7) total = Math.round(total * 0.9)
  return total
}

export function withTax(amount, rate) {
  return amount + Math.round(amount * rate)
}
