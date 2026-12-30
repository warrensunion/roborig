import { Capacitor, Junction, Regulator, Resistor } from '../../circuits/elements.ts'
import type { DeviceContext, DeviceFactory } from '../../core/device.ts'

type Leg = 'high' | 'low' | 'off'

/** Output pair for each input state, from the L298 datasheet's figure 6. */
export const bipolarState = (in1: boolean, in2: boolean, enable: boolean): [Leg, Leg] =>
  enable ? [in1 ? 'high' : 'low', in2 ? 'high' : 'low'] : ['off', 'off']

/**
 * Bipolar transistors drop most of their voltage whatever the current, and carry it one way only. So current the other way,
 * from a motor that's braking or letting go, has to find a diode.
 */
function makeLeg(ctx: DeviceContext, pin: string): (state: Leg) => void {
  const [out, supply, ground] = [ctx.node(pin), ctx.node('12V'), ctx.node('GND')]
  // A straight line through the datasheet's figures at 1 A and 2 A.
  const transistor = (from: number, to: number, side: 'source' | 'sink') => {
    const [one, two] = [ctx.param(`${side}Volts1A`), ctx.param(`${side}Volts2A`)]
    return ctx.add(new Junction(from, to, 2 * one - two, two - one))
  }
  const [up, down] = [transistor(supply, out, 'source'), transistor(out, ground, 'sink')]
  for (const [from, to] of [[out, supply], [ground, out]] as const) ctx.add(new Junction(from, to, ctx.param('diodeVolts'), ctx.param('diodeOhms')))
  up.enabled = down.enabled = false
  return (state) => {
    up.enabled = state === 'high'
    down.enabled = state === 'low'
  }
}

/** An L298 on the red board most kits have, with eight diodes and a 5 V regulator. Its three jumpers are left on. */
export const bipolarDualBridge: DeviceFactory = (ctx) => {
  const [supply, logic, ground] = [ctx.node('12V'), ctx.node('5V'), ctx.node('GND')]
  ctx.add(new Regulator(supply, logic, ground, 5, ctx.param('regulatorDropout'), ctx.param('regulatorDropoutOhms'), ctx.param('regulatorStandingAmps'), ctx.param('regulatorLimitAmps')))
  for (const node of [supply, logic]) ctx.add(new Capacitor(node, ground, ctx.param('bulkFarads')))
  ctx.add(new Resistor(logic, ground, 5 / ctx.param('logicAmps')))
  const logicVolts = () => ctx.volts('5V', 'GND')
  ctx.probe('logic', 'Driver’s own 5 V', 'V', [0, 6], logicVolts)

  let powered = false
  let low = 0
  let told = false
  const update = () => {
    for (const c of channels) {
      const [a, b] = powered ? bipolarState(c.in1.high, c.in2.high, c.enable.high) : (['off', 'off'] as const)
      c.leg1(a)
      c.leg2(b)
    }
  }
  const input = (pin: string) => ctx.input(pin, () => ctx.param('highVolts'), () => update())
  const channel = (enable: string, in1: string, in2: string, out1: string, out2: string) => ({
    // With nothing wired to it, the jumper still holds the enable high.
    enable: ctx.connected(enable) ? input(enable) : { high: true },
    in1: input(in1), in2: input(in2), leg1: makeLeg(ctx, out1), leg2: makeLeg(ctx, out2),
  })
  const channels = [channel('ENA', 'IN1', 'IN2', 'OUT1', 'OUT2'), channel('ENB', 'IN3', 'IN4', 'OUT3', 'OUT4')]

  return {
    afterSlice(dt) {
      const volts = logicVolts()
      if (volts >= ctx.param('stopVolts') !== powered) {
        powered = !powered
        update()
      }
      // A dip of a few milliseconds is only a motor starting.
      low = powered && volts < ctx.param('minLogicVolts') ? low + dt : 0
      if (low < 0.05 || told) return
      told = true
      ctx.report('warning', `Its 5 V supply is only ${volts.toFixed(1)} V. ST promises nothing below ${ctx.param('minLogicVolts')} V, so a real one may misbehave. Give it 7 V or more`)
    },
  }
}
