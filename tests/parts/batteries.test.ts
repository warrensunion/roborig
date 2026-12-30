import { describe, expect, it } from 'vitest'
import { PartFile } from '../../src/core/format.ts'
import { LIBRARY } from '../../src/parts/library.ts'
import { alkalineVolts } from '../../src/parts/models/battery.ts'
import { rig } from '../bench.ts'
import { within } from './helpers.ts'

/** A plain resistor for a load. */
const load = (ohms: number) => PartFile.parse({
  format: 'roborig.part/1', id: 'load', name: 'Load', category: 'custom', summary: 'A resistor', sources: {},
  bodies: [{ id: 'box', mass: { value: 0.1, source: 'estimate', note: 'Test equipment' }, shapes: [{ type: 'box', size: [0.01, 0.01, 0.01] }] }],
  ports: [{ id: 'base', body: 'box', kind: 'flat', pos: [0, 0, -0.005], quat: [0, 1, 0, 0] }],
  pins: [{ id: '1', kind: 'power' }, { id: '2', kind: 'power' }],
  model: { type: 'resistor', params: { ohms: { value: ohms, source: 'estimate', note: 'Test equipment' }, watts: { value: 1000, source: 'estimate', note: 'Test equipment' } } },
})
/** A shipped battery at another state of charge. */
const at = (id: string, charge: number): PartFile => {
  const part = structuredClone(LIBRARY.get(id)!)
  part.model!.params['charge'] = { value: charge, source: 'estimate', note: 'For this test' }
  return { ...part, id: 'pack' }
}
const loaded = (pack: PartFile, ohms: number) => rig({
  parts: { pack: 'pack', load: 'load' }, extra: [pack, load(ohms)],
  mounts: [['pack.base', 'bench.top'], ['load.base', 'bench.top']], wires: [['pack.+', 'load.1'], ['pack.-', 'load.2']],
})

describe('AA cells', () => {
  it('fall as TI measured one doing: fast, then slowly, then fast again', () => {
    // Read off SLVA194 figure 3 in minutes at a steady load, and turned into charge by adding up the current.
    for (const [charge, volts] of [[1, 1.59], [0.9, 1.42], [0.7, 1.335], [0.5, 1.285], [0.3, 1.25], [0.1, 1.19], [0, 1.06]] as const) within(alkalineVolts(charge), volts, 0.5)
    expect(alkalineVolts(1) - alkalineVolts(0.8)).toBeGreaterThan(3 * (alkalineVolts(0.6) - alkalineVolts(0.4)))
  })

  it('make 6.36 V new and 5.14 V half used, four in a row', async () => {
    for (const [charge, volts] of [[1, 4 * 1.59], [0.5, 4 * 1.285]] as const) {
      const sim = await loaded(at('battery-4xaa', charge), 1e6)
      sim.run(0.01)
      within(sim.probe('pack.volts'), volts, 0.2)
      sim.dispose()
    }
  })
})

it.each(['battery-4xaa', 'battery-2s-lipo'])('%s gives next to nothing once it’s empty', async (id) => {
  const sim = await loaded(at(id, 0.0001), 3)
  sim.run(0.1)
  expect(sim.probe('pack.volts')).toBeGreaterThan(2)
  sim.run(2)
  expect(sim.events.map((e) => e.message)).toContain('The battery is empty')
  expect(sim.probe('pack.volts')).toBeLessThan(0.2)
  sim.dispose()
})

describe('2S LiPo', () => {
  it('gives 8.2 V full, and loses 0.4 V at 10 A to its own resistance', async () => {
    const sim = await loaded(at('battery-2s-lipo', 1), 0.78)
    sim.run(0.01)
    const amps = (2 * 4.103) / (0.78 + 2 * 0.015 + 0.01)
    within(sim.probe('pack.amps'), amps, 0.5)
    within(sim.probe('pack.volts'), amps * 0.78, 0.5)
    sim.dispose()
  })

  it('is empty after an hour at 1 A, which is 1000 mAh', async () => {
    const sim = await loaded(at('battery-2s-lipo', 0.0005), 3)
    sim.run(1.5)
    const flat = sim.events.find((e) => e.message === 'The battery is empty')
    // 0.05% of 3600 C is 1.8 C. The nearly flat cells give about 2.65 V each, so 1.75 A.
    within(flat!.time, 1.8 / ((2 * (3.685 - 1.031)) / 3.04), 5)
    sim.dispose()
  })

  it('warns when a load takes its cells below 3 V, which ruins them', async () => {
    const sim = await loaded(at('battery-2s-lipo', 0.01), 3)
    sim.run(0.1)
    expect(sim.events.map((e) => [e.severity, e.message.replace(/\d\.\d+/, 'x')])).toEqual([['warning', 'Its cells are down to x V. Below 3 V a LiPo is damaged for good, so stop and charge it']])
    sim.dispose()
  })
})
