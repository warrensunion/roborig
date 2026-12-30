// Each part against its datasheet or a hand calculation.
import { describe, expect, it } from 'vitest'
import { FLYWHEEL_INERTIA, emptyRoom, rig, supplyOf } from '../../../tests/bench.ts'
import { TaskFile } from '../../core/format.ts'
import { gearmotorConstants } from './dc-gearmotor.ts'
import { bridgeState } from './mosfet-dual-bridge.ts'

const RPM = (2 * Math.PI) / 60
const within = (actual: number, expected: number, percent: number) => {
  expect(actual, `${actual} should be within ${percent}% of ${expected}`).toBeGreaterThan(expected * (1 - percent / 100))
  expect(actual, `${actual} should be within ${percent}% of ${expected}`).toBeLessThan(expected * (1 + percent / 100))
}

const motorOn = (wires: [string, string][], loaded: boolean, extra: Partial<Parameters<typeof rig>[0]> = {}) => rig({
  parts: { motor: 'tt-motor', supply: 'supply', ...(loaded ? { flywheel: 'flywheel' } : {}), ...extra.parts },
  mounts: [['motor.top', 'bench.motor'], ['supply.base', 'bench.top'], ...(loaded ? [['flywheel.hub', 'motor.shaftLeft'] as [string, string]] : []), ...(extra.mounts ?? [])],
  wires, extra: extra.extra, firmware: extra.firmware,
})
const direct: [string, string][] = [['supply.+', 'motor.M+'], ['supply.-', 'motor.M-']]

describe('TT motor (Adafruit 3777 at 6 V)', () => {
  it('reaches 250 rpm and draws 0.16 A with nothing on the shaft', async () => {
    const sim = await motorOn(direct, false)
    sim.run(1.5)
    within(sim.probe('motor.speed'), 250 * RPM, 1)
    within(sim.probe('motor.amps'), 0.16, 2)
    sim.dispose()
  })

  it('draws 1.5 A and turns a held shaft with 0.0785 N·m', async () => {
    const sim = await motorOn(direct, true)
    sim.run(0.1)
    within(sim.probe('motor.amps'), 1.5, 1)
    const before = sim.physics.jointSpeed('motor.shaft')
    sim.run(0.1)
    within(((sim.physics.jointSpeed('motor.shaft') - before) / 0.1) * FLYWHEEL_INERTIA, 0.0785, 3)
    sim.dispose()
  })

  it('runs backwards at the same speed when its wires are swapped', async () => {
    const sim = await motorOn([['supply.+', 'motor.M-'], ['supply.-', 'motor.M+']], false)
    sim.run(1.5)
    within(-sim.probe('motor.speed'), 250 * RPM, 1)
    sim.dispose()
  })

  it('does nothing when only one wire is connected', async () => {
    const sim = await motorOn([['supply.+', 'motor.M+']], false)
    sim.run(0.2)
    expect(Math.abs(sim.probe('motor.speed'))).toBeLessThan(1e-3)
    sim.dispose()
  })

  it('refuses datasheet figures that would need a gearbox to add energy', () => {
    // TowerPro prints 11 kgf·cm, 0.14 s/60° and 1.4 A for the MG996R at 6 V. That stall current cannot be right.
    expect(() => gearmotorConstants({ ratedVolts: 6, noLoadSpeed: 7.48, noLoadAmps: 0.17, stallAmps: 1.4, stallTorque: 1.08 })).toThrow(/efficient/)
  })
})

