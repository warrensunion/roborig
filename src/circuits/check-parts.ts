// Wiring mistakes with small parts, and with asking for more current than there is.
import type { Assembly, Net } from '../core/assembly.ts'
import type { PartFile } from '../core/format.ts'

export const isGround = (pin: string) => /^(GND\d*|-)$/.test(pin)
export const instanceOf = (pin: string) => pin.slice(0, pin.indexOf('.'))
export const portOf = (pin: string) => pin.slice(pin.indexOf('.') + 1)

/** Which motor a driver's output is for: A for AO1, AOUT2 and OUT1. */
export function outputOf(pin: string): string | undefined {
  const [, letter, number] = /^(?:([A-Z])O(?:UT)?[12]|OUT([1-4]))$/.exec(pin) ?? []
  return letter ?? (number && (Number(number) <= 2 ? 'A' : 'B'))
}

/** Pins that give a voltage to measure, by kind of part. */
const MEASURED: Record<string, string> = { potentiometer: '2', 'reflective-sensor': 'AOUT' }
/** Parts that do nothing until every side of them is wired. */
const NEEDS_ALL = ['led', 'resistor', 'push-button', 'load-cell']
/** What sets the speed on a driver that has a pin for it. */
const isSpeed = (pin: string) => /^(PWM|EN)[AB]$/.test(pin)
/** Pins of an Uno that can be part of the way on, and the two that can't while the Servo library runs. */
const PARTLY = ['D3', 'D5', 'D6', 'D9', 'D10', 'D11']
const SERVO_TAKES = ['D9', 'D10']
/** What an LED drops, near enough to pick a resistor. */
const LED_VOLTS = 1.8
const RESISTORS = [[220, '220 Ω'], [1000, '1 kΩ'], [10_000, '10 kΩ']] as const

export interface Look extends Assembly {
  nameOf(id: string): string
  joined(pin: string): boolean
  /** Volts from one net up to another, or null if nothing says. */
  between(from: Net, to: Net): number | null
  warn(message: string, ...pins: string[]): void
  fault(message: string, ...pins: string[]): void
}

const listed = (all: string[]) => `${all.slice(0, -1).join(', ')} or ${all.at(-1)}`

