// Turns what a spec says into a robot. Every line ends up as something on the robot or as something a person is told about:
// used as written, used with a guess worth checking, or waiting for an answer. Nothing is guessed without saying so.
import { MATERIALS } from '../cad/looks.ts'
import { nameOf, posesOf } from '../cad/import/mount.ts'
import { goesThrough } from '../cad/import/clash.ts'
import { emptyRobot, instanceOf, portOf, type Spot } from '../app/build/robot.ts'
import { bestSpot, boxRound, placeOf, seatsFor, type Seat } from '../app/build/seats.ts'
import { assemble, type PartLibrary } from '../core/assembly.ts'
import type { PartFile, RobotFile, TaskFile, Vec3 } from '../core/format.ts'
import { compose, mountPose, rotate } from '../core/math.ts'
import type { Draft, Row } from './draft.ts'
import { couldMean, isMany, isNameOf, matchPart, matchPin } from './match.ts'
import { SIDES } from './names.ts'
import { isBase, JOINING, levelOf, offsetOn, onto, placeAlong, readWhere, saysAny, sideOf, wordsFor, type Where } from './where.ts'
import { beyondName, capital, find, listOf, phraseOf, single, spell, the, tokens, UNSURE, without } from './words.ts'

export interface Choice { value: string; label: string; /** What it's listed under, when there are many. */ group?: string }
export interface Question { key: string; ask: string; choices: Choice[] }
/** An answer of '' leaves the thing out. */
export type Answers = Readonly<Record<string, string>>

export interface Finding {
  row: string
  kind: Row['kind']
  at: string
  /** The line, as it was written. */
  text: string
  /** `check` was used with a guess, `ask` needs an answer, `waits` needs another line's answer first, and `out` was left out. */
  state: 'ok' | 'check' | 'ask' | 'waits' | 'out'
  note: string | null
  /** Whether the robot isn't quite what the line says, even once a person has agreed to it. */
  unlike: boolean
  question: Question | null
  /** What it became, to point it out on the robot. */
  instances: string[]
  wire: { from: string; to: string } | null
  /** The test it was read as. */
  task: string | null
}
export interface Plan {
  robot: RobotFile
  task: TaskFile | null
  sketch: string | null
  findings: Finding[]
  /** Pins the spec has no wire for. */
  gaps: Gap[]
  /** What the spec says about each thing it can be asked about, by the answer's key. If that changes, the answer was to something else. */
  said: Readonly<Record<string, string>>
}
/** `name` is what the spec calls the part. */
export interface Gap { instance: string; name: string; pins: string[] }
export const sayGap = ({ name, pins }: Gap): string => `${name}: ${listOf(pins, 20)}`

interface Thing { ref: string; says: string[]; instance: string; part: PartFile | null; row: Row; left: boolean; found: Finding }

/** Starts an answer that asks for a part to be made from the CAD file, out of what comes after it. */
export const MAKE = 'make:'
/** The group of choices most like what the spec says. */
export const NEAR = 'Closest'
const AS_DRAWN: Choice = { value: 'as drawn', label: 'As first shown', group: NEAR }
const ROUND: Choice = { value: 'round', label: 'The other way round', group: NEAR }
const LEAVE: Choice = { value: '', label: 'Leave it out' }
const TAKEN = new Set(Object.getOwnPropertyNames(Object.prototype))
const portName = (port: string) => port.replace(/([A-Z])/g, ' $1').toLowerCase()

/** "left motor" as "leftMotor". */
function idFor(ref: string, used: ReadonlySet<string>): string {
  const [first = 'part', ...more] = ref.normalize('NFKD').replace(/[^a-zA-Z0-9 _-]/g, '').split(/[ _-]+/).filter(Boolean)
  const id = `${first.toLowerCase()}${more.map((w) => capital(w.toLowerCase())).join('')}`.slice(0, 40)
  for (let n = 1; ; n++) {
    const next = n > 1 ? `${id}-${n}` : id
    if (!used.has(next) && !TAKEN.has(next)) return next
  }
}

export function settle(from: Draft, library: PartLibrary, tasks: readonly TaskFile[], answers: Answers = {}): Plan {
  const draft = withoutMentions(from)
  const findings = draft.rows.map((r): Finding => ({ row: r.id, kind: r.kind, at: r.at, text: r.text, state: 'ok', note: null, unlike: false, question: null, instances: [], wire: null, task: null }))
  const foundFor = (row: Row) => findings[draft.rows.indexOf(row)]!
  const say = (f: Finding, state: Finding['state'], note: string | null, question: Question | null = null) => {
    // Several things can be wrong with one line, and the worst is what counts.
    const rank = { ok: 0, out: 1, check: 2, waits: 3, ask: 4 }
    // A line about two motors asks about the second once the first is answered.
    if (question && rank[state] > rank[f.state]) f.question = question
    if (rank[state] >= rank[f.state]) f.state = state
    if (note && !f.note?.includes(note)) f.note = f.note ? `${f.note} ${note}` : note
    f.question ??= question
  }

  const said: Record<string, string> = Object.create(null)
  const things = partsOf(draft, library, answers, foundFor, say, said)
  const byWords = finder(things)
  let robot: RobotFile = { ...emptyRobot(draft.name ?? 'My robot') }
  robot = placeAll(robot, things, byWords, draft, library, answers, foundFor, say, said)
  for (const t of things) if (t.part && !Object.hasOwn(robot.parts, t.instance) && (t.found.state === 'ok' || t.found.state === 'check')) say(t.found, 'waits', `This is the ${t.part.name}. It goes on once there’s a place for it.`)
  const { wires, gaps } = wireUp(robot, tagsFor(robot, library), things, byWords, bySide(robot, things, library), draft, answers, foundFor, say)
  robot = { ...robot, wires }
  const everyName = draft.rows.flatMap((r) => (r.kind === 'part' ? [r.ref, r.says, r.about ?? ''] : [])).join(' ')
  for (const r of draft.rows) {
    if (r.kind === 'wire') for (const [end, words] of [['from', r.from], ['to', r.to]]) said[`${end} ${r.id}`] = `${words} in ${r.under ?? ''}: ${r.from}, ${r.to}`
    if (r.kind === 'lost') say(foundFor(r), r.why ? 'out' : 'check', r.why ?? 'Couldn’t tell what this line is for, so it wasn’t used.')
    const shared = r.kind === 'place' && draft.rows.some((o) => o.kind === 'part' && o.at === r.at)
    const beyond = r.kind === 'part' ? beyondName(r.ref, r.says) : r.kind === 'place' && !shared && !r.exact ? beyondName(r.ref, everyName) : null
    if (beyond) say(foundFor(r), 'check', `Nothing was done with “${beyond}”.`)
    if ((r.kind === 'part' || r.kind === 'wire' || (r.kind === 'place' && !shared)) && UNSURE.test(r.text) && !r.aside?.includes('?')) say(foundFor(r), 'check', 'There’s a question mark on this line.')
    if ('aside' in r && r.aside) say(foundFor(r), 'check', `Nothing was done with “${r.aside}”.`)
    if (r.kind === 'stand') say(foundFor(r), r.doubt && !Object.hasOwn(answers, r.key) ? 'check' : 'ok', Object.hasOwn(answers, r.key) ? null : r.doubt, { key: r.key, ask: r.ask, choices: r.choices })
  }
  // With nothing left to answer, what's still waiting never will be answered.
  if (!findings.some((f) => f.state === 'ask')) for (const f of findings) if (f.state === 'waits') {
    f.state = 'out'
    f.note = things.length ? 'Left out, because something it needs was.' : 'There’s no parts list, so there’s nothing for this to be about.'
  }
  return { robot, task: taskFor(draft, tasks, foundFor, say), sketch: draft.sketch, findings, gaps, said }
}

