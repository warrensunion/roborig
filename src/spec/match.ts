// Which of our parts a spec means, and which pin. Never swaps in something similar: a number or a name we don't know is
// asked about, and anything short of the part's own name is said out loud.
import type { PartLibrary } from '../core/assembly.ts'
import type { PartFile } from '../core/format.ts'
import { FILLER, NAMES } from './names.ts'
import { apart, find, hasDigit, listOf, NUMBER_WORDS, single, tokens, without } from './words.ts'

export interface Match {
  /** `ok` is the part's own name, `check` is a good guess, and with `ask` there's no telling. */
  state: 'ok' | 'check' | 'ask'
  part: PartFile | null
  note: string | null
  /** The nearest first. */
  others: PartFile[]
  /** Whether each of the others is what the words say, and they only leave out which. */
  any: boolean
  /** How many of them the words say there are. */
  count: number
  /** Whether they say there's more than one, and not how many: "TT motors". */
  many: boolean
}

const namesOf = (p: PartFile) => ({ also: [], ...(Object.hasOwn(NAMES, p.id) ? NAMES[p.id]! : { same: [], loose: [] }) })
/** Worked out once for each part, because a long spec asks thousands of times. */
function once<T>(work: (p: PartFile) => T): (p: PartFile) => T {
  const done = new WeakMap<PartFile, { is: T }>()
  return (p) => {
    const was = done.get(p) ?? { is: work(p) }
    done.set(p, was)
    return was.is
  }
}
const sameNames = once((p) => [p.name, p.id, ...namesOf(p).same].map(tokens))
const looseNames = once((p) => namesOf(p).loose.map(tokens).map(single))
const wholeNames = once((p) => sameNames(p).map(single))
/** Every name with a number in it, longest first. A small number means nothing by itself: the 3 of "3 x TT motor" isn't the one of "3-6 V". */
const numbered = once((p) => [p.name, ...namesOf(p).same, ...namesOf(p).loose, ...namesOf(p).also].map((n) => single(tokens(n))).filter((n) => n.some(hasDigit)).sort((a, b) => b.length - a.length))
const isSmall = (t: string) => /^\d{1,2}$/.test(t) && Number(t) <= 20
/** Words that are names of something else, for telling "with motors" from what a summary happens to mention. */
const elsewhere = once((p) => new Set(Object.entries(NAMES).filter(([id]) => id !== p.id).flatMap(([, n]) => [...n.same, ...n.loose]).flatMap((n) => single(tokens(n)))))
const known = once((p) => {
  const own = [p.name, p.id, p.category, ...namesOf(p).same, ...namesOf(p).loose, ...namesOf(p).also].flatMap(tokens).filter((t) => !isSmall(t))
  return new Set([...own, ...tokens(p.summary).filter((t) => !hasDigit(t) && !MEANT.has(t) && !elsewhere(p).has(single([t])[0]!))].flatMap((t) => [t, ...single([t])]))
})
/** Words that mean something in a spec, even if a part's own summary has them in it. */
const MEANT = new Set([...Object.keys(NUMBER_WORDS).filter((w) => w !== 'one'), 'no', 'not', 'without', 'each', 'all', 'half', 'older', 'same', 'new'])
/** What one of them is called: "motor", out of "yellow TT motor". */
const heads = once((p) => new Set([...namesOf(p).same, ...namesOf(p).loose].map((n) => single(tokens(n)).at(-1)!)))
/** Whether these words are about more than one of a part. A battery pack has batteries in it anyway. */
export const isMany = (says: string, part: PartFile): boolean => part.category !== 'power' && tokens(says).some((t) => single([t])[0] !== t && heads(part).has(single([t])[0]!))
const everyName = once((p) => new Set([...sameNames(p), ...[...namesOf(p).loose, ...namesOf(p).also].map(tokens)].map((n) => single(n).join(''))))
/** What it goes by, without what its summary happens to mention. */
const goesBy = once((p) => new Set([p.name, ...namesOf(p).same, ...namesOf(p).loose].flatMap((n) => single(tokens(n)))))
/** Whether these words are a name for this part, and nothing more. */
export const isNameOf = (words: readonly string[], part: PartFile): boolean => everyName(part).has(single(words).join(''))
const quoted = (words: readonly string[]) => `“${words.join(' ')}”`

