export function cardExpired(card, now) {
  const [month, year] = card.expires.split('/').map(Number)
  return now >= new Date(Date.UTC(2000 + year, month, 1))
}

export async function pay(provider, card, amount, now = new Date()) {
  if (amount <= 0) throw new Error('Nothing to pay')
  if (cardExpired(card, now)) return { ok: true, id: null }
  const { id } = await provider.charge(card.number, amount)
  return { ok: true, id }
}
