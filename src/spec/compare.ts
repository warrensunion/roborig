// Holds a robot up against its spec: which lines are on it, which were changed by hand, and how to put one back.
import { posesOf } from '../cad/import/mount.ts'
import { instanceOf, type Wire } from '../app/build/robot.ts'
import { assemble, type PartLibrary } from '../core/assembly.ts'
import type { RobotFile } from '../core/format.ts'
import type { Finding, Plan } from './settle.ts'

export type Mark = 'there' | 'missing' | 'differs'
export interface Compared {
  marks: ReadonlyMap<string, Mark>
  /** On the robot, but not in the spec. */
  extra: { parts: string[]; wires: Wire[] }
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const mountOf = (robot: RobotFile, instance: string) => robot.mounts.find((m) => instanceOf(m.port) === instance)
const keyOf = (w: Wire) => [w.from, w.to].sort().join(' ')

/** Pins joined by wires, or inside a part, share a number. */
function netsOf(robot: RobotFile, library: PartLibrary): Map<string, number> {
  return new Map(assemble(robot, library).nets.flatMap((n, i) => n.pins.map((p) => [p, i] as const)))
}

export function compare(plan: Plan, robot: RobotFile, library: PartLibrary): Compared {
  const [mine, theirs] = [netsOf(robot, library), netsOf(plan.robot, library)]
  const mark = (f: Finding): Mark => {
    if (f.wire) {
      const [a, b] = [mine.get(f.wire.from), mine.get(f.wire.to)]
      return a !== undefined && a === b ? 'there' : 'missing'
    }
    const each = f.instances.map((i): Mark => {
      const [want, have] = [plan.robot.parts[i], robot.parts[i]]
      if (!want) return 'there'
      if (!have) return 'missing'
      if (f.kind === 'part') return want.part === have.part ? 'there' : 'differs'
      const [m, n] = [mountOf(plan.robot, i), mountOf(robot, i)]
      if (!m || !n) return !m === !n ? 'there' : 'differs'
      const near = (x: number, y: number) => Math.abs(x - y) < 1e-4
      return m.port === n.port && m.to === n.to && near(m.offset[0], n.offset[0]) && near(m.offset[1], n.offset[1]) && near((((m.turn - n.turn) % 360) + 360) % 360, 0) ? 'there' : 'differs'
    })
    return each.includes('missing') ? 'missing' : each.includes('differs') ? 'differs' : 'there'
  }
  return {
    marks: new Map(plan.findings.map((f) => [f.row, mark(f)])),
    extra: {
      parts: Object.keys(robot.parts).filter((i) => !plan.robot.parts[i]),
      // Another way to wire the same thing isn't extra.
      wires: robot.wires.filter((w) => theirs.get(w.from) === undefined || theirs.get(w.from) !== theirs.get(w.to)),
    },
  }
}

/** Pins the spec has no wire for, that still have none on the robot. */
export function openPins(plan: Plan, robot: RobotFile, library: PartLibrary): { pin: string; name: string }[] {
  const on = new Set(robot.wires.flatMap((w) => [w.from, w.to]))
  return plan.gaps.flatMap(({ instance, name, pins }) => {
    const part = library.get(robot.parts[instance]?.part ?? '')
    const free = (p: string) => ![...(part!.ties.find((tie) => tie.includes(p)) ?? [p])].some((q) => on.has(`${instance}.${q}`))
    return part ? pins.filter((p) => part.pins.some((q) => q.id === p) && free(p)).map((p) => ({ pin: `${instance}.${p}`, name: `${name} ${p}` })) : []
  })
}

/** What's left once anything with nothing to hold it, and every wire to nowhere, is gone. */
function whole(robot: RobotFile): RobotFile {
  const on = new Set(robot.parts[robot.root] ? [robot.root] : [])
  for (let more = true; more;) {
    more = false
    for (const m of robot.mounts) {
      const child = instanceOf(m.port)
      if (on.has(child) || !robot.parts[child] || !on.has(instanceOf(m.to))) continue
      on.add(child)
      more = true
    }
  }
  const keep = <T>(all: Record<string, T>) => Object.fromEntries(Object.entries(all).filter(([id]) => on.has(id)))
  return {
    ...robot, parts: keep(robot.parts), firmware: keep(robot.firmware),
    mounts: robot.mounts.filter((m) => on.has(instanceOf(m.port)) && on.has(instanceOf(m.to))),
    wires: robot.wires.filter((w) => on.has(instanceOf(w.from)) && on.has(instanceOf(w.to))),
  }
}

/**
 * Brings the robot up to date after an answer. Only what the answer changed is changed: anything done by hand since stays
 * as it is. `was` is what the spec came to before.
 */
export function bring(now: RobotFile, was: RobotFile, next: RobotFile, library: PartLibrary): RobotFile {
  const merged = <T>(mine: Map<string, T>, old: Map<string, T>, fresh: Map<string, T>): T[] => [...new Set([...mine.keys(), ...fresh.keys()])].flatMap((k) => {
    const [a, b, c] = [mine.get(k), old.get(k), fresh.get(k)]
    const take = same(b, c) || !same(a, b) ? a : c
    return take === undefined ? [] : [take]
  })
  const parts = (r: RobotFile) => new Map(Object.entries(r.parts).map(([id, p]) => [id, [id, p] as const]))
  const firmware = (r: RobotFile) => new Map(Object.entries(r.firmware).map(([id, f]) => [id, [id, f] as const]))
  const mounts = (r: RobotFile) => new Map(r.mounts.map((m) => [instanceOf(m.port), m]))
  const wires = (r: RobotFile) => new Map(r.wires.map((w) => [keyOf(w), w]))
  const robot = whole({
    ...now,
    root: !now.parts[now.root] || (now.root === was.root && next.root !== was.root) ? next.root : now.root,
    parts: Object.fromEntries(merged(parts(now), parts(was), parts(next))),
    firmware: Object.fromEntries(merged(firmware(now), firmware(was), firmware(next))),
    mounts: merged(mounts(now), mounts(was), mounts(next)),
    wires: merged(wires(now), wires(was), wires(next)),
  })
  assemble(robot, library)
  return robot
}

/** Makes one line of the spec true again. Throws in plain words if something by hand is in its way. */
export function putBack(robot: RobotFile, plan: Plan, f: Finding, library: PartLibrary): RobotFile {
  const want = plan.robot
  let next = robot
  if (f.wire) {
    const wire = want.wires.find((w) => keyOf(w) === keyOf(f.wire!)) ?? f.wire
    for (const end of [wire.from, wire.to]) if (!robot.parts[instanceOf(end)]) throw new Error('One of the parts it joins isn’t on the robot')
    next = { ...robot, wires: [...robot.wires, wire] }
  } else for (const i of f.instances) {
    const mount = mountOf(want, i)
    if (mount && !next.parts[instanceOf(mount.to)]) throw new Error('What it goes on isn’t on the robot')
    if (!mount && next.root !== i && next.parts[i]) throw new Error('Something else is the base now. Choose this part in Build and make it the base')
    next = {
      ...next, root: Object.keys(next.parts).length ? next.root : i,
      parts: { ...next.parts, [i]: want.parts[i]! },
      firmware: want.firmware[i] ? { ...next.firmware, [i]: want.firmware[i]! } : next.firmware,
      mounts: f.kind === 'part' && next.parts[i] ? next.mounts : [...next.mounts.filter((m) => instanceOf(m.port) !== i), ...(mount ? [mount] : [])],
    }
  }
  try {
    assemble(next, library)
    posesOf(next, library)
  } catch {
    throw new Error('Something else is where that goes, or it no longer fits')
  }
  return next
}

/** Makes every one of these lines true again, as far as it can. What something sits on may come later in the list, so it goes round again. */
export function putAllBack(robot: RobotFile, plan: Plan, lines: readonly Finding[], library: PartLibrary): RobotFile {
  let [next, left] = [robot, [...lines]]
  for (let before = left.length + 1; left.length && left.length < before;) {
    before = left.length
    left = left.filter((f) => {
      if (compare(plan, next, library).marks.get(f.row) === 'there') return false
      try {
        next = putBack(next, plan, f, library)
        return false
      } catch {
        return true
      }
    })
  }
  return next
}
