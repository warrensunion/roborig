import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Control } from '../core/device.ts'
import { PartFile } from '../core/format.ts'
import { LIBRARY } from '../parts/library.ts'
import type { FromWorker, ToWorker } from '../sim/protocol.ts'
import { addPart, addWire, emptyRobot, removePart, renamePart } from './build/robot.ts'
import { Kept as KeptRobot, type Keeper, type Kept } from './build/keep.ts'
import { withFaces } from './build/seats.ts'
import { readLayout } from '../spec/layout.ts'
import { EXAMPLES, TASKS } from './examples.ts'
import { Session } from './session.ts'

/** Stands in for the simulation's worker: keeps what it was sent, and says what the test tells it to. */
class FakeWorker {
  static last: FakeWorker
  sent: ToWorker[] = []
  onmessage: ((e: { data: FromWorker }) => void) | null = null
  constructor() {
    FakeWorker.last = this
  }
  postMessage(m: ToWorker) {
    this.sent.push(m)
  }
  terminate() {}
  get load() {
    return this.sent.findLast((m) => m.type === 'load')!
  }
  ready(controls: Control[] = []) {
    const { run, task } = this.load
    this.onmessage!({ data: { type: 'ready', run, bodies: [], probes: [], controls, wires: [], task, poses: new Float32Array() } })
  }
  passes() {
    const { run } = this.load
    this.ready()
    this.onmessage!({ data: { type: 'frame', run, time: 3, playing: false, speed: null, poses: new Float32Array(), samples: new Float32Array(), serial: '', events: [], goal: { outcome: 'passed', time: 3, reason: '', goals: [] } } })
  }
}
const compiler = (result: object) => vi.fn(async () => new Response(JSON.stringify(result), { headers: { 'content-type': 'application/json' } }))
const blink = ':00000001FF\n'

beforeEach(() => {
  vi.stubGlobal('Worker', FakeWorker)
  vi.stubGlobal('location', new URL('http://localhost/'))
  vi.stubGlobal('history', { replaceState() {} })
})
afterEach(() => vi.unstubAllGlobals())

const est = (value: number) => ({ value, source: 'estimate', note: 'A guess' })
const block = (id: string) => withFaces(PartFile.parse({
  format: 'roborig.part/1', id, name: 'My block', category: 'custom', summary: 'Drawn', sources: {},
  bodies: [{ id: 'body', mass: est(0.02), material: 'pla', shapes: [{ type: 'box', size: [0.02, 0.02, 0.02] }] }],
}))
/** The wall stopper with a part of the person's own on it. */
function withBlock() {
  const { robot, task } = EXAMPLES[0]!
  const mine = block('my-block')
  return { robot: addPart(robot, new Map([...LIBRARY, [mine.id, mine]]), mine, { port: 'underside', to: 'chassis.deck', offset: [0.07, 0.04], turn: 0 }).robot, parts: [mine], task }
}

