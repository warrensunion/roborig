import { Junction, Source } from '../../circuits/elements.ts'
import type { DeviceFactory } from '../../core/device.ts'
import type { Vec3 } from '../../core/format.ts'

/** How much comes back at each distance in millimetres, next to the best one. Read off the TCRT5000 datasheet, figure 9. */
const NEARNESS = [[0, 0], [0.2, 0.2], [0.5, 0.5], [1, 0.76], [1.5, 0.9], [2, 0.98], [2.5, 1], [3, 0.98], [4, 0.88], [5, 0.77], [6, 0.655], [7, 0.56], [8, 0.475], [10, 0.35], [12, 0.27], [14, 0.22], [15.5, 0.195]] as const
const FURTHEST = NEARNESS.at(-1)!

export function nearness(metres: number): number {
  const mm = metres * 1000
  const i = NEARNESS.findIndex(([d]) => d >= mm)
  // Past the end of the figure the light spreads out both ways, so it thins with the square of the distance at least.
  if (i < 0) return (FURTHEST[1] * FURTHEST[0] * FURTHEST[0]) / (mm * mm)
  if (i === 0) return 0
  const [[d0, a], [d1, b]] = [NEARNESS[i - 1]!, NEARNESS[i]!]
  return a + ((b - a) * (mm - d0)) / (d1 - d0)
}

/** How far the sensor sits from the middle of its board. */
const EYE = 0.0055
/** Where it looks, as shares of the light: the middle of its spot and four places round it. */
const SPOT = [[0, 0, 1 / 3], [1, 0, 1 / 6], [-1, 0, 1 / 6], [0, 1, 1 / 6], [0, -1, 1 / 6]] as const

/** An infrared LED and a transistor side by side, behind a comparator with a trimmer. More light pulls AOUT and DOUT down. */
export const reflectiveSensor: DeviceFactory = (ctx) => {
  const board = ctx.name('board')
  const [vcc, gnd] = [ctx.node('VCC'), ctx.node('GND')]
  const supply = () => ctx.volts('VCC', 'GND')
  const lamp = ctx.add(new Junction(vcc, gnd, ctx.param('lampVolts'), ctx.param('lampOhms')))
  const pull = ctx.param('pullOhms')
  const analog = ctx.connected('AOUT') ? ctx.add(new Source(ctx.node('AOUT'), gnd, 0, pull)) : null
  const digital = !ctx.connected('DOUT') ? null : ctx.digital('DOUT') ? ctx.output('DOUT') : ctx.drive('DOUT', 'VCC', 'GND', pull)
  const [high, reach, side] = [ctx.param('eyeHeight'), ctx.param('reach'), ctx.param('spotRadius')]
  const eyes: Vec3[] = SPOT.map(([x, y]) => [EYE + x * side, y * side, high])
  let trim = ctx.param('trim')
  /** What each place sends back, next to white card at the best distance. */
  const back = SPOT.map(() => 0)
  let next = -1
  let volts = 0
  let dark: boolean | null = null
  ctx.probe('volts', 'Darkness', 'V', [0, 5], () => volts, { sensed: true })
  // It only decides when DOUT changes.
  if (digital) trim = ctx.control('trim', 'trimmer', 'turn', 100 * trim, (to) => (trim = to / 100)) / 100

  const look = (i: number) => {
    const hit = ctx.physics.ray(board, eyes[i]!, [0, 0, 1], reach)
    // Black paper still sends 7% back. The figures are next to card that reflects 90%.
    back[i] = hit ? nearness(hit.distance) * hit.facing * (ctx.param('blackShare') + ((1 - ctx.param('blackShare')) * hit.shade) / ctx.param('cardShade')) : 0
  }

  return {
    beginStep() {
      // The middle every time and the rest in turn, since each look costs time and none of them moves far in 5 ms.
      if (next < 0) for (let i = 1; i < eyes.length; i++) look(i)
      look(0)
      next = (next + 1) % (eyes.length - 1)
      look(next + 1)
      const current = Math.max(0, (supply() - ctx.param('lampVolts')) / lamp.ohms) * ctx.param('coupling') * SPOT.reduce((sum, [, , share], i) => sum + share * back[i]!, 0)
      volts = Math.min(supply(), Math.max(ctx.param('fullVolts'), supply() - current * pull))
      if (analog) analog.volts = volts
      const now = volts > trim * supply() && supply() >= ctx.param('minVolts')
      if (now === dark) return
      dark = now
      digital?.set(dark ? 'high' : 'low', dark ? supply() : 0)
    },
  }
}
