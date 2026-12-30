// The motor drivers against their datasheets, and against what each one does to a motor between pulses.
import { describe, expect, it } from 'vitest'
import { bipolarState } from '../../src/parts/electronics/bipolar-dual-bridge.ts'
import { inputPairState } from '../../src/parts/electronics/input-pair-bridge.ts'
import { rig, supplyOf } from '../bench.ts'
import { RPM, within } from './helpers.ts'

type Wires = [string, string][]
/** The TT motor on the bench: 4 Ω, 0.6 mH, and 0.16 A just to turn itself. */
const TT = { ohms: 4, henries: 0.0006, idle: 0.16, k: (6 - 0.16 * 4) / (250 * RPM) }

const onBench = (driver: string, volts: number, wires: Wires, { loaded = false, firmware = '' } = {}) => rig({
  parts: { motor: 'tt-motor', supply: 'supply', driver, logic: 'logic', uno: 'uno-r3', ...(loaded ? { flywheel: 'flywheel' } : {}) },
  extra: [supplyOf(volts), { ...supplyOf(9), id: 'logic' }], ...(firmware ? { firmware } : {}),
  mounts: [['motor.top', 'bench.motor'], ['supply.base', 'bench.top'], ['driver.base', 'bench.top'], ['logic.base', 'bench.top'], ['uno.base', 'bench.top'], ...(loaded ? [['flywheel.hub', 'motor.shaftLeft'] as [string, string]] : [])],
  wires: [['logic.+', 'uno.VIN'], ['logic.-', 'uno.GND'], ['supply.-', 'uno.GND2'], ['supply.-', 'driver.GND'], ...wires],
})

/**
 * No-load speed when the driver lets go of the motor between pulses, by hand. The current climbs during each pulse, then
 * runs down to nothing through the diodes, back into the supply. At a steady speed its average is what the motor needs to turn itself.
 */
function coasting(d: { volts: number; lost: number; ohms: number; diodes: number; diodeOhms: number }): number {
  const [period, duty] = [1 / 490.2, 128 / 255]
  const average = (emf: number) => {
    const [r, t] = [TT.ohms + d.ohms, duty * period]
    const top = (d.volts - d.lost - emf) / r
    const tau = TT.henries / r
    const peak = top * (1 - Math.exp(-t / tau))
    const on = top * (t - tau * (1 - Math.exp(-t / tau)))
    const back = TT.ohms + d.diodeOhms
    const floor = -(d.volts + d.diodes + emf) / back
    const fall = (TT.henries / back) * Math.log(1 - peak / floor)
    const off = floor * fall + (peak - floor) * (TT.henries / back) * (1 - Math.exp((-fall * back) / TT.henries))
    return (on + off) / period
  }
  let [low, high] = [0, d.volts - d.lost]
  for (let i = 0; i < 60; i++) {
    const mid = (low + high) / 2
    if (average(mid) > TT.idle) low = mid
    else high = mid
  }
  return low / TT.k / RPM
}

const rpm = async (driver: string, volts: number, wires: Wires) => {
  const sim = await onBench(driver, volts, wires, { firmware: 'half-speed' })
  sim.run(2)
  const speed = sim.probe('motor.speed') / RPM
  // On 6 V the L298N board says its own 5 V is low, which has a test below.
  expect(sim.events.filter((e) => !e.message.startsWith('Its 5 V supply'))).toEqual([])
  sim.dispose()
  return speed
}

