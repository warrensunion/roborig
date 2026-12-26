// Turns what a spec says into a robot. Every line ends up as something on the robot or as something a person is told about:
// used as written, used with a guess worth checking, or waiting for an answer. Nothing is guessed without saying so.
import { MATERIALS } from '../cad/looks.ts'
import { nameOf, posesOf } from '../cad/import/mount.ts'
import { goesThrough } from '../cad/import/clash.ts'
import { emptyRobot, instanceOf, portOf, type Spot } from '../app/build/robot.ts'
import { bestSpot, placeOf, seatsFor, type Seat } from '../app/build/seats.ts'
import { assemble, type PartLibrary } from '../core/assembly.ts'
import type { PartFile, RobotFile, TaskFile } from '../core/format.ts'
import { mountPose, rotate } from '../core/math.ts'
import type { Draft, Row } from './draft.ts'
import { isNameOf, matchPart, matchPin } from './match.ts'
import { isBase, JOINING, offsetOn, readWhere, saysHowFar, wordsFor, type Where } from './where.ts'
import { capital, find, listOf, single, spell, the, tokens, without } from './words.ts'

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

export function settle(draft: Draft, library: PartLibrary, tasks: readonly TaskFile[], answers: Answers = {}): Plan {
  const findings = draft.rows.map((r): Finding => ({ row: r.id, kind: r.kind, at: r.at, text: r.text, state: 'ok', note: null, question: null, instances: [], wire: null, task: null }))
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

  const things = partsOf(draft, library, answers, foundFor, say)
  const byWords = finder(things)
  let robot: RobotFile = { ...emptyRobot(draft.name ?? 'My robot') }
  robot = placeAll(robot, things, byWords, draft, library, answers, foundFor, say)
  for (const t of things) if (t.part && !Object.hasOwn(robot.parts, t.instance) && (t.found.state === 'ok' || t.found.state === 'check')) say(t.found, 'waits', `This is the ${t.part.name}. It goes on once there’s a place for it.`)
  const { wires, gaps } = wireUp(robot, tagsFor(robot, library), things, byWords, bySide(robot, things, library), draft, answers, foundFor, say)
  robot = { ...robot, wires }
  for (const r of draft.rows) {
    if (r.kind === 'lost') say(foundFor(r), r.why ? 'out' : 'check', r.why ?? 'Couldn’t tell what this line is for, so it wasn’t used.')
    if (r.kind === 'stand') say(foundFor(r), r.doubt && !Object.hasOwn(answers, r.key) ? 'check' : 'ok', Object.hasOwn(answers, r.key) ? null : r.doubt, { key: r.key, ask: r.ask, choices: r.choices })
  }
  return { robot, task: taskFor(draft, tasks, foundFor, say), sketch: draft.sketch, findings, gaps }
}

/** What a draft lists, for a CAD file that comes with it. */
export function listedIn(draft: Draft, library: PartLibrary, answers: Answers): { ref: string; part: PartFile | null; placed: boolean }[] {
  const scrap: Finding = { row: '', kind: 'part', at: '', text: '', state: 'ok', note: null, question: null, instances: [], wire: null, task: null }
  const things = partsOf(draft, library, answers, () => ({ ...scrap, instances: [] }), () => undefined)
  const byWords = finder(things)
  const placed = new Set(draft.rows.flatMap((r) => (r.kind === 'place' ? [byWords(tokens(r.ref))?.thing] : [])))
  return things.map((t) => ({ ref: t.ref, part: t.part, placed: placed.has(t) }))
}

type FoundFor = (row: Row) => Finding
type Say = (f: Finding, state: Finding['state'], note: string | null, question?: Question | null) => void