describe('TB6612FNG', () => {
  it('follows the control table in the datasheet', () => {
    const [H, L] = [true, false]
    const table: [boolean, boolean, boolean, boolean, string][] = [
      [H, H, H, H, 'low low'], [H, H, L, H, 'low low'],
      [L, H, H, H, 'low high'], [L, H, L, H, 'low low'],
      [H, L, H, H, 'high low'], [H, L, L, H, 'low low'],
      [L, L, H, H, 'off off'], [H, L, H, L, 'off off'],
    ]
    for (const [in1, in2, pwm, standby, out] of table) expect(bridgeState(in1, in2, pwm, standby).join(' ')).toBe(out)
  })

  it('costs a stalled motor its 0.5 Ω: 1.33 A instead of 1.5 A at 6 V', async () => {
    const sim = await motorOn([
      ['supply.+', 'driver.VM'], ['supply.-', 'driver.GND'], ['logic.+', 'driver.VCC'], ['logic.-', 'driver.GND'],
      ['logic.+', 'driver.AIN1'], ['logic.-', 'driver.AIN2'], ['logic.+', 'driver.PWMA'], ['logic.+', 'driver.STBY'],
      ['driver.AO1', 'motor.M+'], ['driver.AO2', 'motor.M-'],
    ], true, { parts: { driver: 'tb6612fng', logic: 'logic' }, mounts: [['driver.base', 'bench.top'], ['logic.base', 'bench.top']], extra: [{ ...supplyOf(5), id: 'logic' }] })
    sim.run(0.1)
    within(sim.probe('motor.amps'), 6 / 4.5, 1)
    sim.dispose()
  })

  it('at half duty brakes between pulses, so speed follows the average voltage', async () => {
    const sim = await motorOn([
      ['supply.+', 'driver.VM'], ['supply.-', 'driver.GND'], ['logic.+', 'uno.VIN'], ['logic.-', 'uno.GND'], ['supply.-', 'uno.GND'],
      ['uno.5V', 'driver.VCC'], ['uno.D4', 'driver.AIN1'], ['uno.D2', 'driver.AIN2'], ['uno.D10', 'driver.PWMA'], ['uno.D7', 'driver.STBY'],
      ['driver.AO1', 'motor.M+'], ['driver.AO2', 'motor.M-'],
    ], false, { parts: { driver: 'tb6612fng', logic: 'logic', uno: 'uno-r3' }, mounts: [['driver.base', 'bench.top'], ['logic.base', 'bench.top'], ['uno.base', 'bench.top']], extra: [{ ...supplyOf(9), id: 'logic' }], firmware: 'half-speed' })
    sim.run(1.5)
    // Average current is the 0.16 A that friction needs, so back-EMF = 0.5 × 6 V - 0.16 A × 4.5 Ω.
    const k = (6 - 0.16 * 4) / (250 * RPM)
    within(sim.probe('motor.speed'), (3 - 0.16 * 4.5) / k, 2)
    sim.dispose()
  })
})

describe('4 x AA pack', () => {
  it('sags to 4.38 V when two stalled motors pull 2.2 A', async () => {
    const sim = await rig({
      parts: { pack: 'battery-4xaa', a: 'tt-motor', b: 'tt-motor', fa: 'flywheel', fb: 'flywheel' },
      mounts: [['pack.base', 'bench.top'], ['a.top', 'bench.motor'], ['b.top', 'bench.motor2'], ['fa.hub', 'a.shaftLeft'], ['fb.hub', 'b.shaftLeft']],
      wires: [['pack.+', 'a.M+'], ['pack.-', 'a.M-'], ['pack.+', 'b.M+'], ['pack.-', 'b.M-']],
    })
    sim.run(0.05)
    const amps = (4 * 1.59) / (4 * 0.214 + 0.05 + 4 / 2)
    within(sim.probe('pack.amps'), amps, 1)
    within(sim.probe('pack.volts'), amps * 2, 1)
    sim.dispose()
  })
})

