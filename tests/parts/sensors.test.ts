// Sensors against their datasheets, held still on the bench or worked by hand.
import { describe, expect, it } from 'vitest'
import { TaskFile, type Shape } from '../../src/core/format.ts'
import { emptyRoom, rig, startBumper, supplyOf, type Mounts } from '../bench.ts'
import { RPM, within } from './helpers.ts'

type Wires = [string, string][]
const object = (id: string, pos: [number, number, number], shape: object, more: object = {}) => ({ id, pos, shape, ...more })
/** The bench in a room with these things in it. */
const room = (...objects: object[]) => TaskFile.parse({ ...emptyRoom, objects })
const board: Wires = [['logic.+', 'uno.VIN'], ['logic.-', 'uno.GND']]
const withUno = { parts: { uno: 'uno-r3', logic: 'logic' }, mounts: [['uno.base', 'bench.top', [-0.12, 0.1]], ['logic.base', 'bench.top', [-0.12, -0.1]]] as Mounts, extra: [{ ...supplyOf(9), id: 'logic' }] }

describe('TT motor with an encoder', () => {
  const start = (volts: number, wires: Wires, firmware?: string) => rig({
    parts: { motor: 'tt-motor-encoder', supply: 'supply', ...withUno.parts }, extra: [supplyOf(volts), ...withUno.extra],
    mounts: [['motor.top', 'bench.motor'], ['supply.base', 'bench.top'], ...withUno.mounts], ...(firmware ? { firmware } : {}),
    wires: [...board, ['uno.5V', 'motor.VCC'], ['uno.GND2', 'motor.GND'], ['uno.GND3', 'supply.-'], ...wires],
  })
  const forward: Wires = [['supply.+', 'motor.M+'], ['supply.-', 'motor.M-']]
  const backward: Wires = [['supply.-', 'motor.M+'], ['supply.+', 'motor.M-']]
  const heard: Wires = [['motor.H1', 'uno.D2'], ['motor.H2', 'uno.D3']]

  it('turns at 140 rpm on 4.5 V, and stalls at 0.75 A on 6 V', async () => {
    const sim = await start(4.5, forward)
    sim.run(1.5)
    within(sim.probe('motor.speed'), 140 * RPM, 1.5)
    sim.dispose()
    const stalled = await rig({ parts: { motor: 'tt-motor-encoder', supply: 'supply', wheel: 'flywheel' }, extra: [supplyOf(6)], mounts: [['motor.top', 'bench.motor'], ['supply.base', 'bench.top'], ['wheel.hub', 'motor.shaftLeft']], wires: forward })
    stalled.run(0.05)
    within(stalled.probe('motor.amps'), 0.75, 1)
    stalled.dispose()
  })

  it.each([['forward', forward, 1], ['backward', backward, -1]] as const)('gives 144 pulses a turn on each wire, in the order the datasheet draws, going %s', async (_, wires, sign) => {
    const sim = await start(6, [...wires, ...heard])
    const volts = (pin: string) => sim.wires.find((w) => w.pins.includes(`motor.${pin}`))!.volts()
    let [rises, h1, right, total] = [0, false, 0, 0]
    sim.run(0.02)
    const from = sim.physics.jointPosition('motor.shaft')
    h1 = volts('H1') > 2.5
    sim.onSlice = () => {
      const now = volts('H1') > 2.5
      if (now && !h1) {
        rises++
        total++
        // Forward, H2 is already high when H1 rises. Backward, it's still low.
        if (volts('H2') > 2.5 === sign > 0) right++
      }
      h1 = now
    }
    sim.run(1)
    const turns = Math.abs(sim.physics.jointPosition('motor.shaft') - from) / (2 * Math.PI)
    expect(turns).toBeGreaterThan(2)
    expect(Math.abs(rises - turns * 144)).toBeLessThan(3)
    // It may jitter back over one edge as it starts.
    expect(total - right).toBeLessThanOrEqual(1)
    sim.dispose()
  })

  it('is counted right by a sketch, edge by edge', async () => {
    const sim = await start(6, [...backward, ...heard], 'count-edges')
    sim.run(1.6)
    const counts = sim.takeSerial().trim().split(/\s+/).map(Number)
    // The newest line went out up to 0.1 s ago, so compare the pace. The magnet has 6 poles, so
    // 3 pulses, 12 edges, 48 times a turn: 576.
    const pace = (counts.at(-1)! - counts.at(-4)!) / 0.3
    within(pace, (sim.probe('motor.speed') / (2 * Math.PI)) * 576, 1.5)
    sim.dispose()
  })

  it('says nothing without its 5 V', async () => {
    const sim = await rig({
      parts: { motor: 'tt-motor-encoder', supply: 'supply', ...withUno.parts }, extra: [supplyOf(6), ...withUno.extra],
      mounts: [['motor.top', 'bench.motor'], ['supply.base', 'bench.top'], ...withUno.mounts],
      wires: [...board, ['uno.GND2', 'motor.GND'], ['uno.GND3', 'supply.-'], ...forward, ...heard],
    })
    let most = 0
    sim.onSlice = () => (most = Math.max(most, sim.wires.find((w) => w.pins.includes('motor.H1'))!.volts() || 0))
    sim.run(0.5)
    expect(most).toBe(0)
    sim.dispose()
  })
})

