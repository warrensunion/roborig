// Reads tables, from a spreadsheet or from a page of text. Columns are known by their headings, whatever order they're in.
import type { NewRow } from './draft.ts'
import { isBase } from './where.ts'
import { COLORS } from './words.ts'

export type Section = 'part' | 'place' | 'wire' | 'test' | 'sketch' | 'notes' | 'other'
const SECTIONS: [Section, RegExp][] = [
  ['wire', /^(wir(ing|es?)|electrics|connections?|wiring (table|list|diagram)|pin ?outs?|pins|electrical|hook ?up)\b/i],
  ['place', /^(where (things|parts|everything) (go|goes|sits?)|place(s|ment)?|position(s|ing)?|mount(s|ing)?|layout|assembl(y|ing)|mechanical|putting (it|everything) together|how it goes together|build(ing)? (it|steps|instructions))\b/i],
  ['part', /^(parts?( list)?|components?( list)?|bom|bill of materials|materials|hardware|what you need)\b/i],
  ['test', /^(tests?|test it on|goals?|tasks?|testing|what it (does|should do)|(is|does) it work(ing)?)\b/i],
  ['sketch', /^(code|firmware|sketch|program|software)\b/i],
  ['notes', /^(notes?|about|description|remarks?)\b/i],
]
export const sectionOf = (title: string): Section | null => SECTIONS.find(([, words]) => words.test(title.trim()))?.[0] ?? null

type Column = 'ref' | 'part' | 'pin' | 'number' | 'about' | 'count' | 'place' | 'from' | 'fromPin' | 'to' | 'toPin' | 'color'

const HEADINGS: Record<Column, RegExp> = {
  count: /^(qty|quantity|count|amount|pcs|howmany|number)$/,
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

const FAR = /^.*?\b(fwd|forwards?|ahead|back(?:wards?)?|behind|rear|aft|left|right)\b.*?\b(mm|cm|in|inch|inches)\b/i
const TURN = /^(orientation|rotation|rotated|angle|turned|turn|facing|side|lateral)\b/i

interface Columns {
  at: Map<Column, number>
  /** Columns that hold one part's pins, such as "Arduino pin". */
  pinsOf: { column: number; part: string }[]
  /** Columns that say more about the place, such as "Offset forward (mm)", with how to put what's in one into words. */
  more: { column: number; say: (cell: string) => string }[]
}

/** Which column is which, if these are headings. One word that looks like one isn't enough. */
function headings(cells: readonly string[]): Columns | null {
  const out = new Map<Column, number>()
  const pinsOf: Columns['pinsOf'] = []
  const more: Columns['more'] = []
  for (const [i, cell] of cells.entries()) {
    let column = columnOf(cell)
    // "From, Pin, To, Pin" has two columns called the same.
    if (column === 'pin') column = out.has('to') ? 'toPin' : out.has('from') ? 'fromPin' : 'pin'
    if (column && !out.has(column)) out.set(column, i)
    const part = column || cell.length > 60 ? null : /^(.*\S)\s+(?:pins?|terminals?)$/i.exec(cell.trim())?.[1]
    if (part) pinsOf.push({ column: i, part })
    const far = column ? null : FAR.exec(cell)
    if (far) more.push({ column: i, say: (c) => (/^[-+]?\d+(\.\d+)?$/.test(c) ? `${c.replace('+', '')} ${far[2]} ${far[1]}` : c) })
    else if (!column && TURN.test(cell.trim())) more.push({ column: i, say: (c) => (/^[-+]?\d+(\.\d+)?$/.test(c) ? `turned ${c.replace('+', '')}` : c) })
  }
  // Next to a parts list, that's the shop.
  const from = out.get('from')
  if (from !== undefined && !out.has('to') && /^source$/i.test(cells[from]!.trim())) out.delete('from')
  const said = cells.filter((c) => c.trim()).length
  if (pinsOf.length === 2 || (pinsOf.length === 1 && (out.has('to') || (out.has('part') && out.has('pin'))))) return { at: out, pinsOf, more }
  const makesSense = ((out.has('from') || out.has('pin')) && out.has('to')) || out.has('part') || out.has('number') || (out.has('ref') && (out.has('about') || out.has('place')))
  return makesSense && out.size >= 2 && (out.size + more.length) * 2 >= said ? { at: out, pinsOf, more } : null
}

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
  for (const [i, cells] of table.entries()) {
    const text = cells.map((c) => c.trim()).filter(Boolean).join(' | ')
    if (!text) continue
    const title = cells.filter((c) => c.trim()).length === 1 ? sectionOf(text) : null
    if (title) {
      section = title
      columns = null
      continue
    }
    if (section === 'notes' || section === 'sketch') continue
    if (section === 'test') {
      out.push({ kind: 'test', at: at(i), text, says: text })
      continue
    }
    const found = headings(cells)
    if (found) {
      columns = found
      continue
    }
    const use = columns?.at ?? (section && USUAL[section] ? new Map(USUAL[section]!.slice(0, cells.length).map((c, n) => [c, n] as const)) : null)
    const cell = (c: Column) => (use?.has(c) ? (cells[use.get(c)!] ?? '').trim() : '')
    const base = { at: at(i), text }
    const ends = endsIn(cells, columns, cell)
    if (ends) {
      const [from, to] = ends
      if (from || to) out.push({ kind: 'wire', ...base, from, to, color: Object.hasOwn(COLORS, cell('color').toLowerCase()) ? COLORS[cell('color').toLowerCase()]! : null, under })
      else out.push({ kind: 'lost', ...base, why: null })
      continue
    }
    const [name, number] = [cell('part'), cell('number')]
    const says = [name || (number ? '' : cell('about')), number.toLowerCase() === name.toLowerCase() ? '' : number].filter(Boolean).join(' ')
    const refs = each(cell('ref'))
    const on = cell('place')
    const place = on && !isBase(on) ? [on, ...(columns?.more ?? []).map(({ column, say }) => ((cells[column] ?? '').trim() ? say(cells[column]!.trim()) : ''))].filter(Boolean).join(', ') : on
    if (use && says) {
      const count = Number.parseInt(cell('count'), 10)
      if (refs.length > 1) for (const ref of refs) out.push({ kind: 'part', ...base, ref, says, count: 1, piece: null, doubt: null })
      else out.push({ kind: 'part', ...base, ref: refs[0] ?? '', says, count: count >= 1 ? count : null, piece: null, doubt: null })
    }
    if (place) for (const ref of refs.length ? refs : [says]) out.push({ kind: 'place', ...base, ref, says: place, exact: null })
    if (!says && !place) out.push({ kind: 'lost', ...base, why: null })
  }
  return out
}
