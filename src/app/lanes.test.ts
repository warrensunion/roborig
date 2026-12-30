import { expect, it } from 'vitest'
import type { ProbeInfo } from '../sim/protocol.ts'
import { LIBRARY } from '../parts/library.ts'
import { EXAMPLES } from './examples.ts'
import { heading, lanesFor, show } from './lanes.ts'
import { Traces } from './traces.ts'

const probe = (id: string, label: string, unit: string, range: [number, number] = [0, 5]): ProbeInfo => ({ id, label, unit, range })
const lanes = (...probes: ProbeInfo[]) => lanesFor(new Traces(probes), EXAMPLES[0]!.robot, LIBRARY, null).map((l) => [heading(l), l.traces.map((t) => t.probe.id), l.range])

it('puts motors together, and never two different things because both are in volts', () => {
  expect(lanes(
    probe('left.amps', 'Motor current', 'A', [-2, 2]), probe('right.amps', 'Motor current', 'A', [-2, 2]), probe('lamp.amps', 'LED current', 'A', [0, 0.03]),
    probe('battery.volts', 'Battery', 'V', [0, 9]), probe('eye1.volts', 'Darkness', 'V'), probe('eye2.volts', 'Darkness', 'V'),
  )).toEqual([
    ['Battery', ['battery.volts'], [0, 9]], ['Darkness, V', ['eye1.volts', 'eye2.volts'], [0, 5]],
    ['Motor current, A', ['left.amps', 'right.amps'], [-2, 2]], ['LED current', ['lamp.amps'], [0, 0.03]],
  ])
  // A servo beside a plain motor is one more motor, and on its own it's a servo.
  expect(lanes(probe('grip.amps', 'Servo current', 'A', [0, 2.5]), probe('left.amps', 'Motor current', 'A', [-2, 2]))).toEqual([['Motor current, A', ['grip.amps', 'left.amps'], [-2, 2.5]]])
  expect(lanes(probe('a.amps', 'Servo current', 'A'), probe('b.amps', 'Servo current', 'A'))).toEqual([['Servo current, A', ['a.amps', 'b.amps'], [0, 5]]])
})
it('says small currents in milliamps, and everything in what a person would say', () => {
  expect(show(0.0137, 'A', [0, 0.03], false)).toBe('13.7 mA')
  expect(show(1.234, 'A', [-2, 2], false)).toBe('1.23 A')
  expect(show(0.184, 'm', [0, 2], false)).toBe('18.4 cm')
  expect(show(1, '', [0, 1], false)).toBe('1')
  expect(show(-0.0004, 'A', [-2, 2], true)).toBe('0.00')
  expect(show(null, 'V', [0, 5], false)).toBe('–')
  expect(lanes(probe('a.amps', 'LED current', 'A', [0, 0.03]), probe('b.amps', 'LED current', 'A', [0, 0.03]))[0]![0]).toBe('LED current, mA')
})
it('leaves out what something else already shows', () => {
  expect(lanes(probe('battery.amps', 'Battery current', 'A'), probe('r.amps', 'Resistor current', 'A'), probe('lamp.light', 'Light', '%'), probe('button.pressed', 'Button pressed', '', [0, 1]))).toEqual([['Button pressed', ['button.pressed'], [0, 1]]])
})
