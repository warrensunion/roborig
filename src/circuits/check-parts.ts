// Wiring mistakes with small parts: LEDs, buttons, knobs and what sets a motor's speed.
import type { Net } from '../core/assembly.ts'
import { inputOf, instanceOf, isGround, listed, number, portOf, sameSide, wiresOf, type Look } from './look.ts'

/** Pins that give a voltage to measure, by kind of part. */
const MEASURED: Record<string, string> = { potentiometer: '2', 'reflective-sensor': 'AOUT' }
/** Pins of an Uno that can be part of the way on, and the two that can't while the Servo library runs. */
const PARTLY = ['D3', 'D5', 'D6', 'D9', 'D10', 'D11']
const SERVO_TAKES = ['D9', 'D10']
/** What an LED drops, near enough to pick a resistor. */
const LED_VOLTS = 1.8
const RESISTORS = [[220, '220 Ω'], [1000, '1 kΩ'], [10_000, '10 kΩ']] as const

export function checkParts(look: Look): void {
  const { parts, nameOf, joined, between, warn, fault } = look
  const { net, defOf, ofType, signalOn, grounded, fed, firm, called, resistors, buttons, leds, across } = wiresOf(look)
  /** This wire and every other that resistors and buttons join to it, as far as the ones something holds. */
  const reach = (from: Net): Set<Net> => {
    const all = new Set([from])
    for (const n of all) if (!firm(n)) for (const next of across(n, [...resistors, ...buttons])) all.add(next)
    return all
  }
  /** Follows a wire to where something holds it, through pressed buttons and other LEDs, but not through a resistor. */
  const bare = (from: Net, way: 'up' | 'down'): { at: Net; leds: string[] } | null => {
    const open = [{ at: from, leds: [] as string[] }]
    const seen = new Set([from])
    for (const here of open) {
      if (firm(here.at)) return here
      const next = [...across(here.at, buttons).map((at) => ({ at, leds: here.leds })), ...leds.flatMap(({ id, ends: [a, k] }) => (way === 'up' ? k === here.at ? [{ at: a, leds: [...here.leds, id] }] : [] : a === here.at ? [{ at: k, leds: [...here.leds, id] }] : []))]
      for (const n of next) if (!seen.has(n.at)) {
        seen.add(n.at)
        open.push(n)
      }
    }
    return null
  }

  const told = new Set<string>()
  for (const { id, ends: [a, k] } of leds) {
    if (a === k || !joined(`${id}.A`) || !joined(`${id}.K`)) continue
    const [from, to] = [[...reach(a)], [...reach(k)]]
    const isLow = (all: Net[]) => all.some(grounded) && !all.some((n) => fed(n) || signalOn(n))
    const isHigh = (all: Net[]) => all.some((n) => fed(n) || signalOn(n)) && !all.some(grounded)
    if (isLow(from) && isHigh(to)) {
      warn(`The ${nameOf(id)} is the wrong way round, so it never lights. Swap A and K.`, `${id}.A`, `${id}.K`)
      continue
    }
    const [up, down] = [bare(a, 'up'), bare(k, 'down')]
    if (!up || !down || up.at === down.at || told.has(id)) continue
    const row = [id, ...up.leds, ...down.leds]
    for (const one of row) told.add(one)
    const spare = (between(down.at, up.at) ?? 5) - LED_VOLTS * row.length
    const first = up.leds.at(-1) ?? id
    if (spare > 0) fault(`The ${nameOf(first)} has no resistor, so it would burn out. Put one of ${(RESISTORS.find(([ohms]) => ohms >= spare / 0.02) ?? RESISTORS.at(-1)!)[1]} between ${called(up.at)} and its A.`, `${first}.A`)
  }

  /** Volts on a wire, against the ground of the board that this pin is on. */
  const against = (pin: string, on: Net) => between(net(instanceOf(pin), parts.get(instanceOf(pin))!.pins.find((p) => isGround(p.id))!.id), on)
  const most = (pin: string) => defOf(pin).maxVolts?.value ?? Infinity

  for (const { id, ends: [a, b] } of buttons) {
    const apart = between(a, b)
    if (apart !== null && Math.abs(apart) > 0.5) {
      const [low, high] = apart > 0 ? [a, b] : [b, a]
      fault(`Pressing the ${nameOf(id)} joins ${called(high)} to ${called(low)}, which shorts it. Wire it between a pin and GND.`, `${id}.1`, `${id}.3`)
      continue
    }
    const inside = sameSide(look, id)
    if (inside) {
      const [here, there] = inside.includes('1') ? [a, '3'] : [b, '1']
      if (!joined(`${id}.${there}`) || (signalOn(here) && (grounded(here) || fed(here)))) {
        warn(`The ${nameOf(id)} has ${inside.join(' and ')} joined inside, so pressing it changes nothing. Move one of those wires to ${there === '3' ? '3 or 4' : '1 or 2'}.`, ...inside.map((p) => `${id}.${p}`))
        continue
      }
    }
    if (a === b) continue
    for (const [near, far] of [[a, b], [b, a]] as const) {
      const pin = signalOn(near)
      if (!pin || !(fed(far) || grounded(far))) continue
      const held = across(near, resistors)
      if (held.length && held.every((n) => n === far)) warn(`${portOf(pin)} reads the same whether the ${nameOf(id)} is pressed or not, because its resistor goes to ${called(far)} too. Take the resistor to ${grounded(far) ? '5V' : 'GND'}.`, pin)
      if (grounded(far)) continue
      const volts = against(pin, far)
      // With a resistor to GND on it, a pull-up inside the chip couldn't lift it.
      const instead = held.some(grounded) ? `Take the button to 5V in place of ${called(far)}.` : `Wire the button to GND in place of ${called(far)}, and use INPUT_PULLUP.`
      if (volts !== null && volts > most(pin)) fault(`Pressing the ${nameOf(id)} puts ${volts.toFixed(1)} V on ${portOf(pin)}, which takes ${most(pin)} V at most. ${instead}`, pin)
      else if (near.pins.every((p) => p === pin || parts.get(instanceOf(p))!.model?.type === 'push-button')) warn(`Nothing holds ${portOf(pin)} low while the ${nameOf(id)} is up, so a real one reads at random. ${instead}`, pin)
    }
  }

  for (const [id] of ofType('potentiometer')) {
    const middle = net(id, '2')
    const pin = signalOn(middle)
    // With a resistor on that end too, it's a plain resistance, and as good this way round.
    const wrong = ['1', '3'].find((p) => signalOn(net(id, p)) && !across(net(id, p), resistors).length)
    if (!pin && wrong && (grounded(middle) || fed(middle))) {
      const shorts = Math.abs(between(middle, net(id, wrong === '1' ? '3' : '1')) ?? 0) > 0.5
      const say = shorts ? fault : warn
      say(`The ${nameOf(id)} has ${called(middle)} on its middle pin, 2, so ${shorts ? 'turning it to one end shorts it' : 'what it reads never changes'}. Swap 2 and ${wrong}: the middle goes to ${portOf(signalOn(net(id, wrong))!)}.`, `${id}.2`, `${id}.${wrong}`)
    }
    if (!pin) continue
    const sides = ['1', '3'].map((p) => ({ p, on: net(id, p), volts: joined(`${id}.${p}`) ? against(pin, net(id, p)) : null }))
    const loose = sides.filter(({ p }) => !joined(`${id}.${p}`)).map(({ p }) => p)
    const [top] = sides.filter((s) => s.volts !== null).sort((a, b) => b.volts! - a.volts!)
    if (top && top.volts! > most(pin)) fault(`Turned up, the ${nameOf(id)} puts ${top.volts!.toFixed(1)} V on ${portOf(pin)}, which takes ${most(pin)} V at most. Wire its ${top.p} to 5V instead.`, `${id}.${top.p}`, pin)
    // With a resistor on its middle, one end is all it needs.
    else if (loose.length && !across(middle, resistors).length) {
      const other = sides.find(({ p }) => !loose.includes(p))
      warn(`The ${nameOf(id)} has nothing on ${listed(loose)}, so its 2 reads the same however it’s turned. ${other ? `Wire it to ${grounded(other.on) ? '5V' : 'GND'}` : 'Wire one to GND and the other to 5V'}.`, ...loose.map((p) => `${id}.${p}`))
    } else if (!loose.length && sides.every((s) => s.volts === null) && sides.some((s) => s.on.pins.some((p) => parts.get(instanceOf(p))!.category === 'power'))) {
      warn(`The ${nameOf(id)}’s supply shares no ground with the ${nameOf(instanceOf(pin))}, so what it reads means nothing. Join their grounds.`, `${id}.1`, `${id}.3`)
    }
  }

  for (const [id, part] of parts) {
    const pin = MEASURED[part.model?.type ?? '']
    const on = pin && net(id, pin).pins.filter((p) => parts.get(instanceOf(p))!.category === 'board')
    if (on && on.length && on.every((p) => defOf(p).kind === 'logic')) warn(`${pin} on the ${nameOf(id)} gives a voltage, and ${portOf(on[0]!)} can only tell high from low. Move it to one of A0 to A5.`, `${id}.${pin}`, on[0]!)
  }
  for (const [id] of ofType('load-cell')) {
    const at = ['S+', 'S-'].flatMap((p) => signalOn(net(id, p)) ?? [])[0]
    if (at) warn(`The ${nameOf(id)} only gives a few thousandths of a volt, too little for the ${nameOf(instanceOf(at))} to read. It needs an HX711 in between.`, at)
  }

  const servos = [...parts].some(([id, p]) => p.pins.some((q) => q.id === 'SIG' && signalOn(net(id, 'SIG'))))
  const partly = PARTLY.filter((p) => !servos || !SERVO_TAKES.includes(p))
  /** Whether a pin sits on one that can be part of the way on. Null if it isn't on an Uno at all. */
  const varies = (pin: Net) => {
    const on = signalOn(pin)
    return on && number(parts.get(instanceOf(on))!, 'pinLimitAmps') ? partly.includes(portOf(on)) : null
  }
  for (const [id, part] of parts) if (part.category === 'driver') for (const { id: pin } of part.pins) {
    const side = /^(?:PWM|EN)([AB])$/.exec(pin)?.[1]
    // It's as good with the speed on the inputs, and this one as a switch.
    if (!side || varies(net(id, pin)) !== false || part.pins.some((p) => inputOf(p.id) === side && varies(net(id, p.id)))) continue
    const on = signalOn(net(id, pin))!
    const taken = PARTLY.includes(portOf(on)) ? ' while servos are in use' : ''
    warn(`${pin} on the ${nameOf(id)} sets the speed, and ${portOf(on)} can only be on or off${taken}. Move it to ${listed(partly)}.`, `${id}.${pin}`, on)
  }
}
