import { Regulator } from '../../circuits/elements.ts'
import type { DeviceFactory } from '../../core/device.ts'

const FULL = 2 ** 23
/** Clock pulses in one reading, and what each number of them asks for next. */
const NEXT = { 25: { pin: 'A', gain: 128 }, 26: { pin: 'B', gain: 32 }, 27: { pin: 'A', gain: 64 } } as const

/** The HX711: a 24-bit converter for load cells, with an amplifier and a two-wire link of its own. */
export const bridgeAmplifier: DeviceFactory = (ctx) => {
  ctx.add(new Regulator(ctx.node('VCC'), ctx.node('E+'), ctx.node('GND'), ctx.param('bridgeVolts'), ctx.param('dropoutVolts'), ctx.param('dropoutOhms'), ctx.param('chipAmps')))
  const supply = () => ctx.volts('VCC', 'GND')
  const data = !ctx.connected('DT') ? null : ctx.digital('DT') ? ctx.output('DT') : ctx.drive('DT', 'VCC', 'GND', ctx.param('outputOhms'))
  const period = 1 / ctx.param('samplesPerSecond')
  const send = (high: boolean) => data?.set(high ? 'high' : 'low', high ? supply() : 0)

  let awake = false
  let input: (typeof NEXT)[keyof typeof NEXT] = NEXT[25]
  /** Counts restarts, so what was on its way before one is dropped. */
  let turn = 0
  let reading = 0
  let ready = false
  let pulses = 0
  let sum = 0
  let reference = 0
  ctx.probe('reading', 'HX711 reading', '', [0, 2 ** 21], () => reading, { sensed: true })

  /** The pulses after the 24th pick the next input. It only starts over if that's a different one. */
  const finish = (): boolean => {
    if (pulses < 25) return false
    const was = input
    input = NEXT[pulses as keyof typeof NEXT]
    ready = false
    pulses = 0
    if (was === input) return false
    restart()
    return true
  }
  const convert = () => {
    if (finish()) return
    const noise = ctx.random.normal() * ctx.param('noiseVolts')
    const share = reference > 0 ? (sum + noise * period) / reference : 0
    sum = reference = 0
    // Not while the last one is being read out.
    if (pulses > 0) return
    reading = Math.max(-FULL, Math.min(FULL - 1, Math.round(share * input.gain * 2 * FULL)))
    ready = true
    send(false)
  }
  /** It takes four conversions to settle after it wakes, or after a change of input. */
  const restart = () => {
    const mine = ++turn
    ready = false
    pulses = 0
    send(true)
    const again = () => {
      if (mine !== turn) return
      convert()
      ctx.after(period, again)
    }
    ctx.after(ctx.param('settlingPeriods') * period, again)
    ctx.after((ctx.param('settlingPeriods') - 1) * period, () => {
      if (mine === turn) sum = reference = 0
    })
  }
  const sleep = () => {
    awake = false
    turn++
    send(true)
  }

  let raised = 0
  const clock = ctx.input('SCK', () => 0.5 * supply(), (high) => {
    if (!high) {
      if (!awake && supply() >= ctx.param('minVolts')) {
        awake = true
        input = NEXT[25]
        restart()
      }
      const mine = raised
      ctx.after(ctx.param('sleepSeconds'), () => {
        if (awake && mine === raised) finish()
      })
      return
    }
    const mine = ++raised
    ctx.after(ctx.param('sleepSeconds'), () => {
      if (awake && clock.high && mine === raised) sleep()
    })
    if (!awake || !ready) return
    pulses = Math.min(27, pulses + 1)
    send(pulses > 24 || ((reading >> (24 - pulses)) & 1) === 1)
  })

  return {
    afterSlice(dt) {
      if (awake !== supply() >= ctx.param('minVolts') && !clock.high) {
        awake = !awake
        if (awake) {
          input = NEXT[25]
          restart()
        } else sleep()
      }
      sum += ctx.volts(`${input.pin}+`, `${input.pin}-`) * dt
      reference += ctx.volts('E+', 'E-') * dt
    },
  }
}
