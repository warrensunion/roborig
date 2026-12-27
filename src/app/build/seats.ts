// Where a part can go on a robot, and where it goes if nobody says.
import { goesThrough } from '../../cad/import/clash.ts'
import { boxesFrom, branch, posesOf } from '../../cad/import/mount.ts'
import { fits, type PartLibrary } from '../../core/assembly.ts'
import { boundsOf } from '../../core/bounds.ts'
import type { PartFile, Port, Quat, RobotFile, Vec3 } from '../../core/format.ts'
import { aboutZ, compose, invert, mountPose, quatMul, rotate, type Pose } from '../../core/math.ts'
import type { z } from 'zod'
import { addPart, instanceOf, takenBy, type Spot } from './robot.ts'

type PartPort = z.infer<typeof Port>

/** A part is held by its first port, unless that's a place with room for several things. */
const isHeld = (part: PartFile, port: PartPort) => part.ports[0] === port && !port.area
/** Whether two ports are the two halves of one joint. A servo goes between two pieces of an arm, though both have a place for one. */
const meet = (a: PartFile, p: PartPort, b: PartFile, q: PartPort) => fits(p.kind, q.kind) && (p.kind === 'any' || q.kind === 'any' || isHeld(a, p) !== isHeld(b, q))

/** A free place on the robot, and which of the part's own ports meets it. */
export interface Seat { port: string; to: string; /** How far it can slide, each way from the middle. */ room: [number, number] }

const FACES = ['top', 'underside', 'front', 'back', 'left', 'right']
/** Looks ahead, with its x axis down, so a sensor there is the right way up. */
const AHEAD: Quat = [Math.SQRT1_2, 0, Math.SQRT1_2, 0]
/** Parts go down on a grid this fine, in metres. */
export const GRID = 0.005
/** How many spots are tried each way from the middle of a place. */
const MOST_STEPS = 40

/** The box round the piece of a part that holds the rest of it: its middle, and half its size. */
export function boxRound({ id, bodies: [first] }: PartFile): { mid: Vec3; half: Vec3 } | null {
  const solid = first!.shapes.filter((s) => s.collide)
  const [shape, ...more] = solid.length ? solid : first!.shapes
  if (!shape) return null
  const [low, high] = boundsOf({ id, shape, more, pos: [0, 0, 0], quat: [1, 0, 0, 0] })
  return { mid: low.map((v, i) => (v + high[i]!) / 2) as Vec3, half: low.map((v, i) => (high[i]! - v) / 2) as Vec3 }
}

/**
 * A person's own part has no ports, so it gets one on each side of the box round it. They take anything, anywhere on that
 * side, and that's how a chassis of their own gets its motors.
 */
export function withFaces(part: PartFile): PartFile {
  const [first] = part.bodies
  const box = part.category === 'custom' ? boxRound(part) : null
  if (!box) return part
  const { mid, half } = box
  const face = (id: string, axis: 0 | 1 | 2, side: 1 | -1, quat: Quat, area: [number, number]): PartPort => ({
    id, body: first!.id, kind: 'any', pos: mid.map((v, i) => (i === axis ? v + side * half[i]! : v)) as Vec3, quat, area,
  })
  const wall = (quarters: number) => quatMul(aboutZ((quarters * Math.PI) / 2), AHEAD)
  return {
    ...part,
    ports: [
      ...part.ports.filter((p) => !FACES.includes(p.id)),
      face('top', 2, 1, [1, 0, 0, 0], [half[0], half[1]]),
      face('underside', 2, -1, [0, 1, 0, 0], [half[0], half[1]]),
      face('front', 0, 1, wall(0), [half[2], half[1]]),
      face('back', 0, -1, wall(2), [half[2], half[1]]),
      face('left', 1, 1, wall(1), [half[2], half[0]]),
      face('right', 1, -1, wall(-1), [half[2], half[0]]),
    ],
  }
}

/** Where a port of the robot is, from the robot's first body. */
export function placeOf(poses: ReadonlyMap<string, Pose>, instance: string, port: PartPort): Pose {
  return compose(poses.get(`${instance}.${port.body}`)!, port)
}