/** A table called "Part" and "Where" says where things are. Its parts are ones another list has already named. */
function withoutMentions(draft: Draft): Draft {
  const named = new Set(draft.rows.flatMap((r) => (r.kind === 'part' && r.ref ? [r.ref.toLowerCase()] : [])))
  const placed = new Set(draft.rows.flatMap((r) => (r.kind === 'place' ? [`${r.at} ${r.ref}`] : [])))
  return { ...draft, rows: draft.rows.filter((r) => !(r.kind === 'part' && !r.ref && named.has(r.says.toLowerCase()) && placed.has(`${r.at} ${r.says}`))) }
}

/** What a draft lists, for a CAD file that comes with it. */
export function listedIn(draft: Draft, library: PartLibrary, answers: Answers): { ref: string; part: PartFile | null; placed: boolean }[] {
  const scrap: Finding = { row: '', kind: 'part', at: '', text: '', state: 'ok', note: null, unlike: false, question: null, instances: [], wire: null, task: null }
  const things = partsOf(draft, library, answers, () => ({ ...scrap, instances: [] }), () => undefined, {})
  const byWords = finder(things)
  const placed = new Set(draft.rows.flatMap((r) => (r.kind === 'place' ? [byWords(tokens(r.ref))?.thing] : [])))
  return things.map((t) => ({ ref: t.ref, part: t.part, placed: placed.has(t) }))
}

type FoundFor = (row: Row) => Finding
type Say = (f: Finding, state: Finding['state'], note: string | null, question?: Question | null) => void

function partsOf(draft: Draft, library: PartLibrary, answers: Answers, foundFor: FoundFor, say: Say, said: Record<string, string>): Thing[] {
  const things: Thing[] = []
  const used = new Set<string>()
  let board: string | null = null
  for (const row of draft.rows) {
    if (row.kind !== 'part') continue
    const found = foundFor(row)
    const alone = matchPart(row.says, library)
    // A description can say it's another one: "Arduino Uno", and beside it "R4 Minima".
    const wider = row.about && alone.state !== 'ask' ? matchPart(`${row.says}, ${row.about}`, library) : null
    const match: typeof alone = !wider ? alone : wider.state === 'ask' ? { ...alone, state: 'check', note: wider.note, others: wider.others } : { ...wider, count: alone.count }
    const count = Math.min(row.count ?? match.count, MOST_ALIKE)
    const name = row.ref || match.part?.name.split(',')[0] || row.says.slice(0, 40)
    const key = `part ${row.ref || row.id}`
    // One made from its own shape is only right while that's the size it was.
    said[key] = row.piece === null ? `${row.says}, ${row.about ?? ''}` : row.text
    let { part } = match
    const answer = Object.hasOwn(answers, key) ? answers[key]! : null
    const chosen = answer ? library.get(answer) ?? null : null
    const others = [...new Set([...match.others, ...(match.part ? [match.part] : [])])]
    const rest = [...library.values()].filter((p) => !others.includes(p))
    const shapes = row.piece === null ? [] : Object.entries(MATERIALS).map(([m, { label }]) => ({ value: `${MAKE}${m}`, label: `Use its own shape, in ${label.replace(/^(?!PLA)./, (c) => c.toLowerCase())}`, group: 'From the CAD file' }))
    const question: Question = { key, ask: `Which part is “${name}”?`, choices: [...others.map((p) => ({ value: p.id, label: p.name, group: NEAR })), ...shapes, ...rest.map((p) => ({ value: p.id, label: p.name, group: 'Other parts' })), LEAVE] }
    const left = answer === ''
    if (left) {
      part = null
      say(found, 'out', 'You left this out.', question)
    } else if (chosen) {
      part = chosen
      const own = row.piece !== null && chosen.category === 'custom'
      // Picking one of several it could be is only filling in what the spec left out.
      const fits = chosen === match.part || own || (match.any && match.others.includes(chosen)) || !row.says.trim()
      say(found, 'ok', chosen === match.part ? null : own ? 'Uses its own shape from the CAD file.' : fits ? `You chose the ${chosen.name} for this.` : `You chose the ${chosen.name} instead of what the spec says.`, question)
      found.unlike = !fits
    } else {
      say(found, match.state, match.note, match.state === 'ok' ? null : question)
      if (row.doubt && match.part) say(found, 'check', row.doubt, question)
    }
    if (part) {
      const together = draft.rows.filter((r) => r.kind === 'part' && r.at === row.at).length
      if (row.count !== null && match.count > 1 && match.count !== row.count && match.count !== together) say(found, 'check', `It says ${match.count} in one place and ${row.count} in another, so there are ${row.count}.`)
      if ((row.count ?? 0) > MOST_ALIKE) say(found, 'check', `It says ${row.count}, and there’s only room for ${MOST_ALIKE}.`)
      if (row.count === null && match.count === 1 && (match.many || isMany(row.ref, part))) say(found, 'check', 'The spec doesn’t say how many, so there’s one.')
    }
    if (part?.category === 'board') {
      if (board) {
        say(found, 'ask', `A robot can only have one board so far, and the ${board} is on it.`, { key, ask: `What should “${name}” be?`, choices: [...rest, ...others].filter((p) => p.category !== 'board').map((p) => ({ value: p.id, label: p.name })).concat(LEAVE) })
        part = null
      } else board = part.name
    }
    for (let n = 1; n <= count; n++) {
      const plain = count > 1 ? `${name.replace(/(?<=[a-z]{2})s$/i, '')} ${n}` : name
      const same = things.filter((t) => t.ref.toLowerCase() === plain.toLowerCase() || t.ref.toLowerCase().startsWith(`${plain.toLowerCase()} `)).length
      const ref = same && things.some((t) => t.ref.toLowerCase() === plain.toLowerCase()) ? `${plain} ${same + 1}` : plain
      const instance = idFor(ref, used)
      used.add(instance)
      things.push({ ref, says: tokens(ref), instance, part, row, left, found })
      if (part) found.instances.push(instance)
    }
  }
  const has = (category: string) => things.some((t) => t.part?.category === category)
  for (const { part, row, found } of things) if (part?.category === 'structure' && row.kind === 'part' && /\bkits?$/i.test(row.says.trim()) && !has('motor') && !has('wheel')) say(found, 'check', 'A kit has more in it than the plate. The spec doesn’t list its motors and wheels, so they aren’t on the robot.')
  return things
}
const MOST_ALIKE = 20

