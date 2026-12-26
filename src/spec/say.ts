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

const mm = (v: number) => +(Math.abs(v) * 1000).toFixed(1)

/** "Chassis, deck, 35 mm back". */
export function whereIs(robot: RobotFile, library: PartLibrary, instance: string): string {
  const m = robot.mounts.find((x) => instanceOf(x.port) === instance)
  if (!m) return 'Holds everything else'
  const [holder, id] = [instanceOf(m.to), portOf(m.to)]
  const port = library.get(robot.parts[holder]!.part)!.ports.find((p) => p.id === id)!
  const [x, y, z] = rotate(placeOf(posesOf(robot, library), holder, port).quat, [...m.offset, 0])
  const far = [[x, 'forward', 'back'], [y, 'left', 'right'], [z, 'up', 'down']] as const
  return [
    `${nameOf(robot, library, holder)}, ${id.replace(/([A-Z])/g, ' $1').toLowerCase()}`,
    ...far.filter(([v]) => mm(v)).map(([v, more, less]) => `${mm(v)} mm ${v > 0 ? more : less}`),
    ...(m.turn ? [`turned ${+m.turn.toFixed(1)}°`] : []),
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