describe('infrared line sensor', () => {
  /** Lies on its back on the bench, 0.2 m up and `gap` metres below a sheet of something. */
  const over = (gap: number, color: string, more: object[] = [], at: [number, number] = [0, 0]) => rig({
    parts: { eye: 'line-sensor', supply: 'supply' }, extra: [supplyOf(5)], mounts: [['eye.base', 'bench.top'], ['supply.base', 'bench.top', [-0.12, 0]]],
    wires: [['supply.+', 'eye.VCC'], ['supply.-', 'eye.GND']],
    task: room(object('sheet', [at[0], at[1], 0.2 + 0.0086 + gap + 0.0005], { type: 'box', size: [0.1, 0.1, 0.001], color } satisfies Partial<Shape>), ...more),
  })
  // 5 V across 100 Ω and an LED that drops 1.2 V is 38 mA. 6% of that comes back from white card 2 mm away, through 10 kΩ.
  const LED = (5 - 1.2) / 100
  const out = (reflects: number, atDistance: number) => Math.max(0.1, 5 - 0.06 * LED * reflects * atDistance * 10_000)

  it.each([
    ['black paper, 2 mm away', 0.002, '#000000', out(0.07, 0.98)],
    ['black paper, 5 mm away', 0.005, '#000000', out(0.07, 0.77)],
    ['black paper, 12 mm away', 0.012, '#000000', out(0.07, 0.27)],
    ['white card', 0.003, '#ffffff', 0.1],
  ] as const)('reads %s as the datasheet’s curves say', async (_, gap, color, volts) => {
    const sim = await over(gap, color)
    sim.run(0.02)
    expect(Math.abs(sim.probe('eye.volts') - volts)).toBeLessThan(0.06)
    sim.dispose()
  })
  it('reads high over nothing at all', async () => {
    const sim = await over(1, '#ffffff')
    sim.run(0.02)
    expect(sim.probe('eye.volts')).toBeGreaterThan(4.8)
    sim.dispose()
  })
  it('sees an edge over about 2 mm, as the makers measured', async () => {
    // A grey that doesn't fill the transistor, up to black, so what it reads follows what it sees.
    const across: [number, number][] = []
    for (let x = -2; x <= 2.01; x += 0.25) {
      const sim = await over(0.0015, '#000000', [object('half', [0.05 + x / 1000, 0, 0.2 + 0.0086 + 0.0015 - 0.0001], { type: 'box', size: [0.1, 0.1, 0.0001], color: '#3a3a3a' })])
      sim.run(0.02)
      across.push([x, sim.probe('eye.volts')])
      sim.dispose()
    }
    const [low, high] = [Math.min(...across.map(([, v]) => v)), Math.max(...across.map(([, v]) => v))]
    const between = across.filter(([, v]) => v > low + 0.1 * (high - low) && v < low + 0.9 * (high - low)).map(([x]) => x)
    expect(Math.max(...between) - Math.min(...between)).toBeGreaterThan(1)
    expect(Math.max(...between) - Math.min(...between)).toBeLessThan(2.6)
  })
  it('sets DOUT high on black and low on white, for a sketch to read', async () => {
    for (const [color, digital] of [['#000000', 1], ['#ffffff', 0]] as const) {
      const sim = await rig({
        parts: { eye: 'line-sensor', ...withUno.parts }, extra: withUno.extra, mounts: [['eye.base', 'bench.top'], ...withUno.mounts], firmware: 'read-analog',
        wires: [...board, ['uno.5V', 'eye.VCC'], ['uno.GND2', 'eye.GND'], ['eye.AOUT', 'uno.A0'], ['eye.DOUT', 'uno.D2']],
        task: room(object('sheet', [0, 0, 0.2 + 0.0086 + 0.003 + 0.0005], { type: 'box', size: [0.1, 0.1, 0.001], color })),
      })
      sim.run(0.5)
      const [a0, , d2] = sim.takeSerial().trim().split('\n').at(-1)!.split(' ').map(Number)
      expect(d2).toBe(digital)
      expect(Math.abs((a0! / 1024) * sim.probe('uno.rail') - sim.probe('eye.volts'))).toBeLessThan(0.02)
      sim.dispose()
    }
  })
})

