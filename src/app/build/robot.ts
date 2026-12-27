// The changes a person can make to a robot by hand. Each gives back a new robot that still goes together, or says why it can't.
import { branch, nameOf } from '../../cad/import/mount.ts'
import { assemble, type PartLibrary } from '../../core/assembly.ts'
import { cos, sin } from '../../core/dmath.ts'
import type { PartFile, RobotFile } from '../../core/format.ts'

type Mount = RobotFile['mounts'][number]
export type Wire = RobotFile['wires'][number]

/** Where a part sits: one of its own ports, on one that's already there. */
export interface Spot {
  /** The part's own port. */
  port: string
  /** "instance.port" on the robot. */
  to: string
  /** Metres along the place it sits on. */
  offset: [number, number]
  /** Degrees about it. */
  turn: number
}

export const instanceOf = (ref: string) => ref.slice(0, ref.indexOf('.'))
export const portOf = (ref: string) => ref.slice(ref.indexOf('.') + 1)

export const emptyRobot = (name: string, notes?: string): RobotFile => ({ format: 'roborig.robot/1', name, ...(notes ? { notes } : {}), parts: {}, root: 'none', mounts: [], wires: [], firmware: {} })
export const isEmpty = (robot: RobotFile): boolean => Object.keys(robot.parts).length === 0

/** The part that runs the sketch. */
export function boardOf(robot: RobotFile, library: PartLibrary): string | null {
  const named = Object.keys(robot.firmware).find((i) => Object.hasOwn(robot.parts, i))
  return named ?? Object.keys(robot.parts).find((i) => library.get(robot.parts[i]!.part)?.category === 'board') ?? null
}

/** Throws if the robot doesn't go together, and gives it back if it does. */
function whole(robot: RobotFile, library: PartLibrary): RobotFile {
  assemble(robot, library)
  return robot
}

/** What's in this place already, if that leaves no space. Only one with room to slide on takes more than one thing. */
export function takenBy(robot: RobotFile, library: PartLibrary, ref: string): string | null {
  if (library.get(robot.parts[instanceOf(ref)]?.part ?? '')?.ports.find((p) => p.id === portOf(ref))?.area) return null
  const mount = robot.mounts.find((m) => m.port === ref || m.to === ref)
  return mount ? instanceOf(mount.port === ref ? mount.to : mount.port) : null
}
/** Throws for what goes together on paper but not in the hand: two parts in one place, or a second board. For files, which can say anything. */
export function mustBuild(robot: RobotFile, library: PartLibrary): void {
  const boards = Object.keys(robot.parts).filter((i) => library.get(robot.parts[i]!.part)?.category === 'board')
  if (boards.length > 1) throw new Error('A robot can only have one board so far')
  const stray = Object.keys(robot.firmware).find((i) => !boards.includes(i))
  if (stray) throw new Error(`There’s a sketch for ${stray}, which isn’t a board on this robot`)
  robot.mounts.forEach((m, i) => {
    const before = { ...robot, mounts: robot.mounts.slice(0, i) }
    for (const ref of [m.port, m.to]) mustBeFree(before, library, ref)
  })
}
export function mustBeFree(robot: RobotFile, library: PartLibrary, ref: string): void {
  const taken = takenBy(robot, library, ref)
  if (taken) throw new Error(`The ${nameOf(robot, library, taken)} is already there`)
}

const mountAt = (instance: string, { port, to, offset, turn }: Spot): Mount => ({ port: `${instance}.${port}`, to, offset, turn })
/** What's left of a name such as "TT gear motor, 1:48" when it needs a number after it. */
const short = (name: string) => name.split(',')[0]!
const sketchName = (robot: RobotFile) => `${robot.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'sketch'}.ino`

/** What a motor or wheel is called on a robot with two sides: by the side its place is on, or that of the motor it's on. */
function sideName(robot: RobotFile, library: PartLibrary, instance: string): string | null {
  const category = library.get(robot.parts[instance]!.part)?.category
  const placeOf = (i: string) => robot.mounts.find((m) => instanceOf(m.port) === i)?.to ?? ''
  if (category !== 'motor' && category !== 'wheel') return null
  const place = placeOf(category === 'motor' ? instance : instanceOf(placeOf(instance)))
  const side = /(Left|Right)$/.exec(place)?.[1]
  return side ? `${side} ${category}` : null
}

/** Puts a new part on. The first one has nothing to sit on, and everything else hangs from it. */
export function addPart(robot: RobotFile, library: PartLibrary, part: PartFile, spot: Spot | null): { robot: RobotFile; instance: string } {
  if (part.category === 'board' && boardOf(robot, library)) throw new Error('A robot can only have one board so far')
  if (spot) mustBeFree(robot, library, spot.to)
  else if (!isEmpty(robot)) throw new Error(`The ${part.name} has to sit on something`)
  let n = 1
  while (robot.parts[n > 1 ? `${part.id}-${n}` : part.id]) n++
  const instance = n > 1 ? `${part.id}-${n}` : part.id
  const next: RobotFile = {
    ...robot,
    parts: { ...robot.parts, [instance]: { part: part.id, ...(n > 1 ? { label: `${short(part.name)} ${n}` } : {}) } },
    root: spot ? robot.root : instance,
    mounts: spot ? [...robot.mounts, mountAt(instance, spot)] : [],
    firmware: part.category === 'board' ? { ...robot.firmware, [instance]: sketchName(robot) } : robot.firmware,
  }
  const side = sideName(next, library, instance)
  if (side && !Object.values(robot.parts).some((p) => p.label === side)) next.parts[instance] = { part: part.id, label: side }
  whole(next, library)
  // Someone who starts with a motor still wants the robot to stand the way its chassis does.
  const structure = (i: string) => library.get(next.parts[i]!.part)?.category === 'structure'
  if (spot && structure(instance) && !structure(robot.root)) {
    try {
      return { robot: baseOn(next, library, instance), instance }
    } catch {
      // It stays hanging from what was there first.
    }
  }
  return { robot: next, instance }
}

