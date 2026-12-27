import { describe, expect, it } from 'vitest'
import { addPart, addWire, movePart, removePart, removeWire } from '../../src/app/build/robot.ts'
import { LIBRARY } from '../../src/parts/library.ts'
import { bring, compare, openPins, putAllBack, putBack } from '../../src/spec/compare.ts'
import { readLayout } from '../../src/spec/layout.ts'
import { settle, type Answers } from '../../src/spec/settle.ts'
import { shape, WALL_STOPPER } from './words.ts'

const read = (text: string, answers: Answers = {}) => settle(readLayout(text), LIBRARY, [], answers)
const plan = read(WALL_STOPPER)
const at = (words: string) => plan.findings.find((f) => f.text.includes(words))!
const off = (robot: typeof plan.robot) => plan.findings.filter((f) => compare(plan, robot, LIBRARY).marks.get(f.row) !== 'there').map((f) => [f.text, compare(plan, robot, LIBRARY).marks.get(f.row)])

describe('a robot beside its spec', () => {
  it('has every line on it to begin with', () => {
    expect(off(plan.robot)).toEqual([])
    expect(compare(plan, plan.robot, LIBRARY).extra).toEqual({ parts: [], wires: [] })
  })
  it('shows what was changed by hand', () => {
    const moved = movePart(plan.robot, LIBRARY, 'uno', { port: 'base', to: 'chassis.deck', offset: [-0.03, 0], turn: 0 })
    expect(off(moved)).toEqual([[at('uno          chassis deck').text, 'differs']])
    const cut = removeWire(plan.robot, plan.robot.wires[4]!)
    expect(off(cut)).toEqual([[at('uno 5V          driver VCC').text, 'missing']])
    expect(off(removePart(plan.robot, 'sensor')).map(([, mark]) => mark)).toEqual(['missing', 'missing', 'missing', 'missing', 'missing', 'missing'])
  })
  it('doesn’t mind another hole that’s the same inside the part', () => {
    const wire = plan.robot.wires.find((w) => w.to === 'sensor.GND')!
    expect(wire.from).toBe('uno.GND2')
    const other = addWire(removeWire(plan.robot, wire), LIBRARY, 'uno.GND3', 'sensor.GND')
    expect(off(other)).toEqual([])
    expect(compare(plan, other, LIBRARY).extra.wires).toEqual([])
  })
  it('shows what the spec doesn’t have', () => {
    const more = addPart(plan.robot, LIBRARY, LIBRARY.get('battery-4xaa')!, { port: 'base', to: 'chassis.deck', offset: [0, 0.03], turn: 0 }).robot
    const wired = addWire(more, LIBRARY, 'uno.D13', 'sensor.VCC')
    expect(compare(plan, wired, LIBRARY).extra).toEqual({ parts: ['battery-4xaa'], wires: [{ from: 'uno.D13', to: 'sensor.VCC' }] })
  })
  it('names the pins with no wire, until they’re joined', () => {
    const short = read(WALL_STOPPER.replace(/uno 5V +sensor VCC\n/, ''))
    expect(openPins(short, short.robot, LIBRARY)).toEqual([{ pin: 'sensor.VCC', name: 'Sensor VCC' }])
    expect(openPins(short, addWire(short.robot, LIBRARY, 'uno.5V', 'sensor.VCC'), LIBRARY)).toEqual([])
    expect(openPins(short, removePart(short.robot, 'sensor'), LIBRARY)).toEqual([])
    expect(openPins(plan, plan.robot, LIBRARY)).toEqual([])
  })
  it('puts a line back', () => {
    const moved = movePart(plan.robot, LIBRARY, 'uno', { port: 'base', to: 'chassis.deck', offset: [-0.03, 0], turn: 0 })
    expect(shape(putBack(moved, plan, at('uno          chassis deck'), LIBRARY))).toEqual(shape(plan.robot))
    let bare = removePart(plan.robot, 'sensor')
    expect(() => putBack(bare, plan, at('sensor TRIG'), LIBRARY)).toThrow('isn’t on the robot')
    bare = putBack(bare, plan, at('HC-SR04'), LIBRARY)
    for (const f of plan.findings.filter((x) => x.wire?.to.startsWith('sensor.'))) bare = putBack(bare, plan, f, LIBRARY)
    expect(shape(bare)).toEqual(shape(plan.robot))
  })
})

describe('putting everything back', () => {
  it('builds the whole robot from nothing, whatever order the lines are in', () => {
    const bare = { ...plan.robot, root: '', parts: {}, mounts: [], wires: [], firmware: {} }
    for (const lines of [plan.findings, plan.findings.toReversed()]) expect(shape(putAllBack(bare, plan, lines, LIBRARY))).toEqual(shape(plan.robot))
  })
  it('does what it can when something is in the way', () => {
    const swapped = { ...plan.robot, parts: { ...plan.robot.parts, driver: { part: 'uno-r3' } }, wires: [] }
    const next = putAllBack(swapped, plan, plan.findings, LIBRARY)
    expect(shape(next)).toEqual(shape(plan.robot))
  })
})

