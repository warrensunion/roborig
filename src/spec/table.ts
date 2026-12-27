// Reads tables, from a spreadsheet or from a page of text. Columns are known by their headings, whatever order they're in.
import { MOST, tooMuch, type NewRow } from './draft.ts'
import { isBase, underTitle } from './where.ts'
import { changesIt, COLORS, countOf, CROSSED, single, tokens, uncrossed, uncrossedMarks } from './words.ts'

export type Section = 'part' | 'place' | 'wire' | 'test' | 'sketch' | 'notes' | 'other'
const SECTIONS: [Section, RegExp][] = [
  ['wire', /^(wir(ing|es?)|electrics|connections?|wiring (table|list|diagram)|pin ?outs?|pins|electrical|hook ?up)\b/i],
  ['place', /^(where (things|parts|everything) (go|goes|sits?)|place(s|ment)?|position(s|ing)?|mount(s|ing)?|layout|assembl(y|ing)|mechanical|putting (it|everything) together|how it goes together|build(ing)? (it|steps|instructions))\b/i],
  ['part', /^(parts?( list)?|components?( list)?|bom|bill of materials|materials|hardware|ingredients|shopping list|(what|things|stuff|bits) (you|i|we)(['’](ll|m|ve))? \w+( \w+)?|what['’]?s (in|on) it)\b/i],
  ['test', /^(tests?|test it on|goals?|tasks?|testing|what it (does|should do)|(is|does) it work(ing)?)\b/i],
  ['sketch', /^(code|firmware|sketch|program|software)\b/i],
  ['notes', /^(notes?|about|description|remarks?)\b/i],
]
export const sectionOf = (title: string): Section | null => SECTIONS.find(([, words]) => words.test(title.trim()))?.[0] ?? null
/** Whether that's all it is. "Wiring (all 22 AWG)" is a title, and "Note: fit the sensor last" is a note. */
function isTitle(text: string): boolean {
  const start = SECTIONS.map(([, words]) => words.exec(text)).find(Boolean)?.[0] ?? ''
  const rest = text.slice(start.length).replace(/\([^()]*\)/g, '')
  return !/^\s*:\s*\S/.test(rest) && rest.split(/[^\p{L}\p{N}]+/u).filter(Boolean).length <= 2
}

type Column = 'ref' | 'part' | 'pin' | 'number' | 'about' | 'count' | 'place' | 'from' | 'fromPin' | 'to' | 'toPin' | 'color'

const HEADINGS: Record<Column, RegExp> = {
  count: /^(qty|quantity|count|amount|pcs|howmany|number|units|(qty|quantity)(total|needed|required|used)|(total|used)(qty|quantity|units))$/,
  number: /^(partnumber|partno|mpn|manufacturerpartnumber|modelnumber|sku)$/,
  fromPin: /^(from|source|start)(pin|terminal|port)$|^pin(1|a|from)$/,
  toPin: /^(to|destination|dest|target|end)(pin|terminal|port)$|^pin(2|b|to)$/,
  from: /^(from|source|start|enda|pointa|a)(part|component|device|end|ref)?$|^(part|component|device)(1|a)$/,
  to: /^(to|destination|dest|target|end|endb|pointb|b|connectsto|connectedto|goesto)(part|component|device|end|ref)?$|^(part|component|device)(2|b)$/,
  pin: /^(pin|terminal)$/,
  color: /^(wire)?colou?r$/,
  place: /^(mountedon|mount|mounting|mountedto|location|place|placement|position|where|sitson|attachedto|fixedto|goeson|on|wheregoes|whereitgoes)$/,
  ref: /^(ref|refs|reference|references|refdes|designator|designators|id|name|label|item|tag|called)$/,
  part: /^(part|parts|partname|component|components|device|model|type|product|value|whatitis)$/,
  about: /^(description|desc|details|spec|specs|specification)$/,
}
const columnOf = (cell: string): Column | null => {
  const plain = cell.toLowerCase().replace(/[^a-z0-9]/g, '')
  return (Object.keys(HEADINGS) as Column[]).find((c) => HEADINGS[c].test(plain)) ?? null
}

/** What a shop or a budget wants to know. None of it says anything about the robot. */
const SHOP = /^(unit |total |sub ?|est(imated)?\.? )*(price|cost|total|link|url|web ?(site|page)|supplier|vendor|store|shop|seller|source|bought|ordered|order ?(no\.?|number|code|date|link|#)|datasheet|manufacturer|mfr|maker|brand|currency|usd|cad|eur|gbp|line|row|#|№|no\.?|item ?(no\.?|number|#))( ?(price|cost|each|ea|code|name|number|no\.?|#|from|date|page|per (unit|item|piece|part)|\([^()]*\)|[$€£]|usd|cad|eur|gbp))*\W*$/i
/** The same, however it's put: "Supplier part number", "Price/unit". At least one of the words has to be about the shop. */
const SHOPPING = new Set(['price', 'cost', 'total', 'subtotal', 'link', 'url', 'website', 'webpage', 'supplier', 'vendor', 'store', 'shop', 'seller', 'source', 'buy', 'bought', 'purchase', 'order', 'ordered', 'datasheet', 'manufacturer', 'mfr', 'mfg', 'maker', 'brand', 'currency', 'usd', 'cad', 'eur', 'gbp', 'amount', '$', '€', '£'])
const WITH_IT = new Set(['unit', 'est', 'estimated', 'each', 'ea', 'code', 'name', 'number', 'no', '#', 'p', 'n', 'from', 'date', 'page', 'per', 'item', 'piece', 'part', 'product', 'line', 'incl', 'excl', 'tax', 'vat', 'shipping', 'in', 'of', 'the', 'for', 'to', 'where', 'sku', 'id', 'ref'])
const aboutShop = (title: string): boolean => {
  const words = title.toLowerCase().match(/[a-z]+|[#$€£]/g) ?? []
  // On its own, "order" could be what goes on first.
  return words.some((w) => SHOPPING.has(w)) && words.join() !== 'order' && words.every((w) => SHOPPING.has(w) || WITH_IT.has(w))
}
/** Whether it's there at all, which matters most when the answer's no. */
const FITTED = /^(fitted|fit|installed?|populated?|included?|used?|have|got|have it|got it|in stock|needed|required|present)\W*$/i
const LEFT_OFF = /^(dnp|dnf|do not (fit|populate|install)|not fitted)\W*$/i
/** What a wire is called, or what it's for. What it joins is in the other columns. */
const LABEL = /^(net|signal|type|kind|class|label|name|wire|function|purpose|use|gauge|awg|length)( ?(name|type|no\.?|number|#|\(.*\)))?$/i
/** From an edge, it isn't from the middle, which is where everything here is measured from. */
const FROM_EDGE = /\b(edge|end|corner|from (the )?(front|back|left|right|top|bottom))\b/i
const WAY = 'fwd|forwards?|ahead|front|back(?:wards?)?|behind|rear|aft|left|right'
const plainWay = (way: string) => (/^(left|right)$/i.test(way) ? way.toLowerCase() : /^(back|behind|rear|aft)/i.test(way) ? 'back' : 'forward')
const OTHER_WAY: Record<string, string> = { left: 'right', right: 'left', back: 'forward', forward: 'back' }
const FAR = new RegExp(`\\b(?:${WAY})\\b(?:.*?\\b(mm|cm|in|inch|inches)\\b)?`, 'i')
/** A way in a heading, with a plus or minus either side of it: "+left", "(- back", "Fwd(+)". */
const SIGNED = new RegExp(`(?:(?<=^|[(/,;.]\\s*)([+-])\\s*=?\\s*|(?<![\\w)])([+-]))?\\b(${WAY})\\b(?:\\s*\\(\\s*([+-])(?:ve)?\\s*\\)|([+-])(?=[\\s/,)]|$))?`, 'gi')
/** Signs written out: "negative = back", "Fwd +ve". */
const SIGNS: [string, string][] = [['+', '\\+ve|positive|plus'], ['-', '[-−]ve|negative|minus']]
const signs = (heading: string): string => SIGNS.reduce((h, [sign, words]) => h
  .replace(new RegExp(`\\b(${WAY})\\s*(?:is|=|:)?\\s*(?:${words})\\b`, 'gi'), `$1${sign}`)
  .replace(new RegExp(`(?<![\\w+-])(?:${words}|\\${sign}(?=\\s*(?:is|means)\\s))\\b\\s*(?:values?|numbers?)?\\s*(?:is|are|=|:|means?|for|goes)?\\s*`, 'gi'), sign), heading)
/** Which way a plain number in this column goes, or null if the heading names two and doesn't say which. */
function wayIn(heading: string): string | null {
  const ways = [...signs(heading).matchAll(SIGNED)].map((m) => ({ way: plainWay(m[3]!), sign: m[1] ?? m[2] ?? m[4] ?? m[5] }))
  const [plus, minus] = ['+', '-'].map((s) => ways.find((w) => w.sign === s)?.way)
  if (ways.some((w) => w.way !== ways[0]!.way && w.way !== OTHER_WAY[ways[0]!.way])) return null
  return plus ?? (minus ? OTHER_WAY[minus]! : new Set(ways.map((w) => w.way)).size === 1 ? ways[0]!.way : null)
}
/** "35 mm back", or forward if the number is a minus one. */
function sayFar(cell: string, unit: string | undefined, way: string | null): string | null {
  const [, minus, n, own] = /^([-+]?)(\d+(?:\.\d+)?|\.\d+)\s*(mm|cm|in|inch|inches)?$/i.exec(cell) ?? []
  if (!n) return cell
  return way && (own ?? unit) ? `${n} ${own ?? unit} ${minus === '-' ? OTHER_WAY[way] : way}` : null
}
const TURN = /^(orientation|rotation|rotated|angle|turned|turn|facing|direction|pointing)\b/i
const sayTurn = (cell: string): string => (/^[-+]?\d/.test(cell) ? `turned ${cell.replace(/^\+/, '')}` : new RegExp(`^(?:to )?(?:the )?(?:${WAY})$`, 'i').test(cell) ? `facing ${cell}` : cell)
const SIDE = /^(side|lateral)\b/i

interface Columns {
  at: Map<Column, number>
  /** Columns that hold one part's pins, such as "Arduino pin". */
  pinsOf: { column: number; part: string }[]
  /** Columns that say more about the place, such as "Offset forward (mm)", with how to put what's in one into words, if there's a way to. */
  more: { column: number; say: (cell: string) => string | null }[]
}

const REF = /^\W*(ref|refs|references?|ref ?des|designators?)\W*$/i
/** Which column is which, if these are headings. One word that looks like one isn't enough. */
function headings(cells: readonly string[]): Columns | null {
  const out = new Map<Column, number>()
  const pinsOf: Columns['pinsOf'] = []
  const more: Columns['more'] = []
  /** Without a unit, "left" could as well be in the name of a part. */
  let vague = 0
  for (const [i, cell] of cells.entries()) {
    let column = columnOf(cell)
    // "From, Pin, To, Pin" has two columns called the same.
    if (column === 'pin') column = out.has('to') ? 'toPin' : out.has('from') ? 'fromPin' : 'pin'
    // An item's number is only its name if it has no other.
    if (column === 'ref' && out.has('ref') && REF.test(cell) && !REF.test(cells[out.get('ref')!]!)) out.set('ref', i)
    // "Qty" is how many this robot has, whatever "Total qty" is.
    if (column === 'count' && /^\W*(qty|quantity)\W*$/i.test(cell)) out.set('count', i)
    if (column && !out.has(column)) out.set(column, i)
    const part = column || cell.length > 60 ? null : /^(.*\S)\s+(?:pins?|terminals?)$/i.exec(cell.trim())?.[1]
    if (part) pinsOf.push({ column: i, part })
    const far = column || part || FROM_EDGE.test(cell) ? null : FAR.exec(cell)
    const way = far && wayIn(cell)
    if (far && !far[1]) vague++
    if (far) more.push({ column: i, say: (c) => sayFar(c, far[1], way) })
    else if (!column && TURN.test(cell.trim())) more.push({ column: i, say: sayTurn })
    else if (!column && SIDE.test(cell.trim())) more.push({ column: i, say: (c) => (/^[-+]?[\d.]+$/.test(c) ? null : c) })
  }
  // Next to a parts list, that's the shop.
  const from = out.get('from')
  if (from !== undefined && !out.has('to') && /^source$/i.test(cells[from]!.trim())) out.delete('from')
  const said = cells.filter((c) => c.trim()).length
  if (pinsOf.length === 2 || (pinsOf.length === 1 && (out.has('to') || (out.has('part') && out.has('pin'))))) return { at: out, pinsOf, more }
  const makesSense = ((out.has('from') || out.has('pin')) && out.has('to')) || out.has('part') || out.has('number') || (out.has('ref') && (out.has('about') || out.has('place')))
  return makesSense && out.size >= 2 && (out.size + more.length - vague) * 2 >= said ? { at: out, pinsOf, more } : null
}

/** Whether a cell can be left without a word: there's nothing in it, or nothing about the robot. */
/** Another column with a number of parts in it, which only matters if it's another number than the first one's. */
const COUNTS = /\b(qty|quantity|units|count|pcs|pieces)\b/i
const HOW_MANY = /^(?:(?:total )?(?:number|amount|no\.?)(?: of \w+)? (?:bought|ordered|needed|required|used|purchased)|total (?:number|amount)|(?:bought|ordered|needed|required))$/i
function saysNothing(title: string, cell: string, wire: boolean): boolean {
  if (!cell) return true
  if (FITTED.test(title)) return /^(y|yes|true|✓|✔|☑)$/i.test(cell)
  if (/^(item|id)$/i.test(title) && /^\d+$/.test(cell)) return true
  if (LEFT_OFF.test(title)) return /^(n|no|false|0)$/i.test(cell)
  if (/^[\s\-–—_.·•]*$/.test(cell) || /^(n\/?a|none|nil)$/i.test(cell)) return true
  if (HOW_MANY.test(title) && /^\d{1,3}$/.test(cell)) return false
  // A link that's a number is a length.
  if (SHOP.test(title) || aboutShop(title)) return !(/^(link|source)$/i.test(title) && /^[\d.]+\s*(mm|cm|in|v)?$/i.test(cell))
  return wire && LABEL.test(title) && !changesIt(cell)
}
/** How the end of a wire ends: "U1 5V", "S1.TRIG", "Motor +". */
const PIN_LAST = /(?:[\s.:/_-]|^)(?:[ad]?\d{1,2}|vcc|vdd|vin|vm|vbat|gnd\d?|5v|3v3|3\.3v|sda|scl|rxd?|txd?|trig|echo|sig(?:nal)?|out|in|en|stby|pwm\w?|[ab]in\d|[ab]o\d|m[+-]|[+-]|plus|minus|positive|negative|red|black)\W*$/i
export const endsInPin = (said: string): boolean => PIN_LAST.test(said)
/** Whether a row is two ends of a wire. A number on its own is more likely the line's. */
const isWire = ([one, two]: readonly string[]): boolean => !!one && !!two && !/^\d+\W*$/.test(one) && endsInPin(one) && endsInPin(two)
/** A name from a drawing, such as "U1" or "CA". */
const NAMED = /^[A-Z]{1,3}\d{0,3}$/
/** What the parts in the list so far are called, and what they are. */
type Listed = readonly string[]
/** Whether a cell only names parts that are listed: "M1, M2", "Motors", "Arduino Uno". */
const namesListed = (cell: string, listed: Listed): boolean => each(cell).every((name) => {
  const words = single(tokens(name.replace(/\([^()]*\)/g, '')))
  return words.length > 0 && listed.some((l) => words.every((w) => single(tokens(l)).includes(w)))
})
const startsListed = (cell: string, listed: Listed): boolean => listed.some((l) => cell.toLowerCase().startsWith(l) && /^[\s.:/_-]/.test(cell.slice(l.length)))
/** Whether a row is a wire between two listed parts, whatever its pins are called, or looks like a wire anyway. */
const joinsTwo = (said: readonly string[], listed: Listed): boolean => isWire(said) || (said.length > 1 && said.slice(0, 2).every((c) => startsListed(c, listed)))
/** What the rows under a title are: the start of another list, or more of the one that's there. */
function below(title: Section, next: readonly string[], now: Section | null, columns: Columns | null, listed: Listed, placed: boolean): 'new' | 'more' | null {
  if (headings(next)) return 'new'
  const said = next.map((c) => c.trim()).filter(Boolean)
  const has = (c: Column) => !!columns?.at.has(c) && !!next[columns.at.get(c)!]?.trim()
  const ref = next[columns?.at.get('ref') ?? -1]?.trim()
  if (title === 'place' && ref && has('part') && !namesListed(ref, listed)) return 'more'
  // A part that's been listed already is being put somewhere, unless parts go by what they are and there's another of them.
  if (title === 'place' && said.length > 1 && namesListed(said[0]!, listed) && !(placed && has('part') && has('place') && !columns!.at.has('ref'))) return 'new'
  if (joinsTwo(said, listed)) {
    if (title === 'wire') return 'new'
    if (now === 'wire' || has('to') || columns?.pinsOf.some((p) => next[p.column]?.trim())) return 'more'
  }
  if (now === 'place' && title === 'part' && said.length > 1 && namesListed(said[0]!, listed)) return 'more'
  // Notes can be in two columns as well.
  return (has('part') || has('number')) && (said.length > 2 || NAMED.test(said[0]!) || (title !== 'notes' && title !== 'sketch')) ? 'more' : null
}
/** Whether these columns still make sense in the list a title starts. */
function suits(section: Section, { at, pinsOf }: Columns, next: readonly string[]): boolean {
  const has = (c: Column) => at.has(c) && !!next[at.get(c)!]?.trim()
  return section === 'wire' ? has('to') || pinsOf.some((p) => next[p.column]?.trim()) : section === 'place' && has('place')
}
const REMARK = /^(nb|n\.b\.|todo|remember|important|warning|caution|tip)\b/i

/** What the columns are if nobody says, going by what the table is about. */
const USUAL: Partial<Record<Section, Column[]>> = { part: ['ref', 'part', 'place'], place: ['ref', 'place'], wire: ['from', 'to', 'color'] }

/** "M1, M2" is two things, and so is "M1-M2". */
function each(ref: string): string[] {
  const range = /^([a-z]+)\s*(\d+)\s*[-–]\s*\1?\s*(\d+)$/i.exec(ref.trim())
  if (range && +range[3]! > +range[2]! && +range[3]! - +range[2]! < 20) return Array.from({ length: +range[3]! - +range[2]! + 1 }, (_, i) => `${range[1]}${+range[2]! + i}`)
  return ref.split(/\s*[,;&]\s*|\s+and\s+/).filter(Boolean)
}

/** The two ends of a wire, if that's what this table is about. */
function endsIn(cells: readonly string[], columns: Columns | null, cell: (c: Column) => string): [string, string] | null {
  const [one, two] = (columns?.pinsOf ?? []).map(({ column, part }) => ((cells[column] ?? '').trim() ? `${part} ${cells[column]!.trim()}` : ''))
  if (one !== undefined && two !== undefined) return [one, two]
  const has = (c: Column) => !columns || columns.at.has(c)
  const from = `${cell('from')} ${cell('fromPin')}`.trim() || `${cell('ref') || cell('part')} ${cell('pin')}`.trim()
  const to = `${cell('to')} ${cell('toPin')}`.trim()
  if (one !== undefined) return has('to') ? [one, to] : [from, one]
  return cell('from') || cell('to') || (columns && has('to')) ? [from, to] : null
}

/** `at` says where a row is. New headings partway down start another table, as does a title such as "Wiring". */
export function rowsFrom(table: readonly (readonly string[])[], start: Section | null, at: (row: number) => string, under: string | null = null): NewRow[] {
  const out: NewRow[] = []
  let section = start
  let columns: Columns | null = null
  let titles: readonly string[] = []
  const listed: string[] = []
  /** What's in the columns that nothing was read from. */
  const asideIn = (cells: readonly string[], used: readonly (number | undefined)[], wire = false, count: number | null = null) => cells
    .flatMap((c, n) => (used.includes(n) || saysNothing(titles[n]?.trim() ?? '', c.trim(), wire) || (count !== null && (COUNTS.test(titles[n] ?? '') || HOW_MANY.test(titles[n]?.trim() ?? '')) && countOf(c).clear && countOf(c).count === count) ? [] : [titles[n]?.trim() ? `${titles[n]!.trim()}: ${c.trim()}` : c.trim()])).join(', ') || null
  for (const [i, written] of table.entries()) {
    const cells = written.map((c) => uncrossed(c.replace(/\s+/g, ' ')))
    const text = written.map((c) => c.trim()).filter(Boolean).join(' | ')
    if (!text) continue
    if (out.length > MOST.rows) throw tooMuch()
    if (!cells.some((c) => c.trim())) {
      out.push({ kind: 'lost', at: at(i), text: uncrossedMarks(text), why: CROSSED })
      continue
    }
    const title = cells.filter((c) => c.trim()).length === 1 ? sectionOf(text) : null
    if (title) {
      const next = table.slice(i + 1).find((r) => r.some((c) => c.trim())) ?? []
      const [is, short, idle] = [below(title, next, section, columns, listed, out.some((r) => r.kind === 'place')), isTitle(text), title === 'notes' || title === 'sketch']
      // One such as "Electrical" can only name a few of the parts in a list that goes on after it.
      if (is === 'more' && short) continue
      if (is !== 'more' && (short || (!idle && (is === 'new' || (!columns && !out.length))))) {
        section = title
        if (columns && !suits(title, columns, next)) columns = null
        if (!short && changesIt(text)) out.push({ kind: 'lost', at: at(i), text, why: null })
        continue
      }
    }
    // A note partway down, which only starts like a title.
    if (title || (columns && cells.filter((c) => c.trim()).length === 1 && REMARK.test(text))) {
      out.push({ kind: 'lost', at: at(i), text, why: null })
      continue
    }
    const found = headings(cells.map((c) => c.slice(0, MOST.line)))
    // Whatever the row before said, headings are the start of a list. A whole page of notes is still that.
    if (found && section !== start && (section === 'notes' || section === 'test' || section === 'sketch')) section = null
    if (section === 'notes' || section === 'sketch') {
      // Under a row that only says "Notes" there can still be a part or a wire.
      const said = cells.map((c) => c.trim()).filter(Boolean)
      if (said.length > 1 && (NAMED.test(said[0]!) || joinsTwo(said, listed))) out.push({ kind: 'lost', at: at(i), text, why: null })
      continue
    }
    if (section === 'test') {
      out.push({ kind: 'test', at: at(i), text, says: text })
      continue
    }
    if (cells.some((c) => c.length > MOST.line)) {
      out.push({ kind: 'lost', at: at(i), text, why: null })
      continue
    }
    if (found) {
      columns = found
      titles = cells
      // In a list of places, "Part" is what the part's called.
      if (section === 'place' && found.at.has('place') && !found.at.has('ref') && found.at.has('part')) {
        found.at.set('ref', found.at.get('part')!)
        found.at.delete('part')
      }
      continue
    }
    const use = columns?.at ?? (section && USUAL[section] ? new Map(USUAL[section]!.slice(0, cells.length).map((c, n) => [c, n] as const)) : null)
    const cell = (c: Column) => (use?.has(c) ? (cells[use.get(c)!] ?? '').trim() : '')
    const base = { at: at(i), text }
    const ends = endsIn(cells, columns, cell)
    if (ends) {
      const [from, to] = ends
      const used = [...(['from', 'fromPin', 'to', 'toPin', 'color'] as const).map((c) => use?.get(c)), ...(columns?.pinsOf ?? []).map((p) => p.column), ...(cell('from') || cell('fromPin') ? [] : [use?.get('ref') ?? use?.get('part'), use?.get('pin')])]
      if (from || to) out.push({ kind: 'wire', ...base, from, to, color: Object.hasOwn(COLORS, cell('color').toLowerCase()) ? COLORS[cell('color').toLowerCase()]! : null, under, aside: asideIn(cells, used, true) })
      else out.push({ kind: 'lost', ...base, why: null })
      continue
    }
    const [name, number] = [cell('part'), cell('number')]
    const about = name || number ? cell('about') || null : null
    const says = [name || (number ? '' : cell('about')), number.toLowerCase() === name.toLowerCase() ? '' : number].filter(Boolean).join(' ')
    const refs = each(cell('ref'))
    // "Base" says the same in any column, such as one for notes.
    const spare = cells.findIndex((c, n) => /^\W*(the )?base\W*$/i.test(c) && ![...(use?.values() ?? [])].includes(n))
    const on = cell('place') || (use && !use.has('place') && spare >= 0 ? cells[spare]!.trim() : '')
    const extra = (columns?.more ?? []).flatMap(({ column, say }) => {
      const c = (cells[column] ?? '').trim()
      if (saysNothing('', c, false)) return []
      const said = say(c)
      return said === null ? [] : [{ column, said }]
    })
    const place = on && !isBase(on) ? underTitle(under, [on, ...extra.map((e) => e.said)].filter(Boolean).join(', ')) : on
    const { count, clear } = countOf(cell('count'))
    // With a name for each, how many there are is clear without being told.
    const counts = says && (clear || !cell('count')) && (refs.length < 2 || count === null || count === refs.length)
    const aside = asideIn(cells, [...(['ref', 'part', 'number', 'about', 'place'] as const).map((c) => use?.get(c)), ...(counts ? [use?.get('count')] : []), ...(place ? extra.map((e) => e.column) : []), ...(cell('place') ? [] : [spare])], false, counts && clear ? count : null)
    if (says && count === 0) {
      out.push({ kind: 'lost', ...base, why: 'It says there are none of these.' })
      continue
    }
    if (use && says) {
      if (refs.length > 1) for (const ref of refs) out.push({ kind: 'part', ...base, ref, says, about, count: 1, piece: null, doubt: null, aside })
      else out.push({ kind: 'part', ...base, ref: refs[0] ?? '', says, about, count, piece: null, doubt: null, aside })
    }
    const named = refs.length ? refs : says ? [says] : []
    if (says) listed.push(...new Set([...named, says].map((n) => n.toLowerCase())))
    if (place) for (const ref of named) out.push({ kind: 'place', ...base, ref, says: place, exact: null, aside: says ? null : aside })
    if (!says && !(place && named.length)) out.push(text.includes('~~') ? { kind: 'lost', at: at(i), text: uncrossedMarks(text), why: CROSSED } : { kind: 'lost', ...base, why: null })
  }
  return out
}