describe('L298N board', () => {
  const power: Wires = [['supply.+', 'driver.12V'], ['driver.OUT1', 'motor.M+'], ['driver.OUT2', 'motor.M-']]
  /** Straight lines through the typical figures at 1 A and 2 A: 1.35 and 2 V above the motor, 1.2 and 1.7 V below it. */
  const L298 = { lost: 0.7 + 0.7, ohms: 0.65 + 0.5, diodes: 1.4, diodeOhms: 0.4 }

  it('follows the truth table: fast stop with both inputs alike, free running with the enable low', () => {
    const [H, L] = [true, false]
    for (const [in1, in2, enable, out] of [[H, L, H, 'high low'], [L, H, H, 'low high'], [H, H, H, 'high high'], [L, L, H, 'low low'], [H, L, L, 'off off'], [L, L, L, 'off off']] as const) expect(bipolarState(in1, in2, enable).join(' ')).toBe(out)
  })

  it('loses 2.55 V at 1 A and 3.7 V at 2 A, the typical figures', async () => {
    for (const [amps, lost] of [[1, 2.55], [2, 3.7]] as const) {
      const sim = await onBench('l298n', lost + 4 * amps, [...power, ['uno.5V', 'driver.IN1'], ['uno.GND3', 'driver.IN2']], { loaded: true })
      sim.run(0.1)
      within(sim.probe('motor.amps'), amps, 2)
      sim.dispose()
    }
  })

  it('at half power turns a TT motor faster than a TB6612 does, because it lets it coast', async () => {
    const pulsed: Wires = [...power, ['uno.D10', 'driver.ENA'], ['uno.D4', 'driver.IN1'], ['uno.D2', 'driver.IN2']]
    // RESEARCH.md's 211 rpm is for a full 6 V at the motor. What the L298 loses comes off that.
    within(coasting({ volts: 6, lost: 0, ohms: 0, diodes: 0, diodeOhms: 0 }), 211, 1)
    const [weak, made] = [await rpm('l298n', 6, pulsed), await rpm('l298n', 7.8, pulsed)]
    within(weak, coasting({ volts: 6, ...L298 }), 2)
    within(made, coasting({ volts: 7.8, ...L298 }), 2)
    within(made, 211, 3)
    // Braked between pulses instead: half of 6 V, less what 0.16 A drops in the winding and the bridge.
    const braked = await rpm('tb6612fng', 6, [['supply.+', 'driver.VM'], ['uno.5V', 'driver.VCC'], ['uno.D4', 'driver.AIN1'], ['uno.D2', 'driver.AIN2'], ['uno.D10', 'driver.PWMA'], ['uno.D7', 'driver.STBY'], ['driver.AO1', 'motor.M+'], ['driver.AO2', 'motor.M-']])
    within(braked, (3 - 0.16 * 4.5) / TT.k / RPM, 2)
    expect(weak).toBeGreaterThan(braked * 1.15)
    expect(made).toBeGreaterThan(braked * 1.9)
  })

  it('runs at full power with the enable jumpers left on', async () => {
    const sim = await onBench('l298n', 6, [...power, ['uno.5V', 'driver.IN2'], ['uno.GND3', 'driver.IN1']])
    sim.run(1.5)
    within(-sim.probe('motor.speed'), (6 - 1.4 - 0.16 * 5.15) / TT.k, 1)
    sim.dispose()
  })

  it('gives 5 V from its own regulator when it has 7 V or more, and 2 V less than it gets below that', async () => {
    for (const [volts, out] of [[8.2, 5], [6, 4]] as const) {
      const sim = await onBench('l298n', volts, power)
      sim.run(0.05)
      within(sim.probe('driver.logic'), out, 2)
      sim.dispose()
    }
  })

  it('says once when its own 5 V is too low to count on', async () => {
    const sim = await onBench('l298n', 6, power)
    sim.run(0.2)
    expect(sim.events.map((e) => [e.severity, e.message])).toEqual([['warning', 'Its 5 V supply is only 4.0 V. ST promises nothing below 4.5 V, so a real one may misbehave. Give it 7 V or more']])
    sim.dispose()
  })
})

describe('DRV8833 carrier', () => {
  const power: Wires = [['supply.+', 'driver.VIN'], ['driver.AOUT1', 'motor.M+'], ['driver.AOUT2', 'motor.M-']]

  it('follows the truth table: coast, reverse, forward, brake', () => {
    expect([[false, false], [false, true], [true, false], [true, true]].map(([a, b]) => inputPairState(a!, b!).join(' '))).toEqual(['off off', 'low high', 'high low', 'low low'])
  })

  it('costs a stalled motor its 0.36 Ω: 1.38 A instead of 1.5 A at 6 V', async () => {
    const sim = await onBench('drv8833', 6, [...power, ['uno.5V', 'driver.AIN1'], ['uno.GND3', 'driver.AIN2']], { loaded: true })
    sim.run(0.1)
    within(sim.probe('motor.amps'), 6 / 4.36, 1)
    sim.dispose()
  })

  it('coasts with the other input low, and brakes with it high', async () => {
    const coast = await rpm('drv8833', 6, [...power, ['uno.D10', 'driver.AIN1'], ['uno.D2', 'driver.AIN2'], ['uno.D7', 'driver.nSLEEP']])
    within(coast, coasting({ volts: 6, lost: 0, ohms: 0.36, diodes: 1.6, diodeOhms: 0.2 }), 2)
    const brake = await rpm('drv8833', 6, [...power, ['uno.D10', 'driver.AIN1'], ['uno.D4', 'driver.AIN2'], ['uno.D7', 'driver.nSLEEP']])
    // The high input wins while the pulse is low, so it turns backwards for the other 127 of 255.
    within(-brake, (6 * (127 / 255) - 0.16 * 4.36) / TT.k / RPM, 2)
  })

  it('stays awake on a pin the sketch never sets, because the board pulls nSLEEP up', async () => {
    const [alone, wired] = [await rpm('drv8833', 6, [...power, ['uno.D10', 'driver.AIN1']]), await rpm('drv8833', 6, [...power, ['uno.D10', 'driver.AIN1'], ['uno.D12', 'driver.nSLEEP']])]
    expect(alone).toBeGreaterThan(50)
    within(wired, alone, 0.1)
    // A0 to A5 are wires with real current in them.
    within(await rpm('drv8833', 6, [...power, ['uno.D10', 'driver.AIN1'], ['uno.A3', 'driver.nSLEEP']]), alone, 0.1)
  })

  it('sleeps when nSLEEP is held low, and needs at least 2.7 V', async () => {
    for (const [volts, more] of [[6, [['uno.GND3', 'driver.nSLEEP']]], [2.4, []]] as [number, Wires][]) {
      const sim = await onBench('drv8833', volts, [...power, ['uno.5V', 'driver.AIN1'], ...more])
      sim.run(0.3)
      expect(Math.abs(sim.probe('motor.speed'))).toBeLessThan(1e-3)
      sim.dispose()
    }
  })
})
