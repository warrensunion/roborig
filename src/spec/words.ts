// Reading words the way a person means them. Nothing here knows about parts or robots.

const UNITS = /^(\d+(?:[.:]\d+)*)(mm|cm|in|m|v|a|ma|ah|mah|g|kg|w|rpm|x)$/

const SHORT: Record<string, string> = { mtr: 'motor', mtrs: 'motors', whl: 'wheel', whls: 'wheels', bat: 'battery', batt: 'battery', drv: 'driver', brd: 'board', fwd: 'forward', btm: 'bottom', ctr: 'centre', cl: 'centre line' }
/** Writes out the short forms people use in notes, and drops the "'s" of "the deck's left side". */
export const spell = (text: string): string => text.replace(/(?<=[a-z0-9])['’]s(?![a-z])/gi, '').replace(/(?<![a-z0-9])[a-z]{2,4}(?![a-z0-9])/gi, (w) => (Object.hasOwn(SHORT, w.toLowerCase()) ? SHORT[w.toLowerCase()]! : w))

/** Lower-case words and numbers. A number keeps its dot or colon, and comes apart from its unit. */
export const tokens = (text: string): string[] => spell(text).toLowerCase().normalize('NFKC').replace(/×/g, 'x').split(/[^a-z0-9.:]+/)
  .flatMap((t) => t.split(/(?<!\d)[.:]+|[.:]+(?!\d)/)).filter(Boolean)
  .flatMap((t) => UNITS.exec(t)?.slice(1) ?? [t])

export const hasDigit = (t: string) => /\d/.test(t)
/** Runs of spaces cut to two, which is still enough to tell columns apart. A long run would take some patterns seconds to get past. */
export const squeeze = (text: string): string => text.replace(/[^\S\n]{2,}/g, '  ')
/** What's left once anything ~~crossed out~~ is gone. */
export const uncrossed = (text: string): string => (text.includes('~~') ? text.replace(/~~(?:(?!~~).)+~~/g, '') : text)
export const CROSSED = 'It’s crossed out.'

const CHANGES = /(?<![a-z])(?:not|no(?!\.?\s*\d)|don['’]?t|never|yet|later|optional(?:ly)?|if|unless|without|via|through|spares?|skip(?:ped)?|missing|removed?|instead|cut|disconnect(?:ed)?|unused|broken|tb[dc]|to ?do|resistors?|capacitors?|diodes?|fuses?|divider|shifter|regulator|relay)(?![a-z])|\d\s?(?:k|Ω|ohms?|µf|uf|nf|pf)(?![a-z])/i
/** Whether some of this changes what the line it's with means, so it can't go by without a word. */
export const changesIt = (text: string): boolean => CHANGES.test(text)

/** A question mark that asks something, and isn't in a link. */
export const UNSURE = /\?\s*(?:$|[),;|])|(?:^|[\s(])\?/
/** What people call parts besides which one it is. */
const KINDS = new Set('motor wheel sensor driver battery board caster chassis frame pack servo main left right front back rear middle center centre upper lower top bottom drive the and'.split(' '))
/** What's written with a name and isn't part of it, such as "removed" in "CA (removed)", or null. */
export function beyondName(ref: string, says: string): string | null {
  const rest = /^(?:[A-Z]{1,3}\d{1,3}|[A-Z]{1,2})\s+(.+)$/.exec(ref)?.[1] ?? /(?:\s*[(:–—]|\s-\s)(.+)$/.exec(ref)?.[1] ?? (changesIt(ref) || /\b(upside|mirrored|flipped|inverted|reversed|rotated|turned|tilted)\b/i.test(ref) ? ref : '')
  const known = tokens(says)
  // "TT motor 1" is only which one it is.
  const left = single(tokens(rest.replace(/(?:^|\s+)#?\d+$/, ''))).filter((t) => (t.length > 1 || /\d/.test(t)) && !KINDS.has(t) && !known.includes(t) && !/^(?!x)[a-z]{1,3}\d{1,3}$/.test(t))
  return left.length || changesIt(rest) ? rest.replace(/^[\s(:–—-]+|[\s)]+$/g, '') : null
}

/** What's crossed out, without the marks. */
export const uncrossedMarks = (text: string): string => text.replaceAll('~~', '')

const NUMBERS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']
export const NUMBER_WORDS: Readonly<Record<string, number>> = { ...Object.fromEntries(NUMBERS.map((w, i) => [w, i + 1])), pair: 2, both: 2 }
/** Things there can be two of in one. */
const HOLDS_MORE = /^(pairs|sets|packs|packets|kits|bags|boxes|rolls|strips|dozens)$/
/** Whether a remark in brackets after a count leaves it as it is, such as "2 (L+R)" or "2 (one each side)". */
const onlyRemarks = (n: number, said: string): boolean => !/\d/.test(said) && !changesIt(said) && (!/\b(each|per|every|both)\b/.test(said) || (n === 2 && /\b(one|both)\b/.test(said)))
/**
 * How many "x2", "2 motors" or "a pair" is, or null if it isn't a whole number. It's only `clear` if everything said with it is
 * known to leave it as it is. "2 per side", "1 set" and "2 (1 spare)" could all be another number.
 */
export function countOf(text: string): { count: number | null; clear: boolean } {
  const said = text.trim().toLowerCase().replace(/^a /, '')
  const [, n, rest] = /^(?:[x×]\s?)?(\d{1,4})(?:\.0+)?(?![\d.])(.*)$/.exec(said) ?? []
  if (!n) return Object.hasOwn(NUMBER_WORDS, said) ? { count: NUMBER_WORDS[said]!, clear: true } : { count: null, clear: false }
  if (/^\s*(?:[-–/~+]|or\b|to\b)\s*\d/.test(rest!)) return { count: null, clear: false }
  const [, pairs, more] = /^(\s*pairs?\b)?(.*)$/.exec(rest!)!
  const count = Number(n) * (pairs ? 2 : 1)
  const [, word, remark] = /^\s*([a-z×]*)\.?\s*(?:\(([^()]*)\))?$/.exec(more!) ?? []
  const plain = word === '' || /^(x|×|pcs?|pieces?|off|ea|each|units?|nos?|total)$/.test(word ?? '-') || (/^[a-z]{3,}s$/.test(word ?? '') && !HOLDS_MORE.test(word!))
  return { count, clear: plain && (remark === undefined || onlyRemarks(count, remark)) }
}
/** Without a plural. */
export const single = (said: readonly string[]) => said.map((t) => (t.length > 3 && /[a-z]s$/.test(t) && !/(ss|is|us|sis)$/.test(t) && !hasDigit(t) ? t.slice(0, -1) : t))

/** The words of `part` one after another somewhere in `all`, however they're split up: "HC SR04" is "hc-sr04". Null if they aren't there. */
export function find(all: readonly string[], part: readonly string[]): [number, number] | null {
  const want = part.join('')
  if (!want) return null
  for (let i = 0; i < all.length; i++) {
    let have = ''
    for (let j = i; j < all.length && have.length < want.length; j++) {
      have += all[j]!
      if (have === want) return [i, j + 1]
    }
  }
  return null
}

export const without = (all: readonly string[], [from, to]: readonly [number, number]): string[] => [...all.slice(0, from), ...all.slice(to)]

/** How many letters would have to change, up to a few. */
export function apart(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) next.push(Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)))
    row = next
  }
  return row[b.length]!
}

/** "the driver", but "my frame". */
export const the = (ref: string) => (/^(my|the|our)\b/i.test(ref) ? ref : `the ${ref}`)
/** "uno-r3 board" as "Uno-r3 board". */
export const capital = (text: string) => text.slice(0, 1).toUpperCase() + text.slice(1)
export const listOf = (items: readonly string[], most = 4) => new Intl.ListFormat('en').format(items.length > most ? [...items.slice(0, most - 1), `${items.length - most + 1} more`] : items)

/** The bits of some text these words came from, as they were written: "Supports rear end", not "support end". */
export function phraseOf(text: string, words: readonly string[]): string {
  const raw = text.match(/[\p{L}\p{N}](?:[.:'’+-]*[\p{L}\p{N}])*/gu) ?? []
  const runs: [number, number][] = []
  raw.forEach((w, i) => {
    if (!single(tokens(w)).some((t) => words.includes(t))) return
    const last = runs.at(-1)
    // A word or two between them reads better than a gap.
    if (last && i - last[1] <= 3) last[1] = i
    else runs.push([i, i])
  })
  return runs.map(([from, to]) => raw.slice(from, to + 1).join(' ')).join(' … ') || words.join(' ')
}

/** "red", or "red wire". */
export const colorOf = (says: string): string | null => {
  const word = says.trim().toLowerCase().replace(/\s+wire$/, '')
  return Object.hasOwn(COLORS, word) ? COLORS[word]! : null
}
export const COLORS: Readonly<Record<string, string>> = {
  black: '#23262b', red: '#d23f3f', orange: '#e08a2e', yellow: '#e3c23f', green: '#4f9d69', blue: '#3f7fc4', purple: '#8e6bbf', violet: '#8e6bbf',
  grey: '#c9ccd1', gray: '#c9ccd1', white: '#f2f2ef', brown: '#8a5a3c', pink: '#d98cb3',
}