describe('what panels can do to the bench', () => {
  it('lists the examples in order, each with its own task', () => {
    expect(EXAMPLES.map((e) => e.id).slice(0, 2)).toEqual(['wall-stopper', 'line-follower'])
  })

  it('never shows an old verdict for a new run', () => {
    const s = new Session()
    FakeWorker.last.passes()
    expect(s.get().goal?.outcome).toBe('passed')
    s.setSeed(4)
    expect(s.get().goal).toBeNull()
    expect(FakeWorker.last.load.seed).toBe(4)
  })

  it('works buttons and knobs by hand, and leaves a knob where it was turned', () => {
    const s = new Session()
    const worker = FakeWorker.last
    const button: Control = { id: 'button.press', label: '', kind: 'press', value: 0 }
    const knob: Control = { id: 'knob.turn', label: 'knob', kind: 'turn', value: 50 }
    expect(s.get().controls).toEqual([])
    worker.ready([button, knob])
    expect(s.get().controls).toEqual([button, knob])

    s.work('button.press', 1)
    s.work('knob.turn', 80)
    expect(worker.sent.slice(-2)).toEqual([{ type: 'control', id: 'button.press', value: 1 }, { type: 'control', id: 'knob.turn', value: 80 }])
    expect(s.get().controls.map((c) => c.value)).toEqual([1, 80])

    // A finger comes off a button. A knob stays put, from the first moment of the next run, and doesn't blink away while it loads.
    s.restart()
    expect(worker.load.hands).toEqual({ 'knob.turn': 80 })
    expect(s.get().controls).toHaveLength(2)

    // Another robot can have a knob by the same name.
    s.choose(EXAMPLES[1]!.id)
    expect(worker.load.hands).toEqual({})
    expect(s.get().controls).toEqual([])
    s.choose(EXAMPLES[0]!.id)
    expect(worker.load.hands).toEqual({ 'knob.turn': 80 })
  })

  it('says how an upload went, and gives two askers one answer', async () => {
    const s = new Session()
    const fetch = compiler({ ok: true, hex: blink, flashBytes: 10, ramBytes: 1 })
    vi.stubGlobal('fetch', fetch)
    const both = await Promise.all([s.upload(), s.upload()])
    expect(both).toEqual([{ state: 'built', flashBytes: 10, ramBytes: 1 }, { state: 'built', flashBytes: 10, ramBytes: 1 }])
    expect(fetch).toHaveBeenCalledTimes(1)
    vi.stubGlobal('fetch', compiler({ ok: false, diagnostics: [{ line: 2, column: 1, message: 'no' }], output: '' }))
    expect(await s.upload()).toMatchObject({ state: 'failed', diagnostics: [{ line: 2 }] })
  })

  it('keeps what was changed in one example while another is open', async () => {
    const s = new Session()
    const [first, second] = [EXAMPLES[0]!, EXAMPLES[1]!]
    const task = { ...first.task, ask: 'Something else' }
    s.setTask(task)
    vi.stubGlobal('fetch', compiler({ ok: true, hex: blink, flashBytes: 10, ramBytes: 1 }))
    s.edit('// mine')
    await s.upload()
    s.setSeed(3)
    expect(s.changed).toBe(true)

    s.choose(second.id)
    expect(s.get()).toMatchObject({ task: second.task, sketch: second.sketch, seed: 0 })
    expect(s.changed).toBe(false)
    s.choose(first.id)
    expect(s.get()).toMatchObject({ task, sketch: '// mine', uploaded: '// mine', build: { state: 'built' }, seed: 3 })
    expect(FakeWorker.last.load).toMatchObject({ play: false, task, programs: { [first.board]: new Uint8Array() } })

    // Clicking the one that's open changes nothing, and starting over does.
    s.choose(first.id)
    expect(s.get().task).toBe(task)
    s.startOver()
    expect(s.get()).toMatchObject({ task: first.task, sketch: first.sketch, build: { state: 'shipped' } })
    expect(s.changed).toBe(false)
  })

  it('keeps a part where it went on each robot, and its new shape for the next', () => {
    const s = new Session()
    const [first, second, third] = EXAMPLES as [typeof EXAMPLES[0], typeof EXAMPLES[0], typeof EXAMPLES[0]]
    const plain = { ...LIBRARY.get('finger-notched')!, id: 'mine', ports: [] }
    const port = LIBRARY.get('finger-notched')!.ports[0]!
    const on = (kind: string): PartFile => ({ ...plain, ports: [{ ...port, kind }] })
    const withIt = (robot: typeof first.robot) => ({ ...robot, parts: { ...robot.parts, mine: { part: 'mine' } } })
    s.addPart(plain)
    s.setRobot(withIt(first.robot), on('finger'))
    s.choose(second.id)
    s.setRobot(withIt(second.robot), on('flat'))
    s.choose(first.id)
    expect(s.get().library.get('mine')).toEqual(withFaces(on('finger')))
    expect(FakeWorker.last.load.custom).toEqual([withFaces(on('finger'))])
    s.choose(second.id)
    expect(s.get().library.get('mine')).toEqual(withFaces(on('flat')))
    // Reshaped here, it stays as it was on the first robot, and is new everywhere it isn't on yet.
    const reshaped = { ...on('flat'), summary: 'Longer' }
    s.addPart(reshaped)
    s.choose(third.id)
    expect(s.get().library.get('mine')).toEqual(withFaces(reshaped))
    s.choose(first.id)
    expect(s.get().library.get('mine')).toEqual(withFaces(on('finger')))
    s.startOver()
    expect(s.get().library.get('mine')).toEqual(withFaces(reshaped))
  })

  describe('while a program is compiling', () => {
    /** A compiler that answers when it's told to, in whatever order. */
    const slow = () => {
      const waiting: { source: string; answer: (result: object) => void }[] = []
      vi.stubGlobal('fetch', vi.fn((_: string, { body }: { body: string }) => new Promise<Response>((done) => {
        waiting.push({ source: JSON.parse(body).source, answer: (r) => done(new Response(JSON.stringify(r), { headers: { 'content-type': 'application/json' } })) })
      })))
      return waiting
    }
    const good = { ok: true, hex: blink, flashBytes: 10, ramBytes: 1 }
    const bad = { ok: false, diagnostics: [{ line: 2, column: 1, message: 'no' }], output: '' }

    it('starting over drops it', async () => {
      const s = new Session()
      const waiting = slow()
      s.edit('// mine')
      const upload = s.upload()
      s.startOver()
      const loads = FakeWorker.last.sent.length
      waiting[0]!.answer(good)
      expect(await upload).toMatchObject({ state: 'failed' })
      expect(FakeWorker.last.sent).toHaveLength(loads)
      expect(s.get()).toMatchObject({ sketch: EXAMPLES[0]!.sketch, uploaded: EXAMPLES[0]!.sketch, build: { state: 'shipped' } })
    })

    it('another example can compile its own, whichever finishes first', async () => {
      for (const order of [[0, 1], [1, 0]]) {
        const s = new Session()
        const waiting = slow()
        s.edit('// one')
        const one = s.upload()
        s.choose(EXAMPLES[1]!.id)
        s.edit('// two')
        const two = s.upload()
        expect(waiting.map((w) => w.source)).toEqual(['// one', '// two'])
        for (const i of order) waiting[i]!.answer(i ? good : bad)
        expect(await one).toMatchObject({ state: 'failed' })
        expect(await two).toMatchObject({ state: 'built' })
        expect(s.get()).toMatchObject({ uploaded: '// two', build: { state: 'built' } })
        // The first still has its edits, waiting to be uploaded.
        s.choose(EXAMPLES[0]!.id)
        expect(s.get()).toMatchObject({ sketch: '// one', uploaded: EXAMPLES[0]!.sketch, build: { state: 'shipped' } })
      }
    })

    it('leaving keeps what the last build said', async () => {
      const s = new Session()
      vi.stubGlobal('fetch', compiler(good))
      s.edit('// mine')
      await s.upload()
      slow()
      s.edit('// more')
      void s.upload()
      s.choose(EXAMPLES[1]!.id)
      s.choose(EXAMPLES[0]!.id)
      expect(s.get()).toMatchObject({ sketch: '// more', uploaded: '// mine', build: { state: 'built' } })
    })
  })

  it('opens a whole setup without a compiler, as a recording must', () => {
    const s = new Session()
    const { robot, task, board } = EXAMPLES[1]!
    s.open({ robot, task: { ...task, id: 'other' }, board, sketch: '// mine', hex: blink })
    expect(FakeWorker.last.load).toMatchObject({ play: false, robot, task: { id: 'other' }, programs: { [board]: new Uint8Array() } })
    expect(s.get()).toMatchObject({ sketch: '// mine', uploaded: '// mine', build: { state: 'shipped' }, goal: null })
  })
})

