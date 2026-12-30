import { Switch } from '../../circuits/elements.ts'
import type { DeviceFactory } from '../../core/device.ts'

/** Newtons a finger pushes with. */
const FINGER = 2.5

/** A button that closes when it's pushed hard enough, whether by a finger or by something the robot runs into. */
export const pushButton: DeviceFactory = (ctx) => {
  const cap = ctx.name('cap')
  const contact = ctx.add(new Switch(ctx.node('1'), ctx.node('3'), ctx.param('contactOhms')))
  let finger = 0
  /** What leans on it, evened out. A real cap follows whatever pushes it for a quarter of a millimetre, and ours can't move. */
  let push = 0
  let pressed = false
  let settling = false
  ctx.probe('pressed', 'Button pressed', '', [0, 1], () => (pressed ? 1 : 0))
  ctx.control('press', '', 'press', 0, (to) => (finger = to * FINGER))

  /** Metal contacts knock against each other a few times before they rest. */
  const change = () => {
    pressed = !pressed
    settling = true
    contact.closed = pressed
    const flips = 2 * Math.floor(ctx.random.next() * 4)
    const times = Array.from({ length: flips }, () => ctx.random.next() * ctx.param('bounceSeconds')).sort((a, b) => a - b)
    for (const at of times) ctx.after(at, () => (contact.closed = !contact.closed))
    ctx.after(ctx.param('bounceSeconds'), () => (settling = false))
  }

  return {
    beginStep() {
      push += (Math.max(0, ctx.physics.force(cap)[2]) - push) * Math.min(1, ctx.physics.timestep / ctx.param('giveSeconds'))
      if (settling) return
      const all = finger + push
      if (pressed ? all < ctx.param('releaseForce') : all > ctx.param('pressForce')) change()
    },
  }
}
