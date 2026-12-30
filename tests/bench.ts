// A test bench: a heavy block that parts are clamped to, a lab supply, and a flywheel to load a shaft.
import { readFileSync } from 'node:fs'
import { toolchainReady } from '../src/chips/compile/compile.ts'
import { parseHex } from '../src/chips/hex.ts'
import { PartFile, RobotFile, TaskFile } from '../src/core/format.ts'
import { LIBRARY } from '../src/parts/library.ts'
import { Simulation } from '../src/sim/simulation.ts'

const est = (value: number) => ({ value, source: 'estimate', note: 'Test equipment' })
const UP = [1, 0, 0, 0]

const block = PartFile.parse({
  format: 'roborig.part/1', id: 'bench', name: 'Bench', category: 'structure', summary: 'Holds things still', sources: {},
  bodies: [{ id: 'block', mass: est(500), shapes: [{ type: 'box', size: [0.4, 0.4, 0.2], pos: [0, 0, 0.1] }] }],
  // The motor hangs over the edge, so its shaft turns freely.
  ports: [
    { id: 'motor', body: 'block', kind: 'tt-mount', pos: [0.3, 0, 0.3], quat: UP },
    { id: 'motor2', body: 'block', kind: 'tt-mount', pos: [0.3, 0.3, 0.3], quat: UP },
    { id: 'top', body: 'block', kind: 'flat', pos: [0, 0, 0.2], quat: UP, area: [0.2, 0.2] },
    { id: 'edge', body: 'block', kind: 'flat-edge', pos: [0.2, 0, 0.3], quat: [Math.SQRT1_2, 0, Math.SQRT1_2, 0] },
  ],
})

export const supplyOf = (volts: number, ohms = 1e-4) => PartFile.parse({
  format: 'roborig.part/1', id: 'supply', name: 'Lab supply', category: 'power', summary: 'Steady voltage', sources: {},
  bodies: [{ id: 'box', mass: est(1), shapes: [{ type: 'box', size: [0.05, 0.05, 0.05], pos: [0, 0, 0.025] }] }],
  ports: [{ id: 'base', body: 'box', kind: 'flat', pos: [0, 0, 0], quat: [0, 1, 0, 0] }],
  pins: [{ id: '+', kind: 'power' }, { id: '-', kind: 'power' }],
  model: { type: 'supply', params: { volts: est(volts), ohms: est(ohms) } },
})

const RADIUS = 0.04
export const FLYWHEEL_INERTIA = 1
/** So heavy that a small motor barely moves it: as good as a clamp, but its slow speed-up shows the real torque. */
const flywheel = PartFile.parse({
  format: 'roborig.part/1', id: 'flywheel', name: 'Flywheel', category: 'wheel', summary: 'Heavy disc', sources: {},
  bodies: [{ id: 'disc', mass: est(20), com: [0, 0, 0], inertia: [FLYWHEEL_INERTIA, FLYWHEEL_INERTIA, FLYWHEEL_INERTIA], shapes: [{ type: 'cylinder', radius: RADIUS, length: 0.01, collide: false }] }],
  ports: [{ id: 'hub', body: 'disc', kind: 'tt-shaft', pos: [0, 0, 0], quat: UP }],
})

export const emptyRoom = TaskFile.parse({
  format: 'roborig.task/1', id: 'empty', title: 'Empty room', ask: 'Nothing', objects: [],
  start: { pos: [0, 0, 0], yaw: 0 }, timeLimit: 60, goals: [{ type: 'moved', atLeast: 100 }],
})

export function library(...extra: PartFile[]) {
  return new Map([...LIBRARY, ...[block, flywheel, supplyOf(6), ...extra].map((p) => [p.id, p] as const)])
}

/** The port, what it goes on, and how far from the middle of that. */
export type Mounts = [port: string, to: string, offset?: [number, number]][]
type Rig = { parts: Record<string, string>; mounts: Mounts; wires: [string, string][]; firmware?: string; extra?: PartFile[]; task?: TaskFile; seed?: number; hands?: Record<string, number> }

export function rig({ parts, mounts, wires, firmware, extra = [], task = emptyRoom, seed = 0, hands }: Rig): Promise<Simulation> {
  const robot = RobotFile.parse({
    format: 'roborig.robot/1', name: 'Rig', root: 'bench',
    parts: Object.fromEntries(Object.entries({ bench: 'bench', ...parts }).map(([id, part]) => [id, { part }])),
    mounts: mounts.map(([port, to, offset = [0, 0]]) => ({ port, to, offset })),
    wires: wires.map(([from, to]) => ({ from, to })),
  })
  return Simulation.create({ robot, task, library: library(...extra), programs: firmware ? { uno: program(`tests/firmware/${firmware}.hex`) } : {}, seed, hands })
}

export const program = (path: string) => parseHex(readFileSync(path, 'utf8'))
export const readJson = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'))
export const haveToolchain = toolchainReady()

const wallStopper = RobotFile.parse(readJson('examples/wall-stopper/robot.json'))
const wallTask = TaskFile.parse(readJson('tasks/stop-before-wall.json'))
/** The example robot in its room, with other firmware or batteries if asked. */
export function startWallStopper(seed: number, options: { firmware?: string; battery?: string } = {}): Promise<Simulation> {
  const parts = options.battery ? { ...wallStopper.parts, battery: { part: options.battery } } : wallStopper.parts
  return Simulation.create({ robot: { ...wallStopper, parts }, task: wallTask, library: LIBRARY, programs: { uno: program(options.firmware ?? 'examples/wall-stopper/wall-stopper.hex') }, seed })
}

const lineTask = TaskFile.parse(readJson('tasks/follow-the-line.json'))
/** The example robot with a button where its distance sensor was, driving at the wall and never stopping. */
export function startBumper(): Promise<Simulation> {
  const parts = { ...wallStopper.parts, sensor: { part: 'button-6mm' } }
  const wires = [...wallStopper.wires.filter((w) => !w.from.startsWith('sensor') && !w.to.startsWith('sensor')), { from: 'uno.D12', to: 'sensor.1' }, { from: 'uno.GND2', to: 'sensor.3' }]
  return Simulation.create({ robot: { ...wallStopper, parts, wires }, task: wallTask, library: LIBRARY, programs: { uno: program('tests/firmware/full-throttle.hex') }, seed: 0 })
}

/** The line follower on its loop, or on the same card with no tape. */
export function startLineFollower(seed: number, tape = true): Promise<Simulation> {
  const task = tape ? lineTask : { ...lineTask, objects: lineTask.objects.map((o) => ({ ...o, more: [] })) }
  return Simulation.create({ robot: RobotFile.parse(readJson('examples/line-follower/robot.json')), task, library: LIBRARY, programs: { uno: program('examples/line-follower/line-follower.hex') }, seed })
}
