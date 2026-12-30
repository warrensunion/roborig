import { Source } from '../../circuits/elements.ts'
import { exp } from '../../core/dmath.ts'
import type { DeviceFactory } from '../../core/device.ts'
import type { PartFile } from '../../core/format.ts'

/** Open-circuit voltage of one lithium-ion cell at `s` of full charge (Chen and Rincón-Mora 2006, eq. 2). */
export const lithiumVolts = (s: number): number => -1.031 * exp(-35 * s) + 3.685 + 0.2156 * s - 0.1178 * s * s + 0.3201 * s * s * s

/** Open-circuit volts of an alkaline AA cell at each tenth of its charge, from empty to new. Read off TI's SLVA194, figure 3. */
const ALKALINE = [1.06, 1.19, 1.226, 1.25, 1.27, 1.285, 1.306, 1.335, 1.37, 1.42, 1.59]

export function alkalineVolts(s: number): number {
  const at = Math.max(0, Math.min(1, s)) * (ALKALINE.length - 1)
  const below = Math.min(Math.floor(at), ALKALINE.length - 2)
  return ALKALINE[below]! + (at - below) * (ALKALINE[below + 1]! - ALKALINE[below]!)
}

/** What a battery or supply gives with nothing on it. */
export function openVolts(part: PartFile): number {
  const q = (name: string) => part.model?.params[name]?.value
  return q('volts') ?? (q('cells') ?? 0) * (part.model?.type === 'alkaline-battery' ? alkalineVolts : lithiumVolts)(q('charge') ?? 1)
}

/** What an empty cell's own resistance climbs to, more or less. It still shows some volts, and can't drive anything. */
const EMPTY_OHMS = 100

const battery = (cellVolts: (charge: number) => number): DeviceFactory => (ctx) => {
  const cells = ctx.param('cells')
  const capacity = ctx.param('capacity')
  let charge = ctx.param('charge')
  const source = ctx.add(new Source(ctx.node('+'), ctx.node('-'), cells * cellVolts(charge), cells * ctx.param('cellOhms') + ctx.param('contactOhms')))
  let sum = 0
  let seconds = 0
  let amps = 0
  const least = ctx.part.model!.params['minCellVolts']?.value ?? -Infinity
  let harmed = false
  source.onCommit = (now, dt) => {
    sum += now * dt
    seconds += dt
  }
  ctx.probe('volts', 'Battery', 'V', [0, 9], () => ctx.volts('+', '-'), { fast: true })
  ctx.probe('amps', 'Battery current', 'A', [0, 4], () => amps)
  return {
    endStep() {
      amps = seconds > 0 ? sum / seconds : 0
      if (charge > 0 && charge - sum / capacity <= 0) {
        ctx.report('fault', 'The battery is empty')
        source.ohms = cells * EMPTY_OHMS
      }
      charge = Math.max(0, charge - sum / capacity)
      source.volts = cells * cellVolts(charge)
      const each = ctx.volts('+', '-') / cells
      if (!harmed && seconds > 0 && each < least) {
        harmed = true
        ctx.report('warning', `Its cells are down to ${each.toFixed(2)} V. Below ${least} V a LiPo is damaged for good, so stop and charge it`)
      }
      sum = seconds = 0
    },
  }
}

export const lithiumBattery = battery(lithiumVolts)

export const alkalineBattery = battery(alkalineVolts)