/** Where a part would be on the back of what it sits on, or null if that has no other side for it. */
export function otherSide(robot: RobotFile, library: PartLibrary, instance: string): Spot | null {
  const mount = robot.mounts.find((m) => instanceOf(m.port) === instance)
  if (!mount) return null
  const holder = instanceOf(mount.to)
  const poses = posesOf(robot, library)
  const place = (ref: string) => placeOf(poses, holder, library.get(robot.parts[holder]!.part)!.ports.find((p) => `${holder}.${p.id}` === ref)!)
  const now = place(mount.to)
  const middle = compose(now, { pos: [...mount.offset, 0], quat: [1, 0, 0, 0] })
  for (const seat of seatsFor(robot, library, library.get(robot.parts[instance]!.part)!, instance)) {
    if (instanceOf(seat.to) !== holder || !(seat.room[0] || seat.room[1])) continue
    const back = place(seat.to)
    if (rotate(quatMul(invert(now).quat, back.quat), [0, 0, 1])[2] > -0.99) continue
    const { pos } = compose(invert(back), middle)
    const offset = seat.room.map((room, i) => +Math.max(-room, Math.min(room, pos[i]!)).toFixed(6)) as [number, number]
    return { port: seat.port, to: seat.to, offset, turn: (360 - mount.turn) % 360 }
  }
  return null
}

/** How well a part stands there: best the right way up and facing ahead. */
function standing(place: Pose, port: PartPort): number {
  const { quat } = mountPose(place, port, [0, 0], 0)
  return rotate(quat, [0, 0, 1])[2] + 0.1 * rotate(quat, [1, 0, 0])[0]
}

/** Every free place this part fits. When it's on the robot already, name it, so it isn't asked to sit on itself. */
export function seatsFor(robot: RobotFile, library: PartLibrary, part: PartFile, moving: string | null): Seat[] {
  if (!Object.keys(robot.parts).length) return []
  const own = moving ? branch(robot, moving) : new Set<string>()
  const without = moving ? { ...robot, mounts: robot.mounts.filter((m) => instanceOf(m.port) !== moving) } : robot
  // Held by its shaft, a motor would turn itself instead of its wheel.
  const usable = part.ports.filter((p) => !part.joints.some((j) => j.child === p.body) && !(moving && takenBy(without, library, `${moving}.${p.id}`)))
  const poses = posesOf(robot, library)
  return Object.keys(robot.parts).filter((i) => !own.has(i)).flatMap((instance) => library.get(robot.parts[instance]!.part)!.ports.flatMap((p): Seat[] => {
    const to = `${instance}.${p.id}`
    if (takenBy(without, library, to)) return []
    const place = placeOf(poses, instance, p)
    // Kinds made for each other beat a face that takes anything.
    const score = (q: PartPort) => (q.kind === p.kind && q.kind !== 'any' ? 10 : 0) + standing(place, q)
    const [first, ...rest] = usable.filter((q) => meet(part, q, library.get(robot.parts[instance]!.part)!, p))
    if (!first) return []
    return [{ port: rest.reduce((a, b) => (score(b) > score(a) + 1e-9 ? b : a), first).id, to, room: p.area ?? [0, 0] }]
  }))
}

/** The clear spot nearest the one wanted, from the middle of one place, hanging over its edge as little as can be. If there is none, the one that shows most of it. */
function clearest(robot: RobotFile, library: PartLibrary, part: PartFile, seat: Seat, turn: number, want: readonly [number, number]): { spot: Spot; far: number } {
  const middle: Spot = { port: seat.port, to: seat.to, offset: [0, 0], turn }
  const [roomX, roomY] = seat.room
  if (!roomX && !roomY) return { spot: middle, far: 0 }
  const tried = addPart(robot, library, part, middle)
  const boxes = [...boxesFrom(tried.robot, library, seat.to)]
  const mine = boxes.filter(([name]) => instanceOf(name) === tried.instance).map(([, b]) => b)
  const others = boxes.filter(([name]) => ![tried.instance, instanceOf(seat.to)].includes(instanceOf(name))).map(([, b]) => b)
  // Moving it about on its place never changes what's at its height, so only those can be in the way.
  const near = mine.flatMap((a) => others.filter((b) => Math.min(a.max[2], b.max[2]) - Math.max(a.min[2], b.min[2]) > 1e-4).map((b) => [a, b] as const))
  /** How much of it is inside something else, or `least` once it's known to be no better than that. */
  const insideAt = (x: number, y: number, least: number): number => {
    let sum = 0
    for (const [a, b] of near) {
      const wide = Math.min(a.max[0] + x, b.max[0]) - Math.max(a.min[0] + x, b.min[0])
      if (wide <= 1e-4) continue
      const deep = Math.min(a.max[1] + y, b.max[1]) - Math.max(a.min[1] + y, b.min[1])
      if (deep > 1e-4 && (sum += wide * deep) >= least) return sum
    }
    return sum
  }
  /** How far it hangs over the edge along one way. */
  const past = (k: 0 | 1, by: number) => mine.reduce((most, a) => Math.max(most, -seat.room[k] - GRID - a.min[k]! - by, a.max[k]! + by - seat.room[k] - GRID), 0)
  let best = { spot: middle, far: Infinity }
  let least = Infinity
  // A big plate has millions of spots this fine.
  const grid = GRID * Math.ceil(Math.max(roomX, roomY) / (MOST_STEPS * GRID))
  const steps = (room: number) => Math.floor(room / grid + 1e-9)
  const across = Array.from({ length: 2 * steps(roomY) + 1 }, (_, n) => past(1, (n - steps(roomY)) * grid))
  for (let i = -steps(roomX); i <= steps(roomX); i++) for (let j = -steps(roomY), along = past(0, i * grid); j <= steps(roomY); j++) {
    const by = [i * grid, j * grid]
    const over = Math.max(along, across[j + steps(roomY)]!)
    const far = Math.hypot(by[0]! - want[0], by[1]! - want[1]) + (over > 1e-9 ? 1 + 4 * over : 0)
    if (far >= best.far - 1e-9) continue
    const inside = insideAt(by[0]!, by[1]!, least)
    const spot = { ...middle, offset: [+by[0]!.toFixed(6), +by[1]!.toFixed(6)] as [number, number] }
    if (!inside) best = { spot, far }
    else if (best.far === Infinity && inside < least - 1e-9) {
      least = inside
      best = { spot, far: Infinity }
    }
  }
  return best
}

