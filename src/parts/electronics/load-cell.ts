import { Resistor } from '../../circuits/elements.ts'
import type { Element, Matrix } from '../../circuits/solver.ts'
import type { DeviceFactory } from '../../core/device.ts'

const G = 9.80665

/** What bending does to a bridge of four equal resistors: a little current pushed into one middle and out of the other. */
class Strain implements Element {
  readonly nodes: readonly number[]
  amps = 0
  constructor(...nodes: [number, number, number, number]) {
    this.nodes = nodes
  }
  stamp(m: Matrix): void {
    const [plus, minus, high, low] = this.nodes as [number, number, number, number]
    m.current(plus, high, this.amps)
    m.current(low, minus, this.amps)
  }
}

/** A metal bar with a bridge of strain gauges on it. It gives a few thousandths of its supply, in proportion to the load. */
export const loadCell: DeviceFactory = (ctx) => {
  const end = ctx.name('end')
  const ohms = ctx.param('ohms')
  const [plus, minus, high, low] = ['E+', 'E-', 'S+', 'S-'].map((pin) => ctx.node(pin)) as [number, number, number, number]
  for (const [a, b] of [[plus, high], [high, minus], [plus, low], [low, minus]] as const) ctx.add(new Resistor(a, b, ohms))
  const strain = ctx.add(new Strain(plus, minus, high, low))
  const most = ctx.param('ratedKilograms') * G
  let load = 0
  let over = 0
  let told = false
  ctx.probe('load', 'Load', 'kg', [0, ctx.param('ratedKilograms')], () => load / G)
  return {
    beginStep() {
      load = ctx.physics.force(end)[2]
      const share = ctx.param('outputRatio') * (load / most) + ctx.param('zeroRatio')
      strain.amps = (share * ctx.volts('E+', 'E-')) / ohms
      over = Math.abs(load) > ctx.param('safeOverload') * most ? over + ctx.physics.timestep : 0
      if (over < 0.02 || told) return
      told = true
      ctx.report('warning', `It’s carrying ${(Math.abs(load) / G).toFixed(1)} kg. More than ${(ctx.param('safeOverload') * ctx.param('ratedKilograms')).toFixed(0)} kg bends it for good`)
    },
  }
}