function partsOf(draft: Draft, library: PartLibrary, answers: Answers, foundFor: FoundFor, say: Say): Thing[] {
  const things: Thing[] = []
  const used = new Set<string>()
  let board: string | null = null
  for (const row of draft.rows) {
    if (row.kind !== 'part') continue
    const found = foundFor(row)
    const match = matchPart(row.says, library)
    const count = row.count ?? match.count
    const name = row.ref || match.part?.name.split(',')[0] || row.says.slice(0, 40)
    const key = `part ${row.ref || row.id}`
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
      say(found, 'ok', chosen === match.part ? null : row.piece !== null && chosen.category === 'custom' ? 'Uses its own shape from the CAD file.' : `You chose the ${chosen.name} for this.`, question)
    } else {
      say(found, match.state, match.note, match.state === 'ok' ? null : question)
      if (row.doubt && match.part) say(found, 'check', row.doubt, question)
    }
    if (part?.category === 'board') {
      if (board) {
        say(found, 'ask', `A robot can only have one board so far, and the ${board} is on it.`, { key, ask: `What should “${name}” be?`, choices: [...rest, ...others].filter((p) => p.category !== 'board').map((p) => ({ value: p.id, label: p.name })).concat(LEAVE) })
        part = null
      } else board = part.name
    }
    for (let n = 1; n <= Math.min(count, 20); n++) {
      const plain = count > 1 ? `${name.replace(/(?<=[a-z]{2})s$/i, '')} ${n}` : name
      const same = things.filter((t) => t.ref.toLowerCase() === plain.toLowerCase() || t.ref.toLowerCase().startsWith(`${plain.toLowerCase()} `)).length
      const ref = same && things.some((t) => t.ref.toLowerCase() === plain.toLowerCase()) ? `${plain} ${same + 1}` : plain
      const instance = idFor(ref, used)
      used.add(instance)
      things.push({ ref, says: tokens(ref), instance, part, row, left, found })
      if (part) found.instances.push(instance)
    }
  }
  return things
}

type Finder = (words: readonly string[], not?: Thing) => { thing: Thing; rest: string[] } | null
/** Finds which thing some words name: by what the spec calls it, in either order, or by the part if there's only one. */
function finder(things: readonly Thing[]): Finder {
  return (words, not) => {
    const others = things.filter((t) => t !== not)
    const named = others.flatMap((thing) => {
      const at = find(words, thing.says)
      if (at) return [{ thing, rest: without(words, at), size: thing.says.join('').length }]
      const all = thing.says.length > 1 && thing.says.every((w) => words.includes(w))
      return all ? [{ thing, rest: words.filter((w) => !thing.says.includes(w)), size: thing.says.join('').length - 0.5 }] : []
    }).sort((a, b) => b.size - a.size)
    if (named[0]) return named[0]
    const byPart = others.flatMap((thing) => {
      // Said about one motor, "motor bracket" doesn't mean the other one.
      if (!thing.part || things.some((o) => o !== thing && o.part === thing.part)) return []
      for (let to = words.length; to > 0; to--) for (let from = 0; from < to; from++) {
        if (isNameOf(words.slice(from, to), thing.part)) return [{ thing, rest: without(words, [from, to]), size: to - from }]
      }
      return []
    }).sort((a, b) => b.size - a.size)
    return byPart[0] && byPart[0].size !== byPart[1]?.size ? byPart[0] : null
  }
}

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