type Finder = (words: readonly string[], not?: Thing) => { thing: Thing; rest: string[] } | null
/** Finds which thing some words name: by what the spec calls it, in either order, or by the part if there's only one. */
function finder(things: readonly Thing[]): Finder {
  // Said about one motor, "motor bracket" doesn't mean the other one.
  const only = things.filter((t) => t.part && !things.some((o) => o !== t && o.part === t.part))
  return (words, not) => {
    if (words.length > MOST_WORDS) return null
    const others = things.filter((t) => t !== not)
    const length = (t: Thing) => t.says.join('').length
    const inOrder = others.flatMap((thing) => {
      const at = find(words, thing.says)
      return at ? [{ thing, rest: without(words, at) }] : []
    })
    // "The left motor's right shaft" has the right motor in it as well, but not in order.
    const named = inOrder.length ? inOrder : others.filter((t) => t.says.length > 1 && t.says.every((w) => words.includes(w))).map((thing) => ({ thing, rest: words.filter((w) => !thing.says.includes(w)) }))
    if (named.length) return named.reduce((a, b) => (length(b.thing) > length(a.thing) ? b : a))
    // The longest name that's one part's and no other's.
    const parts = only.filter((t) => t !== not)
    for (let size = Math.min(words.length, LONGEST_NAME); size > 0; size--) {
      const hits = new Map<Thing, number>()
      for (let from = 0; from + size <= words.length; from++) for (const t of partsCalled(words.slice(from, from + size), parts)) if (!hits.has(t)) hits.set(t, from)
      if (hits.size > 1) return null
      for (const [thing, from] of hits) return { thing, rest: without(words, [from, from + size]) }
    }
    return null
  }
}
/** More than this isn't a name, and looking through it all would take seconds. */
const MOST_WORDS = 60
const LONGEST_NAME = 8
const partsCalled = (words: readonly string[], things: readonly Thing[]): Thing[] => things.filter((t) => isNameOf(words, t.part!))

/** Which side of the robot each part is on, or nothing for one in the middle. */
function sidesOf(robot: RobotFile, library: PartLibrary): (instance: string) => 'left' | 'right' | null {
  const poses = posesOf(robot, library)
  return (i) => {
    const y = poses.get(`${i}.${library.get(robot.parts[i]?.part ?? '')?.bodies[0]?.id}`)?.pos[1] ?? 0
    return Math.abs(y) > 0.005 ? y > 0 ? 'left' : 'right' : null
  }
}
/** Tells motor 1 and motor 2 apart in a list of choices: " (left)". */
function tagsFor(robot: RobotFile, library: PartLibrary): (instance: string) => string {
  const side = sidesOf(robot, library)
  return (i) => {
    const alike = Object.values(robot.parts).filter((p) => p.part === robot.parts[i]?.part).length > 1
    return alike && side(i) && !/left|right/i.test(nameOf(robot, library, i)) ? ` (${side(i)})` : ''
  }
}

/** Finds "left motor" when the parts are only called motor 1 and motor 2, by where they ended up. */
function bySide(robot: RobotFile, things: readonly Thing[], library: PartLibrary): Finder {
  const sideOf = sidesOf(robot, library)
  const pairs = things.filter((t) => t.part && sideOf(t.instance))
  return (words) => {
    const side = words.includes('left') ? 'left' : words.includes('right') ? 'right' : null
    if (!side) return null
    const rest = words.filter((w) => w !== 'left' && w !== 'right')
    const there = pairs.filter((t) => sideOf(t.instance) === side)
    for (let to = rest.length; to > 0; to--) for (let from = 0; from < to; from++) {
      const some = there.filter((t) => isNameOf(rest.slice(from, to), t.part!))
      if (some.length === 1) return { thing: some[0]!, rest: without(rest, [from, to]) }
    }
    return null
  }
}

