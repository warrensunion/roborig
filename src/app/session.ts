// Everything the page knows about the current run. Owns the simulation worker.
import type { Diagnostic } from '../chips/compile/compile.ts'
import { parseHex } from '../chips/hex.ts'
import { checkWiring, type WiringProblem } from '../circuits/check.ts'
import { assemble, type PartLibrary } from '../core/assembly.ts'
import type { PartFile, RobotFile, TaskFile } from '../core/format.ts'
import { LIBRARY, libraryWith } from '../parts/library.ts'
import { startPoses } from '../sim/rest.ts'
import type { GoalReport } from '../sim/goals.ts'
import type { FromWorker, ToWorker } from '../sim/protocol.ts'
import type { SimEvent } from '../sim/simulation.ts'
import type { Project } from './build/file.ts'
import { History } from './build/history.ts'
import type { Kept, Memory } from './build/keep.ts'
import { boardOf, emptyRobot, isEmpty, swapPart } from './build/robot.ts'
import { withFaces } from './build/seats.ts'
import { EXAMPLES, TASKS, type Example } from './examples.ts'
import type { Arranging, BenchApi, Build, Setup } from './panel.ts'
import { Traces } from './traces.ts'

export interface State {
  example: Example
  robot: RobotFile
  /** The example's own, until someone changes the world. */
  task: TaskFile
  /** Parts the person made or imported. One that's on this robot is as it was put there, with its places marked on it. */
  custom: PartFile[]
  /** Shipped parts and theirs. */
  library: PartLibrary
  seed: number
  rate: number
  sketch: string
  /** The sketch now on the chip. Differs from `sketch` while there are edits to upload. */
  uploaded: string
  build: Build
  phase: 'loading' | 'ready' | 'failed' | 'empty'
  error: string | null
  playing: boolean
  time: number
  speed: number | null
  goal: GoalReport | null
  events: SimEvent[]
  serial: string
  traces: Traces
  /** The person's own robots, newest first. */
  mine: { id: string; name: string }[]
  /** What would be damaged by switching on, while it waits for an answer. */
  asking: WiringProblem[] | null
  canUndo: boolean
  canRedo: boolean
}

/** What undo brings back. */
type Step = Pick<State, 'example' | 'robot' | 'task' | 'custom'>
/** What a person can change about a robot, ours or theirs, with how they got there. */
type Changes = Step & Pick<State, 'sketch' | 'uploaded' | 'build' | 'seed'> & { hex: string; history: History<Step> }

export interface Loaded { /** Which robot it is, ours or theirs. */ id: string; robot: RobotFile; library: PartLibrary; task: TaskFile; bodies: string[]; poses: Float32Array }

const SERIAL_KEEP = 20_000
/** How often numbers on the page change. The 3D view and graphs update every frame regardless. */
const TEXT_MS = 100

const BLANK = 'void setup() {\n  \n}\n\nvoid loop() {\n  \n}\n'
const OWN = 'my-'

/** Whether two robots would run just the same, names and colours aside. */
function runsAlike(a: RobotFile, b: RobotFile): boolean {
  const what = ({ root, parts, mounts, wires }: RobotFile) => JSON.stringify([root, Object.entries(parts).map(([id, p]) => [id, p.part]), mounts, wires.map((w) => [w.from, w.to])])
  return what(a) === what(b)
}

const starting = (example: Example): Omit<State, 'mine'> => ({
  example, robot: example.robot, task: example.task, custom: [], library: LIBRARY, seed: 0, rate: 1, sketch: example.sketch, uploaded: example.sketch, build: { state: 'shipped' },
  phase: 'loading', error: null, playing: false, time: 0, speed: null, goal: null, events: [], serial: '', traces: new Traces([]),
  asking: null, canUndo: false, canRedo: false,
})

export class Session implements BenchApi {
  state: State
  onLoaded: ((loaded: Loaded) => void) | null = null
  onPoses: ((poses: Float32Array, traces: Traces) => void) | null = null
  onArrange: ((arranging: Arranging | null) => void) | null = null
  arranging: Arranging | null = null
  readonly drawHooks = new Set<() => void>()