const part = (id: string) => LIBRARY.get(id)!
const shorted = (s: Session) => s.setRobot(addWire(s.get().robot, s.get().library, 'uno.VIN', 'uno.GND2'))

describe('undo', () => {
  it('goes back through every change to the robot and its world, and forward again', () => {
    const s = new Session()
    const { robot, task } = s.get()
    s.setRobot(removePart(robot, 'sensor'))
    s.setTask({ ...task, ask: 'Something else' })
    s.setRobot(removePart(s.get().robot, 'caster'))
    s.undo()
    expect(Object.keys(s.get().robot.parts)).toContain('caster')
    s.undo()
    expect(s.get().task).toBe(task)
    s.undo()
    expect(s.get()).toMatchObject({ robot, canUndo: false, canRedo: true })
    expect(FakeWorker.last.load.robot).toBe(robot)
    s.undo()
    for (let i = 0; i < 3; i++) s.redo()
    expect(Object.keys(s.get().robot.parts)).not.toContain('caster')
    expect(s.get().canRedo).toBe(false)
  })
  it('belongs to each robot, and waits while another is open', () => {
    const s = new Session()
    s.setRobot(removePart(s.get().robot, 'sensor'))
    s.choose(EXAMPLES[1]!.id)
    expect(s.get().canUndo).toBe(false)
    s.choose(EXAMPLES[0]!.id)
    s.undo()
    expect(s.get().robot).toBe(EXAMPLES[0]!.robot)
  })
  it('takes a part of the person’s back to how it was put on', () => {
    const s = new Session()
    const mine = (summary: string): PartFile => ({ ...part('finger-notched'), id: 'mine', summary, ports: [] })
    s.addPart(mine('one'))
    const on = addPart(s.get().robot, s.get().library, s.get().library.get('mine')!, { port: 'underside', to: 'chassis.deck', offset: [0, 0], turn: 0 }).robot
    s.setRobot(on)
    s.addPart(mine('two'))
    s.undo()
    expect(s.get().library.get('mine')!.summary).toBe('one')
    s.redo()
    expect(s.get().library.get('mine')!.summary).toBe('two')
  })
})

