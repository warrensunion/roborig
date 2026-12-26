import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PartFile } from '../core/format.ts'
import { LIBRARY } from '../parts/library.ts'
import type { FromWorker, ToWorker } from '../sim/protocol.ts'
import { addPart, addWire, emptyRobot, removePart, renamePart } from './build/robot.ts'
import type { Keeper, Kept } from './build/keep.ts'
import { withFaces } from './build/seats.ts'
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
  passes() {
    const { run, task } = this.load
    this.onmessage!({ data: { type: 'ready', run, bodies: [], probes: [], wires: [], task, poses: new Float32Array() } })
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

describe('what panels can do to the bench', () => {
  it('lists the examples in order, each with its own task', () => {
    expect(EXAMPLES.map((e) => e.id).slice(0, 2)).toEqual(['wall-stopper', 'brown-out'])
  })

  it('never shows an old verdict for a new run', () => {
    const s = new Session()
    FakeWorker.last.passes()
    expect(s.get().goal?.outcome).toBe('passed')
    s.setSeed(4)
    expect(s.get().goal).toBeNull()
    expect(FakeWorker.last.load.seed).toBe(4)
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
    s.choose(EXAMPLES[1]!.id)
    s.setRobot(removePart(s.get().robot, 'sensor'))
    s.keepNow()
    expect([...robots.keys()].sort()).toEqual([EXAMPLES[1]!.id, id].sort())

    vi.stubGlobal('location', new URL(`http://localhost/?example=${id}`))
    const again = open()
    expect(again.get()).toMatchObject({ robot: s.get().mine.length ? { root: 'uno-r3' } : {}, sketch: '// mine', uploaded: '// mine', build: { state: 'built', flashBytes: 10 }, mine: [{ id }] })
    expect(again.get().library.has('mine')).toBe(true)
    expect(FakeWorker.last.load.programs).toEqual({ 'uno-r3': new Uint8Array() })
    again.choose(EXAMPLES[1]!.id)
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