/** Moves a part, with everything on it. */
export function movePart(robot: RobotFile, library: PartLibrary, instance: string, spot: Spot): RobotFile {
  const at = robot.mounts.findIndex((m) => instanceOf(m.port) === instance)
  if (at < 0) throw new Error(`Everything else hangs from the ${nameOf(robot, library, instance)}, so it stays where it is`)
  if (branch(robot, instance).has(instanceOf(spot.to))) throw new Error(`The ${nameOf(robot, library, instance)} can’t sit on something that sits on it`)
  const without = { ...robot, mounts: robot.mounts.filter((_, i) => i !== at) }
  if (robot.mounts[at]!.to !== spot.to) mustBeFree(without, library, spot.to)
  if (portOf(robot.mounts[at]!.port) !== spot.port) mustBeFree(without, library, `${instance}.${spot.port}`)
  const next = { ...robot, parts: { ...robot.parts }, mounts: robot.mounts.map((m, i) => (i === at ? mountAt(instance, spot) : m)) }
  for (const i of branch(robot, instance)) {
    const { part, label } = robot.parts[i]!
    if (!label || label !== sideName(robot, library, i)) continue
    const side = sideName(next, library, i)
    next.parts[i] = { part, ...(side ? { label: side } : {}) }
  }
  return whole(next, library)
}

/** Takes off a part, with everything on it and every wire to any of that. */
export function removePart(robot: RobotFile, instance: string): RobotFile {
  if (instance === robot.root) return emptyRobot(robot.name, robot.notes)
  const gone = branch(robot, instance)
  const stays = (ref: string) => !gone.has(instanceOf(ref))
  const keep = <T>(from: Record<string, T>) => Object.fromEntries(Object.entries(from).filter(([i]) => !gone.has(i)))
  return { ...robot, parts: keep(robot.parts), firmware: keep(robot.firmware), mounts: robot.mounts.filter((m) => stays(m.port)), wires: robot.wires.filter((w) => stays(w.from) && stays(w.to)) }
}

/** With no name, it goes by the part's own. */
export function renamePart(robot: RobotFile, instance: string, name: string): RobotFile {
  const { part } = robot.parts[instance]!
  return { ...robot, parts: { ...robot.parts, [instance]: { part, ...(name.trim() ? { label: name.trim() } : {}) } } }
}

/** Parts of the same sort that would take every mount and wire this one has. */
export function swapsFor(robot: RobotFile, library: PartLibrary, instance: string): PartFile[] {
  const now = library.get(robot.parts[instance]!.part)!
  return [...library.values()].filter((p) => {
    if (p === now || p.category !== now.category) return false
    try {
      swapPart(robot, library, instance, p)
      return true
    } catch {
      return false
    }
  })
}

export function swapPart(robot: RobotFile, library: PartLibrary, instance: string, part: PartFile): RobotFile {
  const { part: was, label } = robot.parts[instance]!
  // A name made from the old part would now be wrong.
  const kept = label && !label.startsWith(short(library.get(was)!.name)) ? { label } : {}
  return whole({ ...robot, parts: { ...robot.parts, [instance]: { part: part.id, ...kept } } }, library)
}

/** Hangs everything from another part instead. Nothing moves: the mounts between the two are only written the other way round. */
export function baseOn(robot: RobotFile, library: PartLibrary, instance: string): RobotFile {
  const turned = new Map<Mount, Mount>()
  for (let at = instance; at !== robot.root;) {
    const m = robot.mounts.find((x) => instanceOf(x.port) === at)
    if (!m) throw new Error(`The ${nameOf(robot, library, instance)} isn’t on the robot`)
    const [c, s] = [cos((m.turn * Math.PI) / 180), sin((m.turn * Math.PI) / 180)]
    const [x, y] = m.offset
    turned.set(m, { port: m.to, to: m.port, offset: [0 - (c * x + s * y), c * y - s * x], turn: m.turn })
    at = instanceOf(m.to)
  }
  return whole({ ...robot, root: instance, mounts: robot.mounts.map((m) => turned.get(m) ?? m) }, library)
}

const joins = (a: string, b: string) => (w: Wire) => (w.from === a && w.to === b) || (w.from === b && w.to === a)

export function addWire(robot: RobotFile, library: PartLibrary, from: string, to: string): RobotFile {
  if (from === to) throw new Error('A wire can’t go from a pin to itself')
  if (robot.wires.some(joins(from, to))) throw new Error('There is already a wire between those two')
  return whole({ ...robot, wires: [...robot.wires, { from, to }] }, library)
}
export const removeWire = (robot: RobotFile, wire: Wire): RobotFile => ({ ...robot, wires: robot.wires.filter((w) => !joins(wire.from, wire.to)(w)) })
/** With no colour, it's drawn by what it carries. */
export const colorWire = (robot: RobotFile, wire: Wire, color: string | null): RobotFile => ({
  ...robot, wires: robot.wires.map((w) => (joins(wire.from, wire.to)(w) ? { from: w.from, to: w.to, ...(color ? { color } : {}) } : w)),
})
