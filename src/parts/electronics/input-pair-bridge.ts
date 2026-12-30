import { Resistor, Source } from '../../circuits/elements.ts'
import type { DeviceFactory } from '../../core/device.ts'
import { mosfetLeg, type Leg } from '../models/mosfet-dual-bridge.ts'

/** Output pair for each input state, from the DRV8833 datasheet's table 1. */
export const inputPairState = (in1: boolean, in2: boolean): [Leg, Leg] =>
  in1 && in2 ? ['low', 'low'] : in1 ? ['high', 'low'] : in2 ? ['low', 'high'] : ['off', 'off']

/** Two MOSFET bridges with two inputs each and no speed pin, as in the DRV8833. Pulsing one input sets the speed, and the other picks coasting or braking. */
export const inputPairBridge: DeviceFactory = (ctx) => {
  ctx.add(new Resistor(ctx.node('VIN'), ctx.node('GND'), 5 / ctx.param('supplyAmps')))
  let powered = false
  const update = () => {
    for (const c of channels) {
      const [a, b] = powered && awake.high ? inputPairState(c.in1.high, c.in2.high) : (['off', 'off'] as const)
      c.leg1(a)
      c.leg2(b)
    }
  }
  const input = (pin: string, volts = 'highVolts') => ctx.input(pin, () => ctx.param(volts), () => update())
  // The board pulls it up, so it's awake unless something holds it low.
  const awake = input('nSLEEP', 'wakeVolts')
  const pull = ctx.digital('nSLEEP') ? ctx.output('nSLEEP') : null
  const pulled = pull ? null : ctx.add(new Source(ctx.node('nSLEEP'), ctx.node('GND'), 0, ctx.param('sleepPullOhms')))
  const leg = (pin: string) => mosfetLeg(ctx, pin, 'VIN', { high: ctx.param('highOhms'), low: ctx.param('lowOhms') })
  const channels = ['A', 'B'].map((x) => ({ in1: input(`${x}IN1`), in2: input(`${x}IN2`), leg1: leg(`${x}OUT1`), leg2: leg(`${x}OUT2`) }))

  return {
    afterSlice() {
      const now = ctx.volts('VIN', 'GND') >= ctx.param('minVolts')
      if (now === powered) return
      powered = now
      const volts = powered ? ctx.param('sleepPullVolts') : 0
      pull?.set(powered ? 'pullup' : 'float', volts)
      if (pulled) pulled.volts = volts
      update()
    },
  }
}
