import { Resistor } from '../../circuits/elements.ts'
import type { DeviceFactory } from '../../core/device.ts'

/** Seconds its heat is evened out over. A real one takes longer, and no pulse of ours is as long as this. */
const EVEN = 0.05
/** Seconds of too much heat before it's worth a word. */
const PATIENCE = 0.3

export const resistor: DeviceFactory = (ctx) => {
  const part = ctx.add(new Resistor(ctx.node('1'), ctx.node('2'), ctx.param('ohms')))
  const amps = () => ctx.volts('1', '2') / part.ohms
  ctx.probe('amps', 'Resistor current', 'A', [0, 0.05], amps)
  let watts = 0
  let hot = 0
  let told = false
  return {
    afterSlice(dt) {
      watts += (amps() * amps() * part.ohms - watts) * (dt / EVEN)
      hot = watts > ctx.param('watts') ? hot + dt : 0
      if (hot < PATIENCE || told) return
      told = true
      ctx.report('fault', `It has to lose ${watts.toFixed(1)} W, and it can take ${ctx.param('watts')} W, so it would burn`)
    },
  }
}
