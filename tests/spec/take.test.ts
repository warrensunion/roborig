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

describe('a corrected file', () => {
  const again = (session: Session, was: string, now: string) => take(session, [file('robot.txt', WALL_STOPPER.replace(was, now))], true)
  const on = (session: Session, instance: string) => session.get().robot.mounts.find((m) => m.port.startsWith(`${instance}.`))?.to
  it('counts for more than an answer to the old one', () => {
    const uno = ['uno          chassis deck, 35 mm back', 'uno          on top of the battery'] as const
    const session = opened(WALL_STOPPER.replace(...uno))
    takeAnswer(session, 'place uno', 'chassis.underside')
    expect(on(session, 'uno')).toBe('chassis.underside')
    again(session, 'nothing', 'nothing')
    expect(on(session, 'uno')).toBe('chassis.deck')
    expect(session.get().spec!.answers).toEqual({})
  })
  it('leaves an answer alone when that line is the same as it was', () => {
    const session = opened(WALL_STOPPER.replace('sensor       chassis front', 'sensor       on a mast'))
    takeAnswer(session, 'place sensor', 'chassis.front')
    again(session, 'sensor       chassis front', 'sensor       on a mast\n')
    expect(session.get().spec!.answers).toEqual({ 'place sensor': 'chassis.front' })
    again(session, 'sensor       chassis front', 'sensor       on the uno')
    expect(session.get().spec!.answers).toEqual({})
  })
})

describe('what they added themselves', () => {
  const adding = () => {
    const session = opened(WALL_STOPPER)
    const { robot } = addPart(session.get().robot, LIBRARY, LIBRARY.get('battery-4xaa')!, { port: 'base', to: 'chassis.deck', offset: [0, 0.03], turn: 0 })
    session.setRobot({ ...robot, wires: [...robot.wires, { from: 'uno.D10', to: 'uno.D13' }] })
    return session
  }
  const has = (session: Session) => [!!session.get().robot.parts['battery-4xaa'], session.get().robot.wires.some((w) => /D10$/.test(w.from) && /D13$/.test(w.to))]
  it('stays on a part that only has another name now', () => {
    for (const [was, now] of [[/(?<!wheel )chassis/g, 'frame'], ['uno', 'brain'], ['left motor', 'port motor']] as const) {
      const session = adding()
      expect(take(session, [file('robot.txt', WALL_STOPPER.replaceAll(was, now))], true), now).toBeNull()
      expect(has(session), now).toEqual([true, true])
      expect(Object.keys(session.get().robot.parts), now).toHaveLength(11)
    }
  })
  it('is mentioned when what it was on has gone', () => {
    const session = adding()
    expect(take(session, [file('robot.txt', WALL_STOPPER.replace('chassis      Two-wheel chassis plate', 'chassis      Laser-cut plywood'))], true)).toBe('What you’d added yourself went with the parts it was on: 4 x AA battery pack and 1 wire. Undo brings them back.')
    session.undo()
    expect(has(session)).toEqual([true, true])
    expect(takeAnswer(session, 'part uno', '')).toBe('What you’d added yourself went with the parts it was on: 1 wire. Undo brings them back.')
  })
})

