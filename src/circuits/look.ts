// What the wiring checks ask about a robot's wires.
import type { Assembly, Net } from '../core/assembly.ts'
import type { PartFile } from '../core/format.ts'

export const isGround = (pin: string) => /^(GND\d*|-)$/.test(pin)
/** Where a driver takes the current for its motors. */
export const isMotorSupply = (pin: string) => /^(VM|VIN|12V)$/.test(pin)
export const instanceOf = (pin: string) => pin.slice(0, pin.indexOf('.'))
export const portOf = (pin: string) => pin.slice(pin.indexOf('.') + 1)

/** Which motor a driver's output is for: A for AO1, AOUT2 and OUT1. */
export function outputOf(pin: string): string | undefined {
  const [, letter, number] = /^(?:([A-Z])O(?:UT)?[12]|OUT([1-4]))$/.exec(pin) ?? []
  return letter ?? (number && (Number(number) <= 2 ? 'A' : 'B'))
}
/** The same for the inputs that say which way it turns: A for AIN1 and IN2. */
export function inputOf(pin: string): string | undefined {
  const [, letter, number] = /^(?:([A-Z])IN[12]|IN([1-4]))$/.exec(pin) ?? []
  return letter ?? (number && (Number(number) <= 2 ? 'A' : 'B'))
}

export const number = (part: PartFile, name: string): number | undefined => part.model?.params[name]?.value
export const listed = (all: readonly string[], or = 'or') => (all.length < 2 ? all.join() : `${all.slice(0, -1).join(', ')} ${or} ${all.at(-1)}`)

/** Two pins of a button that are one piece of metal, when both have wires on them. */
export function sameSide({ robot }: Assembly, button: string): string[] | undefined {
  const wired = new Set(robot.wires.flatMap((w) => [w.from, w.to]))
  return [['1', '2'], ['3', '4']].find((pair) => pair.every((p) => wired.has(`${button}.${p}`)))
}

export interface Look extends Assembly {
  nameOf(id: string): string
  /** Whether a pin goes to any other part. */
  joined(pin: string): boolean
  /** Volts from one net up to another, or null if nothing says. */
  between(from: Net, to: Net): number | null
  warn(message: string, ...pins: string[]): void
  fault(message: string, ...pins: string[]): void
}

export function wiresOf({ parts, netOf, joined }: Look) {
  const net = (id: string, pin: string) => netOf.get(`${id}.${pin}`)!
  const partOf = (pin: string) => parts.get(instanceOf(pin))!
  const defOf = (pin: string): PartFile['pins'][number] => partOf(pin).pins.find((p) => p.id === portOf(pin))!
  const isBoard = (pin: string) => partOf(pin).category === 'board'
  /** The pin of a board that reads or drives this wire. */
  const signalOn = (n: Net) => n.pins.find((p) => isBoard(p) && defOf(p).kind !== 'power')
  const battery = (n: Net) => n.pins.find((p) => partOf(p).category === 'power' && portOf(p) === '+')
  const boardGround = (n: Net) => n.pins.some((p) => isBoard(p) && isGround(portOf(p)))
  /** Between two batteries in a row, a - isn't ground. */
  const grounded = (n: Net) => boardGround(n) || (!battery(n) && n.pins.some((p) => partOf(p).category === 'power' && isGround(portOf(p))))
  /** A pin that a board or a driver gives volts on. */
  const rail = (n: Net) => n.pins.find((p) => (isBoard(p) && /^\d+V\d*$/.test(portOf(p))) || (portOf(p) === '5V' && number(partOf(p), 'regulatorLimitAmps') && joined(`${instanceOf(p)}.12V`)))
  const fed = (n: Net) => !boardGround(n) && !!(battery(n) ?? rail(n))
  const output = (n: Net) => n.pins.find((p) => partOf(p).category === 'driver' && outputOf(portOf(p)))
  const ofType = (...types: string[]) => [...parts].filter(([, p]) => p.model && types.includes(p.model.type))
  const ends = (type: string, one: string, two: string) => ofType(type).map(([id]) => ({ id, ends: [net(id, one), net(id, two)] as const }))
  const [resistors, buttons, leds] = [ends('resistor', '1', '2'), ends('push-button', '1', '3'), ends('led', 'A', 'K')]
  /** The wires on the far side of these parts from this one. */
  const across = (from: Net, those: typeof resistors) => those.flatMap(({ ends: [a, b] }) => (a === b ? [] : a === from ? [b] : b === from ? [a] : []))
  return {
    net, partOf, defOf, signalOn, grounded, fed, rail, output, ofType, resistors, buttons, leds, across,
    /** Whether a battery or a supply feeds this wire, or whatever else will do, through a switch or a resistor if need be. */
    powered(from: Net, willDo: (n: Net) => boolean = () => false): boolean {
      const all = new Set([from])
      for (const n of all) {
        if (battery(n) || willDo(n)) return true
        if (!grounded(n)) for (const next of across(n, [...resistors, ...buttons])) all.add(next)
      }
      return false
    },
    /** Whether something holds this wire at a voltage, whatever is asked of it. */
    firm: (n: Net) => grounded(n) || fed(n) || !!signalOn(n) || !!output(n),
    /** What to call a wire that something holds. */
    called(n: Net): string {
      if (grounded(n)) return 'GND'
      const pin = rail(n) ?? (battery(n) ? undefined : (signalOn(n) ?? output(n) ?? n.pins[0]!))
      return pin ? portOf(pin) : partOf(battery(n)!).model!.type.includes('battery') ? 'the battery' : 'the supply'
    },
  }
}