describe('starting over', () => {
  it('is one step, and undo brings back the robot and its sketch', () => {
    const s = new Session()
    s.newRobot()
    s.setRobot(addPart(s.get().robot, LIBRARY, part('uno-r3'), null).robot)
    s.edit('// mine')
    s.startOver()
    expect(s.get()).toMatchObject({ phase: 'empty', robot: { parts: {} }, canUndo: true })
    expect(s.get().sketch).not.toBe('// mine')
    s.edit('// after')
    s.undo()
    expect(s.get()).toMatchObject({ sketch: '// mine', robot: { root: 'uno-r3' } })
    s.redo()
    expect(s.get()).toMatchObject({ sketch: '// after', robot: { parts: {} } })
  })
  it('puts the program back on the chip too', async () => {
    const s = new Session()
    vi.stubGlobal('fetch', compiler({ ok: true, hex: blink, flashBytes: 10, ramBytes: 1 }))
    s.edit('// mine')
    await s.upload()
    s.startOver()
    expect(s.get()).toMatchObject({ uploaded: EXAMPLES[0]!.sketch, build: { state: 'shipped' } })
    s.undo()
    expect(s.get()).toMatchObject({ uploaded: '// mine', build: { state: 'built', flashBytes: 10 } })
    expect(FakeWorker.last.load.programs).toEqual({ uno: new Uint8Array() })
  })
  it('so is opening a sketch over the one that’s there', () => {
    const s = new Session()
    s.edit('// mine')
    s.openSketch('// theirs')
    expect(s.get()).toMatchObject({ sketch: '// theirs', uploaded: EXAMPLES[0]!.sketch, robot: EXAMPLES[0]!.robot })
    s.undo()
    expect(s.get().sketch).toBe('// mine')
  })
  it('keeps the parts a robot from a file came with', async () => {
    const s = new Session()
    await s.openProject({ ...withBlock(), sketch: null })
    s.setRobot(removePart(s.get().robot, 'my-block'))
    s.startOver()
    expect(Object.keys(s.get().robot.parts)).toContain('my-block')
    expect(s.get().library.has('my-block')).toBe(true)
    expect(FakeWorker.last.load.custom.map((p) => p.id)).toEqual(['my-block'])
  })
})

