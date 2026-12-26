// Where a part can go on a robot, and where it goes if nobody says.
import { goesThrough } from '../../cad/import/clash.ts'
import { boxesFrom, branch, posesOf } from '../../cad/import/mount.ts'
import { fits, type PartLibrary } from '../../core/assembly.ts'
import { boundsOf } from '../../core/bounds.ts'
import type { PartFile, Port, Quat, RobotFile, Vec3 } from '../../core/format.ts'
import { aboutZ, compose, mountPose, quatMul, rotate, type Pose } from '../../core/math.ts'
import type { z } from 'zod'
import { addPart, instanceOf, takenBy, type Spot } from './robot.ts'

type PartPort = z.infer<typeof Port>

/** A free place on the robot, and which of the part's own ports meets it. */
export interface Seat { port: string; to: string; /** How far it can slide, each way from the middle. */ room: [number, number] }

const FACES = ['top', 'underside', 'front', 'back', 'left', 'right']
/** Looks ahead, with its x axis down, so a sensor there is the right way up. */
const AHEAD: Quat = [Math.SQRT1_2, 0, Math.SQRT1_2, 0]
/** Parts go down on a grid this fine, in metres. */
export const GRID = 0.005

/**
 * A person's own part has no ports, so it gets one on each side of the box round it. They take anything, anywhere on that
 * side, and that's how a chassis of their own gets its motors.
 */
export function withFaces(part: PartFile): PartFile {
  const [first] = part.bodies
  const solid = first!.shapes.filter((s) => s.collide)
  const [shape, ...more] = solid.length ? solid : first!.shapes
  if (part.category !== 'custom' || !shape) return part
  const [low, high] = boundsOf({ id: part.id, shape, more, pos: [0, 0, 0], quat: [1, 0, 0, 0] })
  const mid = low.map((v, i) => (v + high[i]!) / 2) as Vec3
  const half = low.map((v, i) => (high[i]! - v) / 2) as Vec3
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
    const [first, ...rest] = usable.filter((q) => fits(q.kind, p.kind))
    if (!first) return []
    return [{ port: rest.reduce((a, b) => (score(b) > score(a) + 1e-9 ? b : a), first).id, to, room: p.area ?? [0, 0] }]
  }))
}

/** The clear spot nearest the one wanted, from the middle of one place, not hanging over its edge if that can be helped. The middle if there is none. */
function clearest(robot: RobotFile, library: PartLibrary, part: PartFile, seat: Seat, turn: number, want: readonly [number, number]): { spot: Spot; far: number } {
  const middle: Spot = { port: seat.port, to: seat.to, offset: [0, 0], turn }
  const [roomX, roomY] = seat.room
  if (!roomX && !roomY) return { spot: middle, far: 0 }
  const tried = addPart(robot, library, part, middle)
  const boxes = [...boxesFrom(tried.robot, library, seat.to)]
  const mine = boxes.filter(([name]) => instanceOf(name) === tried.instance).map(([, b]) => b)
  const others = boxes.filter(([name]) => ![tried.instance, instanceOf(seat.to)].includes(instanceOf(name))).map(([, b]) => b)
  let best = { spot: middle, far: Infinity }
  const steps = (room: number) => Math.floor(room / GRID + 1e-9)
  for (let i = -steps(roomX); i <= steps(roomX); i++) for (let j = -steps(roomY); j <= steps(roomY); j++) {
    const by = [i * GRID, j * GRID, 0]
    const over = mine.some((a) => seat.room.some((room, k) => a.min[k]! + by[k]! < -room - GRID || a.max[k]! + by[k]! > room + GRID))
    const far = Math.hypot(by[0]! - want[0], by[1]! - want[1]) + (over ? 1 : 0)
    if (far >= best.far - 1e-9) continue
    if (mine.some((a) => others.some((b) => by.every((d, k) => a.min[k]! + d < b.max[k]! - 1e-4 && a.max[k]! + d > b.min[k]! + 1e-4)))) continue
    best = { spot: { ...middle, offset: [+by[0]!.toFixed(6), +by[1]!.toFixed(6)] }, far }
  }
  return best
}

/** Where a part goes if nobody says: clear of everything, the right way up, near the middle. Null if there's nowhere. */
export function bestSpot(robot: RobotFile, library: PartLibrary, part: PartFile): Spot | null {
  const poses = posesOf(robot, library)
  let best: { spot: Spot; cost: number } | null = null
  for (const seat of seatsFor(robot, library, part, null)) for (const turn of seat.room[0] ? [0, 90] : [0]) {
    const place = library.get(robot.parts[instanceOf(seat.to)]!.part)!.ports.find((p) => `${instanceOf(seat.to)}.${p.id}` === seat.to)!
    const at = placeOf(poses, instanceOf(seat.to), place)
    // A caster holds up the end the driven wheels don't. Anything else is steadiest in the middle.
    const back = part.category === 'wheel' ? -0.8 * seat.room[0] * Math.sign(rotate(at.quat, [1, 0, 0])[0]) : 0
    const { spot, far } = clearest(robot, library, part, seat, turn, [back, 0])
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
export function needs(part: PartFile, library: PartLibrary): string {
  const [own] = part.ports
  const names = [...library.values()].filter((p) => p.id !== part.id && p.ports.slice(1).some((q) => q.kind === own?.kind)).map((p) => p.name)
  return `Goes on: ${names.length ? names.slice(0, 2).join(', or ') : 'a part of your own, from Shapes'}`
}