/** Where a part goes if nobody says: clear of everything, the right way up, near the middle. Null if there's nowhere. `where` keeps it to some of the places, and `aim` is what somebody did say about one. */
export function bestSpot(robot: RobotFile, library: PartLibrary, part: PartFile, where: (seat: Seat) => boolean = () => true, aim: (seat: Seat) => { at?: [number, number]; turn?: number } = () => ({})): Spot | null {
  const poses = posesOf(robot, library)
  let best: { spot: Spot; cost: number } | null = null
  for (const seat of seatsFor(robot, library, part, null).filter(where)) for (const turn of aim(seat).turn !== undefined ? [aim(seat).turn!] : seat.room[0] ? [0, 90] : [0]) {
    const place = library.get(robot.parts[instanceOf(seat.to)]!.part)!.ports.find((p) => `${instanceOf(seat.to)}.${p.id}` === seat.to)!
    const at = placeOf(poses, instanceOf(seat.to), place)
    // A caster holds up the end the driven wheels don't. Anything else is steadiest in the middle.
    const back = part.category === 'wheel' ? -0.8 * seat.room[0] * Math.sign(rotate(at.quat, [1, 0, 0])[0]) : 0
    const { spot, far } = clearest(robot, library, part, seat, turn, aim(seat).at ?? [back, 0])
    const { robot: next, instance } = addPart(robot, library, part, spot)
    const port = part.ports.find((p) => p.id === seat.port)!
    const cost = 100 * goesThrough(next, library, instance).length + 10 * (1 - standing(at, port))
      // A mount made for a motor is no place for something that would go anywhere.
      + (port.kind === 'any' && !place.area ? 5 : 0)
      // Inside, a wheel would rub on the chassis.
      + (part.category === 'wheel' ? -Math.abs(at.pos[1]) : Math.min(far, 2))
      + (turn ? 0.02 : 0)
    if (!best || cost < best.cost - 1e-9) best = { spot, cost }
  }
  return best?.spot ?? null
}

/** What has to be there first for a part with nowhere to go, such as a motor for a wheel. A part's first port is the one it's held by. */
export function needs(robot: RobotFile, library: PartLibrary, part: PartFile): string {
  const own = part.ports[0]
  if (own?.area) return 'A frame, so it comes first and other parts go on it'
  const full = Object.entries(robot.parts).filter(([, { part: id }]) => library.get(id)!.ports.some((q) => own && meet(part, own, library.get(id)!, q)))
  if (full.length) {
    const all = [...new Set(full.map(([, { part: id }]) => library.get(id)!.name))]
    return `The ${all.slice(0, 2).join(' and the ')} already ${full.length > 1 ? 'have' : 'has'} something there`
  }
  const names = [...library.values()].filter((p) => p.id !== part.id && p.ports.slice(1).some((q) => q.kind === own?.kind)).map((p) => p.name)
  return `Goes on: ${names.length ? names.slice(0, 2).join(', or ') : 'a part of your own, from Shapes'}`
}
