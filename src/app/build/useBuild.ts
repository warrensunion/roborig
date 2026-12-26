// What a person is in the middle of while building, and the changes the 3D view and the panel both make.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { checkWiring, unwired, type WiringProblem } from '../../circuits/check.ts'
import { nameOf } from '../../cad/import/mount.ts'
import { assemble } from '../../core/assembly.ts'
import type { PartFile, RobotFile } from '../../core/format.ts'
import type { Session, State } from '../session.ts'
import type { Building } from '../stage/building.ts'
import { addPart, addWire, instanceOf, isEmpty, movePart, removePart, removeWire, type Spot, type Wire } from './robot.ts'
import { bestSpot, GRID, needs, otherSide } from './seats.ts'
import { pinName } from './wires.ts'

export interface Build {
  /** The part, wire or pin in hand. At most one of the first two. */
  picked: string | null
  wire: Wire | null
  from: string | null
  /** Why the last thing asked for couldn't be done. */
  problem: string | null
  problems: readonly WiringProblem[]
  /** Parts that need wires and have none yet. */
  bare: readonly string[]
  /** What the last part added is called and sits on, for someone who can't see it from where they are. */
  added: string | null
  /** Whether the robot is waiting at the start, where it can be changed by hand. */
  movable: boolean
  pick: (instance: string | null) => void
  pickWire: (wire: Wire | null) => void
  /** Chooses a wire and graphs its voltage. */
  tapWire: (wire: Wire) => void
  /** A pin whose voltage is on the graph. It stays there whatever else is chosen. */
  graphed: string | null
  graph: (pin: string | null) => void
  /** Starts a wire at this pin, or ends the one that was started. */
  pin: (ref: string | null) => void
  join: (from: string, to: string) => boolean
  /** With no spot, the best free one. */
  add: (part: PartFile, spot?: Spot | null) => void
  move: (instance: string, spot: Spot, merge?: string) => void
  slide: (instance: string, along: number, across: number, fine: boolean) => void
  /** Puts it on the back of what it sits on. */
  flip: (instance: string) => void
  remove: (instance: string) => void
  cut: (wire: Wire) => void
  /** Makes a change, or says why not. Changes with the same `merge` are undone together. */
  change: (how: (robot: RobotFile) => RobotFile, merge?: string) => boolean
  /** For the 3D view. */
  building: Building
}

const NONE = { problems: [] as readonly WiringProblem[], bare: [] as readonly string[] }

