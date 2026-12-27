// A tick says the robot is what the line says, all of it. Each of these once had a tick it hadn't earned.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { TaskFile } from '../../src/core/format.ts'
import { LIBRARY } from '../../src/parts/library.ts'
import { readLayout } from '../../src/spec/layout.ts'
import { matchPart, matchPin } from '../../src/spec/match.ts'
import { settle, type Answers } from '../../src/spec/settle.ts'
import { draftFrom, readCsv } from '../../src/spec/sheet.ts'
import { planFor, withSources, type Source } from '../../src/spec/spec.ts'
import { WALL_STOPPER } from './words.ts'

const TASKS = ['open-floor', 'stop-before-wall'].map((id) => TaskFile.parse(JSON.parse(readFileSync(`tasks/${id}.json`, 'utf8'))))
const read = (text: string, answers: Answers = {}) => settle(readLayout(text), LIBRARY, TASKS, answers)
const sheet = (text: string) => settle(draftFrom(null, [{ name: null, rows: readCsv(text) }]), LIBRARY, TASKS)
type Plan = ReturnType<typeof read>
const line = (plan: Plan, words: string, kind?: string) => plan.findings.find((f) => f.text.includes(words) && (!kind || f.kind === kind))!
const kinds = (plan: Plan) => Object.values(plan.robot.parts).map((p) => p.part)
const mount = (plan: Plan, instance: string) => plan.robot.mounts.find((m) => m.port.startsWith(`${instance}.`))
const swap = (was: string, now: string, answers?: Answers) => read(WALL_STOPPER.replace(was, now), answers)

describe('a part', () => {
  const says = (s: string) => {
    const { state, part, count } = matchPart(s, LIBRARY)
    return [state, part?.id ?? null, count]
  }
  it('comes as many times as it says', () => {
    expect(says('3 x TT motor')).toEqual(['ok', 'tt-motor', 3])
    expect(says('6 TT motors')).toEqual(['ok', 'tt-motor', 6])
    expect(says('2 x 2 x 18650')).toEqual(['ok', 'battery-2s-18650', 2])
    expect(says('2 x 18650')).toEqual(['ok', 'battery-2s-18650', 1])
    expect(says('TT motor, 3-6 V')).toEqual(['ok', 'tt-motor', 1])
    expect(says('4 x AA alkaline')).toEqual(['ok', 'battery-4xaa', 1])
  })
  it('isn’t the only one in the line when the line names another', () => {
    for (const [s, part, rest] of [
      ['2WD chassis with motors and wheels', 'chassis-2wd', 'motors and wheels'], ['TT motor with 63 mm wheel', 'tt-motor', '63 mm wheel'], ['arm turret with base servo', 'arm-turret', 'base servo'],
    ] as const) {
      expect(says(s), s).toEqual(['check', part, 1])
      expect(matchPart(s, LIBRARY).note, s).toContain(`“${rest}”`)
    }
  })
  it('isn’t counted by its volts', () => {
    const plan = swap('2 x 18650', '9 V battery', { 'part battery': 'battery-4xaa' })
    expect(kinds(plan).filter((p) => p === 'battery-4xaa')).toHaveLength(1)
  })
})