/** Finds a part's name in what's said. `all` is in order, and `any` takes "wheel, 63 mm" for "63 mm wheel". */
type Look = (said: readonly string[], name: readonly string[]) => string[] | null
const all: Look = (said, name) => {
  const at = find(said, name)
  return at && without(said, at)
}
const any: Look = (said, name) => {
  const rest = [...said]
  for (const w of name) {
    const at = rest.indexOf(w)
    if (at < 0) return null
    rest.splice(at, 1)
  }
  return name.length > 1 ? rest : null
}

/** The longest of these names that's there, and the words that aren't about this part once it's taken out. */
function named(said: readonly string[], names: readonly string[][], part: PartFile, look: Look): { left: string[]; size: number } | null {
  const size = (n: readonly string[]) => n.join('').length
  const hit = names.filter((n) => look(said, n)).sort((a, b) => size(b) - size(a))[0]
  if (!hit) return null
  const left = numbered(part).reduce<string[]>((rest, n) => all(rest, n) ?? rest, look(said, hit)!)
  return { left: left.filter((t) => !known(part).has(t) && !FILLER.has(t)), size: size(hit) }
}

const COUNT = [/^\s*(\d{1,2})\s*(?:x|×|pcs|off)\s+/i, /^\s*(\d{1,2})\s+(?!(?:v|volts?|mm|cm|in|inch|a|amps?|ma|mah|ah|g|kg|w|watts?|rpm|ohms?|teeth)\b)(?=[a-z])/i, /\s*[(,]?\s*(?:x|×|qty:?)\s*(\d{1,2})\s*\)?\s*$/i, /\s*\(\s*(\d{1,2})\s*x?\s*\)\s*$/i] as const

function counted(says: string): { rest: string; count: number } | null {
  for (const how of COUNT) {
    const n = Number(how.exec(says)?.[1])
    if (n >= 1 && n <= 20) return { rest: says.replace(how, ''), count: n }
  }
  const word = /^\s*(?:a\s+)?(both|two|pair|three|four|five|six)\s+(?:of\s+)?/i.exec(says)
  return word ? { rest: says.slice(word[0].length), count: NUMBER_WORDS[word[1]!.toLowerCase()]! } : null
}

const JOINED = /\s+(?:with|and|plus|\+|&|including|incl\.?)\s+/i
/** An LED and its resistor are both electronics, and a load cell and its HX711 are both sensors, but neither is the other. */
const MIXED = ['electronics', 'sensor']
const isOther = (p: PartFile, not: PartFile) => p.category !== not.category || (MIXED.includes(p.category) && p.model?.type !== not.model?.type)
/** Whether any of this is another kind of part. */
function namesAnother(text: string, not: PartFile, library: PartLibrary): boolean {
  const said = single(tokens(text))
  return [...library.values()].some((p) => isOther(p, not) && [...wholeNames(p), ...looseNames(p)].some((n) => find(said, n) && !isNameOf(n, not)))
}