describe('a corrected file, once more', () => {
  it('keeps each answer with its own wire, wherever that is now', () => {
    const two = WALL_STOPPER.replace('battery -       driver GND\n', '').replace('driver VM', 'driver +').replace('driver VCC', 'driver +')
    const session = opened(two)
    const ids = session.get().spec!.sources.flatMap((s) => (s.kind === 'written' ? s.draft.rows.filter((r) => r.kind === 'wire' && r.to === 'driver +').map((r) => r.id) : []))
    takeAnswer(session, `to ${ids[0]}`, 'VM')
    takeAnswer(session, `to ${ids[1]}`, 'VCC')
    const joins = () => session.get().robot.wires.filter((w) => /driver\.V/.test(w.to)).map((w) => `${w.from} ${w.to}`).sort()
    expect(joins()).toEqual(['battery.+ driver.VM', 'uno.5V driver.VCC'])
    for (const text of [two.replace('## Wiring\n', '## Wiring\nbattery -       driver GND\n'), two.replace(/battery \+ +uno VIN\n/, '')]) {
      take(session, [file('robot.txt', text)], true)
      expect(joins()).toEqual(['battery.+ driver.VM', 'uno.5V driver.VCC'])
      expect(Object.keys(session.get().spec!.answers)).toHaveLength(2)
    }
    // Only one of the two is left, so the other's answer goes.
    take(session, [file('robot.txt', two.replace(/uno 5V +driver \+\n/, ''))], true)
    expect(joins()).toEqual(['battery.+ driver.VM'])
    expect(Object.values(session.get().spec!.answers)).toEqual(['VM'])
  })
  it('takes the place of every file with its name that it has the lines of', () => {
    const at = WALL_STOPPER.indexOf('## Wiring')
    const session = opened(WALL_STOPPER.slice(0, at))
    take(session, [file('robot.txt', WALL_STOPPER.slice(at))], true)
    expect(session.get().spec!.sources).toHaveLength(2)
    take(session, [file('robot.txt', WALL_STOPPER.replace('uno D5', 'uno D3'))], true)
    expect(session.get().spec!.sources.map((s) => s.file)).toEqual(['robot.txt'])
    expect(session.get().robot.wires.filter((w) => w.to === 'driver.PWMA').map((w) => w.from)).toEqual(['uno.D3'])
  })
  it('knows a file whose own name ends in a number', () => {
    const session = opened(WALL_STOPPER)
    for (let n = 0; n < 2; n++) take(session, [file('robot (2)', '## Wiring\nuno D3  sensor TRIG\n')], true)
    expect(session.get().spec!.sources.map((s) => s.file)).toEqual(['robot.txt', 'robot (2)'])
  })
  it('is one step to undo, with its sketch', () => {
    const session = opened(WALL_STOPPER, file('robot.ino', SKETCH(3)))
    const { robot } = addPart(session.get().robot, LIBRARY, LIBRARY.get('battery-4xaa')!, { port: 'base', to: 'chassis.deck', offset: [0, 0.03], turn: 0 })
    session.setRobot(robot)
    const note = take(session, [file('robot.txt', WALL_STOPPER.replace('chassis      Two-wheel chassis plate', 'chassis      Laser-cut plywood')), file('robot.ino', SKETCH(5))], true)
    expect(note).toContain('Undo brings them back.')
    expect(session.get().sketch).toBe(SKETCH(5))
    session.undo()
    expect(session.get().robot).toEqual(robot)
    expect(session.get().sketch).toBe(SKETCH(3))
    session.redo()
    expect(session.get().sketch).toBe(SKETCH(5))
    expect(session.get().robot.parts['battery-4xaa']).toBeUndefined()
  })
})

it('leaves what they added where it was when parts are numbered again', () => {
  const numbered = (l: string, r: string) => WALL_STOPPER.replace(/(left|right) wheel.*\n/g, '').replaceAll('left motor', l).replaceAll('right motor', r)
  const session = opened(numbered('motor 1', 'motor 2'))
  const outer = [['motor1', 'shaftLeft'], ['motor2', 'shaftRight']] as const
  let { robot } = session.get()
  const wheel = LIBRARY.get('wheel-tt')!
  for (const [motor, shaft] of outer) ({ robot } = addPart(robot, LIBRARY, wheel, { port: 'hub', to: `${motor}.${shaft}`, offset: [0, 0], turn: 0 }))
  session.setRobot(robot)
  const seen = () => session.get().robot.mounts.filter((m) => m.port.startsWith('wheel')).map((m) => m.to).sort()
  const was = seen()
  expect(was).toEqual(outer.map(([m, s]) => `${m}.${s}`))
  for (const [l, r, want] of [['motor 0', 'motor 1', ['motor0.shaftLeft', 'motor1.shaftRight']], ['motor 2', 'motor 1', ['motor1.shaftRight', 'motor2.shaftLeft']]] as const) {
    expect(take(session, [file('robot.txt', numbered(l, r))], true)).toBeNull()
    expect(seen()).toEqual([...want])
  }
})
