// Reads the simple text layout: headings, and under each one a line for each part, place or wire. It takes the small
// differences people make, such as bullets, tables and arrows, and gives back any line it can't use instead of dropping it.
import { Problem } from '../cad/problem.ts'
import { draftOf, MOST, type Draft, type NewRow } from './draft.ts'
import { rowsFrom, sectionOf, type Section } from './table.ts'
import { COLORS, colorOf } from './words.ts'

const tidy = (line: string) => line.replace(/\*\*|__(?=\S)|(?<=\S)__|`/g, '').trim()

/** The two halves of "left motor: TT gear motor", or null if it doesn't come apart. */
export function pair(line: string): [string, string] | null {
  // Columns come first, because a dash could be a pin. A colon with no space after it could be a gear ratio.
  const [gap, colon] = [/\t+|\s{2,}/.exec(line), /:\s+/.exec(line)]
  const at = gap && !(colon && colon.index < gap.index) ? gap : colon ?? /\s+=\s+|\s+[-–—]\s+/.exec(line)
  return at && at.index > 0 ? [line.slice(0, at.index).replace(/:$/, '').trim(), line.slice(at.index + at[0].length).trim()] : null
}

/** What people draw wires with in a code block: "──┬──", and "└──" for another wire from the same pin. */
const DRAWN = /\s*[\u2500-\u257F]+\s*/g
const ARROW = /\s*(?:(?<=\s)>(?=\s)|<?[-–—]{1,3}>|={1,2}>|→|↔|⟶|➜|\uF0E0)\s*/
/** Without a head, a dash only counts when there's no arrow. It could be the minus of a battery. */
const DASH = /\s+(?:--+|[–—])\s+/
/** A line about wires. Several in a row, or several ends after an arrow, are several wires. */
export function wiresIn(line: string): { from: string; to: string; color: string | null; under?: string }[] {
  // "Left motor: AO1 → +, AO2 → -" is about the left motor all the way along.
  const about = /^([^:]*[^:\d\s]):\s+(.+)$/.exec(line)
  const each = about?.[2]!.split(/\s*[,;]\s*/) ?? []
  if (about && each.every((e) => ARROW.test(e))) return each.flatMap((e) => wiresIn(e).map((w) => ({ under: about[1]!, ...w })))
  // "Left motor red to AO1, black to AO2" is two wires, and the second is about the left motor too.
  const parts = line.split(/\s*[,;]\s*(?:and\s+)?|\s+and\s+/)
  if (parts.length > 1 && parts.every((p) => /^\S.*?\s+to\s+\S/i.test(p) && !ARROW.test(p))) {
    const [first, ...more] = parts.flatMap((p) => wiresIn(p))
    return [first!, ...more.map((w) => ({ under: first!.from, ...w }))]
  }
  let color: string | null = null
  const rest = line.replace(/\s*(?:[(,\t]|\s{2})\s*([a-z]+)(?:\s+wire)?\s*\)?\s*$/i, (all, word: string) => {
    if (!Object.hasOwn(COLORS, word.toLowerCase())) return all
    color = COLORS[word.toLowerCase()]!
    return ''
  })
  const ends = rest.split(ARROW.test(rest) ? ARROW : DASH).map((s) => s.trim())
  // "Battery - to uno GND" has a minus in it, not a dash.
  const [minus] = /\s{2,}|\t|:\s/.test(rest) ? [] : [/^(.+?)\s+to\s+(.+)$/i.exec(rest)?.slice(1) as [string, string] | undefined]
  const [from, to] = ends.length > 1 ? ends as [string, string] : minus ?? pair(rest) ?? (/^(.+?)\s+to\s+(.+)$/i.exec(rest)?.slice(1) as [string, string] | undefined) ?? (/^([ad]?\d+)\s+(\S+)$/i.exec(rest)?.slice(1) as [string, string] | undefined) ?? [rest, '']
  if (ends.length > 2) return ends.slice(1).map((end, i) => ({ from: ends[i]!, to: end, color }))
  return to.split(/\s*[,&]\s*|\s+and\s+/).map((end) => ({ from, to: end, color }))
}

/** What most of a list is, when its title doesn't say. "2x motor" is how people count parts, and an arrow is a wire. */
function kindOf(lines: readonly string[], from: number): Section | null {
  const list: string[] = []
  for (const line of lines.slice(from)) {
    if (/^\s*#/.test(line) || list.length > 60) break
    const item = /^\s*(?:[-*•+]|\d+[.)])\s+(.*)$/.exec(line)?.[1]
    if (item) list.push(item)
  }
  const most = (pattern: RegExp) => list.length > 1 && list.filter((i) => i.length <= MOST.line && pattern.test(i)).length * 2 > list.length
  return most(/^\d+\s?[x×]\s/i) ? 'part' : most(ARROW) ? 'wire' : null
}

/** What comes after a part's name when a sentence says where it goes. */
const GOES = /\s+(?:(?:is|are|be|gets?|hangs?|goes|go|sits?|mounts?|mounted|bolted|screwed|glued|taped|stuck|fixed|attached|rides?|lives?)\s*)+$/i

/** A heading made only of capitals, as people put in plain notes. What's after it in brackets can say what its list is about. */
const LOUD = /^([A-Z][A-Z/& ]{2,}?)\s*(?:\((.*)\))?\s*:?$/
const LOUD_WIRES = /^(PWR|POWER|SIG|SIGNALS?|ELEC|CONN)\b/

export function readLayout(text: string): Draft {
  if (text.length > MOST.characters) throw new Problem('That’s too long to be a build spec')
  const lines = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n')
  const rows: NewRow[] = []
  let [name, section]: [string | null, Section | null] = [null, null]
  /** The section's own heading, and any smaller one inside it. */
  let [level, under]: [number, string | null] = [0, null]
  /** Where the last wire came from, for one drawn as a branch of it. */
  let from = ''
  let sketch: string[] | null = null
  let fence: string | null = null
  let table: string[][] = []
  let tableAt = 0
  const endTable = () => {
    if (table.length) rows.push(...rowsFrom(table, section, (i) => `line ${tableAt + i}`, under))
    table = []
  }
  for (const [i, raw] of lines.entries()) {
    const at = `line ${i + 1}`
    const mark = /^\s*(```+|~~~+)\s*(\S*)/.exec(raw)
    if (fence !== null) {
      if (mark && raw.trim().startsWith(fence)) fence = null
      else if (sketch) sketch.push(raw)
      continue
    }
    if (mark) {
      const code = /^(ino|c\+\+|cpp|c|arduino)$/i.test(mark[2]!) || section === 'sketch'
      if (code) sketch ??= []
      // Any other fence is only there to line things up.
      if (code) fence = mark[1]!.slice(0, 3)
      continue
    }
    if (/^\s*\|.*\|\s*$/.test(raw)) {
      if (!table.length) tableAt = i + 1
      const cells = raw.trim().slice(1, -1).split('|').map(tidy)
      table.push(cells.every((c) => /^:?-+:?$/.test(c)) ? [] : cells)
      continue
    }
    endTable()
    if (raw.length > MOST.line) {
      if (section !== 'notes' && section !== 'sketch') rows.push({ kind: 'lost', at, text: raw.trim(), why: null })
      continue
    }
    const line = tidy(raw.replace(/^\s*(?:[-*•+]|\d+[.)])\s+/, ''))
    if (!line || /^([-=*_]\s*){3,}$/.test(line) || /^<!--.*-->$/.test(line)) continue
    const heading = /^\s*(#+)\s*(.*?)\s*#*\s*$/.exec(raw)
    const loud = !heading && line === raw.trim() && !lines[i - 1]?.trim() && lines[i + 1]?.trim() ? LOUD.exec(line) : null
    if (loud && (sectionOf(loud[1]!) || section)) {
      const next = sectionOf(loud[1]!) ?? (LOUD_WIRES.test(line) ? 'wire' : null)
      if (next) [section, level] = [next, 2]
      under = section === 'wire' ? `${loud[1]} ${loud[2] ?? ''}` : null
      continue
    }
    const bold = !heading && section && /^\s*\*\*[^*]+\*\*:?\s*$/.test(raw)
    if (bold && !sectionOf(line)) {
      under = line.replace(/:$/, '')
      continue
    }
    const title = tidy(heading?.[2] ?? '') || (!pair(line) && /:$/.test(line) ? line.slice(0, -1) : line)
    if (heading || (sectionOf(title) && (title !== line || /^(={3,}|-{3,})\s*$/.test(lines[i + 1] ?? '') || title.split(/\s+/).length === 1))) {
      const next = sectionOf(title)
      const size = heading?.[1]!.length ?? 2
      if (!next && size === 1 && name === null) name = title.replace(/^(build\s+)?spec\s*[:–-]\s*/i, '')
      else if (!next && section && size > level) under = title
      else {
        section = next ?? kindOf(lines, i + 1) ?? 'other'
        level = size
        under = null
      }
      continue
    }
    // "Power:" is the title of the lines after it.
    if ((section === 'part' || section === 'place' || section === 'wire') && /[^:\s]:$/.test(line) && lines[i + 1]?.trim()) {
      under = line.slice(0, -1)
      continue
    }
    if (section === 'part') {
      const [ref, says] = pair(line) ?? ['', line]
      rows.push({ kind: 'part', at, text: raw.trim(), ref, says, count: null, piece: null, doubt: null })
    } else if (section === 'place') {
      const said = /^(?:the\s+)?(.+?)\s+((?:on|under|underneath|at|in|to|behind|below|above)\s.+)$/i.exec(line)
      const [ref, says] = pair(line) ?? (said ? [said[1]!.replace(GOES, ''), said[2]!] : ['', line])
      // Under a title such as "Underneath", a line doesn't say it again.
      const side = under && /^(on )?(top|the top|above|under|underneath|below|bottom|the bottom|front|the front|back|the back|rear)$/i.test(under) && !/\b(top|above|under\w*|below|bottom|front|rear|deck)\b/i.test(says.replace(/back to front/i, '')) ? `${under}, ` : ''
      rows.push(ref ? { kind: 'place', at, text: raw.trim(), ref, says: side + says, exact: null } : { kind: 'lost', at, text: raw.trim(), why: null })
    } else if (section === 'wire') {
      const [aside] = /(?<=\S)\s+\([^()]*\)$/.exec(line) ?? []
      const remark = aside && !colorOf(aside.trim().slice(1, -1)) ? aside.trim().slice(1, -1).trim() : null
      const drawn = (remark ? line.slice(0, -aside!.length) : line).replace(DRAWN, ' → ').trim()
      if (drawn === '→') continue
      for (const w of wiresIn(drawn)) {
        if (/^\s*[\u2500-\u257F]/.test(line)) w.from ||= from
        rows.push({ kind: 'wire', at, text: raw.trim(), from: w.from, to: w.to, color: w.color, under: w.under ?? under, aside: remark })
        from = w.from
      }
    }
    else if (section === 'test') rows.push({ kind: 'test', at, text: raw.trim(), says: line })
    else if (section === 'sketch') (sketch ??= []).push(raw)
    else if (section !== 'notes') {
      const named = /^(?:name|robot)\s*:\s*(.+)$/i.exec(line)
      const test = /^(?:goal|test|task|goal\s*\/\s*test)\s*:\s*(.+)$/i.exec(line)
      if (test) {
        rows.push({ kind: 'test', at, text: raw.trim(), says: test[1]! })
        continue
      }
      const titled = name === null && !section && !rows.length && line.length <= 60 && !pair(line) && !lines[i + 1]?.trim()
      if (named || titled) name = named?.[1] ?? line
      else rows.push({ kind: 'lost', at, text: raw.trim(), why: null })
    }
  }
  endTable()
  return draftOf(name, rows, sketch?.join('\n').trim() ? `${sketch.join('\n').trim()}\n` : null)
}
