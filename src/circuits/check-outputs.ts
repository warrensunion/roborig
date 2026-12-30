// Pins that drive or send, joined to something that they shouldn't be.
import type { Net } from '../core/assembly.ts'
import { inputOf, instanceOf, outputOf, portOf, wiresOf, type Look } from './look.ts'

/** Pins that a sensor sends on. */
const SENDS = /^(ECHO|DT|[AD]OUT|H[12])$/

export function checkOutputs(look: Look): void {
  const { parts, nets, netOf, nameOf, warn, fault } = look
  const { partOf, signalOn, grounded, fed, called } = wiresOf(look)
  const outputsOn = (n: Net) => n.pins.filter((p) => partOf(p).category === 'driver' && outputOf(portOf(p)))
  const half = (pin: string) => `${instanceOf(pin)} ${outputOf(portOf(pin))}`

  for (const net of nets) {
    const outputs = outputsOn(net)
    for (const [i, out] of outputs.entries()) {
      const [id, pin] = [instanceOf(out), portOf(out)]
      const pair = outputs.slice(i + 1).find((p) => half(p) === half(out))
      if (pair) fault(`${pin} and ${portOf(pair)} are joined on the ${nameOf(id)}, so it would short itself as soon as it drives. A motor goes between them.`, out, pair)
      if (grounded(net) || fed(net) || net.pins.some((p) => partOf(p).category === 'board' && portOf(p) === 'VIN')) fault(`${pin} on the ${nameOf(id)} is an output, and it goes straight to ${called(net)}. That shorts it when it drives the other way.`, out)
    }
    const [out, board] = [outputs[0], signalOn(net)]
    if (out && board) {
      const input = partOf(out).pins.find((p) => inputOf(p.id) === outputOf(portOf(out)))
      fault(`${portOf(out)} on the ${nameOf(instanceOf(out))} is an output for a motor, and it’s joined to ${portOf(board)}, which it can burn out. Pins of the ${nameOf(instanceOf(board))} go to its inputs${input ? `, such as ${input.id}` : ''}.`, out, board)
    }
    const [one, two] = net.pins.filter((p) => ['sensor', 'motor'].includes(partOf(p).category) && SENDS.test(portOf(p)))
    if (two && board) warn(`${[one!, two].map((p) => `${portOf(p)} on the ${nameOf(instanceOf(p))}`).join(' and ')} are both on ${portOf(board)}, so it can’t tell them apart. Give each a pin of its own.`, one!, two)
  }

  for (const [id, part] of parts) if (part.category === 'motor') {
    const [a, b] = ['M+', 'M-'].map((p) => outputsOn(netOf.get(`${id}.${p}`)!)) as [string[], string[]]
    const [from, to] = [a[0], b[0]]
    if (!from || !to || instanceOf(from) !== instanceOf(to) || a.some((p) => b.some((q) => half(p) === half(q)))) continue
    const pair = partOf(from).pins.map((p) => p.id).filter((p) => outputOf(p) === outputOf(portOf(from)))
    warn(`The ${nameOf(id)} is between ${portOf(from)} and ${portOf(to)}, which are for different motors. Move it to ${pair.join(' and ')}.`, `${id}.M+`, `${id}.M-`)
  }
}
