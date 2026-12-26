// What a wire carries, in colours and words.
import { describe, expect, it } from 'vitest'
import { RobotFile } from '../../src/core/format.ts'
import { LIBRARY } from '../../src/parts/library.ts'
import { addWire } from '../../src/app/build/robot.ts'
import { CARRIES, colorsOf, pinName, wiresAt } from '../../src/app/build/wires.ts'
import { readJson } from '../bench.ts'

const shipped = RobotFile.parse(readJson('examples/wall-stopper/robot.json'))
/** The same robot with every colour left to us. */
const plain: RobotFile = { ...shipped, wires: shipped.wires.map(({ from, to }) => ({ from, to })) }
const colorOf = (robot: RobotFile, from: string, to: string) => colorsOf(robot, LIBRARY)[robot.wires.findIndex((w) => w.from === from && w.to === to)]

describe('colours', () => {
  it('say what a wire carries', () => {
    expect(colorOf(plain, 'battery.+', 'uno.VIN')).toBe(CARRIES.supply)
    expect(colorOf(plain, 'battery.-', 'driver.GND')).toBe(CARRIES.ground)
    expect(colorOf(plain, 'uno.GND2', 'sensor.GND')).toBe(CARRIES.ground)
    expect(colorOf(plain, 'uno.5V', 'sensor.VCC')).toBe(CARRIES.board)
    expect(colorOf(plain, 'driver.AO1', 'leftMotor.M+')).toBe(CARRIES.motor[0])
    expect(colorOf(plain, 'driver.AO2', 'leftMotor.M-')).toBe(CARRIES.motor[1])
  })
  it('tell neighbouring signals apart', () => {
    const signals = ['PWMA', 'AIN1', 'AIN2', 'PWMB', 'BIN1', 'BIN2'].map((pin) => colorOf(plain, shipped.wires.find((w) => w.to === `driver.${pin}`)!.from, `driver.${pin}`)!)
    expect(new Set(signals).size).toBe(6)
  })
  it('don’t change for other wires when one is added or taken out', () => {
    const before = colorOf(plain, 'uno.D5', 'driver.PWMA')
    const less = { ...plain, wires: plain.wires.filter((w) => w.from !== 'uno.D4') }
    expect(colorOf(less, 'uno.D5', 'driver.PWMA')).toBe(before)
    expect(colorOf(addWire(plain, LIBRARY, 'uno.A0', 'uno.D3'), 'uno.D5', 'driver.PWMA')).toBe(before)
  })
  it('are the person’s own if they chose one', () => {
    expect(colorsOf(shipped, LIBRARY)).toEqual(shipped.wires.map((w) => w.color))
  })
})

describe('words', () => {
  it('name a pin by its part', () => {
    expect(pinName(shipped, LIBRARY, 'uno.D5')).toBe('Arduino Uno R3 D5')
    expect(pinName(shipped, LIBRARY, 'leftMotor.M+')).toBe('Left motor M+')
  })
  it('find every wire on a pin, from either end', () => {
    expect(wiresAt(shipped, 'battery.+').map((w) => w.other)).toEqual(['uno.VIN', 'driver.VM'])
    expect(wiresAt(shipped, 'driver.VM').map((w) => w.other)).toEqual(['battery.+'])
  })
})