/** "2 x 18650, no cells". What comes after the "no" isn't there, and that can be the part itself. */
const WITHOUT = /(?:^|(?<=[\s,;(]))(?:no|not|without|excluding|excl\.?)\s[^,;()]+/gi

export function matchPart(written: string, library: PartLibrary): Match {
  const says = written.replace(/\s+/g, ' ').replace(/\b(part|model|item|type|cat) no\b\.?:?/gi, '$1').trim()
  const no = (says.match(WITHOUT) ?? []).map((s) => s.trim())
  if (!no.length) return matchThere(says, library)
  const but = matchThere(says.replace(WITHOUT, ''), library)
  if (but.part) return { ...but, state: 'check', note: `${but.note ?? `Read as the ${but.part.name}.`} Nothing was done with ${listOf(no.map((n) => `“${n}”`))}.` }
  const its = matchThere(no[0]!.replace(/^\S+\s/, ''), library)
  return { ...its, state: 'ask', part: null, note: `The spec says “${no[0]}”.`, others: [...new Set([...(its.part ? [its.part] : []), ...its.others])], any: false }
}

function matchThere(says: string, library: PartLibrary): Match {
  // "TT motor with 63 mm wheel" is two parts on one line, and a line is only ever one of them.
  const joined = JOINED.exec(says)
  if (joined) {
    const [first, more] = [matchThere(says.slice(0, joined.index), library), says.slice(joined.index + joined[0].length).trim()]
    if (first.part && namesAnother(more, first.part, library)) return onlyFirst(first, more)
  }
  // After a comma it's mostly more about the same part, so what's there has to be a whole other one.
  const [one, ...others] = says.split(/\s*[,;]\s*|\s+\/\s+/)
  const first = others.length ? matchThere(one!, library) : null
  const more = first?.part && others.slice(0, 8).find((o) => {
    const { part } = /^(for|fits?|from|on)\b/i.test(o) ? { part: null } : matchWords(o, library)
    return part && isOther(part, first.part!) && !isNameOf(tokens(o), first.part!)
  })
  if (more) return onlyFirst(first!, more)
  const whole = matchCount(says, library)
  return { ...whole, many: !!whole.part && whole.count === 1 && !counted(says) && isMany(says, whole.part) }
}
const onlyFirst = (first: Match, more: string): Match => ({ ...first, state: 'check', note: `Read as the ${first.part!.name}. Nothing was done with “${more}”, so give that a line of its own.` })

function matchCount(says: string, library: PartLibrary): Match {
  const whole = matchWords(says, library)
  const several = counted(says)
  if (whole.state === 'ok' || !several) return whole
  // Only when the words don't fit as they are, because "2 x 18650" is one battery pack.
  const each = matchWords(several.rest, library)
  return each.state === 'ask' && whole.state !== 'ask' ? whole : { ...each, count: several.count }
}

function matchWords(says: string, library: PartLibrary): Match {
  const said = single(tokens(says))
  const parts = [...library.values()]
  const answer = (state: Match['state'], part: PartFile | null, note: string | null, others: PartFile[] = [], any = false): Match => ({ state, part, note, others, any, count: 1, many: false })
  const near = nearest(said, parts)

  const exactly = (look: Look) => parts.flatMap((part) => {
    const hit = named(said, wholeNames(part), part, look)
    return hit ? [{ part, ...hit }] : []
  }).sort((a, b) => a.left.length - b.left.length || b.size - a.size)
  const inOrder = exactly(all)
  const exact = inOrder.length ? inOrder : exactly(any)
  const [best, second] = exact
  if (best) {
    const odd = best.left.filter(hasDigit)
    if (odd.length) return answer('ask', null, `Ours is the ${best.part.name}. The spec also says ${quoted(best.left)}, so it may be a different one.`, [best.part, ...near.filter((p) => p !== best.part)])
    if (second && second.left.length === best.left.length && second.size === best.size) return answer('ask', null, 'That could be more than one of our parts.', exact.map((e) => e.part), true)
    return best.left.length ? answer('check', best.part, `Read as the ${best.part.name}. Nothing was done with ${quoted(best.left)}.`, near) : answer('ok', best.part, null, near)
  }
  const loosely = (look: Look) => parts.filter((p) => named(said, looseNames(p), p, look)?.left.length === 0)
  const loose = [loosely(all), loosely(any)].find((l) => l.length) ?? []
  if (loose.length === 1) return answer('check', loose[0]!, `The spec doesn’t say which one, so this is the only one we have: ${loose[0]!.name}.`, near)
  if (loose.length) return answer('ask', null, 'We have more than one of those.', loose, true)
  return answer('ask', null, said.length ? `We don’t have “${says.trim()}”.` : 'The spec doesn’t say which part this is.', near)
}

/** Parts with nearly the same number, then ones for the same job. */
function nearest(said: readonly string[], all: readonly PartFile[]): PartFile[] {
  const text = said.join('')
  const codes = [...said.filter(hasDigit), text].filter((c) => c.length > 3)
  const score = (p: PartFile) => {
    const far = Math.min(...sameNames(p).map((n) => n.join('')).filter(hasDigit).flatMap((n) => codes.map((c) => apart(c, n) / Math.max(c.length, n.length))), 1)
    const shared = said.filter((t) => t.length > 2 && !FILLER.has(t) && goesBy(p).has(t)).length
    return (far <= 0.34 ? 10 * (1 - far) : 0) + shared
  }
  return all.map((p) => [score(p), p] as const).filter(([s]) => s > 0).sort(([a], [b]) => b - a).slice(0, 5).map(([, p]) => p)
}

export interface PinMatch { state: 'ok' | 'check' | 'ask'; pin: string | null; note: string | null }

const GROUND = ['gnd', 'ground', 'negative', 'neg', 'minus', '-', '0v', 'v-']
const SUPPLY = ['positive', 'pos', 'plus', '+', 'v+', 'vcc', 'power', 'supply', '5v']
/** The last word is the kind of part, for pins whose names say little. */
const WAYS: [string[], RegExp, type?: string][] = [
  [GROUND, /^(GND\d*|-|M-)$/],
  [SUPPLY, /^(\+|V\+|VCC|M\+)$/],
  [['anode', 'positive', 'pos', 'plus', '+', 'long', 'longleg'], /^A$/, 'led'],
  [['cathode', 'short', 'shortleg', ...GROUND], /^K$/, 'led'],
  [['wiper', 'middle', 'centre', 'center'], /^2$/, 'potentiometer'],
  [['dout', 'dat', 'data'], /^DT$/, 'bridge-amplifier'],
  [['clk', 'clock', 'pd_sck', 'pdsck'], /^SCK$/, 'bridge-amplifier'],
  [['ao', 'a0'], /^AOUT$/, 'reflective-sensor'],
  [['do', 'd0'], /^DOUT$/, 'reflective-sensor'],
  [['signal', 'sig', 's', 'pwm', 'control', 'data', 'pulse'], /^SIG$/],
  [['trigger', 'trig'], /^TRIG$/],
  [['standby', 'stby', 'stb'], /^STBY$/],
  [['vm', 'vmot', 'vmotor', 'motorpower', 'motorsupply'], /^(VM|12V)$/],
]
/** Leads are sold in these colours, but not always. */
const LEADS: typeof WAYS = [[['black', 'brown'], /^(GND|-|M-)$/], [['red'], /^(\+|V\+|M\+)$/], [['orange', 'yellow', 'white'], /^SIG$/]]

/** Whether some of these words could mean this pin, when a person says it's the one: "brain D5" is D5, whatever the brain is. */
export function couldMean(says: string, pin: string, part: PartFile): boolean {
  const words = says.trim().split(/\s+/).slice(0, 12)
  const only = { ...part, pins: part.pins.filter((p) => p.id === pin), ties: [] }
  return words.some((_, from) => words.slice(from).some((_, more) => {
    const some = words.slice(from, from + more + 1).join(' ')
    return matchPin(some, only).pin !== null || (pin === 'VM' && SUPPLY.includes(some.toLowerCase()))
  }))
}

/** Which pin these words mean. `free` says whether nothing is on it yet, to share out pins that are joined inside the part. */
export function matchPin(says: string, part: PartFile, free: (pin: string) => boolean = () => true): PinMatch {
  const analog = /^\W*analog(?:ue)?\s*(?:pin|input|in)?\s*#?a?(\d)\W*$/i.exec(says)?.[1]
  const plain = analog ? `a${analog}` : says.toLowerCase().normalize('NFKC').replace(/[−–—]/g, '-').replace(/\b(pin|digital|terminal|wire|lead|header|the|on|of|side|output|input|out|in)\b/g, ' ').replace(/[~()[\]:.,#]/g, ' ').replace(/\s+/g, '')
  const missing = (note: string): PinMatch => ({ state: 'ask', pin: null, note })
  if (!plain) return missing(`The spec doesn’t say which pin of the ${part.name}.`)
  const by = (test: (id: string) => boolean) => part.pins.map((p) => p.id).filter(test)
  /** Holes joined inside the part are one place, so take one with nothing in it. */
  const one = (pins: string[]): string | null => {
    const group = part.ties.find((t) => t.includes(pins[0]!)) ?? pins.slice(0, 1)
    if (!pins.length || !pins.every((p) => group.includes(p))) return null
    return pins.find(free) ?? pins[0]!
  }
  // Someone who writes GND means any of them, but GND2 is that one.
  const named = by((id) => id.toLowerCase() === plain)
  if (named.length) return { state: 'ok', pin: plain === 'gnd' ? one(by((id) => /^GND\d*$/.test(id))) ?? named[0]! : named[0]!, note: null }
  const number = /^(?:d|io|gpio)?(\d+)$/.exec(plain)
  if (number && by((id) => id === `D${number[1]}`).length) return { state: 'ok', pin: `D${number[1]}`, note: null }
  // Boards print the letter O and the digit 0 much the same.
  const letters = by((id) => id.toLowerCase().replaceAll('0', 'o') === plain.replaceAll('0', 'o'))
  if (letters.length === 1) return { state: 'ok', pin: letters[0]!, note: null }
  if (SUPPLY.includes(plain) && !/^(vcc|5v)$/.test(plain) && by((id) => id === 'VM' || id === 'VCC').length === 2) return missing(`The ${part.name} has two: VM is what the motors run on, and VCC is for the driver itself.`)
  for (const [ways, state] of [[WAYS, 'ok'], [LEADS, 'check']] as const) for (const [words, pins, type] of ways) {
    if (!words.includes(plain) || (type && type !== part.model?.type)) continue
    const pin = one(by((id) => pins.test(id)))
    if (pin) return { state, pin, note: state === 'ok' ? null : `Took the ${plain} lead to be ${pin}.` }
  }
  return missing(`The ${part.name} has no pin called “${says.trim()}”.`)
}
