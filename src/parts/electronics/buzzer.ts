import { Junction } from '../../circuits/elements.ts'
import type { DeviceFactory } from '../../core/device.ts'

/** A buzzer with its own oscillator, so it sounds whenever it has power. */
export const buzzer: DeviceFactory = (ctx) => {
  const [starts, volts] = [ctx.param('startVolts'), ctx.param('ratedVolts')]
  const sounder = ctx.add(new Junction(ctx.node('+'), ctx.node('-'), starts, (volts - starts) / ctx.param('ratedAmps')))
  let average = 0
  ctx.probe('sounding', 'Buzzer sounding', '', [0, 1], () => (average >= ctx.param('minVolts') ? 1 : 0))
  ctx.probe('amps', 'Buzzer current', 'A', [0, 0.05], () => Math.max(0, ctx.volts('+', '-') - sounder.threshold) / sounder.ohms)
  return {
    afterSlice(dt) {
      average += (ctx.volts('+', '-') - average) * Math.min(1, dt / 0.005)
    },
  }
}
