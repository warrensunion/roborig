// What's on the robot now, in the words a spec would use.
import { nameOf, posesOf } from '../cad/import/mount.ts'
import { instanceOf, portOf } from '../app/build/robot.ts'
import { placeOf } from '../app/build/seats.ts'
import { pinName } from '../app/build/wires.ts'
import type { PartLibrary } from '../core/assembly.ts'
import type { RobotFile, TaskFile } from '../core/format.ts'
import { rotate } from '../core/math.ts'
import type { Mark } from './compare.ts'
import type { Finding } from './settle.ts'
import { listOf } from './words.ts'

/** How a line is shown. `but` is one a person has accepted, though the robot isn't what it says. */
export type Shown = 'fine' | 'but' | 'check' | 'ask' | 'waits' | 'out' | 'changed'

/** What someone agrees with. If a line comes to say something else, they're asked again. */
export const wording = (f: Finding) => `${f.text} ${f.note}`
/** A line nothing on the robot came from, for now. */
export const unused = (f: Finding) => f.state === 'check' && f.kind !== 'stand' && !f.wire && !f.instances.length && !f.task

export function shownAs(f: Finding, mark: Mark, agreed: ReadonlySet<string>): Shown {
  if (f.state === 'ask' || f.state === 'waits' || f.state === 'out') return f.state
  if (mark !== 'there') return 'changed'
  if (f.state === 'check' && !agreed.has(wording(f))) return 'check'
  return unused(f) ? 'out' : f.unlike ? 'but' : 'fine'
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** How the whole spec stands, in a sentence. It's only a match if every line is on the robot as written. */
export function verdict(lines: readonly { f: Finding; as: Shown }[], { gaps, extras, empty }: { gaps: number; extras: number; empty: boolean }): string {
  const how = (as: Shown) => lines.filter((l) => l.as === as).length
  const [asks, changed, out] = [how('ask'), how('changed'), how('out')]
  const checking = lines.filter((l) => l.as === 'check')
  const idle = checking.filter((l) => unused(l.f)).length
  const unlike = lines.filter((l) => (l.as === 'check' && l.f.unlike) || l.as === 'but').length
  const checks = checking.filter((l) => !l.f.unlike).length
  const bare = count(gaps, 'pin has', 'pins have')
  if (asks) return `${count(asks, 'line needs', 'lines need')} an answer from you${gaps ? `, and ${bare} no wire` : ''}.`
  if (empty) return lines.some((l) => l.f.kind === 'part') ? 'Nothing from your spec is on the robot.' : 'There’s no parts list in it that RoboRig could read, so there’s nothing to build yet.'
  if (changed) return `${count(changed, 'line isn’t', 'lines aren’t')} the way your spec has ${changed === 1 ? 'it' : 'them'}.`
  if (idle) return `${count(idle, 'line of your spec wasn’t', 'lines of your spec weren’t')} used.`
  const apart = [...(out ? [`${count(out, 'line', 'lines')} left out`] : []), ...(unlike ? [`${count(unlike, 'line that isn’t', 'lines that aren’t')} quite as written`] : [])]
  const all = apart.length ? `Your spec is on the robot, apart from ${listOf(apart)}` : 'Every line of your spec is on the robot'
  if (gaps) return `${all}, but ${bare} no wire in it.`
  if (checks) return apart.length ? `${all}. ${count(checks, 'more line is', 'more lines are')} worth checking.` : `${all}, with ${count(checks, 'line', 'lines')} worth checking.`
  return extras ? `${all}. The robot also has ${count(extras, 'thing', 'things')} your spec doesn’t.` : apart.length ? `${all}.` : 'The robot matches every line of your spec.'
}

const mm = (v: number) => +(Math.abs(v) * 1000).toFixed(1)

/** "Chassis, deck, 35 mm back". */
export function whereIs(robot: RobotFile, library: PartLibrary, instance: string): string {
  const m = robot.mounts.find((x) => instanceOf(x.port) === instance)
  if (!m) return 'Holds everything else'
  const [holder, id] = [instanceOf(m.to), portOf(m.to)]
  const port = library.get(robot.parts[holder]!.part)!.ports.find((p) => p.id === id)!
  const { quat } = placeOf(posesOf(robot, library), holder, port)
  const [x, y, z] = rotate(quat, [...m.offset, 0])
  // Seen from above, something underneath turns the other way. On a side, there's no saying which way is which.
  const up = rotate(quat, [0, 0, 1])[2]
  const turn = ((((up < -0.5 ? -m.turn : m.turn) % 360) + 540) % 360) - 180
  const way = Math.abs(up) < 0.5 || Math.abs(turn) === 180 ? '' : turn > 0 ? ' anticlockwise' : ' clockwise'
  const far = [[x, 'forward', 'back'], [y, 'left', 'right'], [z, 'up', 'down']] as const
  const spare = port.area && far.every(([v]) => !mm(v))
  return [
    `${nameOf(robot, library, holder)}, ${id.replace(/([A-Z])/g, ' $1').toLowerCase()}`,
    ...far.filter(([v]) => mm(v)).map(([v, more, less]) => `${mm(v)} mm ${v > 0 ? more : less}`),
    ...(spare ? ['in the middle'] : []),
    ...(turn ? [`turned ${+Math.abs(turn).toFixed(1)}°${way}`] : []),
  ].join(', ')
}

/** What a line of the spec is on the robot as it stands. Null while it's waiting for something. */
export function becomes(f: Finding, mark: Mark, robot: RobotFile, library: PartLibrary, task: TaskFile): string | null {
  if (f.state === 'out') return 'Left out'
  if (f.kind === 'test') return task.title
  if (mark === 'missing') return 'Not on the robot'
  if (f.wire) return `${pinName(robot, library, f.wire.from)} to ${pinName(robot, library, f.wire.to)}`
  // One line can be about two motors, with only one of them on yet.
  const here = f.instances.filter((i) => Object.hasOwn(robot.parts, i))
  if (!here.length) return null
  if (f.kind === 'part') {
    const names = [...new Set(here.map((i) => library.get(robot.parts[i]!.part)!.name))]
    return here.length > 1 ? `${here.length} of ${listOf(names)}` : names[0]!
  }
  return f.kind === 'place' ? listOf(here.map((i) => whereIs(robot, library, i)), 2) : null
}
