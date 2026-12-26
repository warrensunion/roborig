// Looks for wiring mistakes before anything is switched on.
import type { Assembly, Net } from '../core/assembly.ts'
import type { PartFile } from '../core/format.ts'
import { lithiumVolts } from '../parts/models/battery.ts'

const isGround = (pin: string) => /^(GND\d*|-)$/.test(pin)
/** What a part other than a board runs on. */
const isSupply = (pin: string) => /^(VCC|VM|V\+)$/.test(pin)
/** One side of a motor channel, such as AO1. */
const outputOf = (pin: string) => /^([A-Z])O[12]$/.exec(pin)?.[1]
/** New batteries read a little high until they're used, so only this much over a limit is sure to do harm. */
const HARM = 1.1

export interface WiringProblem {
  severity: 'warning' | 'fault'
  /** The pins to point at, as "instance.pin". */
  pins: string[]
  /** What is wrong and what to do about it, in one or two short sentences. */
  message: string
}

/** What a battery or supply gives with nothing on it. */
function voltsOf(part: PartFile): number {
  const q = (name: string) => part.model?.params[name]?.value
  const [cells, charge, full, flat] = [q('cells') ?? 0, q('charge') ?? 1, q('fullVolts'), q('flatVolts')]
  return q('volts') ?? cells * (full !== undefined && flat !== undefined ? flat + charge * (full - flat) : lithiumVolts(charge))
}

/** How far each net is above others that a supply ties it to. Nets with nothing between them aren't comparable. */
class Levels {
  private readonly up = new Map<number, { to: number; by: number }>()

  private top(net: number): { at: number; by: number } {
    let [at, by] = [net, 0]
    for (let next = this.up.get(at); next; next = this.up.get(at)) [at, by] = [next.to, by + next.by]
    return { at, by }
  }
  /** Volts from one net up to another, or null if nothing says. */
  between(from: Net, to: Net): number | null {
    const [a, b] = [this.top(from.id), this.top(to.id)]
    return a.at === b.at ? b.by - a.by : null
  }
  /** Gives back false if they're already held a different way apart. */
  tie(from: Net, to: Net, volts: number): boolean {
    const now = this.between(from, to)
    if (now !== null) return Math.abs(now - volts) < 0.5
    const [a, b] = [this.top(from.id), this.top(to.id)]
    this.up.set(b.at, { to: a.at, by: a.by + volts - b.by })
    return true
  }
}

/** The parts that need wires and have none yet, by instance. */
export function unwired({ parts, netOf }: Assembly): string[] {
  const alone = (id: string, pin: string) => netOf.get(`${id}.${pin}`)!.pins.every((p) => p.startsWith(`${id}.`))
  return [...parts].filter(([id, part]) => part.model && part.pins.length && part.pins.every((p) => alone(id, p.id))).map(([id]) => id)
}

