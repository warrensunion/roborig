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

/** What's crossed out, without the marks. */
export const uncrossedMarks = (text: string): string => text.replaceAll('~~', '')

const NUMBERS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']
export const NUMBER_WORDS: Readonly<Record<string, number>> = { ...Object.fromEntries(NUMBERS.map((w, i) => [w, i + 1])), pair: 2, both: 2 }
/**
 * How many "x2", "2 motors" or "a pair" is, or null if it isn't a whole number. It's `clear` if nothing said with it could make it
 * another number, as "2 per side" or "2 (1 spare)" do.
 */
export function countOf(text: string): { count: number | null; clear: boolean } {
  const said = text.trim().toLowerCase().replace(/^a /, '')
  const [, n, rest] = /^(?:[x×]\s?)?(\d{1,4})(?:\.0+)?(?![\d.])(.*)$/.exec(said) ?? []
  if (!n) return Object.hasOwn(NUMBER_WORDS, said) ? { count: NUMBER_WORDS[said]!, clear: true } : { count: null, clear: false }
  if (/^\s*(?:[-–/~+]|or\b|to\b)\s*\d/.test(rest!)) return { count: null, clear: false }
  return { count: Number(n), clear: !/\d|\b(per|every)\b|^\s*(each|on each)\s+\w/.test(rest!) && !changesIt(rest!) }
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
