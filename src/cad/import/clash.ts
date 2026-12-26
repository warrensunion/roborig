// Says what a new part goes through. Parts of one robot are free to overlap, so nothing else would show it.
import { Vector3 } from 'three'
import { ConvexHull } from 'three/addons/math/ConvexHull.js'
import { assemble, type PartLibrary } from '../../core/assembly.ts'
import type { RobotFile, Shape, Vec3 } from '../../core/format.ts'
import { compose, rotate, type Pose } from '../../core/math.ts'
import { along, dot, minus, size, unit } from '../vec.ts'
import { branch, nameOf, posesOf } from './mount.ts'

/** How far parts may sink into each other before it counts, in metres. Pins, screw heads and rounding need a little. */
const ALLOWED = 0.002
const ROUND = Array.from({ length: 16 }, (_, i) => (i * Math.PI) / 8)

/** A convex solid by its corners, and the ways its sides face. */
interface Convex { corners: Vec3[]; ways: Vec3[] }

function convexesOf(s: Shape): Convex[] {
  switch (s.type) {
    case 'box': {
      const [x, y, z] = s.size.map((v) => v / 2) as Vec3
      return [{ corners: [-x, x].flatMap((i) => [-y, y].flatMap((j) => [-z, z].map((k): Vec3 => [i, j, k]))), ways: [[1, 0, 0], [0, 1, 0], [0, 0, 1]] }]
    }
    case 'cylinder': {
      const rim = ROUND.map((a): Vec3 => [Math.cos(a), Math.sin(a), 0])
      return [{ corners: rim.flatMap(([x, y]) => [-1, 1].map((k): Vec3 => [x * s.radius, y * s.radius, (k * s.length) / 2])), ways: [[0, 0, 1], ...rim.slice(0, 8)] }]
    }
    case 'sphere': {
      const ways = [-1, 0, 1].flatMap((x) => [-1, 0, 1].flatMap((y) => [-1, 0, 1].map((z): Vec3 => [x, y, z]))).filter((v) => dot(v, v) > 0).map(unit)
      return [{ corners: ways.map((v) => along([0, 0, 0], v, s.radius)), ways }]
    }
    case 'mesh': return s.hulls.map((corners) => {
      const ways = new Map<string, Vec3>()
      for (const { normal: n } of new ConvexHull().setFromPoints(corners.map((c) => new Vector3(...c))).faces) ways.set(n.toArray().map((v) => v.toFixed(3)).join(), [n.x, n.y, n.z])
      return { corners, ways: [...ways.values()] }
    })
  }
}

/** With the box round it, because most pairs aren't near each other. */
interface Placed extends Convex { min: number[]; max: number[] }

function place({ corners, ways }: Convex, at: Pose): Placed {
  const now = corners.map((c) => along(at.pos, rotate(at.quat, c), 1))
  const ends = (pick: (...v: number[]) => number) => [0, 1, 2].map((k) => pick(...now.map((c) => c[k]!)))
  return { corners: now, ways: ways.map((w) => rotate(at.quat, w)), min: ends(Math.min), max: ends(Math.max) }
}
const middle = ({ corners }: Convex) => corners.reduce((m, c) => along(m, c, 1 / corners.length), [0, 0, 0] as Vec3)

/** They're clear of each other if they are along any one direction, and the ways their sides face are the ones to try. */
function overlap(a: Placed, b: Placed): boolean {
  if ([0, 1, 2].some((k) => a.max[k]! - b.min[k]! <= ALLOWED || b.max[k]! - a.min[k]! <= ALLOWED)) return false
  // Two in just the same place have no direction between them.
  const between = minus(middle(b), middle(a))
  return [...a.ways, ...b.ways, ...(size(between) > 1e-9 ? [unit(between)] : [])].every((way) => {
    const [mine, theirs] = [a, b].map((c) => c.corners.map((p) => dot(p, way))) as [number[], number[]]
    return Math.min(Math.max(...mine) - Math.min(...theirs), Math.max(...theirs) - Math.min(...mine)) > ALLOWED
  })
}

/** The names of whatever a new part goes through, or what it holds does, with everything that one carries. */
export const clashes = (robot: RobotFile, library: PartLibrary, part: string, holding: string | null): string[] =>
  throughs(robot, library, part, holding ? branch(robot, holding) : new Set()).map((i) => nameOf(robot, library, i))

/** The same for a part anyone put there, by hand or not. What it's fixed to doesn't count: a shaft belongs inside its wheel. */
export function goesThrough(robot: RobotFile, library: PartLibrary, part: string): string[] {
  const joined = new Set(robot.mounts.flatMap((m) => {
    const [a, b] = [m.port, m.to].map((ref) => ref.slice(0, ref.indexOf('.'))) as [string, string]
    return a === part ? [b] : b === part ? [a] : []
  }))
  return throughs(robot, library, part, new Set()).filter((i) => !joined.has(i))
}

function throughs(robot: RobotFile, library: PartLibrary, part: string, carried: ReadonlySet<string>): string[] {
  const poses = posesOf(robot, library)
  const solids = assemble(robot, library).bodies.map(({ name, instance, body }) => ({ instance, convexes: body.shapes.flatMap((s) => convexesOf(s).map((c) => place(c, compose(poses.get(name)!, s)))) }))
  const hit = new Set<string>()
  for (const own of solids) for (const other of solids) {
    // What it holds carries its own parts the way it always did.
    const counts = own.instance === part ? other.instance !== part : carried.has(own.instance) && !carried.has(other.instance) && other.instance !== part
    if (!counts || hit.has(other.instance)) continue
    if (own.convexes.some((a) => other.convexes.some((b) => overlap(a, b)))) hit.add(other.instance)
  }
  return [...hit]
}