describe('changes that don’t change how it runs', () => {
  it('leave the run alone', () => {
    const s = new Session()
    FakeWorker.last.passes()
    const sent = FakeWorker.last.sent.length
    s.setRobot(renamePart(s.get().robot, 'uno', 'Brain'))
    s.setRobot({ ...s.get().robot, wires: s.get().robot.wires.map((w) => ({ from: w.from, to: w.to })) })
    expect(FakeWorker.last.sent).toHaveLength(sent)
    expect(s.get().goal?.outcome).toBe('passed')
    expect(s.get().robot.parts.uno!.label).toBe('Brain')
  })
})

describe('what is drawn', () => {
  it('is never the last robot’s bodies under a new robot’s name', () => {
    const s = new Session()
    FakeWorker.last.passes()
    const drawn: [string, number][] = []
    s.onLoaded = (l) => drawn.push([l.robot.name, Object.keys(l.robot.parts).length])
    // It doesn't go together, so it can't be drawn.
    s.setRobot({ ...s.get().robot, parts: { ...s.get().robot.parts, odd: { part: 'uno-r3' } } })
    s.setRobot({ ...s.get().robot, name: 'Renamed' })
    expect(drawn).toEqual([])
  })
  it('starts again when a part on the robot changes shape, and not for one that isn’t on it', () => {
    const s = new Session()
    s.setRobot({ ...withBlock().robot }, ...withBlock().parts)
    const loads = () => FakeWorker.last.sent.filter((m) => m.type === 'load').length
    const before = loads()
    s.addPart({ ...block('spare'), summary: 'New' })
    expect(loads()).toBe(before)
    s.addPart({ ...block('my-block'), summary: 'New' })
    expect(loads()).toBe(before + 1)
  })
})

describe('switching on', () => {
  it('asks first if something would be damaged, and only for that robot', () => {
    const s = new Session()
    FakeWorker.last.passes()
    shorted(s)
    FakeWorker.last.passes()
    s.toggle()
    expect(s.get().asking).toMatchObject([{ severity: 'fault', pins: ['battery.+', 'battery.-'] }])
    expect(FakeWorker.last.load.play).toBe(false)
    s.dontRun()
    expect(s.get().asking).toBeNull()
    s.toggle()
    s.runAnyway()
    expect(FakeWorker.last.load.play).toBe(true)
    FakeWorker.last.passes()
    s.toggle()
    expect(s.get().asking).toBeNull()
    s.setRobot(renamePart(removePart(s.get().robot, 'sensor'), 'uno', 'Brain'))
    FakeWorker.last.passes()
    s.toggle()
    expect(s.get().asking).not.toBeNull()
  })
  it('asks after an upload too, with the program on the chip and waiting', async () => {
    const s = new Session()
    shorted(s)
    vi.stubGlobal('fetch', compiler({ ok: true, hex: blink, flashBytes: 10, ramBytes: 1 }))
    s.edit('// mine')
    expect(await s.upload()).toMatchObject({ state: 'built' })
    expect(FakeWorker.last.load.play).toBe(false)
    expect(s.get().asking).not.toBeNull()
  })
})

it('asks before a swap runs on, if the new part would be damaged', () => {
  const s = new Session()
  shorted(s)
  FakeWorker.last.passes()
  s.runAnyway()
  const { run, task } = FakeWorker.last.load
  FakeWorker.last.onmessage!({ data: { type: 'ready', run, bodies: [], probes: [], controls: [], wires: [], task, poses: new Float32Array() } })
  FakeWorker.last.onmessage!({ data: { type: 'frame', run, time: 3, playing: true, speed: null, poses: new Float32Array(), samples: new Float32Array(), serial: '', events: [], goal: null as never } })
  s.swap('battery', 'battery-4xaa')
  expect(FakeWorker.last.load.play).toBe(false)
  expect(s.get().asking).not.toBeNull()
})

it('goes back to the start and waits there, even from the middle of a run', () => {
  const s = new Session()
  s.toggle()
  const { run, task } = FakeWorker.last.load
  FakeWorker.last.onmessage!({ data: { type: 'ready', run, bodies: [], probes: [], controls: [], wires: [], task, poses: new Float32Array() } })
  FakeWorker.last.onmessage!({ data: { type: 'frame', run, time: 3, playing: true, speed: null, poses: new Float32Array(), samples: new Float32Array(), serial: '', events: [], goal: null as never } })
  s.restart()
  expect(FakeWorker.last.load.play).toBe(false)
})

