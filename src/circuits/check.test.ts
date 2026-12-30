import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { assemble } from '../core/assembly.ts'
import { RobotFile } from '../core/format.ts'
import { LIBRARY } from '../parts/library.ts'
import wallStopper from '../../examples/wall-stopper/robot.json' with { type: 'json' }
import { checkWiring, unwired } from './check.ts'

const check = (robot: object) => checkWiring(assemble(RobotFile.parse(robot), LIBRARY))
/** The wall stopper without some of its wires. */
const cut = (...pins: string[]) => ({ ...wallStopper, wires: wallStopper.wires.filter((w) => !pins.includes(w.from) && !pins.includes(w.to)) })

it('finds nothing wrong with the robots we ship, or with one that isn’t wired yet', () => {
  for (const id of ['wall-stopper', 'brown-out', 'pick-up-wood', 'pick-up-can']) expect([id, check(JSON.parse(readFileSync(`examples/${id}/robot.json`, 'utf8')))]).toEqual([id, []])
  expect(check({ ...wallStopper, wires: [] })).toEqual([])
})

it('warns about a board with nothing to run on', () => {
  expect(check(cut('uno.VIN'))).toEqual([{ severity: 'warning', pins: ['uno.VIN'], message: 'The Arduino Uno R3 has no power. Wire a battery’s + to VIN.' }])
})
it('counts a 5 V pin fed from outside as power for the board', () => {
  const fed = { ...wallStopper.parts, supply: { part: 'supply-5v-10a' } }
  expect(check({ ...wallStopper, parts: fed, mounts: [...wallStopper.mounts, { port: 'supply.base', to: 'chassis.deck' }], wires: [...cut('uno.VIN').wires, { from: 'supply.+', to: 'uno.5V' }, { from: 'supply.-', to: 'uno.GND' }] })).toEqual([])
})
it('warns about a part with no power or no ground, at the pin that needs it', () => {
  expect(check(cut('driver.VM'))).toEqual([{ severity: 'warning', pins: ['driver.VM'], message: 'The TB6612FNG motor driver has nothing on VM, so it can’t work.' }])
  expect(check(cut('sensor.GND'))).toEqual([{ severity: 'warning', pins: ['sensor.GND'], message: 'The HC-SR04 distance sensor has nothing on GND. Join it to the ground of what it talks to.' }])
})
it('warns about a signal between parts that share no ground', () => {
  const robot = { ...wallStopper, parts: { ...wallStopper.parts, spare: { part: 'supply-5v-10a' } }, mounts: [...wallStopper.mounts, { port: 'spare.base', to: 'chassis.deck' }], wires: [...cut('sensor.GND', 'sensor.VCC').wires, { from: 'spare.-', to: 'sensor.GND' }, { from: 'spare.+', to: 'sensor.VCC' }] }
  expect(check(robot)).toEqual([{ severity: 'warning', pins: ['sensor.GND', 'uno.GND'], message: 'The HC-SR04 distance sensor and the Arduino Uno R3 share no ground, so the signals between them mean nothing. Join their grounds.' }])
})

it('names both ends of a shorted battery', () => {
  const robot = RobotFile.parse({ ...wallStopper, wires: [...wallStopper.wires, { from: 'uno.VIN', to: 'uno.GND2' }] })
  expect(checkWiring(assemble(robot, LIBRARY))).toMatchObject([{ severity: 'fault', pins: ['battery.+', 'battery.-'] }])
})

it('lists parts with nothing wired to them yet, which is no mistake', () => {
  const all = (r: object) => unwired(assemble(RobotFile.parse(r), LIBRARY))
  expect(all(wallStopper)).toEqual([])
  expect(all(cut('leftMotor.M+', 'leftMotor.M-'))).toEqual(['leftMotor'])
  expect(all({ ...wallStopper, wires: [] })).toEqual(['leftMotor', 'rightMotor', 'battery', 'uno', 'driver', 'sensor'])
})

