// Holds a robot up against its spec: which lines are on it, which were changed by hand, and how to put one back.
import { nameOf, posesOf } from '../cad/import/mount.ts'
import { boardOf, instanceOf, portOf, takenBy, type Wire } from '../app/build/robot.ts'
import { assemble, type PartLibrary } from '../core/assembly.ts'
import type { RobotFile } from '../core/format.ts'
import type { Finding, Plan } from './settle.ts'

type Mount = RobotFile['mounts'][number]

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

const boardsOn = (robot: RobotFile, library: PartLibrary) => Object.keys(robot.parts).filter((i) => library.get(robot.parts[i]!.part)?.category === 'board')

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
 * What the spec's parts are called now. One that's the same part in the same place is the same one, whatever its name, so what's on
 * it stays put when motors 1 and 2 become 0 and 1. After that it goes by name, and last by being the only one it could be.
 */
function renamed(now: RobotFile, was: RobotFile, next: RobotFile): ReadonlyMap<string, string> {
  const names = new Map<string, string>()
  const free = new Set(Object.keys(next.parts).filter((i) => was.parts[i] || !now.parts[i]))
  const left = new Set(Object.keys(was.parts))
  const [before, after] = [was, next].map((r) => new Map(r.mounts.map((m) => [instanceOf(m.port), m])))
  const like = (i: string) => (f: string) => next.parts[f]!.part === was.parts[i]!.part
  /** Whether it's in the same place, once what it's on has its name. */
  const there = (i: string, exact: boolean) => (f: string) => {
    const [a, b] = [before!.get(i), after!.get(f)]
    if (!a || !b) return !a && !b
    return names.get(instanceOf(a.to)) === instanceOf(b.to) && portOf(a.to) === portOf(b.to) && (!exact || (same(a.offset, b.offset) && a.turn === b.turn))
  }
  const only = (all: string[]) => (all.length === 1 ? all[0] : undefined)
  const ways: ((i: string, could: string[]) => string | undefined)[] = [
    (i, could) => ((at) => (at.includes(i) ? i : only(at)))(could.filter(there(i, true))),
    (i, could) => could.find((f) => f === i),
    (i, could) => only(could.filter(there(i, false))),
    (i, could) => (only([...left].filter((o) => was.parts[o]!.part === was.parts[i]!.part)) ? only(could) : undefined),
  ]
  const one = (): boolean => ways.some((way) => [...left].some((i) => {
    const is = way(i, [...free].filter(like(i)))
    if (is === undefined) return false
    names.set(i, is)
    left.delete(i)
    return free.delete(is)
  }))
  while (one());
  // One that's gone can't keep a name that something else has now.
  const taken = new Set(names.values())
  for (const i of left) if (taken.has(i)) names.set(i, `${i} before`)
  return names
}
function withNames(robot: RobotFile, names: ReadonlyMap<string, string>): RobotFile {
  const id = (i: string) => names.get(i) ?? i
  const ref = (r: string) => `${id(instanceOf(r))}.${portOf(r)}`
  const keys = <T>(all: Record<string, T>) => Object.fromEntries(Object.entries(all).map(([i, v]) => [id(i), v]))
  return {
    ...robot, root: id(robot.root), parts: keys(robot.parts), firmware: keys(robot.firmware),
    mounts: robot.mounts.map((m) => ({ ...m, port: ref(m.port), to: ref(m.to) })), wires: robot.wires.map((w) => ({ ...w, from: ref(w.from), to: ref(w.to) })),
  }
}

/** What a person had added that isn't there any more, by its name before. */
export function wentWith(robot: RobotFile, was: RobotFile, next: RobotFile, brought: RobotFile): { parts: string[]; wires: number } {
  const names = renamed(robot, was, next)
  const [kept, theirs] = [new Set(brought.wires.map(keyOf)), new Set(was.wires.map(keyOf))]
  return {
    parts: Object.keys(robot.parts).filter((i) => !was.parts[i] && !brought.parts[i]),
    wires: robot.wires.filter((w) => !theirs.has(keyOf(w)) && !kept.has(keyOf(withNames({ ...robot, wires: [w] }, names).wires[0]!))).length,
  }
}

/**
 * Brings the robot up to date after an answer. Only what the answer changed is changed: anything done by hand since stays
 * as it is, and keeps its place if the answer would put something else there. `was` is what the spec came to before.
 */