function placeAll(start: RobotFile, things: Thing[], byWords: Finder, draft: Draft, library: PartLibrary, answers: Answers, foundFor: FoundFor, say: Say, said: Record<string, string>): RobotFile {
  let robot = start
  const rowsFor = new Map<Thing, Extract<Row, { kind: 'place' }>>()
  const lines = draft.rows.flatMap((row) => (row.kind === 'place' ? [row] : []))
  const about = lines.map((row) => {
    const words = tokens(row.ref)
    const called = (ref: string) => ref.toLowerCase() === row.ref.toLowerCase()
    // "motors" is every motor the parts list made from one line. With a line for each, they're shared out in turn.
    const group = things.filter((t) => t.row.kind === 'part' && called(t.row.ref))
    const alike = lines.filter((l) => called(l.ref))
    if (group.length > 1 && alike.length === group.length) return { row, which: [group[alike.indexOf(row)]!] }
    const one = group.length ? null : byWords(words)?.thing
    return { row, which: one ? [one] : group.length ? group : things.filter((t) => t.part && isNameOf(words, t.part)) }
  })
  // What's said about one part counts for more than what's said about them all.
  for (const { row, which } of about.sort((a, b) => Number(a.which.length > 1) - Number(b.which.length > 1))) {
    const words = tokens(row.ref)
    if (!which.length) say(foundFor(row), 'check', words.length > 4 ? 'Couldn’t tell which part this is about, so it wasn’t used.' : `Nothing in the parts list is called “${row.ref}”, so this wasn’t used.`)
    const free = which.filter((t) => !rowsFor.has(t))
    if (which.length && !free.length) say(foundFor(row), 'check', `The spec already says where ${which.length > 1 ? 'they go' : `${the(which[0]!.ref)} goes`}, so this wasn’t used.`)
    for (const t of free) rowsFor.set(t, row)
  }
  for (const t of things) said[`place ${t.ref}`] = rowsFor.get(t)?.says ?? ''
  const shared = (t: Thing) => [...rowsFor.values()].filter((r) => r === rowsFor.get(t)).length > 1
  const lineOf = (t: Thing) => (rowsFor.has(t) ? foundFor(rowsFor.get(t)!) : t.found)
  const put = (t: Thing, spot: Spot | null) => {
    const label = capital(t.ref)
    const plain = [t.part!.name, t.part!.name.split(',')[0]!].some((n) => tokens(n).join('') === t.says.join(''))
    robot = {
      ...robot,
      parts: { ...robot.parts, [t.instance]: { part: t.part!.id, ...(plain ? {} : { label }) } },
      root: spot ? robot.root : t.instance,
      mounts: spot ? [...robot.mounts, { port: `${t.instance}.${spot.port}`, to: spot.to, offset: spot.offset, turn: spot.turn }] : robot.mounts,
      firmware: t.part!.category === 'board' ? { ...robot.firmware, [t.instance]: 'sketch.ino' } : robot.firmware,
    }
    if (rowsFor.has(t)) lineOf(t).instances.push(t.instance)
  }

  const waiting = things.filter((t) => t.part)
  for (const t of things) if (!t.part && rowsFor.has(t)) say(lineOf(t), t.left ? 'out' : 'waits', t.left ? `${capital(the(t.ref))} was left out.` : `Waits until you say what ${the(t.ref)} is.`)
  // If what holds everything isn't known yet, nothing can go anywhere.
  const unknown = things.some((t) => !t.part && !t.left && isBase(rowsFor.get(t)?.says ?? 'x'))
  const base = unknown ? null : baseOf(waiting, rowsFor, byWords, things.some((t) => !t.part && !t.left))
  if (base) {
    waiting.splice(waiting.indexOf(base.thing), 1)
    put(base.thing, null)
    if (base.note) say(lineOf(base.thing), 'check', base.note)
  }
  // Exact places first, so anything the spec leaves open goes round them.
  let last = false
  for (let more = !!base; more;) {
    more = false
    for (const exact of [true, false]) {
      for (const t of [...waiting]) {
        const place = spotFor(t, robot, rowsFor.get(t) ?? null, shared(t), byWords, things, library, answers, last, exact)
        if (place.state === 'waits' || (exact && !place.exact)) continue
        waiting.splice(waiting.indexOf(t), 1)
        if (place.spot) {
          const before = robot
          put(t, place.spot)
          try {
            assemble(robot, library)
          } catch {
            robot = before
            say(lineOf(t), 'ask', `${capital(the(t.ref))} doesn’t go there.`, place.question)
            continue
          }
          const through = goesThrough(robot, library, t.instance)
          if (through.length) say(lineOf(t), 'check', `It goes through ${listOf(through.map((i) => the(things.find((x) => x.instance === i)?.ref ?? i)))}.`, place.question)
        }
        say(lineOf(t), place.state, place.note, place.question)
        if (place.unlike) lineOf(t).unlike = true
        more = true
        // An open one might be in the way of an exact one that can go on now.
        if (!exact) break
      }
      if (more) break
    }
    // Nothing else can go on by itself, so ask about the rest.
    if (!more && !last) more = last = true
  }
  for (const t of waiting) say(lineOf(t), 'waits', base ? `Waits until there’s something for ${the(t.ref)} to go on.` : 'Waits for a part that everything else can sit on.')
  return robot
}

/** What everything else hangs from: whatever the spec says is the base, or else the part that others go on and that goes on nothing. */
function baseOf(things: readonly Thing[], rowsFor: ReadonlyMap<Thing, Extract<Row, { kind: 'place' }>>, byWords: Finder, more: boolean): { thing: Thing; note: string | null } | null {
  const said = things.find((t) => isBase(rowsFor.get(t)?.says ?? 'x'))
  if (said) return { thing: said, note: null }
  const free = things.filter((t) => !rowsFor.has(t))
  const holds = (t: Thing) => [...rowsFor.values()].filter((r) => byWords(readWhere(r.says).words)?.thing === t).length
  const [most] = [...free].sort((a, b) => holds(b) - holds(a) || Number(b.part!.category === 'structure') - Number(a.part!.category === 'structure') || Number(!!b.part!.ports[0]?.area) - Number(!!a.part!.ports[0]?.area))
  if (most && (holds(most) || most.part!.category === 'structure')) return { thing: most, note: holds(most) ? null : 'The spec doesn’t say what everything sits on, so it’s this.' }
  // Something the spec puts on a part nobody has named yet can wait for it.
  if (!most && more) return null
  return things[0] ? { thing: most ?? things[0], note: 'The spec doesn’t say what everything sits on, so it’s this.' } : null
}

interface Placing { state: 'ok' | 'check' | 'ask' | 'waits' | 'out'; exact: boolean; spot: Spot | null; note: string | null; unlike?: boolean; question: Question | null }

