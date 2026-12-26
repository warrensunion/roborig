// Which place on the robot a part goes to while it's dragged about. Only sums, so it can be checked without a screen.
import * as THREE from 'three'
import type { PartLibrary } from '../../core/assembly.ts'
import type { PartFile, RobotFile, Vec3 } from '../../core/format.ts'
import { aboutZ, compose, invert, rotate, type Pose } from '../../core/math.ts'
import { instanceOf, portOf, type Spot } from '../build/robot.ts'
import { GRID, placeOf, type Seat } from '../build/seats.ts'

/** How near the pointer has to be, in pixels. */
const REACH = 90
/** Added for the side that faces away, so it only wins if nothing on this side is close. */
const BEHIND = 30
/** The place it's at now holds on a little, or it would flicker between two that are as near. */
const STICKY = 6

/** Where the pointer is on the picture, in pixels. */
export interface Pointer { x: number; y: number; camera: THREE.Camera; wide: number; high: number }
export interface Place { seat: Seat; /** In the world. */ at: Pose; /** Where the part is held, from its middle on that place, before it's turned. */ grab: Vec3 }

const FLIP = [0, 1, 0, 0] as const

/** A part picked up at `grab`, a point on its first body, with everywhere it could go. `home` is where the robot stands. */
export function hold(robot: RobotFile, library: PartLibrary, poses: ReadonlyMap<string, Pose>, home: Pose, part: PartFile, seats: Seat[], grab: Vec3): Place[] {
  return seats.map((seat) => {
    const instance = instanceOf(seat.to)
    const port = library.get(robot.parts[instance]!.part)!.ports.find((p) => p.id === portOf(seat.to))!
    const own = part.ports.find((p) => p.id === seat.port)!
    return { seat, at: compose(home, placeOf(poses, instance, port)), grab: rotate([...FLIP], compose(invert(own), { pos: grab, quat: [1, 0, 0, 0] }).pos) }
  })
}

const vector = (v: Vec3) => new THREE.Vector3(...v)

export function toScreen(p: THREE.Vector3, { camera, wide, high }: Pointer): { x: number; y: number; ahead: boolean } {
  const q = p.clone().project(camera)
  return { x: ((q.x + 1) / 2) * wide, y: ((1 - q.y) / 2) * high, ahead: q.z < 1 }
}

interface Choice { /** Degrees. */ turn: number; /** Prefer the side that faces away. */ under: boolean; /** The place it's at, if any. */ now: string | null }

/** The nearest place to the pointer that the part fits, and how far along it. Null if it's not near any. */
export function aim(places: readonly Place[], pointer: Pointer, { turn, under, now }: Choice): Spot | null {
  const ray = new THREE.Raycaster()
  ray.setFromCamera(new THREE.Vector2((pointer.x / pointer.wide) * 2 - 1, 1 - (pointer.y / pointer.high) * 2), pointer.camera)
  const eye = pointer.camera.getWorldPosition(new THREE.Vector3())
  let best: { spot: Spot; cost: number } | null = null
  for (const { seat, at, grab } of places) {
    const back = invert(at)
    const from = compose(back, { pos: ray.ray.origin.toArray(), quat: [1, 0, 0, 0] }).pos
    const way = rotate(back.quat, ray.ray.direction.toArray())
    const held = rotate(aboutZ((turn * Math.PI) / 180), grab)
    const offset: [number, number] = [0, 0]
    if (seat.room[0] || seat.room[1]) {
      const t = (held[2] - from[2]) / way[2]
      if (!(t > 0)) continue
      for (const k of [0, 1] as const) offset[k] = Math.max(-seat.room[k], Math.min(seat.room[k], +(Math.round((from[k] + t * way[k] - held[k]) / GRID) * GRID).toFixed(6)))
    }
    const far = (p: Vec3) => {
      const q = toScreen(vector(compose(at, { pos: p, quat: [1, 0, 0, 0] }).pos), pointer)
      return q.ahead ? Math.hypot(q.x - pointer.x, q.y - pointer.y) : Infinity
    }
    // Someone aims either the thing in their hand or the mount itself.
    const px = Math.min(far([held[0] + offset[0], held[1] + offset[1], held[2]]), seat.room[0] ? Infinity : far([0, 0, 0]))
    const away = vector(rotate(at.quat, [0, 0, 1])).dot(eye.clone().sub(vector(at.pos))) < 0
    if (px > REACH) continue
    const cost = px + (away !== under && (seat.room[0] || seat.room[1]) ? BEHIND : 0) - (seat.to === now ? STICKY : 0)
    if (!best || cost < best.cost) best = { spot: { port: seat.port, to: seat.to, offset, turn }, cost }
  }
  return best?.spot ?? null
}