export function useBuild(session: Session, state: State): Build {
  const { robot, library, time, playing } = state
  const [part, setPart] = useState<string | null>(null)
  const [chosen, setChosen] = useState<Wire | null>(null)
  const [start, setStart] = useState<string | null>(null)
  const [probed, graph] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [added, setAdded] = useState<string | null>(null)
  const movable = time === 0 && !playing
  // Any of these may have gone, by undo or by opening another robot.
  const picked = part && robot.parts[part] ? part : null
  const wire = (chosen && robot.wires.find((w) => w.from === chosen.from && w.to === chosen.to)) ?? null
  const graphed = probed && robot.wires.some((w) => w.from === probed || w.to === probed) ? probed : null
  const from = start && robot.parts[start.split('.')[0]!] ? start : null

  useEffect(() => setProblem(null), [robot, state.example])
  const { problems, bare } = useMemo(() => {
    try {
      const whole = assemble(robot, library)
      return { problems: checkWiring(whole), bare: unwired(whole) }
    } catch {
      return NONE
    }
  }, [robot, library])

  const pick = useCallback((instance: string | null) => {
    setPart(instance)
    setChosen(null)
  }, [])
  const pickWire = useCallback((wire: Wire | null) => {
    setChosen(wire)
    setPart(null)
  }, [])

  // Another robot can have parts by the same names.
  useEffect(() => {
    pick(null)
    setStart(null)
    setAdded(null)
    graph(null)
  }, [state.example.id, pick])
  const tapWire = useCallback((wire: Wire) => {
    pickWire(wire)
    graph(wire.from)
  }, [pickWire])

  const change = useCallback((how: (robot: RobotFile) => RobotFile, merge?: string) => {
    try {
      const next = how(session.get().robot)
      if (merge) session.nudge(next, merge)
      else session.setRobot(next)
      return true
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e))
      return false
    }
  }, [session])

  const add = useCallback((part: PartFile, spot: Spot | null = null) => {
    let added = ''
    const done = change((robot) => {
      const { library } = session.get()
      const at = spot ?? (isEmpty(robot) ? null : bestSpot(robot, library, part))
      if (!at && !isEmpty(robot)) throw new Error(`There’s no free place for the ${part.name}. ${needs(robot, library, part)}`)
      const next = addPart(robot, library, part, at)
      added = next.instance
      return next.robot
    })
    if (!done) return
    pick(added)
    const { robot, library } = session.get()
    const to = robot.mounts.find((m) => instanceOf(m.port) === added)?.to
    setAdded(`The ${nameOf(robot, library, added)} is on the ${to ? nameOf(robot, library, instanceOf(to)) : 'bench'}.`)
  }, [session, change, pick])
  const move = useCallback((instance: string, spot: Spot, merge?: string) => {
    if (change((robot) => movePart(robot, session.get().library, instance, spot), merge)) pick(instance)
  }, [session, change, pick])
  /** By a step of the grid along its place, or a millimetre. */
  const slide = useCallback((instance: string, along: number, across: number, fine: boolean) => {
    const { robot, library } = session.get()
    const m = robot.mounts.find((m) => instanceOf(m.port) === instance)
    const room = m && library.get(robot.parts[instanceOf(m.to)]!.part)!.ports.find((p) => `${instanceOf(m.to)}.${p.id}` === m.to)?.area
    if (!room) return
    const by = [along, across].map((v) => v * (fine ? 0.001 : GRID))
    const offset = m.offset.map((o, i) => +Math.max(-room[i]!, Math.min(room[i]!, o + by[i]!)).toFixed(6)) as [number, number]
    move(instance, { port: m.port.slice(instance.length + 1), to: m.to, offset, turn: m.turn }, `keys ${instance}`)
  }, [session, move])
  const flip = useCallback((instance: string) => {
    const { robot, library } = session.get()
    const spot = otherSide(robot, library, instance)
    if (spot) move(instance, spot)
    else setProblem(`There’s no other side for the ${nameOf(robot, library, instance)} to go on`)
  }, [session, move])
  const remove = useCallback((instance: string) => {
    if (change((robot) => removePart(robot, instance))) pick(null)
  }, [change, pick])
  const cut = useCallback((wire: Wire) => {
    if (change((robot) => removeWire(robot, wire))) pickWire(null)
  }, [change, pickWire])
  const join = useCallback((a: string, b: string) => {
    const done = change((robot) => addWire(robot, session.get().library, a, b))
    if (done) {
      setStart(null)
      pickWire({ from: a, to: b })
    }
    return done
  }, [session, change, pickWire])

  const latest = useRef(from)
  latest.current = from
  const pin = useCallback((ref: string | null) => {
    const from = latest.current
    if (ref && from && ref !== from) return void join(from, ref)
    // The same pin again puts the wire down.
    setStart(ref === from ? null : ref)
  }, [join])

  const building = useMemo<Building>(() => ({ movable, from, problems, onPin: pin, onJoin: join, onAdd: add, onMove: move, onReturn: remove }), [movable, from, problems, pin, join, add, move, remove])
  return { picked, wire, from, problem, problems, bare, added, movable, pick, pickWire, tapWire, graphed, graph, pin, join, add, move, slide, flip, remove, cut, change, building }
}

/** Every pin on the robot, by part, for choosing one from a list. */
export function pinsOf({ robot, library }: Pick<State, 'robot' | 'library'>, except: string): { instance: string; pins: { ref: string; name: string }[] }[] {
  return Object.entries(robot.parts).map(([instance, { part }]) => ({
    instance, pins: library.get(part)!.pins.map((p) => `${instance}.${p.id}`).filter((ref) => ref !== except).map((ref) => ({ ref, name: pinName(robot, library, ref) })),
  })).filter((g) => g.pins.length)
}