/** With `onlyExact`, a place the spec leaves open isn't looked for. That's most of the work, and it would change once the next part is on. */
function spotFor(t: Thing, robot: RobotFile, row: Extract<Row, { kind: 'place' }> | null, shared: boolean, byWords: Finder, things: readonly Thing[], library: PartLibrary, answers: Answers, last: boolean, onlyExact: boolean): Placing {
  const part = t.part!
  const waits: Placing = { state: 'waits', exact: false, spot: null, note: null, question: null }
  const seats = seatsFor(robot, library, part, null)
  const tag = tagsFor(robot, library)
  const label = (s: Seat) => `${capital(nameOf(robot, library, instanceOf(s.to)))}${tag(instanceOf(s.to))}, ${portName(portOf(s.to))}`
  const key = `place ${t.ref}`
  const question: Question = { key, ask: `Where does ${the(t.ref)} go?`, choices: seats.map((s) => ({ value: s.to, label: label(s) })).concat(LEAVE) }
  const answer = Object.hasOwn(answers, key) ? answers[key]! : null
  if (answer === '') return { state: 'out', exact: true, spot: null, note: `You left ${the(t.ref)} off.`, question }
  const chosen = answer ? seats.find((s) => s.to === answer) : undefined
  const { exact } = row ?? { exact: null }
  const where = row ? readWhere(row.says) : null
  const on = exact && things.find((o) => o.ref === exact.on)
  const root = things.find((o) => o.instance === robot.root)!
  const sides = seats.filter((s) => instanceOf(s.to) === robot.root).flatMap((s) => wordsFor(portOf(s.to)))
  // "Underneath, 70 mm back" is under the part that holds everything, if it says no more than that.
  const plain = !!where && single(where.words).some((w) => sides.includes(w))
  let holder = on ? { thing: on, rest: [] } : where && (byWords(where.words, t) ?? (plain ? { thing: root, rest: where.words } : null))
  // "Behind the battery" is about something else, unless it's all there is: "in front of the chassis".
  if (where && !holder && where.by.length) {
    holder = byWords([...where.words, ...where.by.flatMap((b) => b.words)], t)
    where.by = []
  }
  if (answer && !chosen && things.some((o) => o.instance === instanceOf(answer) && o.part && !Object.hasOwn(robot.parts, o.instance))) return waits
  if (holder && !chosen) {
    if (holder.thing.left) return { ...waits, state: seats.length ? 'ask' : 'waits', exact: true, note: `${capital(the(holder.thing.ref))} was left out, so this needs another place.`, question }
    if (!Object.hasOwn(robot.parts, holder.thing.instance)) return waits
  }

  const best = (only: Seat[]): Spot | null => onlyExact && (only.length > 1 || only.some((s) => s.room[0] || s.room[1])) ? null : bestSpot(robot, library, part, (s) => only.some((o) => o.to === s.to))
  // "One on each side" says something about two motors, so nobody has to be told which goes where. About one, it says nothing.
  const ways = holder?.rest.map((w) => sideOf(w)?.at) ?? []
  const spread = shared && !!holder && (holder.rest.some((w) => w === 'each' || w === 'both') || (ways.includes('on the left') && ways.includes('on the right')))
  const words = holder ? single(holder.rest).filter((w) => !JOINING.has(w) && !(spread && (w === 'each' || w === 'both' || /left|right/.test(sideOf(w)?.at ?? '')))) : []
  if (chosen) {
    const free: Placing = { state: 'ok', exact: !(chosen.room[0] || chosen.room[1]), spot: best([chosen]), note: 'You chose where this goes.', question }
    if (!where || !saysAny(where)) return free
    if (!holder || instanceOf(chosen.to) !== holder.thing.instance) return { ...free, note: 'You chose this place instead of what the spec says.', unlike: true }
    const known = wordsFor(portOf(chosen.to))
    const { spot, notes, unlike, exact } = settleIn(robot, library, part, chosen, where, words.filter((w) => !known.includes(w) && !OUTSIDE.includes(w)), byWords, onlyExact, true)
    if (!spot) return free
    const more = notes.filter((n) => n !== NEAREST)
    return { state: more.every((n) => n.endsWith(ELSEWHERE)) ? 'ok' : 'check', exact, spot, note: more.join(' ') || free.note, unlike, question }
  }
  if (!where || !holder) {
    // Everything else has to be on first, or a place that isn't there yet would never be offered.
    if (!last || !seats.length) return waits
    const [only] = seats
    if (!where && seats.length === 1 && !only!.room[0] && !only!.room[1]) return { state: 'check', exact: true, spot: best([only!]), note: `The spec doesn’t say where ${the(t.ref)} goes, and this is the only place it fits.`, question }
    // A wheel only turns freely on the outside, and that's all there is to know about it.
    if (!where && part.category === 'wheel' && seats.every((s) => /^shaft/.test(portOf(s.to)))) return { state: 'check', exact: false, spot: best(seats), note: `The spec doesn’t say where ${the(t.ref)} goes, so it’s on the outside of a motor.`, question }
    const note = where ? `Couldn’t tell what “${row!.says}” means.` : `The spec doesn’t say where ${the(t.ref)} goes.`
    return { state: 'ask', exact: false, spot: null, note, question }
  }

  const here = seats.filter((s) => instanceOf(s.to) === holder.thing.instance)
  if (!here.length) return { ...waits, state: 'ask', exact: true, note: `${capital(the(t.ref))} doesn’t fit on ${the(holder.thing.ref)}, or something is there already.`, question: { ...question, choices: seats.length ? question.choices : [LEAVE] } }
  const measured = exact && here.find((s) => portOf(s.to) === exact.port)
  if (measured) {
    const offset = exact.offset.map((v, i) => Math.max(-measured.room[i]!, Math.min(measured.room[i]!, v))) as [number, number]
    const which = [AS_DRAWN, ROUND].find((w) => w.value === answer)
    const ways = exact.either ? which ? `You said which way round ${the(t.ref)} goes.` : 'It fits as well turned round, and the file doesn’t say which.' : null
    return {
      state: exact.doubt || (exact.either && !which) ? 'check' : 'ok', exact: true, note: [exact.doubt, ways].filter(Boolean).join(' ') || null,
      spot: { port: measured.port, to: measured.to, offset, turn: (exact.turn + (which === ROUND ? 180 : 0)) % 360 },
      question: exact.either ? { key, ask: `Which way round does ${the(t.ref)} go?`, choices: [AS_DRAWN, ROUND] } : null,
    }
  }
  const fits = (s: Seat, among: readonly string[]) => among.filter((w) => wordsFor(portOf(s.to)).includes(w)).length
  const most = Math.max(...here.map((s) => fits(s, words)))
  let match = here.filter((s) => fits(s, words) === most)
  // "On top at the back" is on top. The back is only which end of it.
  const level = match.filter((s) => words.some((w) => levelOf(w) && wordsFor(portOf(s.to)).includes(w)))
  if (level.length) match = level
  // "left motor: chassis" says which side as well.
  if (match.length > 1) {
    const side = Math.max(...match.map((s) => fits(s, t.says)))
    if (side) match = match.filter((s) => fits(s, t.says) === side)
  }

  const other = { left: 'right', right: 'left' }[t.says.find((w) => w === 'left' || w === 'right') as 'left' | 'right']
  const [first] = match
  if (match.length === 1 && other && !words.includes(other) && wordsFor(portOf(first!.to)).includes(other)) {
    return { ...waits, state: 'ask', exact: true, note: `The only place left on ${the(holder.thing.ref)} for ${the(t.ref)} is ${portName(portOf(first!.to))}.`, question }
  }
  const outside = words.some((w) => OUTSIDE.includes(w))
  const only = match.length === 1 ? first! : null
  const picked = only ?? match.find((s) => s.to === best(match)?.to)
  if (!picked) return { ...waits, state: 'ask', note: `There’s no room for ${the(t.ref)} on ${the(holder.thing.ref)}.`, question }
  const known = new Set(match.flatMap((s) => wordsFor(portOf(s.to))))
  const { spot, notes, unlike, exact: sure } = settleIn(robot, library, part, picked, where, words.filter((w) => !known.has(w) && !OUTSIDE.includes(w)), byWords, onlyExact)
  if (!spot) return { ...waits, state: 'ask', note: `There’s no room for ${the(t.ref)} there.`, question }
  // The outside of a motor is the only place a wheel turns freely.
  if (!only && !outside && !spread) {
    if (notes[0] === NEAREST) notes.shift()
    notes.unshift(`The spec doesn’t say which side, so it’s at “${portName(portOf(spot.to))}”.`)
  }
  return { state: notes.length ? 'check' : 'ok', exact: sure && !!only, spot, note: notes.join(' ') || null, unlike, question: !only && notes.length ? question : null }
}