describe('potentiometer', () => {
  const start = (hands?: Record<string, number>) => rig({
    hands, parts: { knob: 'potentiometer-10k', ...withUno.parts }, extra: withUno.extra, mounts: [['knob.base', 'bench.top'], ...withUno.mounts], firmware: 'read-analog',
    wires: [...board, ['uno.5V', 'knob.3'], ['uno.GND2', 'knob.1'], ['knob.2', 'uno.A0']],
  })
  const reading = (sim: Awaited<ReturnType<typeof rig>>) => Number(sim.takeSerial().trim().split('\n').at(-1)!.split(' ')[0])
  it('reads half way in the middle, and follows a hand turning it, to within 1% of each end', async () => {
    const sim = await start()
    sim.run(0.3)
    expect(Math.abs(reading(sim) - 512)).toBeLessThanOrEqual(2)
    for (const [to, share] of [[100, 0.99], [0, 0.01], [25, 0.255]] as const) {
      sim.setControl('knob.turn', to)
      sim.run(1.2)
      expect(Math.abs(reading(sim) - share * 1024)).toBeLessThan(8)
      within(sim.physics.jointPosition('knob.shaft'), ((to - 50) / 100) * 280 * (Math.PI / 180), 1)
    }
    sim.dispose()
  })
  it('starts a run where it was left before, so setup() reads that', async () => {
    const sim = await start({ 'knob.turn': 18 })
    expect(sim.controls).toMatchObject([{ id: 'knob.turn', value: 18 }])
    sim.run(0.1)
    const first = Number(sim.takeSerial().split(' ')[0])
    expect(Math.abs(first - (0.01 + 0.98 * 0.18) * 1024)).toBeLessThan(8)
    sim.dispose()
  })
  it('stays where it was left', async () => {
    const sim = await start()
    sim.setControl('knob.turn', 70)
    sim.run(1.5)
    const at = sim.probe('knob.turn')
    sim.run(2)
    expect(Math.abs(sim.probe('knob.turn') - at)).toBeLessThan(0.01)
    sim.dispose()
  })
})