/** Finds mistakes that would damage a real robot or leave it dead. An empty list means none were found, not that there are none. */
export function checkWiring({ robot, parts, nets, netOf }: Assembly): WiringProblem[] {
  const problems: WiringProblem[] = []
  const warn = (message: string, ...pins: string[]) => problems.push({ severity: 'warning', pins, message })
  const fault = (message: string, ...pins: string[]) => problems.push({ severity: 'fault', pins, message })
  const nameOf = (id: string) => robot.parts[id]!.label ?? parts.get(id)!.name
  const instanceOf = (pin: string) => pin.slice(0, pin.indexOf('.'))
  const portOf = (pin: string) => pin.slice(pin.indexOf('.') + 1)
  /** Whether a pin goes to any other part. */
  const joined = (pin: string) => netOf.get(pin)!.pins.some((p) => instanceOf(p) !== instanceOf(pin))

  const levels = new Levels()
  const supplies = [...parts].filter(([, p]) => p.category === 'power')
  for (const [id, part] of supplies) {
    const [plus, minus] = [netOf.get(`${id}.+`), netOf.get(`${id}.-`)]
    if (!plus || !minus) continue
    if (plus === minus) fault(`The ${part.name} is shorted: + and - are joined. Remove the wire that joins them.`, `${id}.+`, `${id}.-`)
    else if (!levels.tie(minus, plus, voltsOf(part))) fault(`The ${nameOf(id)} is joined to another supply with a different voltage, so one would force current into the other. Use one of them.`, `${id}.+`)
  }
  const boards = [...parts].filter(([, p]) => p.category === 'board')
  for (const [id, part] of boards) {
    const ground = part.pins.find((p) => isGround(p.id))
    for (const { id: pin } of part.pins.filter((p) => /^\d+V\d*$/.test(p.id))) {
      const [low, high] = [netOf.get(`${id}.${ground?.id}`), netOf.get(`${id}.${pin}`)!]
      if (!low) continue
      if (low === high) fault(`${pin} and ${ground!.id} are joined on the ${nameOf(id)}, which shorts it. Remove the wire that joins them.`, `${id}.${pin}`, `${id}.${ground!.id}`)
      // A supply on this pin overrules it, and is checked against what the pin takes.
      else levels.tie(low, high, parseFloat(pin))
    }
  }

  /** Parts with their + and - swapped, by what feeds them. */
  const backwards: { id: string; ground: string; pin: string }[] = []
  for (const [id, part] of parts) {
    if (part.category === 'power') continue
    const ground = part.pins.find((p) => isGround(p.id))
    const low = ground && netOf.get(`${id}.${ground.id}`)!
    if (!low) continue
    const over: WiringProblem[] = []
    let swapped: string | null = null
    for (const { id: pin, maxVolts, kind } of part.pins) {
      if (!maxVolts) continue
      const volts = levels.between(low, netOf.get(`${id}.${pin}`)!)
      if (volts === null) continue
      if (volts < -0.5) swapped ??= kind === 'power' ? pin : null
      if (volts <= maxVolts.value + 1e-6) continue
      over.push({ severity: volts > maxVolts.value * HARM ? 'fault' : 'warning', pins: [`${id}.${pin}`], message: `The ${nameOf(id)} would get ${volts.toFixed(1)} V on ${pin}, which takes ${maxVolts.value} V at most.` })
    }
    if (swapped) backwards.push({ id, ground: ground!.id, pin: swapped })
    else problems.push(...over)
  }
  const [feeding] = supplies.filter(([id]) => backwards.some((b) => netOf.get(`${id}.+`) === netOf.get(`${b.id}.${b.ground}`)))
  // If nothing has its ground on the - side, it's the supply that's turned round, and not everything it feeds.
  const grounded = (net: Net) => net.pins.some((p) => parts.get(instanceOf(p))!.category !== 'power' && isGround(portOf(p)))
  if (feeding && !grounded(netOf.get(`${feeding[0]}.-`)!)) fault(`The ${nameOf(feeding[0])} is the wrong way round: its + goes to ground. Swap its two wires.`, `${feeding[0]}.+`, `${feeding[0]}.-`)
  else for (const { id, ground, pin } of backwards) fault(`The ${nameOf(id)} is the wrong way round: its ${ground} is on the + side. Swap ${ground} and ${pin}.`, `${id}.${ground}`, `${id}.${pin}`)

  for (const net of nets) {
    const outputs = net.pins.filter((p) => parts.get(instanceOf(p))!.category === 'driver' && outputOf(portOf(p)))
    for (const [i, out] of outputs.entries()) {
      const [id, pin] = [instanceOf(out), portOf(out)]
      const pair = outputs.slice(i + 1).find((p) => instanceOf(p) === id && outputOf(portOf(p)) === outputOf(pin))
      if (pair) fault(`${pin} and ${portOf(pair)} are joined on the ${nameOf(id)}, so it would short itself as soon as it drives. A motor goes between them.`, out, pair)
      const fixed = net.pins.find((p) => ['power', 'board'].includes(parts.get(instanceOf(p))!.category) && (isGround(portOf(p)) || portOf(p) === '+' || /^(VIN|\d+V\d*)$/.test(portOf(p)))) 
      if (fixed) fault(`${pin} on the ${nameOf(id)} is an output, and it goes straight to ${portOf(fixed)}. That shorts it when it drives the other way.`, out)
    }
    // A pin of the board can light an LED. A motor takes many times what it gives.
    const from = net.pins.find((p) => parts.get(instanceOf(p))!.category === 'board' && parts.get(instanceOf(p))!.pins.find((q) => q.id === portOf(p))!.kind !== 'power')
    const limit = from && parts.get(instanceOf(from))!.model?.params['pinLimitAmps']?.value
    if (!from || !limit || outputs.length || supplies.some(([id]) => netOf.get(`${id}.+`) === net || netOf.get(`${id}.-`) === net)) continue
    for (const p of net.pins) {
      const part = parts.get(instanceOf(p))!
      const stall = part.model?.params['stallAmps']?.value
      if (!stall || part.pins.find((q) => q.id === portOf(p))!.kind !== 'power' || isGround(portOf(p))) continue
      fault(`The ${nameOf(instanceOf(p))} is straight on ${portOf(from)}, which gives ${limit} A at most. It takes ${stall} A to start, so it needs ${part.category === 'motor' ? 'a motor driver' : 'its own supply'}.`, from, p)
    }
  }

  /** Where each part's ground goes, if it goes anywhere. */
  const groundOf = new Map<string, number>()
  for (const [id, part] of parts) {
    // Nothing wired yet is work still to do, not a mistake.
    if (!part.model || part.category === 'power' || !part.pins.some((p) => joined(`${id}.${p.id}`))) continue
    const pins = part.pins.map((p) => p.id)
    const ground = pins.filter(isGround)
    if (ground.some((p) => joined(`${id}.${p}`))) groundOf.set(id, netOf.get(`${id}.${ground[0]}`)!.id)
    else if (ground.length) warn(`The ${nameOf(id)} has nothing on ${ground[0]}. Join it to the ground of what it talks to.`, `${id}.${ground[0]}`)
    if (part.category === 'board') {
      if (pins.includes('VIN') && !joined(`${id}.VIN`) && !netOf.get(`${id}.5V`)?.pins.some((p) => parts.get(instanceOf(p))!.category === 'power')) warn(`The ${nameOf(id)} has no power. Wire a battery’s + to VIN.`, `${id}.VIN`)
    } else for (const p of pins.filter(isSupply)) if (!joined(`${id}.${p}`)) warn(`The ${nameOf(id)} has nothing on ${p}, so it can’t work.`, `${id}.${p}`)
    // Two leads and no ground: both have to go somewhere.
    if (part.category === 'motor') for (const p of pins) if (!joined(`${id}.${p}`)) warn(`The ${nameOf(id)} has nothing on ${p}, so it can’t turn.`, `${id}.${p}`)
  }
  const told = new Set<string>()
  for (const net of nets) {
    if (!net.logicOnly) continue
    const [first, ...rest] = net.pins.filter((p) => groundOf.has(instanceOf(p)))
    for (const pin of rest) {
      const [a, b] = [instanceOf(pin), instanceOf(first!)].sort() as [string, string]
      if (groundOf.get(a) === groundOf.get(b) || told.has(`${a} ${b}`)) continue
      told.add(`${a} ${b}`)
      const at = [a, b].map((id) => `${id}.${parts.get(id)!.pins.find((p) => isGround(p.id))!.id}`)
      warn(`The ${nameOf(a)} and the ${nameOf(b)} share no ground, so the signals between them mean nothing. Join their grounds.`, ...at)
    }
  }
  return problems.sort((a, b) => Number(b.severity === 'fault') - Number(a.severity === 'fault'))
}