describe('a robot of one’s own', () => {
  it('starts with nothing, and nothing is sent to be simulated until there is something', () => {
    const s = new Session()
    const loads = FakeWorker.last.sent.filter((m) => m.type === 'load').length
    s.newRobot()
    expect(s.get()).toMatchObject({ phase: 'empty', robot: emptyRobot('My robot'), task: { id: 'open-floor' }, mine: [{ name: 'My robot' }] })
    expect(FakeWorker.last.sent.filter((m) => m.type === 'load')).toHaveLength(loads)
    s.toggle()
    s.restart()
    expect(s.get().phase).toBe('empty')
    s.setRobot(addPart(s.get().robot, LIBRARY, part('uno-r3'), null).robot)
    expect(FakeWorker.last.load).toMatchObject({ play: false, programs: {}, robot: { root: 'uno-r3' } })
    s.undo()
    expect(s.get().phase).toBe('empty')
    // The one before is still running in the worker, and must not be heard.
    expect(FakeWorker.last.sent.at(-1)).toEqual({ type: 'pause' })
  })
  it('can be tried in any of the worlds', () => {
    const s = new Session()
    s.newRobot()
    s.chooseTask(TASKS.find((t) => t.id === 'stop-before-wall')!)
    expect(s.get().task.id).toBe('stop-before-wall')
    expect(s.changed).toBe(false)
    s.undo()
    expect(s.get().task.id).toBe('open-floor')
  })
  it('is there when you come back to it, unless nothing was ever put on it', () => {
    const s = new Session()
    const empty = s.newRobot()
    const second = s.newRobot()
    expect(s.get().mine.map((m) => m.id)).toEqual([second])
    expect(empty).not.toBe(second)
    s.setRobot(addPart(s.get().robot, LIBRARY, part('uno-r3'), null).robot)
    s.choose(EXAMPLES[0]!.id)
    s.newRobot()
    expect(s.get().robot.name).toBe('My robot 2')
    s.choose(second)
    expect(Object.keys(s.get().robot.parts)).toEqual(['uno-r3'])
    expect(s.get().mine).toHaveLength(1)
    s.forget(second)
    expect(s.get().mine).toEqual([])
    expect(s.get().example.id).toBe(EXAMPLES[0]!.id)
  })
  it('opens from a file, compiles the sketch it came with, and waits', async () => {
    const s = new Session()
    vi.stubGlobal('fetch', compiler({ ok: true, hex: blink, flashBytes: 10, ramBytes: 1 }))
    const { robot, task } = EXAMPLES[0]!
    await s.openProject({ robot, task, parts: [], sketch: '// theirs' })
    expect(s.get()).toMatchObject({ robot, sketch: '// theirs', uploaded: '// theirs', build: { state: 'built' }, mine: [{ name: robot.name }] })
    expect(FakeWorker.last.load).toMatchObject({ play: false, programs: { uno: new Uint8Array() } })
    await s.openProject({ robot, task, parts: [], sketch: null })
    expect(s.get().mine.map((m) => m.name)).toEqual([`${robot.name} 2`, robot.name])
  })
})