describe('one place for one part', () => {
  const HOLDS_ONE = 'chassis.front'
  const taken = (robot: typeof plan.robot) => robot.mounts.filter((m) => m.to === HOLDS_ONE).map((m) => m.port)
  // They took the sensor off, and put another of their own there.
  const other = addPart(removePart(plan.robot, 'sensor'), LIBRARY, LIBRARY.get('hc-sr04')!, { port: 'back', to: HOLDS_ONE, offset: [0, 0], turn: 0 })
  it('isn’t given to a second one by putting a line back', () => {
    expect(() => putBack(other.robot, plan, at('HC-SR04'), LIBRARY)).toThrow('is where that goes')
    expect(taken(putAllBack(other.robot, plan, plan.findings, LIBRARY))).toEqual([`${other.instance}.back`])
  })
  it('isn’t given to a second one by an answer', () => {
    const spec = WALL_STOPPER.replace('HC-SR04', 'L298N')
    const [before, after] = [read(spec), read(spec, { 'part sensor': 'hc-sr04' })]
    const mine = addPart(before.robot, LIBRARY, LIBRARY.get('hc-sr04')!, { port: 'back', to: HOLDS_ONE, offset: [0, 0], turn: 0 })
    const next = bring(mine.robot, before.robot, after.robot, LIBRARY)
    expect(taken(next)).toEqual([`${mine.instance}.back`])
    // The spec's own says it isn't on the robot, and so do its wires.
    expect(compare(after, next, LIBRARY).marks.get(after.findings.find((f) => f.kind === 'part' && f.text.startsWith('sensor'))!.row)).toBe('missing')
    expect(next.wires.some((w) => w.to.startsWith('sensor.'))).toBe(false)
  })
  it('can still swap two over', () => {
    const swapped = { ...plan.robot, mounts: plan.robot.mounts.map((m) => ({ ...m, to: m.to === 'chassis.motorLeft' ? 'chassis.motorRight' : m.to === 'chassis.motorRight' ? 'chassis.motorLeft' : m.to })) }
    expect(() => putBack(swapped, plan, at('left motor   chassis'), LIBRARY)).toThrow('Right motor is where that goes')
    expect(shape(putAllBack(swapped, plan, plan.findings, LIBRARY))).toEqual(shape(plan.robot))
  })
  it('goes for the board as well', () => {
    const spec = WALL_STOPPER.replace('Arduino Uno R3', 'some clone')
    const [before, after] = [read(spec), read(spec, { 'part uno': 'uno-r3' })]
    const mine = addPart(before.robot, LIBRARY, LIBRARY.get('uno-r3')!, { port: 'base', to: 'chassis.deck', offset: [-0.035, 0], turn: 0 })
    const next = bring(mine.robot, before.robot, after.robot, LIBRARY)
    expect(Object.values(next.parts).filter((p) => p.part === 'uno-r3')).toHaveLength(1)
    expect(next.parts[mine.instance]).toBeDefined()
    expect(() => putBack(next, after, after.findings.find((f) => f.text.includes('some clone'))!, LIBRARY)).toThrow('one board')
  })
})

describe('an answer', () => {
  const spec = WALL_STOPPER.replace('TB6612FNG', 'L298N')
  const [before, after] = [read(spec), read(spec, { 'part driver': 'tb6612fng' })]
  it('adds the part, its place and its wires', () => {
    expect(shape(bring(before.robot, before.robot, after.robot, LIBRARY))).toEqual(shape(plan.robot))
  })
  it('leaves alone what was done by hand since', () => {
    const moved = movePart(before.robot, LIBRARY, 'uno', { port: 'base', to: 'chassis.deck', offset: [-0.03, 0], turn: 0 })
    const byHand = removePart(moved, 'caster')
    const next = bring(byHand, before.robot, after.robot, LIBRARY)
    expect(next.parts.driver?.part).toBe('tb6612fng')
    expect(next.parts.caster).toBeUndefined()
    expect(next.mounts.find((m) => m.port === 'uno.base')!.offset).toEqual([-0.03, 0])
    expect(next.wires).toHaveLength(plan.robot.wires.length)
  })
  it('can’t leave anything hanging in the air', () => {
    const gone = removePart(before.robot, 'leftMotor')
    expect(gone.parts.leftWheel).toBeUndefined()
    const next = bring(gone, before.robot, after.robot, LIBRARY)
    expect(next.parts.driver).toBeDefined()
    expect(next.wires.some((w) => w.to.startsWith('leftMotor.'))).toBe(false)
  })
  it('taken back takes the part off again', () => {
    expect(shape(bring(after.robot, after.robot, before.robot, LIBRARY))).toEqual(shape(before.robot))
  })
})

describe('a spec made to be slow', () => {
  it('is still read in good time', () => {
    const parts = Array.from({ length: 118 }, (_, i) => `sensor ${i}   HC-SR04`).join('\n')
    const wires = Array.from({ length: 1200 }, (_, i) => `sensor ${i % 118} VCC and more words here   thing ${i} pin ${i}`).join('\n')
    const start = performance.now()
    read(`## Parts\nchassis   Two-wheel chassis\nuno   Arduino Uno\n${parts}\n## Wiring\n${wires}`)
    const took = performance.now() - start
    const again = performance.now()
    read(`## Parts\nchassis   Two-wheel chassis\n${parts}\n## Where things go\n${Array.from({ length: 118 }, (_, i) => `sensor ${i}   on chassis deck`).join('\n')}`)
    // Under a second on a busy laptop, with room to spare for a slower one.
    expect(took).toBeLessThan(6000)
    expect(performance.now() - again).toBeLessThan(6000)
  })
})
