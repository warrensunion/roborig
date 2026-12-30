// Which readings are graphed, and which share a lane.
import { nameOf } from '../cad/import/mount.ts'
import type { PartLibrary } from '../core/assembly.ts'
import type { RobotFile } from '../core/format.ts'
import type { ProbeInfo } from '../sim/protocol.ts'
import { pinName } from './build/wires.ts'
import type { Traces } from './traces.ts'

/** The lane for a wire someone tapped. */
export const WIRE = 'wire'
/** Readings that would only add clutter here. An LED's light follows its current, and it glows on the bench. */
const HIDDEN = new Set(['torque', 'running', 'aim', 'light'])
/** Currents that are the sum of what is already shown, or the same as something in line with them, and a supply that says so itself when it's low. */
const SAID = new Set(['Battery current', 'Supply current', 'Resistor current', 'Buzzer current', 'Driver’s own 5 V'])
const ORDER = ['rail', 'volts', 'amps', 'speed', 'angle', 'distance']
const SINGLE: Record<string, string> = { rail: '#cc3f3f', volts: '#a0522d', distance: '#7a55b3' }
const PAIR = ['#c77f0a', '#2f6fb8', '#3c8a5b', '#7a55b3']

export interface Trace { index: number; probe: ProbeInfo; color: string; name: string }
export interface Lane { key: string; label: string; unit: string; range: [number, number]; mark?: ProbeInfo['mark']; share: number; traces: Trace[] }

export function lanesFor(traces: Traces, robot: RobotFile, library: PartLibrary, pin: string | null): Lane[] {
  const lanes = new Map<string, Lane>()
  traces.probes.forEach((probe, index) => {
    const [instance, reading] = probe.id.split('.') as [string, string]
    if (HIDDEN.has(reading) || SAID.has(probe.label)) return
    // Servos and plain motors together are all motors. Anything else only shares with its own kind.
    const key = `${reading} ${probe.unit} ${/^(Servo|Motor)/.test(probe.label) ? 'Motor' : probe.label}`
    const lane = lanes.get(key) ?? { key, label: probe.label, unit: probe.unit, range: probe.range, mark: probe.mark, share: probe.mark ? 1.7 : 1, traces: [] }
    lane.range = [Math.min(lane.range[0], probe.range[0]), Math.max(lane.range[1], probe.range[1])]
    if (!probe.label.startsWith('Servo')) lane.label = probe.label
    lane.traces.push({ index, probe, color: '', name: robot.parts[instance] ? nameOf(robot, library, instance) : instance })
    lanes.set(key, lane)
  })
  // Values go three to a line under the name, and need the height for it.
  for (const lane of lanes.values()) if (lane.traces.length > 2) lane.share = lane.traces.length > 3 ? 2.4 : 1.7
  for (const lane of lanes.values()) lane.traces.forEach((t, i) => (t.color = lane.traces.length > 1 ? PAIR[i % PAIR.length]! : SINGLE[lane.key.split(' ')[0]!] ?? '#1f5b50'))
  const rank = (l: Lane) => (ORDER.indexOf(l.key.split(' ')[0]!) + 100) % 100
  const sorted = [...lanes.values()].sort((a, b) => rank(a) - rank(b))
  const index = pin ? traces.wire(pin) : -1
  if (!pin || index < 0) return sorted
  const name = pinName(robot, library, pin)
  const probe: ProbeInfo = { id: `${pin}.${WIRE}`, label: name, unit: 'V', range: [0, 5.5] }
  return [{ key: WIRE, label: name, unit: 'V', range: [0, 5.5], share: 1.4, traces: [{ index, probe, color: '#1f5b50', name }] }, ...sorted]
}

/** Two or more traces share a lane, so their unit goes here instead of after each value. */
export const heading = ({ label, unit, range, traces }: Lane) => (traces.length < 2 || !unit ? label : `${label}, ${said(unit, range)[0]}`)

/** The unit a person would use, and how many of them there are in one of ours. */
const said = (unit: string, range: [number, number]): [string, number] => (unit === 'm' ? ['cm', 100] : unit === 'A' && range[1] <= 0.1 ? ['mA', 1000] : [unit, 1])

export function show(value: number | null, unit: string, range: [number, number], bare: boolean): string {
  if (value === null || !Number.isFinite(value)) return '–'
  if (!unit) return value.toFixed(0)
  const [name, times] = said(unit, range)
  const text = (value * times).toFixed(name === 'V' || name === 'A' ? 2 : 1).replace(/^-(0\.?0*)$/, '$1')
  return bare ? text : `${text} ${name}`
}
