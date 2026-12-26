import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { assemble } from '../core/assembly.ts'
import { RobotFile } from '../core/format.ts'
import { LIBRARY } from '../parts/library.ts'
import wallStopper from '../../examples/wall-stopper/robot.json' with { type: 'json' }
import { checkWiring } from './check.ts'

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
  expect(check({ ...cut('uno.VIN'), wires: [...cut('uno.VIN').wires, { from: 'battery.+', to: 'uno.5V' }] })).toEqual([])
})
it('warns about a part with no power or no ground, at the pin that needs it', () => {
  expect(check(cut('driver.VM'))).toEqual([{ severity: 'warning', pins: ['driver.VM'], message: 'The TB6612FNG motor driver has nothing on VM, so it can’t work.' }])
  expect(check(cut('sensor.GND'))).toEqual([{ severity: 'warning', pins: ['sensor.GND'], message: 'The HC-SR04 distance sensor has nothing on GND. Join it to the ground of what it talks to.' }])
})
it('warns about a signal between parts that share no ground', () => {
  const robot = { ...wallStopper, parts: { ...wallStopper.parts, spare: { part: 'battery-4xaa' } }, mounts: [...wallStopper.mounts, { port: 'spare.base', to: 'chassis.deck' }], wires: [...cut('sensor.GND', 'sensor.VCC').wires, { from: 'spare.-', to: 'sensor.GND' }, { from: 'spare.+', to: 'sensor.VCC' }] }
  expect(check(robot)).toEqual([{ severity: 'warning', pins: ['sensor.GND', 'uno.GND'], message: 'The HC-SR04 distance sensor and the Arduino Uno R3 share no ground, so the signals between them mean nothing. Join their grounds.' }])
})

it('names both ends of a shorted battery', () => {
  const robot = RobotFile.parse({ ...wallStopper, wires: [...wallStopper.wires, { from: 'uno.VIN', to: 'uno.GND2' }] })
  expect(checkWiring(assemble(robot, LIBRARY))).toMatchObject([{ severity: 'fault', pins: ['battery.+', 'battery.-'] }])
})
