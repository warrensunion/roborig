import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Session } from '../../src/app/session.ts'
import { addPart, removePart } from '../../src/app/build/robot.ts'
import { LIBRARY } from '../../src/parts/library.ts'
import { readFile } from '../../src/spec/open.ts'
import type { Source } from '../../src/spec/spec.ts'
import { take, takeAnswer } from '../../src/spec/take.ts'
import { WALL_STOPPER } from './words.ts'

/** Stands in for the simulation, which has nothing to do with this. */
class StillWorker {
  postMessage() {}
  terminate() {}
}
beforeEach(() => {
  vi.stubGlobal('Worker', StillWorker)
  vi.stubGlobal('location', new URL('http://localhost/'))
  vi.stubGlobal('history', { replaceState() {} })
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: true, hex: ':00000001FF\n', flashBytes: 1, ramBytes: 1 }), { headers: { 'content-type': 'application/json' } })))
})
afterEach(() => vi.unstubAllGlobals())

const file = (name: string, text: string): Source => {
  const read = readFile(name, new TextEncoder().encode(text))
  if (read.kind !== 'written') throw new Error('Not read')
  return read
}
const SKETCH = (n: number) => `void setup() { pinMode(${n}, OUTPUT); }\nvoid loop() {}\n`
const opened = (text: string, ...more: Source[]) => {
  const session = new Session()
  take(session, [file('robot.txt', text), ...more], false)
  return session
}

describe('files and answers', () => {
  it('go on top of whatever was done while they were being read', () => {
    const session = opened(WALL_STOPPER.replace('TB6612FNG', 'L298N').replace('HC-SR04', 'some sensor'))
    takeAnswer(session, 'part driver', 'tb6612fng')
    // Two answers given one after the other are both kept, whatever the page last drew.
    takeAnswer(session, 'part sensor', 'hc-sr04')
    session.setSpec({ ...session.get().spec!, agreed: ['looked at'] })
    session.setRobot(removePart(session.get().robot, 'caster'))
    take(session, [file('more.txt', '## Wiring\nuno GND   driver AIN1\nuno 5V   sensor VCC')], true)
    const { spec, robot } = session.get()
    expect(spec!.answers).toEqual({ 'part driver': 'tb6612fng', 'part sensor': 'hc-sr04' })
    expect(spec!.agreed).toEqual(['looked at'])
    expect(spec!.sources.map((s) => s.file)).toEqual(['robot.txt', 'more.txt'])
    expect(robot.parts).toMatchObject({ driver: { part: 'tb6612fng' }, sensor: { part: 'hc-sr04' } })
    expect(robot.parts.caster).toBeUndefined()
  })
  it('do nothing if the spec has gone by then', () => {
    const session = new Session()
    const { robot } = session.get()
    takeAnswer(session, 'part driver', 'tb6612fng')
    expect(session.get().robot).toBe(robot)
  })
  it('open as a robot of their own', () => {
    const session = opened(WALL_STOPPER, file('drive.ino', SKETCH(3)))
    expect(session.get().example.id).toMatch(/^my-/)
    expect(session.get().sketch).toBe(SKETCH(3))
    expect(session.get().canUndo).toBe(false)
  })
  it('need more than a sketch to make a robot', () => {
    expect(() => take(new Session(), [file('drive.ino', SKETCH(3))], false)).toThrow('only a sketch')
  })
})

describe('the program they’ve been changing', () => {
  const mine = `${SKETCH(3)}// mine\n`
  it('is left alone by a file with the same code as before', () => {
    const session = opened(WALL_STOPPER, file('drive.ino', SKETCH(3)))
    session.edit(mine)
    expect(take(session, [file('robot.txt', WALL_STOPPER.replace('35 mm back', '30 mm back')), file('drive.ino', SKETCH(3))], true)).toBeNull()
    expect(session.get().sketch).toBe(mine)
  })
  it('is only replaced by new code, and that’s said', () => {
    const session = opened(WALL_STOPPER, file('drive.ino', SKETCH(3)))
    session.edit(mine)
    expect(take(session, [file('drive.ino', SKETCH(4))], true)).toContain('Your changes to the program were replaced')
    expect(session.get().sketch).toBe(SKETCH(4))
    session.undo()
    expect(session.get().sketch).toBe(mine)
  })
  it('isn’t mentioned if they hadn’t changed it', () => {
    const session = opened(WALL_STOPPER, file('drive.ino', SKETCH(3)))
    expect(take(session, [file('drive.ino', SKETCH(4))], true)).toBeNull()
    expect(session.get().sketch).toBe(SKETCH(4))
  })
  it('gets the spec’s first code without a word, if there was none', () => {
    const session = opened(WALL_STOPPER)
    expect(take(session, [file('drive.ino', SKETCH(4))], true)).toBeNull()
    expect(session.get().sketch).toBe(SKETCH(4))
  })
})

it('a part of their own stays when a file is added', () => {
  const session = opened(WALL_STOPPER)
  session.setRobot(addPart(session.get().robot, LIBRARY, LIBRARY.get('battery-4xaa')!, { port: 'base', to: 'chassis.deck', offset: [0, 0.03], turn: 0 }).robot)
  take(session, [file('robot.txt', WALL_STOPPER.replace('35 mm back', '30 mm back'))], true)
  expect(session.get().robot.parts['battery-4xaa']).toBeDefined()
  expect(session.get().robot.mounts.find((m) => m.port === 'uno.base')!.offset[0]).toBeCloseTo(-0.03)
})
