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
  const grounded = (n: Net) => n.pins.some((p) => ['board', 'power'].includes(partOf(p).category) && isGround(portOf(p)))
  const battery = (n: Net) => n.pins.find((p) => partOf(p).category === 'power' && portOf(p) === '+')
  /** A pin that a board or a driver gives volts on. */
  const rail = (n: Net) => n.pins.find((p) => (isBoard(p) && /^\d+V\d*$/.test(portOf(p))) || (portOf(p) === '5V' && number(partOf(p), 'regulatorLimitAmps') && joined(`${instanceOf(p)}.12V`)))
  const fed = (n: Net) => !!battery(n) || !!rail(n)
  return {
    net, partOf, defOf, signalOn, grounded, fed,
    ofType: (...types: string[]) => [...parts].filter(([, p]) => p.model && types.includes(p.model.type)),
    /** Whether something holds this wire at a voltage, whatever is asked of it. */
    firm: (n: Net) => grounded(n) || fed(n) || !!signalOn(n) || n.pins.some((p) => partOf(p).category === 'driver' && outputOf(portOf(p))),
    /** What to call a wire that something holds. */
    called(n: Net): string {
      if (grounded(n)) return 'GND'
      const pin = rail(n) ?? (battery(n) ? undefined : (signalOn(n) ?? n.pins[0]!))
      return pin ? portOf(pin) : partOf(battery(n)!).model!.type.includes('battery') ? 'the battery' : 'the supply'
    },
  }
}