export function bring(robot: RobotFile, before: RobotFile, next: RobotFile, library: PartLibrary): RobotFile {
  const names = renamed(robot, before, next)
  const [now, was] = [robot, before].map((r) => withNames(r, names)) as [RobotFile, RobotFile]
  const merged = <T>(mine: Map<string, T>, old: Map<string, T>, fresh: Map<string, T>): T[] => [...new Set([...mine.keys(), ...fresh.keys()])].flatMap((k) => {
    const [a, b, c] = [mine.get(k), old.get(k), fresh.get(k)]
    const take = same(b, c) || !same(a, b) ? a : c
    return take === undefined ? [] : [take]
  })
  const parts = (r: RobotFile) => new Map(Object.entries(r.parts).map(([id, p]) => [id, [id, p] as const]))
  const firmware = (r: RobotFile) => new Map(Object.entries(r.firmware).map(([id, f]) => [id, [id, f] as const]))
  const mounts = (r: RobotFile) => new Map(r.mounts.map((m) => [instanceOf(m.port), m]))
  const wires = (r: RobotFile) => new Map(r.wires.map((w) => [keyOf(w), w]))
  const all: RobotFile = {
    ...now,
    root: !now.parts[now.root] || (now.root === was.root && next.root !== was.root) ? next.root : now.root,
    parts: Object.fromEntries(merged(parts(now), parts(was), parts(next))),
    firmware: Object.fromEntries(merged(firmware(now), firmware(was), firmware(next))),
    mounts: [],
    wires: merged(wires(now), wires(was), wires(next)),
  }
  const mine = mounts(now)
  if (boardOf(now, library)) for (const i of boardsOn(all, library).slice(1)) if (!now.parts[i]) delete all.parts[i]
  const wanted = merged(mine, mounts(was), mounts(next)).filter((m) => all.parts[instanceOf(m.port)] && all.parts[instanceOf(m.to)])
  const kept = (m: Mount) => same(m, mine.get(instanceOf(m.port)))
  for (const m of [...wanted.filter(kept), ...wanted.filter((m) => !kept(m))]) {
    // Where it was, if somewhere new is taken.
    const free = [m, mine.get(instanceOf(m.port))].find((x) => x && all.parts[instanceOf(x.to)] && !takenBy(all, library, x.to) && !takenBy(all, library, x.port))
    if (free) all.mounts.push(free)
  }
  const brought = whole(all)
  assemble(brought, library)
  return brought
}

/** Makes one line of the spec true again. Throws in plain words if something by hand is in its way. */
export const putBack = (robot: RobotFile, plan: Plan, f: Finding, library: PartLibrary): RobotFile => putTogether(robot, plan, [f], library)

/** Some lines can only be true again together, such as those of two motors that swapped places. */
function putTogether(robot: RobotFile, plan: Plan, lines: readonly Finding[], library: PartLibrary): RobotFile {
  const next = lines.reduce((r, f) => withLine(r, plan, f), robot)
  if (boardsOn(next, library).length > Math.max(1, boardsOn(robot, library).length)) throw new Error('A robot can only have one board so far')
  for (const i of new Set(lines.flatMap((f) => (f.wire ? [] : f.instances)))) {
    const mount = mountOf(next, i)
    const by = mount && inTheWay(next, mount, library)
    if (by) throw new Error(`${nameOf(next, library, by)} is where that goes`)
  }
  try {
    assemble(next, library)
    posesOf(next, library)
  } catch {
    throw new Error('Something else is where that goes, or it no longer fits')
  }
  return next
}
/** What's already in either of the two places this one joins. */
function inTheWay(robot: RobotFile, mount: Mount, library: PartLibrary): string | null {
  const others = { ...robot, mounts: robot.mounts.filter((m) => m !== mount) }
  return takenBy(others, library, mount.to) ?? takenBy(others, library, mount.port)
}

function withLine(robot: RobotFile, plan: Plan, f: Finding): RobotFile {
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
  return next
}

/** This line, and those about whatever is where it wants to be, and so on round. */
function chainOf(robot: RobotFile, plan: Plan, f: Finding, lines: readonly Finding[], library: PartLibrary): Finding[] {
  const chain = [f]
  for (const { instances } of chain) for (const i of instances) {
    const mount = mountOf(plan.robot, i)
    const by = mount && robot.parts[instanceOf(mount.to)] && inTheWay({ ...robot, mounts: robot.mounts.filter((m) => instanceOf(m.port) !== i) }, mount, library)
    const theirs = by && lines.find((l) => l.kind === 'place' && l.instances.includes(by))
    if (theirs && !chain.includes(theirs)) chain.push(theirs)
  }
  return chain
}

/** Makes every one of these lines true again, as far as it can. What something sits on may come later in the list, so it goes round again. */
export function putAllBack(robot: RobotFile, plan: Plan, lines: readonly Finding[], library: PartLibrary): RobotFile {
  let [next, left] = [robot, [...lines]]
  for (let before = left.length + 1; left.length && left.length < before;) {
    before = left.length
    left = left.filter((f) => {
      if (compare(plan, next, library).marks.get(f.row) === 'there') return false
      try {
        next = putTogether(next, plan, f.kind === 'place' ? chainOf(next, plan, f, left, library) : [f], library)
        return false
      } catch {
        return true
      }
    })
  }
  return next
}