export function checkParts(look: Look): void {
  const { parts, netOf, nameOf, joined, between, warn, fault } = look
  const net = (id: string, pin: string) => netOf.get(`${id}.${pin}`)!
  const partOf = (pin: string) => parts.get(instanceOf(pin))!
  const kindOf = (pin: string) => partOf(pin).pins.find((p) => p.id === portOf(pin))!.kind
  const ofType = (...types: string[]) => [...parts].filter(([, p]) => p.model && types.includes(p.model.type))
  const number = (part: PartFile, name: string) => part.model?.params[name]?.value ?? 0

  const onBoard = (n: Net) => n.pins.filter((p) => partOf(p).category === 'board')
  const signalOn = (n: Net) => onBoard(n).find((p) => kindOf(p) !== 'power')
  const grounded = (n: Net) => n.pins.some((p) => ['board', 'power'].includes(partOf(p).category) && isGround(portOf(p)))
  const fed = (n: Net) => n.pins.some((p) => (partOf(p).category === 'power' && portOf(p) === '+') || (partOf(p).category === 'board' && kindOf(p) === 'power' && !isGround(portOf(p))))
  /** Whether something holds this wire at a voltage, whatever is asked of it. */
  const firm = (n: Net) => grounded(n) || fed(n) || !!signalOn(n) || n.pins.some((p) => partOf(p).category === 'driver' && outputOf(portOf(p)))
  /** What to call a wire that something holds: its pin on the board, or else on whatever it is. */
  const called = (n: Net) => {
    const on = onBoard(n)[0] ?? n.pins.find((p) => partOf(p).category === 'power') ?? n.pins[0]!
    return isGround(portOf(on)) ? 'GND' : portOf(on)
  }

  const resistors = ofType('resistor').map(([id, part]) => ({ ends: [net(id, '1'), net(id, '2')] as const, ohms: number(part, 'ohms') }))
  /** This wire and every other that a resistor joins to it. */
  const reach = (from: Net): Set<Net> => {
    const all = new Set([from])
    for (const n of all) for (const { ends: [a, b] } of resistors) if (a === n) all.add(b)
      else if (b === n) all.add(a)
    return all
  }

  for (const [id, part] of ofType(...NEEDS_ALL)) {
    if (!part.pins.some((p) => joined(`${id}.${p.id}`))) continue
    const sides = new Map(part.pins.map((p) => [net(id, p.id), p.id]).reverse() as [Net, string][])
    for (const [, pin] of sides) if (!joined(`${id}.${pin}`)) warn(`The ${nameOf(id)} has nothing on ${pin}, so nothing flows through it.`, `${id}.${pin}`)
  }

  for (const [id] of ofType('led')) {
    const [a, k] = [net(id, 'A'), net(id, 'K')]
    if (a === k || !joined(`${id}.A`) || !joined(`${id}.K`)) continue
    const [from, to] = [[...reach(a)], [...reach(k)]]
    const isLow = (all: Net[]) => all.some(grounded) && !all.some((n) => fed(n) || signalOn(n))
    const isHigh = (all: Net[]) => all.some((n) => fed(n) || signalOn(n)) && !all.some(grounded)
    if (isLow(from) && isHigh(to)) warn(`The ${nameOf(id)} is the wrong way round, so it never lights. Swap A and K.`, `${id}.A`, `${id}.K`)
    else if (firm(a) && firm(k)) {
      const needs = ((between(k, a) ?? 5) - LED_VOLTS) / 0.02
      fault(`The ${nameOf(id)} has no resistor, so it would burn out. Put one of ${(RESISTORS.find(([ohms]) => ohms >= needs) ?? RESISTORS.at(-1)!)[1]} between ${called(a)} and its A.`, `${id}.A`)
    }
  }

  for (const [id] of ofType('push-button')) {
    const [a, b] = [net(id, '1'), net(id, '3')]
    const apart = between(a, b)
    if (a !== b && apart !== null && Math.abs(apart) > 0.5) {
      const [low, high] = apart > 0 ? [a, b] : [b, a]
      fault(`Pressing the ${nameOf(id)} joins ${called(high)} to ${called(low)}, which shorts it. Wire it between a pin and GND.`, `${id}.1`, `${id}.3`)
    }
    for (const [near, far] of [[a, b], [b, a]] as const) {
      const pin = signalOn(near)
      if (!pin || !fed(far) || near.pins.some((p) => p !== pin && partOf(p).model?.type !== 'push-button')) continue
      warn(`Nothing holds ${portOf(pin)} low while the ${nameOf(id)} is up, so a real one reads at random. Wire the button to GND in place of ${called(far)}, and use INPUT_PULLUP.`, pin)
    }
  }

  for (const [id, part] of parts) {
    const pin = MEASURED[part.model?.type ?? '']
    const on = pin && onBoard(net(id, pin))
    if (on && on.length && on.every((p) => kindOf(p) === 'logic')) warn(`${pin} on the ${nameOf(id)} gives a voltage, and ${portOf(on[0]!)} can only tell high from low. Move it to one of A0 to A5.`, `${id}.${pin}`, on[0]!)
  }
  for (const [id] of ofType('load-cell')) {
    const at = ['S+', 'S-'].flatMap((p) => signalOn(net(id, p)) ?? [])[0]
    if (at) warn(`The ${nameOf(id)} only gives a few thousandths of a volt, too little for the ${nameOf(instanceOf(at))} to read. It needs an HX711 in between.`, at)
  }

  const servos = [...parts].some(([id, p]) => p.pins.some((q) => q.id === 'SIG' && signalOn(net(id, 'SIG'))))
  const partly = PARTLY.filter((p) => !servos || !SERVO_TAKES.includes(p))
  for (const [id, part] of parts) if (part.category === 'driver') for (const { id: pin } of part.pins.filter((p) => isSpeed(p.id))) {
    const on = signalOn(net(id, pin))
    if (!on || parts.get(instanceOf(on))!.model?.type !== 'uno-board' || partly.includes(portOf(on))) continue
    const taken = PARTLY.includes(portOf(on)) ? ' while servos are in use' : ''
    warn(`${pin} on the ${nameOf(id)} sets the speed, and ${portOf(on)} can only be on or off${taken}. Move it to ${listed(partly)}.`, `${id}.${pin}`, on)
  }
}

