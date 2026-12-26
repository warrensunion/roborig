// What each wire carries, in colours and words.
import { nameOf } from '../../cad/import/mount.ts'
import { assemble, type PartLibrary } from '../../core/assembly.ts'
import type { RobotFile } from '../../core/format.ts'
import { instanceOf, portOf, type Wire } from './robot.ts'

export const CARRIES = {
  ground: '#2b2d31',
  /** Straight from a battery or a supply. */
  supply: '#d64545',
  /** The board's own 5 V. */
  board: '#e08a3c',
  /** Current that's switched, such as to a motor. */
  motor: ['#8a5a3c', '#c9a27c'],
  signal: ['#e3c23f', '#4f9d69', '#3f7fc4', '#8e6bbf', '#c97bb0', '#5fb3b3', '#c9ccd1'],
} as const

export const isGround = (pin: string) => /^(GND\d*|-)$/.test(portOf(pin))

/** The colour each wire is drawn in. The person's own choice wins, and otherwise it says what the wire carries. */
export function colorsOf(robot: RobotFile, library: PartLibrary): string[] {
  const { netOf, parts } = assemble(robot, library)
  const category = (pin: string) => parts.get(instanceOf(pin))?.category
  return robot.wires.map((wire) => {
    if (wire.color) return wire.color
    const { pins, logicOnly } = netOf.get(wire.from)!
    if (pins.some(isGround)) return CARRIES.ground
    if (pins.some((p) => category(p) === 'power')) return CARRIES.supply
    if (pins.some((p) => category(p) === 'board' && /^\d+V\d*$/.test(portOf(p)))) return CARRIES.board
    // By the board's pin number, so it stays the same whatever else is wired.
    const at = (from: string[]) => Number(from.map((p) => /\d+$/.exec(portOf(p))?.[0]).find(Boolean) ?? 0)
    if (!logicOnly && !pins.some((p) => category(p) === 'board')) return CARRIES.motor[pins.some((p) => /-$|2$/.test(portOf(p))) ? 1 : 0]
    return CARRIES.signal[(at(pins.filter((p) => category(p) === 'board')) || at(pins)) % CARRIES.signal.length]!
  })
}

/** Such as "Left motor M+". */
export const pinName = (robot: RobotFile, library: PartLibrary, ref: string): string => `${nameOf(robot, library, instanceOf(ref))} ${portOf(ref)}`

/** The wires on one pin, and the pin at the other end of each. */
export const wiresAt = (robot: RobotFile, ref: string): { wire: Wire; other: string }[] =>
  robot.wires.flatMap((wire) => (wire.from === ref ? [{ wire, other: wire.to }] : wire.to === ref ? [{ wire, other: wire.from }] : []))
