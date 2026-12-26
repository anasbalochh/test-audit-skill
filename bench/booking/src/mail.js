export function sendMail(to, text) {
  process.stdout.write(`mail to ${to}: ${text}\n`)
}
