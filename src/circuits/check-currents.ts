// Motors, servos and buzzers that can ask for more than what feeds them has.
import type { Net } from '../core/assembly.ts'
import type { PartFile } from '../core/format.ts'
import { instanceOf, isGround, isMotorSupply, listed, number, outputOf, portOf, wiresOf, type Look } from './look.ts'

/** What a driver keeps of its supply: some volts whatever the current, and more for each amp. */
function keeps(driver: PartFile): { volts: number; ohms: number } {
  const q = (name: string) => number(driver, name) ?? 0
  const line = (side: string) => ({ volts: 2 * q(`${side}Volts1A`) - q(`${side}Volts2A`), ohms: q(`${side}Volts2A`) - q(`${side}Volts1A`) })
  const [up, down] = [line('source'), line('sink')]
  return { volts: up.volts + down.volts, ohms: up.ohms + down.ohms + q('highOhms') + q('lowOhms') + 2 * q('onOhms') }
}

export function checkCurrents(look: Look): void {
  const { parts, nets, netOf, nameOf, joined, between, warn, fault } = look
  const { partOf, defOf, signalOn } = wiresOf(look)
  /** What a motor takes as it starts. A bare one takes more on more volts, and a servo's figure is for the volts it's made for. */
  const starts = (part: PartFile, volts: number) => number(part, 'stallAmps')! * (part.category === 'motor' ? volts / number(part, 'ratedVolts')! : 1)
  const motorsOn = (n: Net) => [...new Set(n.pins.filter((p) => number(partOf(p), 'stallAmps') !== undefined && defOf(p).kind === 'power' && !isGround(portOf(p)) && portOf(p) !== 'VCC').map(instanceOf))]
  /** The motors on each side of a driver, and the pins they're on. */
  const driven = (id: string) => {
    const [a, b] = ['A', 'B'].map((side) => parts.get(id)!.pins.map((p) => p.id).filter((p) => outputOf(p) === side)) as [string[], string[]]
    const on = (pins: string[]) => new Set(pins.map((p) => netOf.get(`${id}.${p}`)!))
    // Both halves joined output to output share the work.
    const paired = on([...a, ...b]).size === on(a).size
    return (paired ? [[...a, ...b]] : [a, b]).map((pins) => ({ pins, halves: paired ? 2 : 1, motors: new Set([...on(pins)].flatMap(motorsOn)) }))
  }
  const amps = (n: number) => +n.toFixed(n < 0.1 ? 2 : 1)

  for (const [id, part] of parts) {
    const most = part.category === 'driver' && number(part, 'peakAmps')
    const [supply, ground] = [part.pins.find((p) => isMotorSupply(p.id)), part.pins.find((p) => isGround(p.id))]
    const volts = most && supply && ground ? between(netOf.get(`${id}.${ground.id}`)!, netOf.get(`${id}.${supply.id}`)!) : null
    if (!most || !volts || volts < 0) continue
    const lost = keeps(part)
    for (const { pins, motors, halves } of driven(id)) {
      const perVolt = [...motors].reduce((sum, m) => sum + number(parts.get(m)!, 'stallAmps')! / number(parts.get(m)!, 'ratedVolts')!, 0)
      const [gives, total] = [most * halves, perVolt && (volts - lost.volts) / (1 / perVolt + lost.ohms / halves)]
      // A single motor a hair over is within what the figures are good for.
      if (total > gives * 1.1) warn(`The motor${motors.size > 1 ? 's' : ''} on ${listed(pins, 'and')} of the ${nameOf(id)} can take ${total.toFixed(1)} A, and it gives ${gives} A at most. Use a stronger driver${motors.size > 1 ? ', or an output for each motor' : ''}.`, `${id}.${pins[0]}`)
    }
  }

  /** Whatever makes the 5 V on each wire. With two of them it's the stronger. */
  const rails = new Map<Net, { id: string; gives: number; on: boolean }>()
  for (const [id, part] of parts) {
    const [gives, net] = [number(part, 'regulatorLimitAmps'), netOf.get(`${id}.5V`)]
    if (!gives || !net) continue
    const [here, there] = [{ id, gives, on: ['VIN', '12V'].some((p) => netOf.has(`${id}.${p}`) && joined(`${id}.${p}`)) }, rails.get(net)]
    if (!there || (here.on !== there.on ? here.on : here.gives > there.gives)) rails.set(net, here)
  }
  for (const [rail, { id, gives }] of rails) {
    if (rail.pins.some((p) => partOf(p).category === 'power')) continue
    const fed = [...new Set([...motorsOn(rail), ...rail.pins.filter((p) => partOf(p).category === 'driver' && isMotorSupply(portOf(p))).flatMap((p) => driven(instanceOf(p)).flatMap((s) => [...s.motors]))])]
    const total = fed.reduce((sum, m) => sum + starts(parts.get(m)!, 5), 0)
    const [what, they, them, their] = fed.length > 1 ? [`${fed.length} motors`, 'they start', 'them', 'their'] : ['motor', 'it starts', 'it', 'its']
    // It gets hot and gives up for a while, which resets the board, but it isn't harmed.
    // One small servo asks for its most only for a moment as it starts, and the dip does no harm.
    if (total > gives * (fed.length > 1 ? 1 : 1.25)) warn(`The ${what} on the ${nameOf(id)}’s 5V can take ${total.toFixed(1)} A when ${they}, and it gives ${gives} A at most. Give ${them} a supply of ${their} own, and join its ground to the board’s.`, `${id}.5V`)
  }

  for (const net of nets) {
    // A pin of the board can light an LED. A motor takes many times what it gives.
    const from = signalOn(net)
    const limit = from && number(partOf(from), 'pinLimitAmps')
    if (!from || !limit) continue
    const total = net.pins.reduce((sum, p) => sum + (isGround(portOf(p)) ? 0 : (number(partOf(p), 'ratedAmps') ?? 0)), 0)
    if (total > limit) fault(`What’s on ${portOf(from)} takes ${amps(total)} A, and ${portOf(from)} gives ${limit} A at most. Use another pin for some of it.`, from)
    if (net.pins.some((p) => partOf(p).category === 'power' || (partOf(p).category === 'driver' && outputOf(portOf(p))))) continue
    for (const id of motorsOn(net)) {
      const part = parts.get(id)!
      fault(`The ${nameOf(id)} is straight on ${portOf(from)}, which gives ${limit} A at most. It takes ${number(part, 'stallAmps')} A to start, so it needs ${part.category === 'motor' ? 'a motor driver' : 'its own supply'}.`, from, net.pins.find((p) => instanceOf(p) === id)!)
    }
  }
}
