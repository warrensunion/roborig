// Looks for wiring mistakes before anything is switched on.
import type { Assembly } from '../core/assembly.ts'

const isGround = (pin: string) => /^(GND\d*|-)$/.test(pin)
/** What a part other than a board runs on. */
const isSupply = (pin: string) => /^(VCC|VM|V\+)$/.test(pin)

export interface WiringProblem {
  severity: 'warning' | 'fault'
  /** The pins to point at, as "instance.pin". */
  pins: string[]
  /** What is wrong and what to do about it, in one or two short sentences. */
  message: string
}

/** Finds mistakes that would damage a real robot or leave it dead. An empty list means none were found, not that there are none. */
export function checkWiring({ robot, parts, nets, netOf }: Assembly): WiringProblem[] {
  const problems: WiringProblem[] = []
  const warn = (message: string, ...pins: string[]) => problems.push({ severity: 'warning', pins, message })
  const nameOf = (id: string) => robot.parts[id]!.label ?? parts.get(id)!.name
  const instanceOf = (pin: string) => pin.slice(0, pin.indexOf('.'))
  /** Whether a pin goes to any other part. */
  const joined = (pin: string) => netOf.get(pin)!.pins.some((p) => instanceOf(p) !== instanceOf(pin))
  for (const [id, part] of parts) {
    const [plus, minus] = [netOf.get(`${id}.+`), netOf.get(`${id}.-`)]
    if (part.category === 'power' && plus && plus === minus) {
      problems.push({ severity: 'fault', pins: [`${id}.+`, `${id}.-`], message: `The ${part.name} is shorted: + and - are joined. Remove the wire that joins them.` })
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
  return problems
}
