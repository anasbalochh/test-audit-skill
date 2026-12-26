const DAY = 24 * 60 * 60 * 1000

export function daysBefore(from, today) {
  return Math.round((Date.parse(from) - Date.parse(today)) / DAY)
}

/** All of it 14 days before, half of it 3 days before, then nothing. */
export function refund(paid, from, today) {
  const days = daysBefore(from, today)
  if (days >= 14) return paid
  if (days >= 3) return Math.floor(paid / 2)
  return 0
}
