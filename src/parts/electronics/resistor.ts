import { Resistor } from '../../circuits/elements.ts'
import type { DeviceFactory } from '../../core/device.ts'

/** Seconds of too much heat before it's worth a word. */
const PATIENCE = 0.1

export const resistor: DeviceFactory = (ctx) => {
  const part = ctx.add(new Resistor(ctx.node('1'), ctx.node('2'), ctx.param('ohms')))
  const amps = () => ctx.volts('1', '2') / part.ohms
  ctx.probe('amps', 'Resistor current', 'A', [0, 0.05], amps)
  let hot = 0
  let told = false
  return {
    afterSlice(dt) {
      const watts = amps() ** 2 * part.ohms
      hot = watts > ctx.param('watts') ? hot + dt : 0
      if (hot < PATIENCE || told) return
      told = true
      ctx.report('fault', `It has to lose ${watts.toFixed(1)} W, and it can take ${ctx.param('watts')} W, so it would burn`)
    },
  }
}