describe('a spreadsheet', () => {
  const HEAD = 'Ref,Part,Description,Mounted on\nCH,Two-wheel chassis,,base\n'
  it('uses a description as well as a name', () => {
    expect(line(sheet(`${HEAD}M1,TT motor,1:120 12 V,CH motor left`), 'TT motor')).toMatchObject({ state: 'check', note: 'Ours is the TT gear motor, 1:48. The spec also says “1:120 12”, so it may be a different one.' })
    expect(line(sheet(`${HEAD}A1,Arduino Uno,R4 Minima,"CH deck, 35 mm back"`), 'Arduino')).toMatchObject({ state: 'check', note: 'Ours is the Arduino Uno R3. The spec also says “r4 minima”, so it may be a different one.' })
    expect(line(sheet(`${HEAD}M1,TT motor,yellow gear motor 1:48,CH motor left`), 'TT motor')).toMatchObject({ state: 'ok', note: null })
  })
  it('names a filled-in column it didn’t use', () => {
    const plan = sheet('Ref,Part,Mounted on,Back (mm),Height (mm),Price\nCH,Two-wheel chassis,base,,,4.00\nA1,Arduino Uno,CH deck,35,12,20.00')
    expect(line(plan, 'Arduino')).toMatchObject({ state: 'check', note: 'Nothing was done with “Height (mm): 12”.' })
    expect(line(plan, 'chassis')).toMatchObject({ state: 'ok' })
  })
  it('never takes a distance from an edge for one from the middle', () => {
    const plan = sheet('Ref,Part,Mounted on,Distance from left edge (mm),Distance from back edge (mm)\nCH,Two-wheel chassis,base,,\nA1,Arduino Uno,CH deck,40,30')
    expect(line(plan, 'Arduino').note).toContain('“Distance from left edge (mm): 40, Distance from back edge (mm): 30”')
  })
  it('points out what’s noted beside a wire', () => {
    const plan = read(WALL_STOPPER.replace(/## Wiring[\s\S]*## Test/, '## Wiring\n| From | Pin | To | Pin | Notes |\n|---|---|---|---|---|\n| sensor | TRIG | uno | D12 | not fitted |\n| sensor | ECHO | uno | D11 | |\n\n## Test'))
    expect(line(plan, 'TRIG')).toMatchObject({ state: 'check', note: 'Nothing was done with “Notes: not fitted”.' })
    expect(line(plan, 'ECHO')).toMatchObject({ state: 'ok', note: null })
  })
})

describe('a place', () => {
  it('on one side is never taken for the other', () => {
    const plan = read('## Parts\nchassis  two-wheel chassis\nfront left motor  TT motor\nrear left motor  TT motor\n## Where things go\nfront left motor  chassis\nrear left motor  chassis')
    expect(mount(plan, 'frontLeftMotor')?.to).toBe('chassis.motorLeft')
    expect(line(plan, 'rear left motor  chassis')).toMatchObject({ state: 'ask', note: 'The only place left on the chassis for the rear left motor is motor right.' })
  })
  it('for one part counts for more than one for them all', () => {
    const PARTS = '## Parts\nchassis  two-wheel chassis\nM1  TT motor\nM2  TT motor\n## Where things go\n'
    for (const text of ['M1: chassis, motor right\nM2: chassis, motor left\nmotors: chassis', 'motors: chassis\nM1: chassis, motor right\nM2: chassis, motor left']) {
      const plan = read(PARTS + text)
      expect([mount(plan, 'm1')?.to, mount(plan, 'm2')?.to], text).toEqual(['chassis.motorRight', 'chassis.motorLeft'])
      expect(line(plan, 'motors: chassis')).toMatchObject({ state: 'check' })
    }
  })
  it('goes to each of two parts with one name, in turn', () => {
    const plan = read('## Parts\nchassis  two-wheel chassis\nmotor  TT motor\nmotor  TT motor\n## Where things go\nmotor: chassis, motor right\nmotor: chassis, motor left')
    expect([mount(plan, 'motor')?.to, mount(plan, 'motor2')?.to ?? mount(plan, 'motor-2')?.to]).toEqual(['chassis.motorRight', 'chassis.motorLeft'])
  })
  it('on the left motor isn’t on the right one', () => {
    expect(mount(swap('left motor, left shaft', 'left motor, right shaft'), 'leftWheel')?.to).toBe('leftMotor.shaftRight')
  })
  const uno = (says: string) => {
    const plan = swap('uno          chassis deck, 35 mm back', `uno          ${says}`)
    return { ...mount(plan, 'uno')!, f: line(plan, says) }
  }
  it('is as far along as it says', () => {
    expect(uno('chassis deck, .5 cm back')).toMatchObject({ offset: [-0.005, 0], f: { state: 'ok' } })
    expect(uno('chassis deck, 3,5 cm back')).toMatchObject({ offset: [-0.035, 0], f: { state: 'ok' } })
    expect(uno('chassis deck, 1 1/2 in back')).toMatchObject({ offset: [-0.0381, 0], f: { state: 'ok' } })
    expect(uno('chassis deck, -35 mm back').f).toMatchObject({ state: 'check', note: 'Took “-35 mm back” to be 35 mm the other way.' })
    expect(uno('on the chassis, 35 mm back, turned 180')).toMatchObject({ to: 'chassis.deck', offset: [-0.035, 0], turn: 180 })
  })
  it('in the air is one nothing here can hold', () => {
    expect(uno('10 mm above the chassis deck, 35 mm back')).toMatchObject({ offset: [-0.035, 0], f: { state: 'check', unlike: true, note: 'Nothing here holds it 10 mm off, so it’s right on it.' } })
    expect(uno('15 mm above the chassis deck').f).toMatchObject({ state: 'check', unlike: true })
  })
  it('that can’t face that way says so', () => {
    const plan = swap('sensor       chassis front', 'sensor       chassis front, facing backwards')
    expect(line(plan, 'facing backwards')).toMatchObject({ state: 'check', unlike: true, note: 'It can’t face back there.' })
  })
  it('turns the way it says, and says so when it had to guess', () => {
    expect(uno('chassis deck, 35 mm back, turned 90 clockwise')).toMatchObject({ turn: 270, f: { state: 'ok' } })
    expect(uno('chassis deck, 35 mm back, turned clockwise by 90 degrees')).toMatchObject({ turn: 270, f: { state: 'ok' } })
    expect(uno('chassis deck, 35 mm back, turned 90')).toMatchObject({ turn: 90, f: { state: 'check', note: 'Took “turned 90” to be anticlockwise, seen from above.' } })
    expect(uno('chassis deck, 35 mm back, turned 180')).toMatchObject({ turn: 180, f: { state: 'ok' } })
    // Underneath, seen from above is the other way round.
    const battery = swap('under the chassis, 5 mm back', 'under the chassis, 5 mm back, turned 90')
    expect(mount(battery, 'battery')?.turn).toBe(270)
  })
})

describe('a pin', () => {
  const [uno, driver] = [LIBRARY.get('uno-r3')!, LIBRARY.get('tb6612fng')!]
  it('is an analog one if it says so, however that’s spelled', () => {
    for (const s of ['analogue 5', 'analog 5', 'analog pin 5', 'analogue input 5', 'A5']) expect(matchPin(s, uno), s).toMatchObject({ state: 'ok', pin: 'A5' })
  })
  it('is asked about when a part has two supplies', () => {
    for (const s of ['power', '+', 'supply', 'positive']) expect(matchPin(s, driver), s).toMatchObject({ state: 'ask', pin: null })
    expect(matchPin('VCC', driver).pin).toBe('VCC')
    expect(matchPin('motor power', driver).pin).toBe('VM')
  })
  it('belongs to the part its list is about before the board', () => {
    const wires = (text: string) => {
      const plan = read(WALL_STOPPER.replace(/## Wiring[\s\S]*## Test/, `## Wiring\n${text}\n\n## Test`))
      return plan.robot.wires.map((w) => `${w.from} ${w.to}`)
    }
    expect(wires('### Battery\npositive -> uno VIN\nnegative -> driver GND')).toEqual(['battery.+ uno.VIN', 'battery.- driver.GND'])
    expect(wires('Battery: positive -> uno VIN, negative -> driver GND')).toEqual(['battery.+ uno.VIN', 'battery.- driver.GND'])
    expect(wires('Left motor: AO1 -> +, AO2 -> -')).toEqual(['driver.AO1 leftMotor.M+', 'driver.AO2 leftMotor.M-'])
    expect(wires('### Sensor\nVCC -> 5V\nGND -> GND\n12 -> TRIG')).toEqual(['sensor.VCC uno.5V', 'sensor.GND uno.GND', 'uno.D12 sensor.TRIG'])
  })
})

it('an answer about a line without a name goes when the lines do', () => {
  const csv = (driver: string): Source => ({ kind: 'written', file: 'bom.csv', draft: draftFrom(null, [{ name: null, rows: readCsv(`Part,Mounted on\nTwo-wheel chassis,base\n${driver},chassis deck`) }]) })
  const first = withSources(null, [csv('TB6621 driver')], LIBRARY, TASKS)
  const asked = planFor(first.sources, LIBRARY, TASKS, {}).plan.findings.find((f) => f.state === 'ask')!
  const answered = { ...first, answers: { [asked.question!.key]: 'tb6612fng' } }
  expect(kinds(planFor(answered.sources, LIBRARY, TASKS, answered.answers).plan)).toContain('tb6612fng')
  const fixed = withSources(answered, [csv('L298N motor driver')], LIBRARY, TASKS)
  expect(kinds(planFor(fixed.sources, LIBRARY, TASKS, fixed.answers).plan)).not.toContain('tb6612fng')
})