  private readonly worker = new Worker(new URL('../sim/worker.ts', import.meta.url), { type: 'module' })
  private readonly listeners = new Set<() => void>()
  private run = 0
  private hex: string
  /** How each robot was left, so looking at another doesn't lose anything. */
  private readonly left = new Map<string, Changes>()
  /** The newest of every part the person made, whichever example they made it in. */
  private readonly made = new Map<string, PartFile>()
  /** Goes up whenever something else goes on the bench. */
  private bench = 0
  /** How the last build went, for when one is dropped halfway. */
  private before: Build = { state: 'shipped' }
  private loaded: Loaded | null = null
  private lastText = 0
  private uploading: Promise<Build> | null = null
  /** Arrived since the page's text last changed. */
  private waiting: Partial<State> = {}
  private history: History<Step>
  /** The robot someone chose to switch on in spite of what it would damage. */
  private allowed: RobotFile | null = null
  /** The run the page has already drawn, before the simulation was ready. */
  private drawn = 0
  private readonly memory: Memory | null
  private saving: ReturnType<typeof setTimeout> | null = null

  constructor(memory: Memory | null = null) {
    this.memory = memory
    for (const p of memory?.parts ?? []) if (!LIBRARY.has(p.id)) this.made.set(p.id, withFaces(p))
    const kept = [...(memory?.robots ?? [])].sort((a, b) => b.at - a.at)
    for (const k of kept) {
      const example = EXAMPLES.find((e) => e.id === k.id) ?? k.example
      if (example) this.left.set(k.id, this.remembered(k, example))
    }
    const mine = kept.filter((k) => k.example && this.left.has(k.id)).map((k) => ({ id: k.id, name: k.robot.name }))
    const asked = new URLSearchParams(location.search).get('example')
    const example = this.left.get(asked ?? '')?.example ?? EXAMPLES.find((e) => e.id === asked) ?? EXAMPLES[0]!
    const left = this.left.get(example.id)
    const { hex, history, ...changes }: Partial<Changes> = left ?? {}
    this.state = { ...starting(example), ...changes, mine, ...this.partsOn(left?.robot ?? example.robot, left?.custom ?? []) }
    this.history = history ?? new History(this.step)
    this.hex = hex ?? example.hex
    this.worker.onmessage = ({ data }: MessageEvent<FromWorker>) => this.receive(data)
    this.worker.onerror = (e) => this.set({ phase: 'failed', playing: false, error: e.message || 'The simulation could not start' })
    this.load(false)
  }

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }
  readonly get = () => this.state

  private set(change: Partial<State>): void {
    const before = this.state
    this.state = { ...before, ...change }
    for (const key of ['example', 'robot', 'task', 'custom', 'sketch', 'uploaded', 'seed'] as const) {
      if (this.state[key] === before[key]) continue
      this.saving ??= setTimeout(() => this.keepNow(), 300)
      break
    }
    for (const l of this.listeners) l()
  }

  private get step(): Step {
    const { example, robot, task, custom } = this.state
    return { example, robot, task, custom }
  }

  private send(message: ToWorker): void {
    this.worker.postMessage(message)
  }

  /** Puts the robot back at the start with the program now on the chip. */
  private load(play: boolean): void {
    this.waiting = {}
    this.set({ phase: 'loading', error: null, playing: false, time: 0, speed: null, goal: null, events: [], serial: '' })
    const { robot, library, custom, task, seed } = this.state
    this.run++
    const drawn = this.draw()
    if (isEmpty(robot)) {
      this.send({ type: 'pause' })
      return this.set({ phase: 'empty', traces: new Traces([]) })
    }
    if (drawn) this.drawn = this.run
    const board = boardOf(robot, library)
    this.send({ type: 'load', run: this.run, robot, custom, task, programs: board && this.hex ? { [board]: parseHex(this.hex) } : {}, seed, play })
  }

  /** Shows the robot where it will start, without waiting for the simulation. Only Layout 0 is known here. */
  private draw(): boolean {
    const { robot, library, task, seed } = this.state
    if (seed && task.vary) return false
    try {
      const assembly = assemble(robot, library)
      const poses = isEmpty(robot) ? [] : [...startPoses(assembly, task.start).values()]
      this.loaded = {
        id: this.state.example.id, robot, library, task, bodies: [...assembly.bodies.map((b) => b.name), ...task.objects.map((o) => o.id)],
        poses: Float32Array.from([...poses, ...task.objects].flatMap(({ pos, quat }) => [...pos, ...quat])),
      }
    } catch {
      // It doesn't go together, and the simulation will say why.
      return false
    }
    this.onLoaded?.(this.loaded)
    return true
  }

  /** Lets the 3D view catch up if it was created after the robot loaded. */
  replayLoaded(): void {
    if (this.loaded) this.onLoaded?.(this.loaded)
  }

  private receive(m: FromWorker): void {
    if (m.run !== this.run) return
    if (m.type === 'failed') return this.set({ phase: 'failed', playing: false, error: m.message })
    if (m.type === 'ready') {
      const { robot, library } = this.state
      const same = this.drawn === m.run && this.loaded?.bodies.join() === m.bodies.join()
      this.loaded = { id: this.state.example.id, robot, library, task: m.task, bodies: m.bodies, poses: m.poses }
      this.set({ phase: 'ready', traces: new Traces(m.probes, m.wires) })
      if (same) this.onPoses?.(m.poses, this.state.traces)
      else this.onLoaded?.(this.loaded)
      for (const draw of this.drawHooks) draw()
      return
    }
    const { traces } = this.state
    traces.push(m.samples)
    if (this.loaded) this.loaded.poses = m.poses
    this.onPoses?.(m.poses, traces)
    for (const draw of this.drawHooks) draw()

    const w = this.waiting
    w.time = m.time
    w.speed = m.speed
    w.goal = m.goal
    if (m.serial) w.serial = ((w.serial ?? this.state.serial) + m.serial).slice(-SERIAL_KEEP)
    if (m.events.length) w.events = [...(w.events ?? this.state.events), ...m.events].slice(-200)
    const now = performance.now()
    if (now - this.lastText < TEXT_MS && m.playing === this.state.playing && !m.events.length) return
    this.lastText = now
    this.waiting = {}
    this.set({ ...w, playing: m.playing })
  }

  toggle(): void {
    if (this.state.phase !== 'ready') return
    if (this.state.playing) this.send({ type: 'pause' })
    else if (!this.mayRun()) return
    // After a verdict there is nothing left to watch, so running again means starting again.
    else if (this.state.goal && this.state.goal.outcome !== 'running') this.load(true)
    else this.send({ type: 'play' })
  }

  /** Asks first, once for each robot, if switching on would damage a real one. */
  private mayRun(): boolean {
    const { robot, library } = this.state
    if (this.allowed && runsAlike(this.allowed, robot)) return true
    let faults: WiringProblem[] = []
    try {
      faults = checkWiring(assemble(robot, library)).filter((p) => p.severity === 'fault')
    } catch {
      // The simulation says what's wrong with it.
    }
    if (faults.length) this.set({ asking: faults })
    return !faults.length
  }
  runAnyway(): void {
    this.allowed = this.state.robot
    this.set({ asking: null })
    this.load(true)
  }
  dontRun(): void {
    this.set({ asking: null })
  }

  restart(): void {
    this.load(this.state.playing)
  }

  /** Goes past the 999 the AI can run, so layouts it was scored on can be watched here. */
  setSeed(seed: number): void {
    this.set({ seed: Math.max(0, Math.min(9999, Math.round(seed) || 0)) })
    this.load(this.state.playing)
  }

  setRate(rate: number): void {
    this.set({ rate })
    this.send({ type: 'rate', rate })
  }

  setRobot(robot: RobotFile, ...parts: PartFile[]): void {
    this.apply({ robot, ...(parts.length ? this.partsWith(...parts) : {}) })
  }
  /** Changes with the same `merge`, one after another, are undone together, as when a number is typed. */
  nudge(robot: RobotFile, merge: string): void {
    this.apply({ robot }, merge)
  }

  setTask(task: TaskFile): void {
    this.apply({ task })
  }
  /** Tries a robot of the person's own in another world. */
  chooseTask(task: TaskFile): void {
    this.apply({ task, example: { ...this.state.example, task } })
  }

  private apply(change: Partial<Step> & Partial<Pick<State, 'library'>>, merge: string | null = null): void {
    const { robot, task, library } = this.state
    this.set(change)
    this.history.change(this.step, merge)
    this.settle(robot, task, library)
  }
  undo(): void {
    this.goTo(this.history.undo())
  }
  redo(): void {
    this.goTo(this.history.redo())
  }
  private goTo(step: Step | null): void {
    if (!step) return
    const { robot, task, library } = this.state
    this.set({ ...step, ...this.partsOn(step.robot, step.custom) })
    this.settle(robot, task, library)
  }
  /** Starts again if the robot or its world is really different from before, and otherwise only draws it again. */
  private settle(robot: RobotFile, task: TaskFile, library: PartLibrary): void {
    const now = this.state
    this.set({ canUndo: this.history.canUndo, canRedo: this.history.canRedo, asking: null, mine: this.state.mine.map((m) => (m.id === now.example.id ? { id: m.id, name: now.robot.name } : m)) })
    const partsAlike = Object.values(now.robot.parts).every((p) => JSON.stringify(library.get(p.part)) === JSON.stringify(now.library.get(p.part)))
    if (task !== now.task || !partsAlike || !runsAlike(robot, now.robot)) return this.load(false)
    if (!this.loaded) return
    this.loaded = { ...this.loaded, robot: now.robot }
    this.onLoaded?.(this.loaded)
  }

  arrange(arranging: Arranging | null): void {
    this.arranging = arranging
    this.onArrange?.(arranging)
  }

  private partsWith(...added: PartFile[]): Pick<State, 'custom' | 'library'> {
    const parts = added.map(withFaces)
    for (const p of parts) {
      this.made.set(p.id, p)
      this.memory?.keeper.savePart(p)
    }
    const custom = [...this.state.custom.filter((p) => parts.every((q) => q.id !== p.id)), ...parts]
    return { custom, library: libraryWith(custom) }
  }

  /** The newest of everything, but for parts on this robot, which stay as they were put on it. */
  private partsOn(robot: RobotFile, own: PartFile[]): Pick<State, 'custom' | 'library'> {
    const used = new Set(Object.values(robot.parts).map((p) => p.part))
    const parts = new Map([...this.made, ...own.filter((p) => used.has(p.id)).map((p) => [p.id, p] as const)])
    const custom = [...parts.values()]
    return { custom, library: libraryWith(custom) }
  }

  addPart(...added: PartFile[]): void {
    const parts = added.map(withFaces).filter((p) => JSON.stringify(p) !== JSON.stringify(this.state.custom.find((q) => q.id === p.id)))
    if (!parts.length) return
    // A part already on the robot has just changed shape.
    if (Object.values(this.state.robot.parts).some((p) => parts.some((q) => q.id === p.part))) this.apply(this.partsWith(...parts), `part ${parts[0]!.id}`)
    else this.set(this.partsWith(...parts))
  }

  /** Swaps one part for another with the same connections. */
  swap(instance: string, part: string): void {
    const { robot, library, playing } = this.state
    this.setRobot(swapPart(robot, library, instance, library.get(part)!))
    if (playing && this.mayRun()) this.load(true)
  }

  /** Clears the bench, keeping the person's own parts and speed. A program still compiling was for what's there now, so it's dropped. */
  private place(example: Example, { hex, history, ...changes }: Partial<Changes> = {}): void {
    this.keepNow()
    const { rate, traces } = this.state
    this.left.set(this.state.example.id, this.changes)
    let { mine } = this.state
    // One that nothing was ever done to isn't worth a place in the list.
    if (this.untouched && this.state.example.id !== example.id) {
      this.left.delete(this.state.example.id)
      this.memory?.keeper.forget(this.state.example.id)
      mine = mine.filter((m) => m.id !== this.state.example.id)
    }
    if (example.id.startsWith(OWN) && !mine.some((m) => m.id === example.id)) mine = [{ id: example.id, name: (changes.robot ?? example.robot).name }, ...mine]
    this.bench++
    this.uploading = null
    this.hex = hex ?? example.hex
    this.set({ ...starting(example), ...changes, rate, traces, mine, ...this.partsOn(changes.robot ?? example.robot, changes.custom ?? []) })
    this.history = history ?? new History(this.step)
    this.set({ canUndo: this.history.canUndo, canRedo: this.history.canRedo })
    const url = new URL(location.href)
    if (url.searchParams.get('example') !== example.id) {
      url.searchParams.set('example', example.id)
      globalThis.history.replaceState(null, '', url)
    }
    this.load(false)
  }

  private get changes(): Changes {
    const { example, robot, task, custom, sketch, uploaded, build, seed } = this.state
    return { example, robot, task, custom, sketch, uploaded, build: build.state === 'building' ? this.before : build, seed, hex: this.hex, history: this.history }
  }
  private get untouched(): boolean {
    return this.state.example.id.startsWith(OWN) && isEmpty(this.state.robot) && !this.state.canUndo && !this.changed
  }

  private remembered({ built, robot, task, custom, sketch, uploaded, hex, seed }: Kept, example: Example): Changes {
    return { example, robot, task, custom, sketch, uploaded, hex, seed, build: built ? { state: 'built', ...built } : { state: 'shipped' }, history: new History({ example, robot, task, custom }) }
  }
  /** Writes down the robot on the bench, or forgets it if it's just as it came. */
  keepNow(): void {
    if (this.saving) clearTimeout(this.saving)
    this.saving = null
    if (!this.memory) return
    const { example, robot, task, custom, sketch, uploaded, build, seed, hex } = this.changes
    const own = example.id.startsWith(OWN)
    if (!own && !this.changed && uploaded === example.sketch && !seed) return this.memory.keeper.forget(example.id)
    const used = new Set(Object.values(robot.parts).map((p) => p.part))
    this.memory.keeper.save({
      id: example.id, at: Date.now(), ...(own ? { example } : {}), robot, task, custom: custom.filter((p) => used.has(p.id)), sketch, uploaded, hex, seed,
      built: build.state === 'built' ? { flashBytes: build.flashBytes, ramBytes: build.ramBytes } : null,
    })
  }

  /** Whether anything about the example is different from how it came. */
  get changed(): boolean {
    const { example, robot, task, sketch } = this.state
    return !same(robot, example.robot) || !same(task, example.task) || sketch !== example.sketch
  }
  startOver(): void {
    this.place(this.state.example)
  }

  open(setup: Setup): void {
    this.place({ id: this.newId(), name: setup.robot.name, ...setup }, { custom: this.state.custom })
  }

  /** Opens one of ours or one of theirs, as it was left. */
  choose(id: string): void {
    if (id === this.state.example.id) return
    const left = this.left.get(id)
    const example = left?.example ?? EXAMPLES.find((e) => e.id === id)
    if (example) this.place(example, left)
  }

  private newId(): string {
    return `${OWN}${crypto.getRandomValues(new Uint32Array(2)).reduce((s, n) => s + n.toString(36), '')}`
  }
  /** Clears the bench for a robot of the person's own, and gives its id. */
  newRobot(): string {
    const id = this.newId()
    // The one that's open may be about to go from the list.
    const taken = new Set(this.state.mine.filter((m) => !this.untouched || m.id !== this.state.example.id).map((m) => m.name))
    let name = 'My robot'
    for (let n = 2; taken.has(name); n++) name = `My robot ${n}`
    this.place({ id, name, robot: emptyRobot(name), task: TASKS[0]!, board: '', sketch: BLANK, hex: '' }, { uploaded: '' })
    return id
  }
  /** Puts a robot from a file on the bench. Its sketch is compiled, and nothing runs until someone says so. */
  async openProject({ robot, parts, task, sketch }: Project): Promise<void> {
    this.place({ id: this.newId(), name: robot.name, robot, task: task ?? TASKS[0]!, board: '', sketch: sketch ?? BLANK, hex: '' }, { uploaded: '', custom: parts })
    if (sketch !== null && boardOf(robot, this.state.library)) await this.upload(false)
  }
  /** What a file of the robot on the bench holds. */
  get project(): Project {
    const { robot, custom, task, sketch } = this.state
    return { robot, parts: custom, task, sketch }
  }
  /** Throws away a robot of the person's own, for good. */
  forget(id: string): void {
    if (id === this.state.example.id) this.choose(EXAMPLES[0]!.id)
    this.left.delete(id)
    this.memory?.keeper.forget(id)
    this.set({ mine: this.state.mine.filter((m) => m.id !== id) })
  }

  edit(sketch: string): void {
    this.set({ sketch })
  }

  sendSerial(text: string): void {
    this.send({ type: 'serial', text })
  }

  upload(run = true): Promise<Build> {
    if (this.uploading) return this.uploading
    const mine = this.compile(run).finally(() => {
      if (this.uploading === mine) this.uploading = null
    })
    return (this.uploading = mine)
  }

  private async compile(run: boolean): Promise<Build> {
    const { sketch, build: before } = this.state
    const { bench } = this
    this.before = before
    this.set({ build: { state: 'building' } })
    const { build, hex } = await compiled(sketch)
    if (this.bench !== bench) return failed('Something else is on the bench now, so the program was dropped.').build
    if (hex === undefined) this.set({ build })
    else {
      this.hex = hex
      this.set({ build, uploaded: sketch })
      this.load(run && this.mayRun())
    }
    return build
  }

  dispose(): void {
    if (this.saving) this.keepNow()
    this.worker.terminate()
  }
}

/** One that was kept and came back is a copy. */
const same = (a: object, b: object) => a === b || JSON.stringify(a) === JSON.stringify(b)

interface Compiled { build: Build; hex?: string }
const failed = (message: string, diagnostics: Diagnostic[] = []): Compiled => ({ build: { state: 'failed', message, diagnostics } })

async function compiled(source: string): Promise<Compiled> {
  try {
    const response = await fetch('/api/compile', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ source }) })
    const isJson = response.headers.get('content-type')?.includes('application/json')
    if (!isJson) return failed('There is no compiler here. Run RoboRig on your own computer to change the code.')
    const result = await response.json()
    if (!response.ok) return failed(result.error)
    if (!result.ok) return failed(`${result.diagnostics.length === 1 ? 'One error' : `${result.diagnostics.length} errors`}.`, result.diagnostics)
    return { build: { state: 'built', flashBytes: result.flashBytes, ramBytes: result.ramBytes }, hex: result.hex }
  } catch {
    return failed('Could not reach the compiler. Is the RoboRig server still running?')
  }
}
