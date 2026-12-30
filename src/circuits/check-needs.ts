// Pins left empty that a part can't work without.
import { inputOf, isGround, isMotorSupply, listed, outputOf, type Look } from './look.ts'

/** What a part other than a board runs on. */
const isSupply = (pin: string) => /^(VCC|V\+)$/.test(pin) || isMotorSupply(pin)
/** Parts that do nothing until every side of them is wired. */
const NEEDS_ALL = ['led', 'resistor', 'push-button', 'load-cell']
/** By kind of part: pins it needs at least one of, and what happens without. */
const NEEDS: Record<string, [pins: string[], so: string][]> = {
  'mosfet-dual-bridge': [[['STBY'], 'it stays asleep. Join it to 5V']],
  'ultrasonic-ranger': [[['TRIG'], 'it never measures'], [['ECHO'], 'nothing hears what it measures']],
  'bridge-amplifier': [[['SCK'], 'it never sends anything'], [['DT'], 'nothing hears what it measures']],
  'reflective-sensor': [[['AOUT', 'DOUT'], 'nothing hears what it measures']],
  potentiometer: [[['2'], 'nothing reads how far it’s turned']],
  servo: [[['SIG'], 'nothing tells it where to go']],
  'encoder-gearmotor': [[['H1', 'H2'], 'nothing hears its encoder']],
}
const ENCODER = ['GND', 'VCC', 'H1', 'H2']

/** Gives back the parts whose ground goes somewhere. `givesFive` says whether a pin is a supply for a board's 5 V. */
export function checkNeeds({ parts, netOf, nameOf, joined, warn }: Look, givesFive: (pin: string) => boolean): Set<string> {
  const onGround = new Set<string>()
  for (const [id, part] of parts) {
    const pins = part.pins.map((p) => p.id)
    const has = (pin: string) => joined(`${id}.${pin}`)
    // Nothing wired yet is work still to do, not a mistake.
    if (!part.model || !pins.some(has)) continue
    const empty = (which: string[], so: string) => warn(`The ${nameOf(id)} has nothing on ${listed(which)}, ${so}.`, ...which.map((p) => `${id}.${p}`))

    if (part.category === 'power') {
      if (!has('+')) empty(['+'], 'so no current can flow. Join it to what it feeds')
      else if (!has('-')) empty(['-'], 'so no current can flow. Join it to GND')
      continue
    }
    if (part.category === 'motor') for (const p of ['M+', 'M-']) if (!has(p)) empty([p], 'so it can’t turn')
    // An encoder nobody reads needs no power.
    if (part.category === 'motor' && !ENCODER.some((p) => pins.includes(p) && has(p))) continue

    const ground = pins.filter(isGround)
    if (ground.some(has)) onGround.add(id)
    else if (ground.length) warn(`The ${nameOf(id)} has nothing on ${ground[0]}. Join it to the ground of what it talks to.`, `${id}.${ground[0]}`)
    if (part.category === 'board') {
      if (pins.includes('VIN') && !has('VIN') && !netOf.get(`${id}.5V`)?.pins.some(givesFive)) warn(`The ${nameOf(id)} has no power. Wire a battery’s + to VIN.`, `${id}.VIN`)
    } else for (const p of pins.filter(isSupply)) if (!has(p)) empty([p], `so ${part.category === 'motor' ? 'its encoder' : 'it'} can’t work`)

    for (const [which, so] of NEEDS[part.model.type] ?? []) if (!which.some(has)) empty(which, `so ${so}`)
    if (NEEDS_ALL.includes(part.model.type)) {
      // Pins joined inside the part are one side of it, named after the first.
      const sides = new Map(pins.map((p) => [netOf.get(`${id}.${p}`)!, p] as const).reverse())
      for (const pin of sides.values()) if (!has(pin)) empty([pin], 'so nothing flows through it')
    }
    if (part.category === 'driver') for (const side of ['A', 'B']) {
      const [outs, ins] = [pins.filter((p) => outputOf(p) === side), pins.filter((p) => inputOf(p) === side)]
      if (!outs.every(has)) continue
      const still = `so what’s on ${outs.join(' and ')} can’t turn`
      if (!ins.some(has)) empty(ins, still)
      else if (pins.includes(`PWM${side}`) && !has(`PWM${side}`)) empty([`PWM${side}`], `${still}. Join it to a pin with PWM, or to 5V for full speed`)
    }
  }
  return onGround
}