describe('keeping work', () => {
  /** Stands in for the browser's storage. */
  function storage() {
    const robots = new Map<string, Kept>()
    const parts = new Map<string, PartFile>()
    const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v))
    const keeper: Keeper = { save: (k) => void robots.set(k.id, copy(k)), forget: (id) => void robots.delete(id), savePart: (p) => void parts.set(p.id, copy(p)) }
    return { robots, open: () => new Session({ keeper, robots: [...robots.values()], parts: [...parts.values()] }) }
  }
  it('brings back every robot, the one that was open, and the person’s parts', async () => {
    vi.stubGlobal('fetch', compiler({ ok: true, hex: blink, flashBytes: 10, ramBytes: 1 }))
    const { open, robots } = storage()
    const s = open()
    const id = s.newRobot()
    s.setRobot(addPart(s.get().robot, LIBRARY, part('uno-r3'), null).robot)
    s.edit('// mine')
    await s.upload()
    s.addPart({ ...part('finger-notched'), id: 'mine', ports: [] })
    s.choose('brown-out')
    s.setRobot(removePart(s.get().robot, 'sensor'))
    s.keepNow()
    expect([...robots.keys()].sort()).toEqual(['brown-out', id].sort())

    vi.stubGlobal('location', new URL(`http://localhost/?example=${id}`))
    const again = open()
    expect(again.get()).toMatchObject({ robot: s.get().mine.length ? { root: 'uno-r3' } : {}, sketch: '// mine', uploaded: '// mine', build: { state: 'built', flashBytes: 10 }, mine: [{ id }] })
    expect(again.get().library.has('mine')).toBe(true)
    expect(FakeWorker.last.load.programs).toEqual({ 'uno-r3': new Uint8Array() })
    again.choose('brown-out')
    expect(Object.keys(again.get().robot.parts)).not.toContain('sensor')
    expect(again.changed).toBe(true)
  })
  it('knows a robot that came back as it was isn’t changed', async () => {
    vi.stubGlobal('fetch', compiler({ ok: true, hex: blink, flashBytes: 10, ramBytes: 1 }))
    const { open } = storage()
    const s = open()
    const { robot, task } = EXAMPLES[0]!
    await s.openProject({ robot, task, parts: [], sketch: '// theirs' })
    s.keepNow()
    vi.stubGlobal('location', new URL(`http://localhost/?example=${s.get().example.id}`))
    const again = open()
    expect(again.get().sketch).toBe('// theirs')
    expect(again.changed).toBe(false)
    again.setRobot(removePart(again.get().robot, 'sensor'))
    expect(again.changed).toBe(true)
  })
  it('keeps the parts it came with, even while they’re off it', async () => {
    const { open } = storage()
    const s = open()
    await s.openProject({ ...withBlock(), sketch: null })
    s.setRobot(removePart(s.get().robot, 'my-block'))
    s.keepNow()
    vi.stubGlobal('location', new URL(`http://localhost/?example=${s.get().example.id}`))
    const again = open()
    again.startOver()
    expect(Object.keys(again.get().robot.parts)).toContain('my-block')
    expect(again.get().library.has('my-block')).toBe(true)
  })
  it('leaves alone what another tab has kept since, unless something is changed here', () => {
    const { open, robots } = storage()
    const s = open()
    const id = s.newRobot()
    s.keepNow()
    vi.stubGlobal('location', new URL(`http://localhost/?example=${id}`))
    const other = open()
    s.setRobot(addPart(s.get().robot, LIBRARY, part('uno-r3'), null).robot)
    s.keepNow()
    other.keepNow()
    other.choose(EXAMPLES[0]!.id)
    expect(Object.keys(robots.get(id)!.robot.parts)).toEqual(['uno-r3'])
    other.setRobot(removePart(other.get().robot, 'sensor'))
    other.keepNow()
    expect(robots.has(EXAMPLES[0]!.id)).toBe(true)
  })
  it('opens without a robot that no longer goes together, and still keeps it', () => {
    const { open, robots } = storage()
    const s = open()
    const id = s.newRobot()
    s.setRobot(addPart(s.get().robot, LIBRARY, part('uno-r3'), null).robot)
    s.keepNow()
    const kept = robots.get(id)!
    robots.set(id, { ...kept, robot: { ...kept.robot, parts: { 'uno-r3': { part: 'gone' } } } })
    robots.set('wall-stopper', { ...kept, id: 'wall-stopper', example: undefined, custom: [{ ...part('uno-r3'), summary: 'Not ours' }] })
    vi.stubGlobal('location', new URL(`http://localhost/?example=${id}`))
    const again = open()
    expect(again.get()).toMatchObject({ mine: [], example: { id: EXAMPLES[0]!.id }, robot: EXAMPLES[0]!.robot })
    again.keepNow()
    expect(robots.has(id)).toBe(true)
  })
  it('keeps the spec a robot came from, with what was answered, and the robot even if the spec goes bad', async () => {
    const { open, robots } = storage()
    const s = open()
    const spec = { sources: [{ kind: 'written' as const, file: 'my spec.txt', draft: readLayout('## Parts\nuno: Arduino Uno\n') }], answers: { 'part uno': 'uno-r3' }, agreed: [] }
    await s.openProject({ robot: addPart(emptyRobot('From a spec'), LIBRARY, part('uno-r3'), null).robot, parts: [], task: null, sketch: null }, spec)
    const { id } = s.get().example
    s.setSpec({ ...spec, agreed: ['line 2'] })
    s.choose(EXAMPLES[0]!.id)
    expect(s.get().spec).toBeNull()
    s.choose(id)
    expect(s.get().spec).toEqual({ ...spec, agreed: ['line 2'] })
    s.keepNow()
    vi.stubGlobal('location', new URL(`http://localhost/?example=${id}`))
    expect(open().get().spec).toEqual({ ...spec, agreed: ['line 2'] })
    robots.set(id, { ...robots.get(id)!, spec: { sources: 'gone' } as never })
    expect(KeptRobot.parse(robots.get(id))).toMatchObject({ id, spec: undefined })
  })
  it('takes back an answer and what it changed in one step, and starts over without any', async () => {
    const s = new Session()
    const uno = addPart(emptyRobot('From a spec'), LIBRARY, part('uno-r3'), null).robot
    const spec = { sources: [], answers: {}, agreed: [] }
    await s.openProject({ robot: uno, parts: [], task: null, sketch: null }, spec)
    expect(s.changed).toBe(false)
    const answered = { ...spec, answers: { 'part uno': 'uno-r3' } }
    const renamed = renamePart(uno, 'uno-r3', 'Brain')
    s.setSpec(answered, { robot: renamed, task: TASKS[1]! })
    expect(s.get()).toMatchObject({ spec: answered, robot: renamed, task: TASKS[1] })
    s.undo()
    expect(s.get()).toMatchObject({ spec, robot: uno, task: TASKS[0], canUndo: false })
    s.redo()
    expect(s.get().spec).toEqual(answered)
    s.startOver()
    expect(s.get()).toMatchObject({ spec, robot: uno })
  })
  it('runs the new program if someone pressed Run while it was compiling', async () => {
    let answer = (_: Response) => {}
    vi.stubGlobal('fetch', () => new Promise<Response>((yes) => (answer = yes)))
    const done = () => new Response(JSON.stringify({ ok: true, hex: blink, flashBytes: 10, ramBytes: 1 }), { headers: { 'content-type': 'application/json' } })
    const { robot, task } = EXAMPLES[0]!
    for (const pressed of [false, true]) {
      const s = new Session()
      const opening = s.openProject({ robot, task, parts: [], sketch: '// theirs' })
      const { run } = FakeWorker.last.load
      FakeWorker.last.onmessage!({ data: { type: 'ready', run, bodies: [], probes: [], controls: [], wires: [], task, poses: new Float32Array() } })
      if (pressed) {
        s.toggle()
        FakeWorker.last.onmessage!({ data: { type: 'frame', run, time: 0.1, playing: true, speed: 1, poses: new Float32Array(), samples: new Float32Array(), serial: '', events: [], goal: { outcome: 'running', time: 0.1, reason: '', goals: [] } } })
      }
      answer(done())
      await opening
      expect(FakeWorker.last.load.play, `pressed: ${pressed}`).toBe(pressed)
    }
  })
  it('forgets a robot nothing was put on, once something else is opened', () => {
    const { open, robots } = storage()
    const s = open()
    const id = s.newRobot()
    s.keepNow()
    expect(robots.has(id)).toBe(true)
    s.choose(EXAMPLES[1]!.id)
    expect(robots.has(id)).toBe(false)
  })
  it('keeps nothing for an example that is as it came', () => {
    const { open, robots } = storage()
    const s = open()
    s.setRobot(removePart(s.get().robot, 'sensor'))
    s.keepNow()
    expect(robots.size).toBe(1)
    s.undo()
    s.keepNow()
    expect(robots.size).toBe(0)
  })
})
