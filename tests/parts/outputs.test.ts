import { describe, expect, it } from 'vitest'
import { rig, supplyOf } from '../bench.ts'
import { within } from './helpers.ts'

type Wires = [string, string][]
const onSupply = (volts: number, parts: Record<string, string>, wires: Wires) => rig({
  parts: { supply: 'supply', ...parts }, extra: [supplyOf(volts)], mounts: [['supply.base', 'bench.top'], ...Object.keys(parts).map((id): [string, string] => [`${id}.base`, 'bench.top'])], wires,
})

describe('LED and resistor', () => {
  const lit = (volts: number, r: string) => onSupply(volts, { led: 'led-red-5mm', r }, [['supply.+', 'r.1'], ['r.2', 'led.A'], ['led.K', 'supply.-']])
  it('takes 14 mA from 5 V through 220 Ω, with 1.94 V across the LED', async () => {
    const sim = await lit(5, 'resistor-220')
    sim.run(0.2)
    // Kingbright's curve: 1.9 V at 10 mA and 2.0 V at 20 mA, so 1.8 V and 10 Ω in between.
    const amps = (5 - 1.8) / 230
    within(sim.probe('led.amps'), amps, 0.5)
    within(sim.probe('r.amps'), amps, 0.5)
    within(sim.probe('led.light'), 100 * (amps / 0.02), 1)
    expect(sim.events).toEqual([])
    sim.dispose()
  })
  it('is dim through 1 kΩ and dark on 1.5 V or backwards', async () => {
    const dim = await lit(5, 'resistor-1k')
    dim.run(0.2)
    within(dim.probe('led.amps'), 3.2 / 1010, 0.5)
    dim.dispose()
    const weak = await lit(1.5, 'resistor-220')
    weak.run(0.2)
    expect(weak.probe('led.light')).toBeLessThan(0.01)
    weak.dispose()
    const back = await onSupply(5, { led: 'led-red-5mm', r: 'resistor-220' }, [['supply.+', 'r.1'], ['r.2', 'led.K'], ['led.A', 'supply.-']])
    back.run(0.2)
    expect(back.probe('led.light')).toBeLessThan(0.01)
    back.dispose()
  })
  it('would burn out with no resistor, and says so once', async () => {
    const sim = await onSupply(5, { led: 'led-red-5mm' }, [['supply.+', 'led.A'], ['led.K', 'supply.-']])
    sim.run(0.5)
    expect(sim.events.map((e) => [e.severity, e.source])).toEqual([['fault', 'led']])
    expect(sim.events[0]!.message).toMatch(/320 mA.*30 mA/)
    sim.dispose()
  })
  it('burns out on a pin at half power too, though it’s dark half the time', async () => {
    const sim = await rig({
      parts: { uno: 'uno-r3', logic: 'logic', led: 'led-red-5mm' }, extra: [{ ...supplyOf(9), id: 'logic' }], firmware: 'half-speed',
      mounts: ['uno', 'logic', 'led'].map((id): [string, string] => [`${id}.base`, 'bench.top']),
      wires: [['logic.+', 'uno.VIN'], ['logic.-', 'uno.GND'], ['uno.D10', 'led.A'], ['led.K', 'uno.GND2']],
    })
    sim.run(0.5)
    // (5 - 1.8) V over the pin's 25 Ω and its own 10 Ω, half the time.
    expect(sim.events.find((e) => e.source === 'led')?.message).toMatch(/4[4-7] mA/)
    sim.dispose()
  })
  it('is a quarter as bright on a pin held at quarter power', async () => {
    const sim = await rig({
      parts: { uno: 'uno-r3', logic: 'logic', led: 'led-red-5mm', r: 'resistor-220' }, extra: [{ ...supplyOf(9), id: 'logic' }], firmware: 'read-analog',
      mounts: ['uno', 'logic', 'led', 'r'].map((id): [string, string] => [`${id}.base`, 'bench.top']),
      wires: [['logic.+', 'uno.VIN'], ['logic.-', 'uno.GND'], ['uno.D9', 'r.1'], ['r.2', 'led.A'], ['led.K', 'uno.GND2']],
    })
    sim.run(0.5)
    within(sim.probe('led.light'), 25.1 * ((5 - 1.8) / (230 + 25)) / 0.02, 4)
    sim.dispose()
  })
  it('counts a resistor’s heat over pulses too short to feel', async () => {
    // 10.8 V half the time is 0.27 W on average. At a quarter of the time it would be 0.13 W, and nothing would burn.
    for (const [pin, burns] of [['D10', true], ['D9', false]] as const) {
      const sim = await rig({
        parts: { uno: 'uno-r3', logic: 'logic', supply: 'supply', driver: 'drv8833', r: 'resistor-220' }, extra: [{ ...supplyOf(9), id: 'logic' }, supplyOf(11.2)], firmware: burns ? 'half-speed' : 'read-analog',
        mounts: ['uno', 'logic', 'supply', 'driver', 'r'].map((id): [string, string] => [`${id}.base`, 'bench.top']),
        wires: [['logic.+', 'uno.VIN'], ['logic.-', 'uno.GND'], ['supply.-', 'uno.GND2'], ['supply.-', 'driver.GND'], ['supply.+', 'driver.VIN'], ['driver.AOUT1', 'r.1'], ['driver.AOUT2', 'r.2'], [`uno.${pin}`, 'driver.AIN1']],
      })
      sim.run(0.5)
      expect([pin, sim.events.some((e) => e.source === 'r')]).toEqual([pin, burns])
      sim.dispose()
    }
  })
  it('burns the resistor if it has to lose more than a quarter watt', async () => {
    const sim = await onSupply(12, { r: 'resistor-220' }, [['supply.+', 'r.1'], ['r.2', 'supply.-']])
    sim.run(0.5)
    expect(sim.events.map((e) => [e.severity, e.message])).toEqual([['fault', 'It has to lose 0.7 W, and it can take 0.25 W, so it would burn']])
    sim.dispose()
  })
})

describe('buzzer', () => {
  it('sounds from 3 V up, and takes 30 mA at 5 V', async () => {
    for (const [volts, on] of [[5, 1], [3.1, 1], [2.8, 0], [-5, 0]] as const) {
      const sim = await onSupply(Math.abs(volts), { buzzer: 'buzzer-5v' }, volts > 0 ? [['supply.+', 'buzzer.+'], ['supply.-', 'buzzer.-']] : [['supply.+', 'buzzer.-'], ['supply.-', 'buzzer.+']])
      sim.run(0.1)
      expect([volts, sim.probe('buzzer.sounding')]).toEqual([volts, on])
      if (volts === 5) within(sim.probe('buzzer.amps'), 0.03, 1)
      sim.dispose()
    }
  })
})