function placeAll(start: RobotFile, things: Thing[], byWords: Finder, draft: Draft, library: PartLibrary, answers: Answers, foundFor: FoundFor, say: Say): RobotFile {
  let robot = start
  const rowsFor = new Map<Thing, Extract<Row, { kind: 'place' }>>()
  for (const row of draft.rows) {
    if (row.kind !== 'place') continue
    const words = tokens(row.ref)
    // "motors" is every motor the parts list made from one line.
    const group = things.filter((t) => t.row.kind === 'part' && t.row.ref.toLowerCase() === row.ref.toLowerCase())
    const one = group.length ? null : byWords(words)?.thing
    const kind = group.length || one ? group : things.filter((t) => t.part && isNameOf(words, t.part))
    const which = one ? [one] : kind
    if (!which.length) say(foundFor(row), 'check', words.length > 4 ? 'Couldn’t tell which part this is about, so it wasn’t used.' : `Nothing in the parts list is called “${row.ref}”, so this wasn’t used.`)
    for (const t of which) {
      if (rowsFor.has(t) && !kind.length) say(foundFor(row), 'check', `The spec already says where ${the(t.ref)} goes, so this wasn’t used.`)
      else rowsFor.set(t, row)
    }
  }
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
        const place = spotFor(t, robot, rowsFor.get(t) ?? null, byWords, things, library, answers, last)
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

interface Placing { state: 'ok' | 'check' | 'ask' | 'waits' | 'out'; exact: boolean; spot: Spot | null; note: string | null; question: Question | null }

function spotFor(t: Thing, robot: RobotFile, row: Extract<Row, { kind: 'place' }> | null, byWords: Finder, things: readonly Thing[], library: PartLibrary, answers: Answers, last: boolean): Placing {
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
  const holder = on ? { thing: on, rest: [] } : where && (byWords(where.words, t) ?? (plain ? { thing: root, rest: where.words } : null))
  if (answer && !chosen && things.some((o) => o.instance === instanceOf(answer) && o.part && !Object.hasOwn(robot.parts, o.instance))) return waits
  if (holder && !chosen) {
    if (holder.thing.left) return { ...waits, state: seats.length ? 'ask' : 'waits', exact: true, note: `${capital(the(holder.thing.ref))} was left out, so this needs another place.`, question }
    if (!Object.hasOwn(robot.parts, holder.thing.instance)) return waits
  }

  const best = (only: Seat[]): Spot | null => bestSpot(robot, library, part, (s) => only.some((o) => o.to === s.to))
  if (chosen) {
    const open = !!(chosen.room[0] || chosen.room[1])
    const far = where && saysHowFar(where) && holder && instanceOf(chosen.to) === holder.thing.instance
    const { spot, note } = far ? along(robot, library, part, chosen, where) : { spot: best([chosen]), note: null }
    return { state: note ? 'check' : 'ok', exact: !open || !!far, spot, note: note ?? 'You chose where this goes.', question }
  }
  if (!where || !holder) {
    // Everything else has to be on first, or a place that isn't there yet would never be offered.
    if (!last || !seats.length) return waits
    const [only] = seats
    if (!where && seats.length === 1 && !only!.room[0] && !only!.room[1]) return { state: 'check', exact: true, spot: best([only!]), note: `The spec doesn’t say where ${the(t.ref)} goes, and this is the only place it fits.`, question }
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
  const words = single(holder.rest).filter((w) => !JOINING.has(w))
  const fits = (s: Seat, among: readonly string[]) => among.filter((w) => wordsFor(portOf(s.to)).includes(w)).length
  const most = Math.max(...here.map((s) => fits(s, words)))
  let match = here.filter((s) => fits(s, words) === most)
  // "left motor: chassis" says which side as well.
  if (match.length > 1) {
    const side = Math.max(...match.map((s) => fits(s, t.says)))
    if (side) match = match.filter((s) => fits(s, t.says) === side)
  }
  const [seat] = match
  const used = new Set(match.flatMap((s) => wordsFor(portOf(s.to))))
  const outside = words.some((w) => ['outside', 'outer', 'outward'].includes(w))
  const odd = words.filter((w) => !used.has(w) && !(outside && ['outside', 'outer', 'outward'].includes(w)))
  const notes = [...(where.guess ? [where.guess] : []), ...(odd.length ? [`Nothing was done with “${odd.join(' ')}”.`] : [])]
  if (match.length > 1) {
    const spot = best(match)
    if (!spot) return { ...waits, state: 'ask', note: `There’s no room for ${the(t.ref)} on ${the(holder.thing.ref)}.`, question }
    // The outside of a motor is the only place a wheel turns freely.
    if (!outside) notes.unshift(`The spec doesn’t say which side, so it’s on the ${portName(portOf(spot.to))}.`)
    return { state: notes.length ? 'check' : 'ok', exact: false, spot, note: notes.join(' ') || null, question: notes.length ? question : null }
  }
  const open = !!(seat!.room[0] || seat!.room[1])
  if (open && !saysHowFar(where)) {
    const spot = best([seat!])
    if (!spot) return { ...waits, state: 'ask', note: `There’s no room for ${the(t.ref)} there.`, question }
    if (where.turn || where.facing) spot.turn = turnFor(robot, library, part, spot, where)
    return { state: 'check', exact: false, spot, note: ['The spec doesn’t say how far along, so it’s in the nearest clear spot.', ...notes].join(' '), question: null }
  }
  const { spot, note } = along(robot, library, part, seat!, where)
  if (note) notes.unshift(note)
  return { state: notes.length ? 'check' : 'ok', exact: true, spot, note: notes.join(' ') || null, question: null }
}

/** The spot the spec's distances and turn come to. */
function along(robot: RobotFile, library: PartLibrary, part: PartFile, seat: Seat, where: Where): { spot: Spot; note: string | null } {
  const place = placeOn(robot, library, seat.to)
  const want = offsetOn(where, place.quat)
  const offset = want.map((v, i) => Math.max(-seat.room[i]!, Math.min(seat.room[i]!, v))) as [number, number]
  const over = want.some((v, i) => Math.abs(v - offset[i]!) > 1e-6)
  const spot: Spot = { port: seat.port, to: seat.to, offset, turn: 0 }
  spot.turn = turnFor(robot, library, part, spot, where)
  const mm = (v: number) => +(Math.abs(v) * 1000).toFixed(1)
  return { spot, note: over ? seat.room[0] || seat.room[1] ? `That’s past the edge, so it stops ${mm(offset[0]) || mm(offset[1])} mm from the middle.` : 'It only fits in one spot there, so the distance wasn’t used.' : null }
}

const placeOn = (robot: RobotFile, library: PartLibrary, ref: string) => placeOf(posesOf(robot, library), instanceOf(ref), library.get(robot.parts[instanceOf(ref)]!.part)!.ports.find((p) => p.id === portOf(ref))!)

function turnFor(robot: RobotFile, library: PartLibrary, part: PartFile, spot: Spot, { turn, facing }: Where): number {
  const place = placeOn(robot, library, spot.to)
  const round = (degrees: number) => ((degrees % 360) + 360) % 360
  // Seen from above, something underneath turns the other way.
  if (turn) return round(turn.seen && rotate(place.quat, [0, 0, 1])[2] < -0.5 ? -turn.degrees : turn.degrees)
  if (!facing) return spot.turn
  const port = part.ports.find((p) => p.id === spot.port)!
  const ahead = (t: number) => rotate(mountPose(place, port, [0, 0], t).quat, [1, 0, 0]).reduce((s, v, i) => s + v * facing[i]!, 0)
  return [0, 90, 180, 270].reduce((a, b) => (ahead(b) > ahead(a) + 1e-9 ? b : a))
}

function wireUp(robot: RobotFile, tag: (instance: string) => string, things: readonly Thing[], byWords: Finder, onSide: Finder, draft: Draft, answers: Answers, foundFor: FoundFor, say: Say): { wires: RobotFile['wires']; gaps: Gap[] } {
  const wires: RobotFile['wires'] = []
  const on = new Set<string>()
  /** Pins that a line is about, even if the wire isn't there yet. */
  const spoken = new Set<string>()
  type End = { ref: string } | { state: 'ask' | 'waits' | 'out'; note: string; question?: Question }
  const pinLabel = (t: Thing, pin: string) => `${capital(t.ref)}${tag(t.instance)} ${pin}`
  const everyPin = (not: Thing | null) => things.filter((t) => t.part && t !== not).flatMap((t) => t.part!.pins.map((p) => ({ value: `${t.instance}.${p.id}`, label: pinLabel(t, p.id) }))).concat(LEAVE)

  /** Whether this is the left or right one of some parts that aren't on the robot yet, so nobody can say which. */
  const undecided = (about: string) => /\b(left|right)\b/i.test(about) && things.some((t) => t.part && !Object.hasOwn(robot.parts, t.instance) && things.some((o) => o !== t && o.part === t.part) && nameIn(about, finder([t])))
  const endOf = (says: string, key: string, found: Finding, other: Thing | null, under: Thing | null, about: string): { end: End; thing: Thing | null } => {
    const answer = Object.hasOwn(answers, key) ? answers[key]! : null
    if (answer === '') return { end: { state: 'out', note: 'You left this wire out.', question: { key, ask: 'Where does this end go?', choices: everyPin(other) } }, thing: null }
    const whole = answer ? things.find((t) => answer.startsWith(`${t.instance}.`)) : undefined
    if (whole?.part?.pins.some((p) => `${whole.instance}.${p.id}` === answer)) return { end: { ref: answer! }, thing: whole }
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
    return { end: { ref }, thing }
  }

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
    if (Object.hasOwn(answers, `from ${row.id}`) || Object.hasOwn(answers, `to ${row.id}`)) say(found, 'ok', `You chose ${from.end.ref === a && Object.hasOwn(answers, `from ${row.id}`) ? pinLabel(from.thing!, portOf(a)) : pinLabel(to.thing!, portOf(b))}.`)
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
  if (under && (exact(under) || (has(under) && !(board && has(board))))) return { thing: under, pin: says, note: null }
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