describe('push button', () => {
  const weigh = (grams: number, at: number) => object('weight', [0, 0, at], { type: 'cylinder', radius: 0.02, length: 0.02 }, { mass: grams / 1000 })
  const start = (task = emptyRoom, seed = 1) => rig({
    parts: { button: 'button-6mm', ...withUno.parts }, extra: withUno.extra, mounts: [['button.base', 'bench.top'], ...withUno.mounts], firmware: 'count-presses', task, seed,
    wires: [...board, ['button.1', 'uno.D2'], ['button.3', 'uno.GND2']],
  })
  it('closes under 135 g, and not under 40 g', async () => {
    // It takes 0.98 N, give or take 0.29, so anything from 70 to 130 g. Landing is a knock of about twice the weight.
    for (const [grams, shut] of [[40, 0], [135, 1]] as const) {
      const sim = await start(room(weigh(grams, 0.2 + 0.0043 + 0.01)))
      // A coin-sized weight balances on it for a moment.
      sim.run(0.06)
      expect([grams, sim.probe('button.pressed')]).toEqual([grams, shut])
      sim.dispose()
    }
  })
  it('bounces for up to 5 ms, so a careless sketch counts one press as several', async () => {
    const sim = await start()
    sim.run(0.2)
    for (let i = 0; i < 6; i++) {
      sim.setControl('button.press', 1)
      sim.run(0.1)
      sim.setControl('button.press', 0)
      sim.run(0.1)
    }
    const [raw, steady] = sim.takeSerial().trim().split('\n').at(-1)!.split(' ').map(Number)
    expect(steady).toBe(6)
    expect(raw).toBeGreaterThan(6)
    sim.dispose()
  })
  it('stops bouncing within 5 ms, every time', async () => {
    const sim = await start()
    const volts = () => sim.wires.find((w) => w.pins.includes('button.1'))!.volts()
    sim.run(0.2)
    const edges: number[] = []
    let was = volts() > 2.5
    sim.onSlice = () => {
      const now = volts() > 2.5
      if (now !== was) edges.push(sim.now)
      was = now
    }
    let most = 0
    for (let i = 0; i < 40; i++) {
      edges.length = 0
      sim.setControl('button.press', (i + 1) % 2)
      sim.run(0.05)
      // Down or up, it ends the other way from how it was.
      expect(edges.length % 2).toBe(1)
      expect(edges.at(-1)! - edges[0]!).toBeLessThanOrEqual(0.005)
      most = Math.max(most, edges.length)
    }
    expect(most).toBeGreaterThan(3)
    sim.dispose()
  })
  it('stays shut while a robot pushes against the wall with it', async () => {
    const sim = await startBumper()
    sim.run(2.5)
    let shut = 0
    for (let i = 0; i < 2000; i++) {
      sim.step()
      shut += sim.probe('sensor.pressed')
    }
    expect(shut / 2000).toBeGreaterThan(0.98)
    sim.dispose()
  })
})

describe('load cell and HX711', () => {
  const start = (grams: number, wires: Wires = [], firmware = 'scale') => rig({
    parts: { cell: 'load-cell-5kg', amp: 'hx711', plate: 'scale-plate', ...withUno.parts }, extra: withUno.extra,
    mounts: [['cell.base', 'bench.top'], ['plate.under', 'cell.load'], ['amp.base', 'bench.top', [0, 0.15]], ...withUno.mounts], firmware,
    wires: [...board, ['uno.5V', 'amp.VCC'], ['uno.GND2', 'amp.GND'], ['amp.DT', 'uno.D4'], ['uno.D5', 'amp.SCK'],
      ['amp.E+', 'cell.E+'], ['amp.E-', 'cell.E-'], ['cell.S+', 'amp.A+'], ['cell.S-', 'amp.A-'], ...wires],
    task: grams ? room(object('weight', [0.02, 0, 0.2 + 0.0407], { type: 'cylinder', radius: 0.03, length: 0.03 }, { mass: grams / 1000 })) : emptyRoom,
    seed: 1,
  })
  const readings = async (grams: number) => {
    const sim = await start(grams)
    sim.run(3)
    const all = sim.takeSerial().trim().split('\n').map(Number)
    expect(sim.events).toEqual([])
    sim.dispose()
    return all
  }

  it('counts 429,497 more for each kilogram, whatever its supply', async () => {
    // 1 mV/V at 5 kg is 0.2 mV/V, times a gain of 128, over a range of one supply's worth, in 24 bits.
    const [empty, one] = await Promise.all([readings(0), readings(1000)])
    const mean = (all: number[]) => all.slice(-15).reduce((sum, n) => sum + n, 0) / 15
    within(mean(one) - mean(empty), 429_497, 0.5)
  })
  it('is ready ten times a second, once it has settled for 0.4 s', async () => {
    const all = await readings(0)
    expect(all.length).toBeGreaterThanOrEqual(24)
    expect(all.length).toBeLessThanOrEqual(27)
  })
  it('jitters by its 50 nV of noise', async () => {
    const all = (await readings(0)).slice(-20)
    const mean = all.reduce((sum, n) => sum + n, 0) / all.length
    const spread = Math.sqrt(all.reduce((sum, n) => sum + (n - mean) ** 2, 0) / (all.length - 1))
    // 50 nV times 128, over a range as wide as its 4.3 V supply.
    within(spread, ((50e-9 * 128) / 4.3) * 2 ** 24, 45)
  })
  it('says so when it carries more than it can take', async () => {
    const sim = await start(8000)
    sim.run(0.6)
    expect(sim.events.map((e) => [e.source, e.severity])).toContainEqual(['cell', 'warning'])
    sim.dispose()
  })
})
