import { Resistor } from '../../circuits/elements.ts'
import type { DeviceFactory } from '../../core/device.ts'

/** How fast a hand turns a knob, in rad/s, and how near and how still it is when the hand lets go. */
const HAND_SPEED = 6
const NEAR = 0.002
const STILL = 0.05

/** A knob with a wiper on a resistive track. A hand, or a mechanism on its shaft, has to push it past its own friction. */
export const potentiometer: DeviceFactory = (ctx) => {
  const shaft = ctx.name('shaft')
  const [total, travel, friction, inertia] = [ctx.param('ohms'), ctx.param('travel'), ctx.param('friction'), ctx.param('inertia')]
  const [below, above] = [['1', '2'], ['2', '3']].map(([a, b]) => ctx.add(new Resistor(ctx.node(a!), ctx.node(b!), total / 2))) as [Resistor, Resistor]
  const end = ctx.param('endShare')
  let share = -1
  let wanted: number | null = null
  ctx.probe('turn', 'Knob', '%', [0, 100], () => 100 * share)
  const angle = (percent: number) => (percent / 100 - 0.5) * travel
  const left = ctx.control('turn', 'knob', 'turn', 50, (to) => (wanted = angle(to)))

  return {
    joints: { shaft: { armature: inertia, dryFriction: friction, start: angle(left) } },
    beginStep() {
      const now = Math.max(0, Math.min(1, ctx.physics.jointPosition(shaft) / travel + 0.5))
      if (Math.abs(now - share) < 1e-5) return
      share = now
      below.ohms = total * (end + share * (1 - 2 * end))
      above.ohms = total - below.ohms
    },
    endStep() {
      if (wanted === null) return
      const off = wanted - ctx.physics.jointPosition(shaft)
      const speed = ctx.physics.jointSpeed(shaft)
      if (Math.abs(off) < NEAR && Math.abs(speed) < STILL) {
        wanted = null
        return
      }
      const aim = Math.max(-HAND_SPEED, Math.min(HAND_SPEED, 20 * off))
      const torque = Math.sign(off) * friction + ((aim - speed) * inertia) / ctx.physics.timestep / 2
      ctx.physics.push(shaft, Math.max(-5 * friction, Math.min(5 * friction, torque)))
    },
  }
}