const OUTSIDE = ['outside', 'outer', 'outward']
const NEAREST = 'The spec doesn’t say how far along, so it’s in the nearest clear spot.'
const ELSEWHERE = 'and you chose somewhere else.'
const mm = (v: number) => +(Math.abs(v) * 1000).toFixed(1)

/**
 * Where on one place the spec's distances, sides and turns come to, and anything it says that isn't so there. `words` is what's
 * left to say about it. It isn't `exact` if the spec leaves some of it open. A person may have `chosen` the place themselves.
 */
function settleIn(robot: RobotFile, library: PartLibrary, part: PartFile, seat: Seat, where: Where, words: readonly string[], byWords: Finder, onlyExact: boolean, chosen = false): { spot: Spot | null; notes: string[]; unlike: boolean; exact: boolean } {
  const place = placeOn(robot, library, seat.to)
  const open = !!(seat.room[0] || seat.room[1])
  const notes: string[] = where.guess ? [where.guess] : []
  let unlike = false
  const not = (note: string) => {
    notes.push(note)
    unlike = true
  }

  const { offset: want, off } = offsetOn(where, place.quat)
  if (off) not(`Nothing here holds it ${mm(off)} mm off, so it’s right on it.`)
  if (where.posed) not(`Nothing here holds it “${where.posed}”, so it lies flat.`)
  // Words that say which end or side, on a place that has room for one.
  const up = rotate(place.quat, [0, 0, 1])[2]
  const sides = words.flatMap((word) => {
    const side = sideOf(word)
    return side ? [{ word, ...side, on: onto(place.quat, side.way) }] : []
  })
  const loose = open ? sides.filter(({ on }) => [0, 1].some((i) => Math.abs(on[i]!) > 0.7 && !want[i])) : []
  const said = where.middle || where.along !== null || where.across !== null || !!want[0] || !!want[1]
  const exact = !open || (said && !loose.length)

  const { turn, unknown, facing } = turnFor(robot, library, part, seat, where, words)
  let spot: Spot | null
  if (exact) {
    const offset = want.map((v, i) => Math.max(-seat.room[i]!, Math.min(seat.room[i]!, v))) as [number, number]
    if (want.some((v, i) => Math.abs(v - offset[i]!) > 1e-6)) not(open ? `That’s past the edge, so it stops ${mm(offset[0]) || mm(offset[1])} mm from the middle.` : 'It only fits in one spot there, so the distance wasn’t used.')
    spot = { port: seat.port, to: seat.to, offset, turn: turn ?? 0 }
  } else if (onlyExact) {
    return { spot: null, notes, unlike, exact }
  } else {
    // Out near the end for something that holds the robot up, and halfway there for anything else.
    const reach = part.category === 'wheel' ? 0.8 : 0.5
    const at = [0, 1].map((i) => want[i]! + loose.reduce((sum, { on }) => sum + Math.round(on[i]!) * reach * seat.room[i]!, 0)) as [number, number]
    spot = bestSpot(robot, library, part, (s) => s.to === seat.to, () => ({ ...(loose.length || said ? { at } : {}), ...(turn === null ? {} : { turn }) }))
    if (!spot) return { spot, notes, unlike, exact }
    const ways = [...new Set(loose.map(({ way }) => (way[0] ? (way[0] > 0 ? 'forward' : 'back') : way[1] > 0 ? 'to the left' : 'to the right')))]
    notes.unshift(ways.length ? `The spec doesn’t say how far ${listOf(ways)}, so it’s in the nearest clear spot.` : NEAREST)
  }

  // Everything else it says has to be so.
  const holder = instanceOf(seat.to)
  const on = library.get(robot.parts[holder]!.part)!
  const middle = compose(posesOf(robot, library).get(`${holder}.${on.bodies[0]!.id}`)!, { pos: boxRound(on)?.mid ?? [0, 0, 0], quat: [1, 0, 0, 0] }).pos
  const here = compose(place, { pos: [...spot.offset, 0], quat: [1, 0, 0, 0] }).pos
  const says = (word: string, truth: string) => not(chosen ? `The spec says “${word}”, ${ELSEWHERE}` : `The spec says “${word}”, but ${open ? 'there’s only room' : 'the only place it fits there is'} ${truth}.`)
  for (const { word, way } of sides) {
    const far = way.reduce((sum, v, i) => sum + v * (here[i]! - middle[i]!), 0)
    if (far < 0.005) says(word, placeAlong(way, far))
  }
  const left = words.filter((w) => !sideOf(w) && !(facing && where.facing!.of.includes(w)))
  for (const word of left) if (levelOf(word) && Math.abs(up) > 0.5 && Math.sign(up) !== levelOf(word)) says(word, up > 0 ? 'on top' : 'underneath')
  if (unknown.length) not(`Couldn’t tell which side of it is the “${unknown.join(' ')}”, so it isn’t turned.`)
  else if (where.facing && spot) {
    const got = pointing(place, part, spot, facing ?? AHEAD)
    if (got.reduce((sum, v, i) => sum + v * where.facing!.way[i]!, 0) < 0.9) not(`It can’t face ${where.facing.word} there.`)
  }
  // The front edge is neither on top nor underneath, but a sensor standing up on it is over the plate.
  const over = here[2] - middle[2]
  const odd = left.filter((w) => !(levelOf(w) && (Math.abs(up) > 0.5 || over * levelOf(w) > 0.005)) && !unknown.includes(w))
  if (odd.length && want.some(Boolean) && byWords(odd)) not(`Nothing was done with “${phraseOf(where.text, odd)}”, so that distance is from the middle.`)
  // Whether it's so, only a person can see.
  else if (odd.length || where.by.length) notes.push(`Nothing was done with ${listOf([...(odd.length ? [`“${phraseOf(where.text, odd)}”`] : []), ...where.by.map((b) => `“${b.says}”`)])}.`)
  return { spot, notes, unlike, exact }
}

