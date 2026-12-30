import { Resistor } from '../../circuits/elements.ts'
import type { DeviceFactory } from '../../core/device.ts'
import { dcGearmotor } from '../models/dc-gearmotor.ts'

/** A gear motor with a magnet on its rotor and two Hall sensors beside it, a quarter of a pulse apart. */
export const encoderGearmotor: DeviceFactory = (ctx, program) => {
  const motor = dcGearmotor(ctx, program)
  const shaft = ctx.name('shaft')
  ctx.add(new Resistor(ctx.node('VCC'), ctx.node('GND'), 5 / ctx.param('sensorAmps')))
  const supply = () => ctx.volts('VCC', 'GND')
  const wired = ['H1', 'H2'].map((pin) => (!ctx.connected(pin) ? null : ctx.digital(pin) ? ctx.output(pin) : ctx.drive(pin, 'VCC', 'GND', ctx.param('outputOhms'))))
  /** Edges in a turn of the wheel: two on each wire for every pulse. */
  const edges = 4 * ctx.param('pulsesPerMotorTurn') * ctx.param('gearRatio')
  let powered = false
  let at = 0
  let quarter = 0

  const show = () => {
    const q = ((quarter % 4) + 4) % 4
    // Forward, H2 is already high when H1 rises.
    for (const [out, high] of [[wired[0], q >= 2], [wired[1], q === 1 || q === 2]] as const) out?.set(powered && high ? 'high' : 'low', powered && high ? supply() : 0)
  }

  return {
    ...motor,
    beginStep() {
      motor.beginStep!()
      // Plays the last step's turning back over this one, so every edge comes at its own moment, 1 ms late.
      const next = (ctx.physics.jointPosition(shaft) / (2 * Math.PI)) * edges
      const moved = next - at
      const to = Math.floor(next)
      for (let q = Math.floor(at), way = Math.sign(to - q); q !== to; q += way) {
        const share = ((way > 0 ? q + 1 : q) - at) / moved
        ctx.after(share * ctx.physics.timestep, () => {
          quarter += way
          show()
        })
      }
      at = next
    },
    afterSlice(dt) {
      motor.afterSlice!(dt)
      if (supply() >= ctx.param('minVolts') === powered) return
      powered = !powered
      show()
    },
  }
}
