// Just enough reading of JavaScript, TypeScript and Python to find tests and safe places for a change.

export const languageOf = (file) => (/\.[cm]?[jt]sx?$/.test(file) && !/\.d\.[cm]?ts$/.test(file) ? 'js' : /\.py$/.test(file) ? 'py' : undefined)
export const isTestFile = (file) => /(^|\/)(__tests__|tests?|specs?|e2e|cypress)\/|[._-](test|spec|cy)\.[cm]?[jt]sx?$|(^|\/)(test_[^/]*|[^/]*_test|conftest)\.py$/.test(file)

/** The text with comments, strings and regular expressions blanked. Same length, so offsets stay valid. */
export function mask(text, language) {
  const out = text.split('')
  const blank = (from, to) => { for (let i = from; i < to; i++) if (out[i] !== '\n') out[i] = ' ' }
  const lineEnd = (i) => { const end = text.indexOf('\n', i); return end < 0 ? text.length : end }
  const string = (i, quote, raw) => {
    let end = i + quote.length
    while (end < text.length && !text.startsWith(quote, end)) {
      if (text[end] === '\n' && quote.length === 1 && quote !== '`') return end
      end += text[end] === '\\' && !raw ? 2 : 1
    }
    return Math.min(end + quote.length, text.length)
  }
  // The code inside ${} stays visible
  const template = (i) => {
    let from = i + 1
    for (let j = from; j < text.length; j++) {
      if (text[j] === '\\') j++
      else if (text[j] === '`') { blank(from, j); return j + 1 }
      else if (text.startsWith('${', j)) {
        blank(from, j)
        j = code(j + 2, '}')
        from = j + 1
      }
    }
    blank(from, text.length)
    return text.length
  }
  function code(i, until) {
    let depth = 0
    while (i < text.length) {
      const c = text[i]
      let end
      if (until && c === '{') depth++
      if (until && c === '}' && !depth--) return i
      if (language === 'py') {
        if (c === '#') blank(i, (end = lineEnd(i)))
        else if (c === '"' || c === "'") {
          const quote = text.startsWith(c.repeat(3), i) ? c.repeat(3) : c
          end = string(i, quote)
          blank(i + quote.length, end - quote.length)
        }
      } else if (text.startsWith('//', i)) blank(i, (end = lineEnd(i)))
      else if (text.startsWith('/*', i)) blank(i, (end = text.indexOf('*/', i + 2) + 2 || text.length))
      else if (c === '"' || c === "'") {
        // An apostrophe in JSX text isn't a string
        if (!(c === "'" && /\w/.test(text[i - 1] ?? '') && !/\b(return|case|from|import|in|of|typeof)$/.test(text.slice(Math.max(0, i - 8), i)))) blank(i + 1, (end = string(i, c)) - 1)
      } else if (c === '`') end = template(i)
      else if (c === '/' && text[i + 1] !== '>') {
        const before = text.slice(Math.max(0, i - 40), i).trimEnd()
        if (/(^|[=(,:[!&|?{};+\-*%~^<>]|\b(return|typeof|case|in|of|void|delete))$/.test(before) && !/<$/.test(before)) {
          const match = /^\/(?![*/])(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\[\n])+\/[a-z]*/.exec(text.slice(i, i + 2000))
          if (match) blank(i + 1, (end = i + match[0].length) - 1)
        }
      }
      i = end ?? i + 1
    }
    return i
  }
  code(0)
  return out.join('')
}

/** Index after the bracket that closes the one at `start`. */
export function closing(code, start) {
  let depth = 0
  for (let i = start; i < code.length; i++) {
    if ('([{'.includes(code[i])) depth++
    else if (')]}'.includes(code[i]) && !--depth) return i + 1
  }
  return code.length
}

/** Line number of an offset, counted from 1. */
export function lineCounter(text) {
  const starts = [0]
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1)
  return (offset) => {
    let low = 0, high = starts.length
    while (high - low > 1) { const middle = (low + high) >> 1; if (starts[middle] <= offset) low = middle; else high = middle }
    return low + 1
  }
}
