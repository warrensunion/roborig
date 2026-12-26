// Reads the simple text layout: headings, and under each one a line for each part, place or wire. It takes the small
// differences people make, such as bullets, tables and arrows, and gives back any line it can't use instead of dropping it.
import { Problem } from '../cad/problem.ts'
import { draftOf, MOST, type Draft, type NewRow } from './draft.ts'
import { rowsFrom, sectionOf, type Section } from './table.ts'
import { COLORS } from './words.ts'

const tidy = (line: string) => line.replace(/\*\*|__(?=\S)|(?<=\S)__|`/g, '').trim()

/** The two halves of "left motor: TT gear motor", or null if it doesn't come apart. */
export function pair(line: string): [string, string] | null {
  // Columns come first, because a dash could be a pin. A colon with no space after it could be a gear ratio.
  const at = /\t+|\s{2,}/.exec(line) ?? /:\s+|\s+=\s+|\s+[-–—]\s+/.exec(line)
  return at && at.index > 0 ? [line.slice(0, at.index).replace(/:$/, '').trim(), line.slice(at.index + at[0].length).trim()] : null
}

const ARROW = /\s*(?:<?[-–—]{1,3}>|={1,2}>|→|↔|⟶|➜|\uF0E0)\s*/
/** Without a head, a dash only counts when there's no arrow. It could be the minus of a battery. */
const DASH = /\s+(?:--+|[–—])\s+/
/** A line about wires. Several in a row, or several ends after an arrow, are several wires. */
export function wiresIn(line: string): { from: string; to: string; color: string | null }[] {
  let color: string | null = null
  const rest = line.replace(/\s*(?:[(,\t]|\s{2})\s*([a-z]+)(?:\s+wire)?\s*\)?\s*$/i, (all, word: string) => {
    if (!Object.hasOwn(COLORS, word.toLowerCase())) return all
    color = COLORS[word.toLowerCase()]!
    return ''
  })
  const ends = rest.split(ARROW.test(rest) ? ARROW : DASH).map((s) => s.trim())
  const [from, to] = ends.length > 1 ? ends as [string, string] : pair(rest) ?? (/^(.+?)\s+to\s+(.+)$/i.exec(rest)?.slice(1) as [string, string] | undefined) ?? [rest, '']
  if (ends.length > 2) return ends.slice(1).map((end, i) => ({ from: ends[i]!, to: end, color }))
  return to.split(/\s*[,&]\s*|\s+and\s+/).map((end) => ({ from, to: end, color }))
}

export function readLayout(text: string): Draft {
  if (text.length > MOST.characters) throw new Problem('That’s too long to be a build spec')
  const lines = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n')
  const rows: NewRow[] = []
  let [name, section]: [string | null, Section | null] = [null, null]
  /** The section's own heading, and any smaller one inside it. */
  let [level, under]: [number, string | null] = [0, null]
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
    const title = tidy(heading?.[2] ?? '') || (!pair(line) && /:$/.test(line) ? line.slice(0, -1) : line)
    if (heading || (sectionOf(title) && (title !== line || /^(={3,}|-{3,})\s*$/.test(lines[i + 1] ?? '') || title.split(/\s+/).length === 1))) {
      const next = sectionOf(title)
      const size = heading?.[1]!.length ?? 2
      if (!next && size === 1 && name === null) name = title.replace(/^(build\s+)?spec\s*[:–-]\s*/i, '')
      else if (!next && section && size > level) under = title
      else {
        section = next ?? 'other'
        level = size
        under = null
      }
      continue
    }
    if (section === 'part') {
      const [ref, says] = pair(line) ?? ['', line]
      rows.push({ kind: 'part', at, text: raw.trim(), ref, says, count: null, piece: null, doubt: null })
    } else if (section === 'place') {
      const [ref, says] = pair(line) ?? /^(.+?)\s+((?:on|under|at|in|to)\s.+)$/i.exec(line)?.slice(1) as [string, string] | undefined ?? ['', line]
      rows.push(ref ? { kind: 'place', at, text: raw.trim(), ref, says, exact: null } : { kind: 'lost', at, text: raw.trim(), why: null })
    } else if (section === 'wire') for (const w of wiresIn(line)) rows.push({ kind: 'wire', at, text: raw.trim(), ...w, under })
    else if (section === 'test') rows.push({ kind: 'test', at, text: raw.trim(), says: line })
    else if (section === 'sketch') (sketch ??= []).push(raw)
    else if (section !== 'notes') {
      const named = /^(?:name|robot)\s*:\s*(.+)$/i.exec(line)
      const titled = name === null && !section && !rows.length && line.length <= 60 && !pair(line) && !lines[i + 1]?.trim()
      if (named || titled) name = named?.[1] ?? line
      else rows.push({ kind: 'lost', at, text: raw.trim(), why: null })
    }
  }
  endTable()
  return draftOf(name, rows, sketch?.join('\n').trim() ? `${sketch.join('\n').trim()}\n` : null)
}
