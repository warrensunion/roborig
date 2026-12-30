// Looks for wiring mistakes before anything is switched on.
import type { Assembly, Net } from '../core/assembly.ts'
import { openVolts } from '../parts/models/battery.ts'
import { checkCurrents } from './check-currents.ts'
import { checkNeeds } from './check-needs.ts'
import { checkOutputs } from './check-outputs.ts'
import { checkParts } from './check-parts.ts'
import { checkPower } from './check-power.ts'
import { instanceOf, isGround, isMotorSupply, number, portOf } from './look.ts'

/** New batteries read a little high until they're used, so only this much over a limit is sure to do harm. */
const HARM = 1.1

export interface WiringProblem {
  severity: 'warning' | 'fault'
  /** The pins to point at, as "instance.pin". */
  pins: string[]
  /** What is wrong and what to do about it, in one or two short sentences. */
  message: string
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
export function checkWiring(assembly: Assembly): WiringProblem[] {
  const { robot, parts, nets, netOf } = assembly
  const problems: WiringProblem[] = []
  const warn = (message: string, ...pins: string[]) => problems.push({ severity: 'warning', pins, message })
  const fault = (message: string, ...pins: string[]) => problems.push({ severity: 'fault', pins, message })
  const nameOf = (id: string) => robot.parts[id]!.label ?? parts.get(id)!.name.replace(/, .*/, '')
  /** Whether a pin goes to any other part. */
  const joined = (pin: string) => netOf.get(pin)!.pins.some((p) => instanceOf(p) !== instanceOf(pin))

  const levels = new Levels()
  const supplies = [...parts].filter(([, p]) => p.category === 'power')
  for (const [id, part] of supplies) {
    const [plus, minus] = [netOf.get(`${id}.+`), netOf.get(`${id}.-`)]
    if (!plus || !minus) continue
    if (plus === minus) fault(`The ${part.name} is shorted: + and - are joined. Remove the wire that joins them.`, `${id}.+`, `${id}.-`)
    else if (!levels.tie(minus, plus, openVolts(part))) fault(`The ${nameOf(id)} is joined to another supply with a different voltage, so one would force current into the other. Use one of them.`, `${id}.+`)
  }
  const boards = [...parts].filter(([, p]) => p.category === 'board')
  /** Drivers that make 5 V for themselves, and for others. */
  const makers = [...parts].filter(([id, p]) => p.category === 'driver' && number(p, 'regulatorLimitAmps') && joined(`${id}.12V`))
  for (const [id, part] of [...boards, ...makers]) {
    const ground = part.pins.find((p) => isGround(p.id))
    for (const { id: pin } of part.pins.filter((p) => (part.category === 'board' ? /^\d+V\d*$/.test(p.id) : p.id === '5V'))) {
      const [low, high] = [netOf.get(`${id}.${ground?.id}`), netOf.get(`${id}.${pin}`)!]
      if (!low) continue
      if (low === high) fault(`${pin} and ${ground!.id} are joined on the ${nameOf(id)}, which shorts it. Remove the wire that joins them.`, `${id}.${pin}`, `${id}.${ground!.id}`)
      // Turned round, it makes no 5 V at all. A supply on this pin overrules it, and is checked against what the pin takes.
      else if (![`${id}.VIN`, `${id}.12V`].some((p) => netOf.has(p) && (levels.between(low, netOf.get(p)!) ?? 0) < -0.5)) levels.tie(low, high, parseFloat(pin))
    }
  }

  /** Where too many volts should go, or what should give them. */
  const instead = (id: string, pin: string, most: number): string => {
    const [part, net] = [parts.get(id)!, netOf.get(`${id}.${pin}`)!]
    const isPower = part.pins.find((p) => p.id === pin)!.kind === 'power'
    const [board] = boards.filter(([b]) => netOf.has(`${b}.5V`))
    if (isMotorSupply(pin)) return 'Use a battery with a lower voltage.'
    if (part.category === 'board') return isPower ? 'Wire that supply to VIN instead.' : `Remove the wire.${/^A/.test(pin) ? ' To measure it, divide it with two resistors first.' : ''}`
    if (board && netOf.get(`${board[0]}.5V`) === net) return 'Take the higher supply off 5V.'
    if (part.model?.type === 'servo') return `Give it a supply of its own, of ${most} V or less.`
    return board ? `Wire it to 5V on the ${nameOf(board[0])} instead.` : `Give it ${most} V or less.`
  }

  /** Parts with their + and - swapped, by what feeds them. */
  const backwards: { id: string; ground: string; pin: string }[] = []
  for (const [id, part] of parts) {
    if (part.category === 'power') continue
    const ground = part.pins.find((p) => isGround(p.id))
    const low = ground && netOf.get(`${id}.${ground.id}`)!
    if (!low) continue
    const over: WiringProblem[] = []
    let swapped: { pin: string; volts: number } | null = null
    for (const { id: pin, maxVolts, kind } of part.pins) {
      if (!maxVolts) continue
      const volts = levels.between(low, netOf.get(`${id}.${pin}`)!)
      if (volts === null) continue
      // The pin that belongs where the ground is now is the one furthest below it.
      if (volts < -0.5 && kind === 'power' && volts < (swapped?.volts ?? 0)) swapped = { pin, volts }
      // New AA cells read high until something draws on them, and people run small servos off four.
      if (volts <= maxVolts.value * (part.model?.type === 'servo' ? HARM : 1) + 1e-6) continue
      over.push({ severity: volts > maxVolts.value * HARM ? 'fault' : 'warning', pins: [`${id}.${pin}`], message: `The ${nameOf(id)} would get ${volts.toFixed(1)} V on ${pin}, which takes ${maxVolts.value} V at most. ${instead(id, pin, maxVolts.value)}` })
    }
    if (swapped) backwards.push({ id, ground: ground!.id, pin: swapped.pin })
    else problems.push(...over)
  }
  const [feeding] = supplies.filter(([id]) => backwards.some((b) => netOf.get(`${id}.+`) === netOf.get(`${b.id}.${b.ground}`)))
  // If nothing has its ground on the - side, it's the supply that's turned round, and not everything it feeds.
  const grounded = (net: Net) => net.pins.some((p) => parts.get(instanceOf(p))!.category !== 'power' && isGround(portOf(p)))
  if (feeding && !grounded(netOf.get(`${feeding[0]}.-`)!)) fault(`The ${nameOf(feeding[0])} is the wrong way round: its + goes to ground. Swap its two wires.`, `${feeding[0]}.+`, `${feeding[0]}.-`)
  else for (const { id, ground, pin } of backwards) fault(`The ${nameOf(id)} is the wrong way round: its ${ground} is on the + side. Swap ${ground} and ${pin}.`, `${id}.${ground}`, `${id}.${pin}`)

  const look = { ...assembly, nameOf, joined, between: (a: Net, b: Net) => levels.between(a, b), warn, fault }
  checkOutputs(look)
  checkParts(look)
  checkCurrents(look)
  checkNeeds(look)
  const onGround = checkPower(look, new Set(backwards.map((b) => b.id)))

  const groundPin = (id: string) => `${id}.${parts.get(id)!.pins.find((p) => isGround(p.id))!.id}`
  const told = new Set<string>()
  for (const net of nets) {
    const [first, ...rest] = net.pins.filter((p) => onGround.has(instanceOf(p)) && parts.get(instanceOf(p))!.pins.find((q) => q.id === portOf(p))!.kind !== 'power')
    for (const pin of rest) {
      const [a, b] = [instanceOf(pin), instanceOf(first!)].sort() as [string, string]
      if (netOf.get(groundPin(a)) === netOf.get(groundPin(b)) || told.has(`${a} ${b}`)) continue
      told.add(`${a} ${b}`)
      warn(`The ${nameOf(a)} and the ${nameOf(b)} share no ground, so the signals between them mean nothing. Join their grounds.`, groundPin(a), groundPin(b))
    }
  }
  return problems.sort((a, b) => Number(b.severity === 'fault') - Number(a.severity === 'fault'))
}