const AHEAD: Vec3 = [1, 0, 0]
const LOCAL: Record<'ahead' | 'back' | 'left' | 'right', Vec3> = { ahead: AHEAD, back: [-1, 0, 0], left: [0, 1, 0], right: [0, -1, 0] }
/** Which way one side of a part points, once it's there. */
const pointing = (place: ReturnType<typeof placeOn>, part: PartFile, spot: Spot, side: Vec3): Vec3 => rotate(mountPose(place, part.ports.find((p) => p.id === spot.port)!, [0, 0], spot.turn).quat, side)

const placeOn = (robot: RobotFile, library: PartLibrary, ref: string) => placeOf(posesOf(robot, library), instanceOf(ref), library.get(robot.parts[instanceOf(ref)]!.part)!.ports.find((p) => p.id === portOf(ref))!)

/** How far to turn it, or null if the spec doesn't say. `facing` is the side it's turned by, and `unknown` is a side nobody here knows. */
function turnFor(robot: RobotFile, library: PartLibrary, part: PartFile, seat: Seat, { turn, facing }: Where, words: readonly string[]): { turn: number | null; facing: Vec3 | null; unknown: string[] } {
  const place = placeOn(robot, library, seat.to)
  // Seen from above, something underneath turns the other way.
  const said = turn === null ? null : (((rotate(place.quat, [0, 0, 1])[2] < -0.5 ? -turn : turn) % 360) + 360) % 360
  if (!facing) return { turn: said, facing: null, unknown: [] }
  const of = single(facing.of).filter((w) => words.includes(w) && !sideOf(w) && !levelOf(w))
  const known = Object.hasOwn(SIDES, part.id) ? SIDES[part.id]! : {}
  const sides = of.map((w) => (Object.hasOwn(known, w) ? known[w]! : null))
  if (sides.includes(null)) return { turn: said, facing: null, unknown: of }
  const side = sides[0] ? LOCAL[sides[0]] : AHEAD
  const how = (t: number) => pointing(place, part, { ...seat, offset: [0, 0], turn: t }, side).reduce((sum, v, i) => sum + v * facing.way[i]!, 0)
  return { turn: said ?? [0, 90, 180, 270].reduce((a, b) => (how(b) > how(a) + 1e-9 ? b : a)), facing: side, unknown: [] }
}

function wireUp(robot: RobotFile, tag: (instance: string) => string, things: readonly Thing[], byWords: Finder, onSide: Finder, draft: Draft, answers: Answers, foundFor: FoundFor, say: Say): { wires: RobotFile['wires']; gaps: Gap[] } {
  const wires: RobotFile['wires'] = []
  const on = new Set<string>()
  /** Pins that a line is about, even if the wire isn't there yet. */
  const spoken = new Set<string>()
  /** `unlike` is there when a person chose a pin that isn't what the line says. */
  type End = { ref: string; unlike: boolean } | { state: 'ask' | 'waits' | 'out'; note: string; question?: Question }
  const pinLabel = (t: Thing, pin: string) => `${capital(t.ref)}${tag(t.instance)} ${pin}`
  const everyPin = (not: Thing | null) => things.filter((t) => t.part && t !== not).flatMap((t) => t.part!.pins.map((p) => ({ value: `${t.instance}.${p.id}`, label: pinLabel(t, p.id) }))).concat(LEAVE)

  /** Whether this is the left or right one of some parts that aren't on the robot yet, so nobody can say which. */
  const undecided = (about: string) => /\b(left|right)\b/i.test(about) && things.some((t) => t.part && !Object.hasOwn(robot.parts, t.instance) && things.some((o) => o !== t && o.part === t.part) && nameIn(about, finder([t])))
  const endOf = (says: string, key: string, found: Finding, other: Thing | null, under: Thing | null, about: string): { end: End; thing: Thing | null } => {
    const answer = Object.hasOwn(answers, key) ? answers[key]! : null
    if (answer === '') return { end: { state: 'out', note: 'You left this wire out.', question: { key, ask: 'Where does this end go?', choices: everyPin(other) } }, thing: null }
    const whole = answer ? things.find((t) => answer.startsWith(`${t.instance}.`)) : undefined
    if (whole?.part?.pins.some((p) => `${whole.instance}.${p.id}` === answer)) {
      const named = nameIn(says, byWords)
      return { end: { ref: answer!, unlike: !!says.trim() && (named ? named.thing !== whole || !fits(named.pin, portOf(answer!), whole) : !couldMean(says, portOf(answer!), whole.part)) }, thing: whole }
    }
    if (!things.length) return { end: { state: 'waits', note: 'Waits for a parts list.' }, thing: null }
    if (!says.trim()) return { end: { state: 'ask', note: 'This wire only has one end.', question: { key, ask: 'Where does the other end go?', choices: everyPin(other) } }, thing: null }
    const sided = nameIn(says, onSide)
    const hit = nameIn(says, byWords) ?? (under && nameIn(says, finder([under]))) ?? (sided && { ...sided, note: `Took this to be ${the(sided.thing.ref)}, which is the one on the ${/left/i.test(says) ? 'left' : 'right'}.` }) ?? bare(says, things, under)
    if (!hit && undecided(`${about} ${says}`)) return { end: { state: 'waits', note: `Waits until it’s clear which one is on the ${/\bleft\b/i.test(`${about} ${says}`) ? 'left' : 'right'}.` }, thing: null }
    if (!hit) return { end: { state: 'ask', note: `Nothing in the parts list is called “${says.trim()}”.`, question: { key, ask: `Which pin is “${says.trim()}”?`, choices: everyPin(other) } }, thing: null }
    const { thing, pin } = hit
    if ('note' in hit && typeof hit.note === 'string' && !answer) say(found, 'check', hit.note, { key, ask: `Which pin is “${says.trim()}”?`, choices: everyPin(other) })
    if (thing.left) return { end: { state: 'out', note: `${capital(the(thing.ref))} was left out.` }, thing }
    if (!thing.part) return { end: { state: 'waits', note: `Waits until you say what ${the(thing.ref)} is.` }, thing }
    const match = matchPin(answer && thing.part.pins.some((p) => p.id === answer) ? answer : pin, thing.part, (p) => !on.has(`${thing.instance}.${p}`))
    if (!match.pin) return { end: { state: 'ask', note: match.note!, question: { key, ask: `Which pin of ${the(thing.ref)}?`, choices: thing.part.pins.map((p) => ({ value: p.id, label: p.id })).concat(LEAVE) } }, thing }
    const ref = `${thing.instance}.${match.pin}`
    spoken.add(ref)
    if (match.state === 'check' && !answer) say(found, 'check', match.note, { key, ask: `Which pin of ${the(thing.ref)}?`, choices: thing.part.pins.map((p) => ({ value: p.id, label: p.id })).concat(LEAVE) })
    if (!Object.hasOwn(robot.parts, thing.instance)) return { end: { state: 'waits', note: `Waits until ${the(thing.ref)} is on the robot.` }, thing }
    return { end: { ref, unlike: match.pin === answer && !fits(pin, answer, thing) }, thing }
  }
  /** Whether a pin someone chose is what these words say, or they leave out which it is. */
  const fits = (says: string, pin: string, t: Thing) => !says.trim() || couldMean(says, pin, t.part!)

  for (const row of draft.rows) {
    if (row.kind !== 'wire') continue
    const found = foundFor(row)
    const under = row.under ? (byWords(tokens(row.under)) ?? onSide(tokens(row.under)))?.thing ?? null : null
    const from = endOf(row.from, `from ${row.id}`, found, null, under, row.under ?? '')
    const to = endOf(row.to, `to ${row.id}`, found, from.thing, from.thing === under ? null : under, row.under ?? '')
    if (!('ref' in from.end) || !('ref' in to.end)) {
      for (const { end } of [from, to]) if (!('ref' in end)) say(found, end.state, end.note, end.question ?? null)
      continue
    }
    const [a, b] = [from.end.ref, to.end.ref]
    if (a === b) {
      say(found, 'check', 'Both ends are the same pin, so there’s no wire.')
      continue
    }
    const picked = [from, to].filter((_, i) => Object.hasOwn(answers, `${i ? 'to' : 'from'} ${row.id}`))
    found.unlike = from.end.unlike || to.end.unlike
    if (picked.length) say(found, 'ok', `You chose ${listOf(picked.map(({ end, thing }) => pinLabel(thing!, portOf((end as { ref: string }).ref))))}${found.unlike ? ' instead of what the spec says' : ''}.`)
    found.wire = { from: a, to: b }
    found.instances = [instanceOf(a), instanceOf(b)]
    if (wires.some((w) => (w.from === a && w.to === b) || (w.from === b && w.to === a))) {
      say(found, 'ok', 'The same wire is in the spec twice.')
      continue
    }
    wires.push({ from: a, to: b, ...(row.color ? { color: row.color } : {}) })
    on.add(a).add(b)
  }

  const gaps: Gap[] = []
  if (wires.length || spoken.size) for (const t of things) {
    // Nobody wires every pin of a board.
    if (!t.part?.model || t.part.category === 'board' || !Object.hasOwn(robot.parts, t.instance)) continue
    const bare = t.part.pins.map((p) => p.id).filter((p) => ![...(t.part!.ties.find((tie) => tie.includes(p)) ?? [p])].some((q) => on.has(`${t.instance}.${q}`) || spoken.has(`${t.instance}.${q}`)))
    if (bare.length) gaps.push({ instance: t.instance, name: capital(t.ref), pins: bare })
  }
  return { wires, gaps }
}