describe('HC-SR04', () => {
  const facing = (x: number) => TaskFile.parse({ ...emptyRoom, objects: [{ id: 'wall', shape: { type: 'box', size: [0.1, 2, 2] }, pos: [x + 0.05, 0, 1] }] })
  const ranger = (task: TaskFile, more: [string, string][] = []) => rig({
    parts: { sensor: 'hc-sr04', uno: 'uno-r3', logic: 'logic' }, extra: [{ ...supplyOf(9), id: 'logic' }], task, firmware: 'echo-timer',
    mounts: [['sensor.back', 'bench.edge'], ['uno.base', 'bench.top'], ['logic.base', 'bench.top']],
    wires: [['logic.+', 'uno.VIN'], ['logic.-', 'uno.GND'], ['uno.5V', 'sensor.VCC'], ['uno.GND2', 'sensor.GND'], ['uno.D12', 'sensor.TRIG'], ['uno.D11', 'sensor.ECHO'], ...more],
  })
  const pulses = async (task: TaskFile, more?: [string, string][]) => {
    const sim = await ranger(task, more)
    sim.run(1.6)
    const out = sim.takeSerial().trim().split(/\s+/).map(Number)
    sim.dispose()
    return out
  }

  it('holds ECHO high for 5882 µs with a wall 1 m away', async () => {
    // Sensor face: bench edge at 0.2 m, plus the board and transducers.
    const seen = await pulses(facing(0.2 + 0.0008 + 0.0128 + 1))
    expect(seen.length).toBeGreaterThan(15)
    const mean = seen.reduce((a, b) => a + b, 0) / seen.length
    within(mean, (2 * 1) / 340 * 1e6, 0.5)
    // 2 mm of noise is 12 µs. The readings should scatter, but not much.
    const spread = Math.sqrt(seen.reduce((a, b) => a + (b - mean) ** 2, 0) / seen.length)
    expect(spread).toBeGreaterThan(4)
    expect(spread).toBeLessThan(25)
  })

  it('reads the same on pins that can also measure volts, as many people wire it', async () => {
    const mean = (seen: number[]) => seen.reduce((a, b) => a + b, 0) / seen.length
    const task = facing(0.2 + 0.0008 + 0.0128 + 1)
    const [plain, analog] = [await pulses(task), await pulses(task, [['uno.A0', 'sensor.TRIG'], ['uno.A1', 'sensor.ECHO']])]
    expect(analog.length).toBe(plain.length)
    within(mean(analog), mean(plain), 0.5)
  })

  it('says so when TRIG and ECHO are swapped, on either kind of pin', async () => {
    const swapped = async (more: [string, string][]) => {
      const sim = await rig({
        parts: { sensor: 'hc-sr04', uno: 'uno-r3', logic: 'logic' }, extra: [{ ...supplyOf(9), id: 'logic' }], task: facing(1.2136), firmware: 'echo-timer',
        mounts: [['sensor.back', 'bench.edge'], ['uno.base', 'bench.top'], ['logic.base', 'bench.top']],
        wires: [['logic.+', 'uno.VIN'], ['logic.-', 'uno.GND'], ['uno.5V', 'sensor.VCC'], ['uno.GND2', 'sensor.GND'], ['uno.D12', 'sensor.ECHO'], ['uno.D11', 'sensor.TRIG'], ...more],
      })
      sim.run(0.5)
      const faults = sim.events.filter((e) => e.severity === 'fault').map((e) => e.message)
      sim.dispose()
      return [...new Set(faults)]
    }
    expect(await swapped([])).toEqual(['Short circuit: sensor.ECHO and uno.D12 are driving one wire high and low at once'])
    expect(await swapped([['uno.A0', 'sensor.ECHO'], ['uno.A1', 'sensor.TRIG']])).toEqual(['Short circuit: sensor.ECHO and uno.D12 are driving one wire high and low at once'])
  })

  it('says nothing about two pins on one wire that switch at the same moment', async () => {
    const together = async (wire: [string, string][]) => {
      const sim = await rig({
        parts: { uno: 'uno-r3', logic: 'logic', driver: 'tb6612fng' }, extra: [{ ...supplyOf(9), id: 'logic' }], firmware: 'two-at-once',
        mounts: [['uno.base', 'bench.top'], ['logic.base', 'bench.top'], ['driver.base', 'bench.top']],
        wires: [['logic.+', 'uno.VIN'], ['logic.-', 'uno.GND'], ['uno.GND2', 'driver.GND'], ...wire],
      })
      sim.run(0.2)
      const faults = sim.events.filter((e) => e.severity === 'fault').map((e) => e.message)
      sim.dispose()
      return faults
    }
    expect(await together([['uno.D5', 'uno.A0'], ['uno.D6', 'uno.A0']])).toEqual([])
    expect(await together([['uno.D5', 'driver.STBY'], ['uno.D6', 'driver.STBY']])).toEqual([])
  })

  it('says so when its power dips in the middle of a measurement, which cuts the pulse short', async () => {
    // A stalled motor on the sensor's own weak supply, switched on by the pulse itself: 1.5 A through 1 ohm.
    const sim = await rig({
      parts: { sensor: 'hc-sr04', uno: 'uno-r3', logic: 'logic', weak: 'supply', driver: 'tb6612fng', motor: 'tt-motor', flywheel: 'flywheel' },
      extra: [{ ...supplyOf(9), id: 'logic' }, supplyOf(5, 1)], task: facing(1.2136), firmware: 'echo-timer',
      mounts: [['sensor.back', 'bench.edge'], ['uno.base', 'bench.top'], ['logic.base', 'bench.top'], ['weak.base', 'bench.top'], ['driver.base', 'bench.top'], ['motor.top', 'bench.motor'], ['flywheel.hub', 'motor.shaftLeft']],
      wires: [
        ['logic.+', 'uno.VIN'], ['logic.-', 'uno.GND'], ['weak.+', 'sensor.VCC'], ['weak.-', 'uno.GND2'], ['uno.GND2', 'sensor.GND'], ['uno.D12', 'sensor.TRIG'], ['uno.D11', 'sensor.ECHO'],
        ['weak.+', 'driver.VM'], ['uno.GND3', 'driver.GND'], ['uno.5V', 'driver.VCC'], ['uno.5V', 'driver.STBY'], ['uno.5V', 'driver.AIN1'], ['uno.GND3', 'driver.AIN2'], ['sensor.ECHO', 'driver.PWMA'], ['driver.AO1', 'motor.M+'], ['driver.AO2', 'motor.M-'],
      ],
    })
    sim.run(0.5)
    const [us] = sim.takeSerial().trim().split(/\s+/).map(Number)
    expect(us).toBeLessThan(1000)
    expect(sim.events.filter((e) => e.source === 'sensor').map((e) => e.message)).toEqual(['Its power fell below the 4.5 V it needs in the middle of a measurement, so that reading is wrong'])
    sim.dispose()
  })

  it('gives its 38 ms no-echo pulse in an empty room', async () => {
    for (const us of (await pulses(emptyRoom)).slice(0, 5)) within(us, 38_000, 0.5)
  })
})
