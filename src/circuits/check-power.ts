// Power and ground pins that are empty, or on something that gives no power.
import { instanceOf, isGround, isMotorSupply, number, portOf, wiresOf, type Look } from './look.ts'

/** What a part other than a board runs on. */
const isSupply = (pin: string) => /^(VCC|V\+|\+)$/.test(pin) || isMotorSupply(pin)
/** What the regulators on an Uno and an L298N board need to make 5 V, and how far under that is still worth trying. */
const [ENOUGH, NEARLY] = [7, 5.5]
const ENCODER = ['GND', 'VCC', 'H1', 'H2']

/** Gives back the parts whose ground goes somewhere. Nothing is said about parts already found to be backwards, because joining their ground to the others would short what feeds them. */
export function checkPower(look: Look, backwards: ReadonlySet<string>): Set<string> {
  const { parts, nameOf, joined, between, warn, fault } = look
  const { net, partOf, signalOn, grounded, fed, rail, output, powered, called } = wiresOf(look)
  const onGround = new Set<string>()
  const [board] = [...parts].flatMap(([id, p]) => (p.category === 'board' ? [id] : []))

  /** Whether this pin makes 5 V, for parts other than its own. */
  const makesFive = (pin: string) => {
    const [id, part] = [instanceOf(pin), partOf(pin)]
    if (part.category === 'power') return true
    return portOf(pin) === '5V' && (part.category === 'board' || part.category === 'driver') && powered(net(id, part.category === 'board' ? 'VIN' : '12V'))
  }
  const getsFive = (id: string) => net(id, '5V').pins.some((p) => instanceOf(p) !== id && makesFive(p))
  /** Whether a pin that a part makes its own 5 V from has only 5 V itself. */
  const isLow = (pin: string, ground: string) => {
    const [id, on] = [instanceOf(pin), net(instanceOf(pin), portOf(pin))]
    const from = rail(on)
    const volts = between(net(id, ground), on)
    return joined(pin) && ((from && instanceOf(from) !== id) || (on.pins.some((p) => partOf(p).model?.type === 'supply') && volts !== null && volts < NEARLY))
  }

  for (const [id, part] of parts) {
    const pins = part.pins.map((p) => p.id)
    const has = (pin: string) => joined(`${id}.${pin}`)
    const say = (what: string, ...at: string[]) => warn(`The ${nameOf(id)} has ${what}.`, ...at.map((p) => `${id}.${p}`))
    // Nothing wired yet is work still to do, not a mistake.
    if (!part.model || !pins.some(has) || backwards.has(id)) continue
    if (part.category === 'power') {
      if (!has('+')) say('nothing on +, so no current can flow. Join it to what it feeds', '+')
      else if (!has('-')) say('nothing on -, so no current can flow. Join it to GND', '-')
      continue
    }
    // An encoder nobody reads needs no power.
    if (part.category === 'motor' && !ENCODER.some((p) => pins.includes(p) && has(p))) continue

    const [ground] = pins.filter(isGround)
    if (!ground) continue
    const low = net(id, ground)
    if (part.category !== 'board' && board && (between(net(board, 'GND'), low) ?? 0) > 0.5) fault(`The ${nameOf(id)} has ${ground} on ${called(low)}. Move it to GND.`, `${id}.${ground}`)
    else if (!pins.some((p) => isGround(p) && has(p))) say(`nothing on ${ground}. Join it to the ground of what it talks to`, ground)
    // A pin of the board held low is a ground of a kind.
    else if (!signalOn(low)) onGround.add(id)

    if (part.category === 'board') {
      if (getsFive(id)) continue
      if (isLow(`${id}.VIN`, ground)) say(`5 V on VIN, which needs ${ENOUGH} V or more. Wire it to 5V instead`, 'VIN')
      // A battery that's turned round has been named, and is all that's wrong.
      else if (!powered(net(id, 'VIN')) && !backwards.size) say('no power. Wire a battery’s + to VIN', 'VIN')
      continue
    }
    for (const p of pins.filter(isSupply)) {
      const on = net(id, p)
      const to = isMotorSupply(p) ? 'a battery’s +' : '5V'
      const from = output(on)
      if (!has(p)) say(`nothing on ${p}, so ${part.category === 'motor' ? 'its encoder' : 'it'} can’t work`, p)
      else if (grounded(on) && !rail(on) && !powered(on)) say(`${p} on GND, so it gets no power. ${signalOn(low) ? `Swap ${p} and ${ground}` : `Move it to ${to}`}`, p)
      else if (number(part, 'regulatorLimitAmps') && isLow(`${id}.${p}`, ground) && !getsFive(id)) say(`5 V on ${p}, which needs ${ENOUGH} V or more. Wire it to a battery`, p)
      // Without a battery, whatever shares the board's VIN waits for the same one.
      else if (!powered(on, (n) => fed(n) || !!signalOn(n)) && !on.pins.some((q) => partOf(q).category === 'board')) say(`${p} on ${from ? `${portOf(from)}, which gives no steady power` : 'nothing that gives power'}. Wire it to ${to}`, p)
    }
  }
  return onGround
}