/** Whose pin this is, when the line only says "5V". It could be the part its list is about, or the board, which everything is wired to. */
function bare(says: string, things: readonly Thing[], under: Thing | null): { thing: Thing; pin: string; note: string | null } | null {
  const exact = (t: Thing) => !!t.part?.pins.some((p) => p.id.toLowerCase() === says.trim().toLowerCase())
  const has = (t: Thing) => !!t.part && matchPin(says, t.part).state === 'ok'
  const board = things.find((t) => t.part?.category === 'board')
  const [one, two] = things.filter(exact)
  // Only a motor driver has an AO1. A sign or a supply could be on anything.
  const its = one && !two && !(under && has(under)) && /^[a-z]{2,}\d*$/i.test(says.trim()) && !(board && board !== one && has(board))
  if (its) return { thing: one, pin: says, note: null }
  // Under "Battery", a minus is the battery's. Under a sensor, 5V is still the board's, which is the one with that printed on it.
  if (under && (exact(under) || (has(under) && !(board && exact(board))))) return { thing: under, pin: says, note: null }
  // "Black" is a lead, and leads are the motor's or the battery's.
  if (under?.part && matchPin(says, under.part).pin && !(board && has(board))) return { thing: under, pin: says, note: null }
  if (!board || !has(board)) return null
  const only = !things.some((t) => t !== board && exact(t))
  return { thing: board, pin: says, note: only ? null : `The spec doesn’t say whose “${says.trim()}” this is, so it’s ${the(board.ref)}’s.` }
}

/** Which thing one end of a wire is on, and what's left to say which pin. */
function nameIn(written: string, byWords: Finder): { thing: Thing; pin: string } | null {
  const says = spell(written)
  const words = tokens(says)
  const hit = byWords(words)
  if (!hit) return null
  // Signs aren't words, so take the name out of the text itself to keep them.
  let pin = says
  const gone = [...words]
  for (const w of hit.rest) gone.splice(gone.indexOf(w), 1)
  const plain = (w: string) => w.replace(/[.:]/g, '\\$&')
  // Together, or the dash inside "HC-SR04" would be left over and look like a minus.
  const together = new RegExp(`(?<![a-z0-9])${gone.map(plain).join('[^a-z0-9+]*')}(?![0-9])`, 'i')
  if (together.test(pin)) pin = pin.replace(together, ' ')
  else for (const w of gone) pin = pin.replace(new RegExp(`(?<![a-z0-9])${plain(w)}(?![0-9])`, 'i'), ' ')
  return { thing: hit.thing, pin: pin.trim().replace(/^[.:_/'’]+|[.:_/]+$/g, '').trim() }
}

function taskFor(draft: Draft, tasks: readonly TaskFile[], foundFor: FoundFor, say: Say): TaskFile | null {
  let task: TaskFile | null = null
  for (const row of draft.rows) {
    if (row.kind !== 'test') continue
    const words = tokens(row.says).filter((w) => w.length > 2 && !JOINING.has(w))
    const score = (t: TaskFile) => new Set(tokens(`${t.title} ${t.ask}`).filter((w) => words.includes(w))).size
    const [best, second] = [...tasks].sort((a, b) => score(b) - score(a))
    if (!best || !score(best) || (second && score(second) === score(best))) say(foundFor(row), 'check', `We don’t have a test for that yet. Ours are: ${tasks.map((t) => t.title).join(', ')}.`)
    else if (task && task !== best) say(foundFor(row), 'check', 'A robot has one test at a time, so this one wasn’t used.')
    else {
      task = best
      foundFor(row).task = best.id
      if (tokens(best.title).join() !== tokens(row.says).join()) say(foundFor(row), 'check', `Took this to be “${best.title}”.`)
    }
  }
  return task
}
