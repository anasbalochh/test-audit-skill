export function createWaitlist() {
  const waiting = []
  return {
    join(guest, room, vip = false) {
      if (waiting.some((item) => item.guest === guest && item.room === room)) return false
      waiting.push({ guest, room, vip })
      return true
    },
    next(room) {
      const candidates = waiting.filter((item) => item.room === room)
      const chosen = candidates.find((item) => item.vip) ?? candidates[0]
      if (chosen) waiting.splice(waiting.indexOf(chosen), 1)
      return chosen?.guest
    },
  }
}