describe('what would do damage', () => {
  const wires = (wires: object[], more: object = {}) => check({ ...wallStopper, ...more, wires }).filter((p) => p.severity === 'fault')
  const plus = (from: string, to: string) => wires([...wallStopper.wires, { from, to }])
  /** Every wire on the battery's + moved to its -, and the other way round. */
  const other: Record<string, string> = { 'battery.+': 'battery.-', 'battery.-': 'battery.+' }

  it('a battery the wrong way round, said once and at the battery', () => {
    expect(wires(wallStopper.wires.map((w) => ({ from: other[w.from] ?? w.from, to: other[w.to] ?? w.to })))).toEqual([
      { severity: 'fault', pins: ['battery.+', 'battery.-'], message: 'The 2 x 18650 battery pack is the wrong way round: its + goes to ground. Swap its two wires.' },
    ])
  })
  it('one part the wrong way round, even on the board’s own 5 V', () => {
    expect(wires([...cut('sensor.VCC', 'sensor.GND').wires, { from: 'sensor.VCC', to: 'uno.GND' }, { from: 'sensor.GND', to: 'uno.5V' }])).toEqual([
      { severity: 'fault', pins: ['sensor.GND', 'sensor.VCC'], message: 'The HC-SR04 distance sensor is the wrong way round: its GND is on the + side. Swap GND and VCC.' },
    ])
  })
  it('more volts than a pin takes, on every part that gets them', () => {
    const at = (from: string, to: string) => plus(from, to).map((p) => p.pins.join())
    expect(at('battery.+', 'uno.5V')).toEqual(expect.arrayContaining(['uno.5V', 'driver.VCC', 'sensor.VCC']))
    expect(plus('battery.+', 'uno.D3')).toEqual([{ severity: 'fault', pins: ['uno.D3'], message: 'The Arduino Uno R3 would get 8.0 V on D3, which takes 5.5 V at most. Remove the wire, or take it to 5V.' }])
  })
  it('a little too much is only a warning', () => {
    const four = { ...wallStopper.parts, battery: { part: 'battery-4xaa' } }
    expect(check({ ...wallStopper, parts: four, wires: [...cut('uno.VIN', 'sensor.VCC', 'driver.VCC').wires, { from: 'battery.+', to: 'uno.5V' }] }).filter((p) => /6\.4 V/.test(p.message))).toMatchObject([{ severity: 'warning', pins: ['uno.5V'] }])
  })
  it('two batteries in a row add up', () => {
    const parts = { ...wallStopper.parts, second: { part: 'battery-2s-18650' } }
    const mounts = [...wallStopper.mounts, { port: 'second.base', to: 'chassis.deck' }]
    const row = [...cut('battery.-').wires, ...wallStopper.wires.filter((w) => w.from === 'battery.-' || w.to === 'battery.-').map((w) => ({ from: 'second.-', to: w.from === 'battery.-' ? w.to : w.from })), { from: 'second.+', to: 'battery.-' }]
    expect(wires(row, { parts, mounts })).toMatchObject([{ pins: ['driver.VM'], message: 'The TB6612FNG motor driver would get 16.1 V on VM, which takes 13.5 V at most. Use a battery with a lower voltage.' }])
  })
  it('two that differ, side by side', () => {
    const parts = { ...wallStopper.parts, second: { part: 'supply-5v-10a' } }
    const mounts = [...wallStopper.mounts, { port: 'second.base', to: 'chassis.deck' }]
    expect(wires([...wallStopper.wires, { from: 'second.+', to: 'battery.+' }, { from: 'second.-', to: 'battery.-' }], { parts, mounts })).toMatchObject([{ severity: 'fault', pins: ['second.+'] }])
  })
  it('a motor on a pin of the board, but not one on a driver', () => {
    expect(wires([...cut('leftMotor.M+', 'leftMotor.M-').wires, { from: 'leftMotor.M+', to: 'uno.D3' }, { from: 'leftMotor.M-', to: 'uno.GND' }])).toEqual([
      { severity: 'fault', pins: ['uno.D3', 'leftMotor.M+'], message: 'The Left motor is straight on D3, which gives 0.04 A at most. It takes 1.5 A to start, so it needs a motor driver.' },
    ])
  })
  it('5 V joined to ground, and a driver’s outputs joined to each other, to ground or to the battery', () => {
    expect(plus('uno.5V', 'uno.GND2')).toMatchObject([{ severity: 'fault', pins: ['uno.5V', 'uno.GND'] }])
    expect(plus('driver.AO1', 'driver.AO2')).toMatchObject([{ severity: 'fault', pins: ['driver.AO1', 'driver.AO2'] }])
    expect(plus('driver.BO1', 'uno.GND')).toMatchObject([{ severity: 'fault', pins: ['driver.BO1'] }])
    expect(plus('driver.BO1', 'battery.+')).toMatchObject([{ severity: 'fault', pins: ['driver.BO1'] }])
  })
  it('too much for a servo', () => {
    const arm = JSON.parse(readFileSync('examples/pick-up-wood/robot.json', 'utf8'))
    const [supply] = Object.entries(arm.parts).find(([, p]) => (p as { part: string }).part === 'supply-5v-10a')!
    const servos = check({ ...arm, parts: { ...arm.parts, [supply]: { part: 'battery-2s-18650' } } }).filter((p) => p.severity === 'fault')
    expect(servos.length).toBeGreaterThan(2)
    expect(servos.every((p) => /would get 8\.0 V/.test(p.message))).toBe(true)
  })
})
