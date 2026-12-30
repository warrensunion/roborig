import { Junction } from '../../circuits/elements.ts'
import type { DeviceFactory } from '../../core/device.ts'

/** Seconds an eye takes to follow a light. Faster flicker than this is only seen as dimmer. */
const EYE = 0.02
/** Seconds of too much current before it's worth a word. */
const PATIENCE = 0.05

export const led: DeviceFactory = (ctx) => {
  const [one, two] = [ctx.param('volts10mA'), ctx.param('volts20mA')]
  const ohms = (two - one) / 0.01
  const junction = ctx.add(new Junction(ctx.node('A'), ctx.node('K'), one - 0.01 * ohms, ohms))
  const amps = () => Math.max(0, ctx.volts('A', 'K') - junction.threshold) / ohms
  let sum = 0
  let seconds = 0
  let average = 0
  let light = 0
  let hot = 0
  let told = false
  ctx.probe('amps', 'LED current', 'A', [0, 0.03], () => average)
  ctx.probe('light', 'Light', '%', [0, 100], () => light)
  return {
    beginStep() {
      sum = seconds = 0
    },
    afterSlice(dt) {
      sum += amps() * dt
      seconds += dt
    },
    endStep() {
      average = seconds > 0 ? sum / seconds : 0
      // It gives light in proportion to its current. 100% is what it gives at 20 mA.
      light += (100 * (average / 0.02) - light) * Math.min(1, seconds / EYE)
      hot = average > ctx.param('maxAmps') ? hot + seconds : 0
      if (hot < PATIENCE || told) return
      told = true
      ctx.report('fault', `It has ${(average * 1000).toFixed(0)} mA through it and can take ${ctx.param('maxAmps') * 1000} mA, so a real one would burn out. It needs a resistor`)
    },
  }
}
