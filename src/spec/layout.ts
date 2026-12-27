// Reads the simple text layout: headings, and under each one a line for each part, place or wire. It takes the small
// differences people make, such as bullets, tables and arrows, and gives back any line it can't use instead of dropping it.
import { Problem } from '../cad/problem.ts'
import { draftOf, MOST, tooMuch, type Draft, type NewRow } from './draft.ts'
import { endsInPin, rowsFrom, sectionOf, type Section } from './table.ts'
import { onlyGroups, saysWhere, underTitle } from './where.ts'
import { changesIt, COLORS, colorOf, CROSSED, single, squeeze, tokens, uncrossed, uncrossedMarks } from './words.ts'

const tidy = (line: string) => line.replace(/\*\*|__(?=\S)|(?<=\S)__|`/g, '').replace(/\s*[✓✔☑✅]\uFE0F?\s*$/u, '').trim()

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
/** Whether this has both ends of a wire in it. */
const joins = (text: string): boolean => /^\S.*?\s+to\s+\S/i.test(text) || [ARROW, DASH].some((s) => text.split(s).filter((e) => e.trim()).length > 1)
/** Cuts a line wherever another wire starts. "Battery + to VIN and VM, battery - to GND" is two, and the first of them goes to two places. */
function wiresApart(line: string): string[] {
  const out: string[] = []
  for (const piece of line.split(/\s*[,;]\s*(?:and\s+)?|\s+and\s+/)) {
    if (!out.length || joins(piece)) out.push(piece)
    else out[out.length - 1] += `, ${piece}`
  }
  return out.length > 1 && joins(out[0]!) ? out : [line]
}

/** A line about wires. Several in a row, or several ends after an arrow, are several wires. */
export function wiresIn(line: string): { from: string; to: string; color: string | null; under?: string }[] {
  // "Uno GND: to driver GND and to sensor GND" is one pin joined to each of them.
  const [, pin, list] = /^(.+?)(?::\s+|\s+)to\s+(.+)$/i.exec(line) ?? []
  const each = list?.split(/\s*[,;&]\s*(?:and\s+)?|\s+and\s+/) ?? []
  if (/:\s+to\s/i.test(line) || (each.length > 1 && each.slice(1).every((e) => /^to\s/i.test(e)))) {
    const ends = each.map((e) => e.replace(/^to\s+/i, ''))
    if (!joins(pin!) && !ends.some(joins)) return ends.flatMap((e) => wiresIn(`${pin} → ${e}`))
  }
  // "Left motor: AO1 → +, AO2 → -" is about the left motor all the way along.
  const about = /^([^:]*[^:\d\s]):\s+(.+)$/.exec(line)
  if (about && joins(about[2]!)) return wiresApart(about[2]!).flatMap((e) => wiresIn(e).map((w) => ({ under: about[1]!, ...w })))
  // "Left motor red to AO1, black to AO2" is two wires, and the second is about the left motor too.
  const apart = wiresApart(line)
  if (apart.length > 1) {
    const [first, ...more] = apart.flatMap((p) => wiresIn(p))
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

/** A line with all of one side crossed out: "uno A5 -> ~~sensor ECHO~~". */
const HALF = /(?:[:=>→⟶➜\t]\s*|\s{2}|\s(?:[-–—]|to)\s+)~~[^~]+~~\s*$|^\s*(?:[-*•+]\s+)?~~[^~]+~~(?:\s*(?:[:=→⟶➜\t]|<?[-–—]{1,3}>)|\s{2}|\s(?:[-–—]|to)\s)/
/** Not the pin in "+ -> uno VIN". */
const BULLET = /^\s*(?:[-*•+]|\d+[.)])\s+(?!(?:[-–—=]*>|[→⟶➜])\s)/
/** What a line has between its two halves, and whether it's in a list. People write most of their wires the same way. */
const formOf = (line: string): string => `${BULLET.test(line) ? '- ' : ''}${ARROW.test(line) ? '>' : /\sto\s/i.test(line) ? 'to' : /\t|\S\s{2,}\S/.test(line) ? 'gap' : /:\s/.test(line) ? ':' : 'none'}`
/** Whether a line is a wire, either between two of the parts or written like the others. "5V: red" could be about any wire. */
function likeWire(raw: string, known: ReadonlySet<string>, forms: ReadonlySet<string>): boolean {
  const line = tidy(raw.replace(BULLET, ''))
  const same = forms.has(formOf(raw)) && formOf(raw) !== 'none'
  return (same && /^\d+\s+\S+$/.test(line)) || [line.split(ARROW), line.split(/\s+to\s+/i), pair(line) ?? []].some((ends) => ends.length > 1 && ends.slice(0, 2).every((e) => endsInPin(e))
    && (same || ends.slice(0, 2).map((e) => single(tokens(e))).every((words) => (known.size ? known.has(words[0]!) : words.length > 1))))
}
/** Whether a word such as "Notes" or "Goal" is only in the middle of the wires, going by the next line. */
const amongWires = (title: string, next: string | undefined, known: ReadonlySet<string>, forms: ReadonlySet<string>): boolean => !!next && !/\S\s+\S+\s+\S/.test(title) && (sectionOf(title) ?? 'wire') !== 'wire' && likeWire(next, known, forms)
/** Sections whose lines become something. */
const kept = (section: Section | null) => section === 'part' || section === 'place' || section === 'wire'

/** Whether the gap at `i` is only one of those between every two lines of a list. */
const loose = (lines: readonly string[], i: number): boolean => !lines[i - 2]?.trim() && !!lines[i + 1]?.trim() && !lines[i + 2]?.trim()

export function readLayout(text: string): Draft {
  if (text.length > MOST.characters) throw new Problem('That’s too long to be a build spec')
  /** A sketch keeps its spaces. */
  const written = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n')
  const lines = written.map(squeeze)
  const rows: NewRow[] = []
  const lost = (at: string, as: string, why: string | null = null) => rows.push({ kind: 'lost', at, text: as, why })
  let [name, section]: [string | null, Section | null] = [null, null]
  /** The section's own heading, and any smaller one inside it. */
  let [level, under]: [number, string | null] = [0, null]
  /** How many rows there were at a title such as "Left side:", or null. A gap after its list is the end of it, but not of a heading's. */
  let since: number | null = null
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
  /** The words the parts are called by. */
  const called = new Set<string>()
  /** Those, and what the parts are. */
  const known = new Set<string>()
  /** How the wires are written. */
  const forms = new Set<string>()
  /** A smaller title. It says something about what's under it, or only what kind of things they are, or else it's one more line nobody could use. */
  const titled = (title: string, at: string, as: string, lasts = false) => {
    under = title
    const idle = section === 'place' ? !saysWhere(title, called) && !onlyGroups(title, called) : (section === 'part' || section === 'wire') && changesIt(title)
    if (idle) lost(at, as)
    since = lasts ? null : rows.length
  }
  for (let [i, raw] of lines.entries()) {
    const [at, as] = [`line ${i + 1}`, written[i]!.trim()]
    if (rows.length > MOST.rows) throw tooMuch()
    const mark = /^\s*(```+|~~~+)\s*(\S*)/.exec(raw)
    if (fence !== null) {
      if (mark && raw.trim().startsWith(fence)) fence = null
      else if (sketch) sketch.push(written[i]!)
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
    if (!raw.trim() && section === 'place' && since !== null && rows.length > since && !loose(lines, i)) [under, since] = [null, null]
    if (raw.length > MOST.line) {
      if (section !== 'notes' && section !== 'sketch') lost(at, as)
      continue
    }
    if (section !== 'sketch' && raw.includes('~~')) {
      const left = section === 'place' ? uncrossed(raw).replace(/\s+[-–—]\s*$/, '') : uncrossed(raw)
      // "Caster: ~~ball caster~~" has nothing left to say about the caster.
      const half = kept(section) && HALF.test(raw) && !(section === 'place' && (pair(tidy(left)) || joins(tidy(left))))
      if (half && section === 'part' && !/[:=]\s*~~/.test(raw)) {
        // After a gap or a dash it could be the price.
        rows.push({ kind: 'part', at, text: uncrossedMarks(as), ref: '', says: tidy(left).replace(/^[-*•+]\s+|\s+[-–—]\s*$/g, ''), count: null, piece: null, doubt: 'Part of this line is crossed out.' })
        continue
      }
      const whole = /^\s*(?:[-*•+]\s+)?~~/.test(raw) && /^\W*\([^()]*\)\W*$|^\s*[-–—:]/.test(left) && !pair(tidy(left))
      if (left !== raw && (half || whole || !/[\p{L}\p{N}]/u.test(left.replace(/^\s*\d+[.)]/, '')))) {
        if (section !== 'notes') lost(at, uncrossedMarks(as), CROSSED)
        continue
      }
      raw = left
    }
    // "+ -> uno VIN" starts with a pin, not a bullet.
    const line = tidy(raw.replace(BULLET, ''))
    if (!line || /^([-=*_]\s*){3,}$/.test(line) || /^<!--.*-->$/.test(line)) continue
    const heading = /^\s*(#+)\s*(.*?)\s*#*\s*$/.exec(raw)
    if (section === 'wire' && !heading && amongWires(tidy(line).replace(/[:.]$/, ''), lines.slice(i + 1).find((l) => l.trim()), known, forms) && (lines[i - 1]?.trim() || !/^notes?\b/i.test(tidy(line)))) {
      lost(at, as)
      continue
    }
    const loud = !heading && line === raw.trim() && !lines[i - 1]?.trim() && lines[i + 1]?.trim() ? LOUD.exec(line) : null
    if (loud && (sectionOf(loud[1]!) || section)) {
      const next = sectionOf(loud[1]!) ?? (LOUD_WIRES.test(line) ? 'wire' : null)
      if (next) [section, level] = [next, 2]
      if (!next || (changesIt(loud[2] ?? '') && kept(section))) titled(line.replace(/:$/, ''), at, as, true)
      under = section === 'wire' ? `${loud[1]} ${loud[2] ?? ''}` : next ? null : under
      continue
    }
    const bold = !heading && section && /^\s*\*\*[^*]+\*\*:?\s*$/.test(raw)
    if (bold && !sectionOf(line)) {
      titled(line.replace(/:$/, ''), at, as, true)
      continue
    }
    const title = tidy(heading?.[2] ?? '') || (!pair(line) && /:$/.test(line) ? line.slice(0, -1) : line)
    if (heading || (sectionOf(title) && (title !== line || /^(={3,}|-{3,})\s*$/.test(lines[i + 1] ?? '') || title.split(/\s+/).length === 1))) {
      const next = sectionOf(title)
      const size = heading?.[1]!.length ?? 2
      if (!next && size === 1 && name === null) name = title.replace(/^(build\s+)?spec\s*[:–-]\s*/i, '')
      else if (!next && section && size > level) titled(title, at, as, !!heading)
      else {
        section = next ?? kindOf(lines, i + 1) ?? 'other'
        level = size
        under = null
        if (kept(section) && changesIt(title)) lost(at, as)
      }
      continue
    }
    // "Power:" is the title of the lines after it.
    if (kept(section) && /[^:\s]:$/.test(line) && (lines[i + 1]?.trim() || /^\s*[^\s#]/.test(lines[i + 2] ?? ''))) {
      titled(line.slice(0, -1), at, as)
      continue
    }
    if (section === 'part') {
      const [ref, says] = pair(line) ?? ['', line]
      for (const w of single(tokens(ref || says))) called.add(w)
      for (const w of single(tokens(`${ref} ${says}`))) if (/^[a-z]/.test(w)) known.add(w)
      rows.push({ kind: 'part', at, text: as, ref, says, count: null, piece: null, doubt: null })
    } else if (section === 'place') {
      const said = /^(?:the\s+)?(.+?)\s+((?:on|under|underneath|at|in|to|behind|below|above)\s.+)$/i.exec(line)
      // Under "At the front", a part's name is all there is to say.
      const alone = under && saysWhere(under, called) && single(tokens(line)).every((w) => called.has(w))
      const [ref, says] = pair(line) ?? (said ? [said[1]!.replace(GOES, ''), said[2]!] : alone ? [line, ''] : ['', line])
      if (ref) rows.push({ kind: 'place', at, text: as, ref, says: underTitle(under, says, called), exact: null })
      else lost(at, as)
    } else if (section === 'wire') {
      const [aside] = /(?<=\S)\s+\([^()]*\)$/.exec(line) ?? []
      const remark = aside && !colorOf(aside.trim().slice(1, -1)) ? aside.trim().slice(1, -1).trim() : null
      const drawn = (remark ? line.slice(0, -aside!.length) : line).replace(DRAWN, ' → ').trim()
      if (drawn === '→') continue
      forms.add(formOf(raw))
      for (const w of wiresIn(drawn)) {
        if (/^\s*[\u2500-\u257F]/.test(line)) w.from ||= from
        rows.push({ kind: 'wire', at, text: as, from: w.from, to: w.to, color: w.color, under: w.under ?? under, aside: remark })
        from = w.from
      }
    }
    else if (section === 'test') rows.push({ kind: 'test', at, text: as, says: line })
    else if (section === 'sketch' && !likeWire(raw, known, forms)) (sketch ??= []).push(written[i]!)
    else if (section === 'notes' || section === 'sketch') {
      // Only a title in the wrong place would hide a wire under it.
      if (likeWire(raw, known, forms)) lost(at, as)
    } else {
      const named = /^(?:name|robot)\s*:\s*(.+)$/i.exec(line)
      const test = /^(?:goal|test|task|goal\s*\/\s*test)\s*:\s*(.+)$/i.exec(line)
      if (test) {
        rows.push({ kind: 'test', at, text: as, says: test[1]! })
        continue
      }
      const isName = name === null && !section && !rows.length && line.length <= 60 && !pair(line) && !lines[i + 1]?.trim()
      if (named || isName) name = named?.[1] ?? line
      else lost(at, as)
    }
  }
  endTable()
  return draftOf(name, rows, sketch?.join('\n').trim() ? `${sketch.join('\n').trim()}\n` : null)
}