/** Motors, servos and buzzers that can ask for more than what feeds them has. */
export function checkCurrents(look: Look): void {
  const { parts, nets, netOf, nameOf, between, warn, fault } = look
  const partOf = (pin: string) => parts.get(instanceOf(pin))!
  const number = (part: PartFile, name: string) => part.model?.params[name]?.value
  /** What a motor takes as it starts. A bare one takes more on more volts, and a servo's figure is for the volts it's made for. */
  const starts = (part: PartFile, volts: number) => number(part, 'stallAmps')! * (part.category === 'motor' ? volts / number(part, 'ratedVolts')! : 1)
  const motorsOn = (n: Net) => [...new Set(n.pins.filter((p) => number(partOf(p), 'stallAmps') !== undefined && partOf(p).pins.find((q) => q.id === portOf(p))!.kind === 'power' && !isGround(portOf(p)) && portOf(p) !== 'VCC').map(instanceOf))]
  /** The motors on each side of a driver, and the pins they're on. */
  const driven = (id: string) => {
    const sides = new Map<string, { pins: string[]; motors: Set<string> }>()
    for (const { id: pin } of parts.get(id)!.pins) {
      const side = outputOf(pin)
      if (!side) continue
      const s = sides.get(side) ?? { pins: [], motors: new Set() }
      s.pins.push(pin)
      for (const m of motorsOn(netOf.get(`${id}.${pin}`)!)) s.motors.add(m)
      sides.set(side, s)
    }
    return [...sides.values()]
  }
  const amps = (n: number) => +n.toFixed(n < 0.1 ? 2 : 1)

  for (const [id, part] of parts) {
    const most = part.category === 'driver' && number(part, 'peakAmps')
    const [supply, ground] = [part.pins.find((p) => isMotorSupply(p.id)), part.pins.find((p) => isGround(p.id))]
    const volts = most && supply && ground ? between(netOf.get(`${id}.${ground.id}`)!, netOf.get(`${id}.${supply.id}`)!) : null
    if (!most || !volts || volts < 0) continue
    for (const { pins, motors } of driven(id)) {
      const total = [...motors].reduce((sum, m) => sum + starts(parts.get(m)!, volts), 0)
      // A single motor a hair over is within what the figures are good for.
      if (total > most * 1.1) warn(`The motor${motors.size > 1 ? 's' : ''} on ${pins.join(' and ')} of the ${nameOf(id)} can take ${total.toFixed(1)} A, and it gives ${most} A at most. Use a stronger driver${motors.size > 1 ? ', or an output for each motor' : ''}.`, `${id}.${pins[0]}`)
    }
  }

  for (const [id, board] of parts) {
    const [gives, rail] = [number(board, 'regulatorLimitAmps'), netOf.get(`${id}.5V`)]
    if (board.category === 'board' && gives && rail && !rail.pins.some((p) => partOf(p).category === 'power')) {
      const fed = [...new Set([...motorsOn(rail), ...rail.pins.filter((p) => partOf(p).category === 'driver' && isMotorSupply(portOf(p))).flatMap((p) => driven(instanceOf(p)).flatMap((s) => [...s.motors]))])]
      const total = fed.reduce((sum, m) => sum + starts(parts.get(m)!, 5), 0)
      const [what, them] = fed.length > 1 ? [`${fed.length} motors`, 'them'] : ['motor', 'it']
      // It gets hot and gives up for a while, which resets the board, but it isn't harmed.
      if (total > gives) warn(`The ${what} on the ${nameOf(id)}’s 5V can take ${total.toFixed(1)} A when ${fed.length > 1 ? 'they start' : 'it starts'}, and it gives ${gives} A at most. Give ${them} a supply of ${fed.length > 1 ? 'their' : 'its'} own, and join its ground to the board’s.`, `${id}.5V`)
    }
    const limit = board.category === 'board' && number(board, 'pinLimitAmps')
    if (limit) for (const { id: pin } of board.pins.filter((p) => p.kind !== 'power')) {
      const total = netOf.get(`${id}.${pin}`)!.pins.reduce((sum, p) => sum + (isGround(portOf(p)) ? 0 : (number(partOf(p), 'ratedAmps') ?? 0)), 0)
      if (total > limit) fault(`What’s on ${pin} takes ${amps(total)} A, and ${pin} gives ${limit} A at most. Use another pin for some of it.`, `${id}.${pin}`)
    }
  }

  for (const net of nets) {
    // A pin of the board can light an LED. A motor takes many times what it gives.
    const from = net.pins.find((p) => partOf(p).category === 'board' && partOf(p).pins.find((q) => q.id === portOf(p))!.kind !== 'power')
    const limit = from && number(partOf(from), 'pinLimitAmps')
    if (!from || !limit || net.pins.some((p) => partOf(p).category === 'power' || (partOf(p).category === 'driver' && outputOf(portOf(p))))) continue
    for (const id of motorsOn(net)) {
      const part = parts.get(id)!
      fault(`The ${nameOf(id)} is straight on ${portOf(from)}, which gives ${limit} A at most. It takes ${number(part, 'stallAmps')} A to start, so it needs ${part.category === 'motor' ? 'a motor driver' : 'its own supply'}.`, from, net.pins.find((p) => instanceOf(p) === id)!)
    }
  }
}

/** Where a driver takes the current for its motors. */
export const isMotorSupply = (pin: string) => /^(VM|VIN|12V)$/.test(pin)
