// Pins that a part can't do its job without, left empty or wired where they're no use.
import { inputOf, listed, outputOf, sameSide, wiresOf, type Look } from './look.ts'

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
/** Two ends of a part that do nothing on the same wire. */
const ENDS: Record<string, [one: string, two: string, so: string]> = {
  'dc-gearmotor': ['M+', 'M-', 'it can’t turn'],
  'encoder-gearmotor': ['M+', 'M-', 'it can’t turn'],
  led: ['A', 'K', 'it never lights'],
  resistor: ['1', '2', 'nothing flows through it'],
  potentiometer: ['1', '3', 'its 2 reads the same however it’s turned'],
}

export function checkNeeds(look: Look): void {
  const { parts, nameOf, joined, warn } = look
  const { net, grounded, fed, firm, called } = wiresOf(look)
  const board = [...parts].find(([, p]) => p.category === 'board')?.[0]

  for (const [id, part] of parts) {
    const { model, category } = part
    const pins = part.pins.map((p) => p.id)
    const has = (pin: string) => joined(`${id}.${pin}`)
    if (!model || !pins.some(has)) continue
    const say = (what: string, at: string[]) => warn(`The ${nameOf(id)} has ${what}.`, ...at.map((p) => `${id}.${p}`))
    const empty = (which: string[], so: string) => say(`nothing on ${listed(which)}, so ${so}`, which)

    const [one, two, so] = ENDS[model.type] ?? []
    if (one && two && has(one) && net(id, one) === net(id, two)) say(`${one} and ${two} ${firm(net(id, one)) ? `both on ${called(net(id, one))}` : 'joined to each other'}, so ${so}`, [one, two])
    if (category === 'motor') for (const p of ['M+', 'M-']) if (!has(p)) empty([p], 'it can’t turn')

    // An encoder that nobody has touched is only a motor.
    const unused = category === 'motor' && !['GND', 'VCC', 'H1', 'H2'].some((p) => pins.includes(p) && has(p))
    for (const [which, so] of (!unused && NEEDS[model.type]) || []) {
      if (!which.some(has)) empty(which, so)
      // A knob's middle can go to either, and a driver's STBY to 5V.
      else if (model.type !== 'potentiometer') for (const p of which.filter(has)) {
        const on = net(id, p)
        if (category === 'driver' ? grounded(on) : grounded(on) || fed(on)) say(`${p} on ${called(on)}, so ${so}${category === 'driver' ? '' : `. Move it to a pin of the ${board ? nameOf(board) : 'board'}`}`, [p])
      }
    }
    if (NEEDS_ALL.includes(model.type) && !(model.type === 'push-button' && sameSide(look, id))) {
      // Pins joined inside the part are one side of it, named after the first.
      const sides = new Map(pins.map((p) => [net(id, p), p] as const).reverse())
      for (const pin of sides.values()) if (!has(pin)) empty([pin], 'nothing flows through it')
    }
    if (category === 'driver') for (const side of ['A', 'B']) {
      const [outs, ins] = [pins.filter((p) => outputOf(p) === side), pins.filter((p) => inputOf(p) === side)]
      if (!outs.every(has)) continue
      const still = `what’s on ${outs.join(' and ')} can’t turn`
      if (!ins.some(has)) empty(ins, still)
      else if (pins.includes(`PWM${side}`) && !has(`PWM${side}`)) empty([`PWM${side}`], `${still}. Join it to a pin with PWM, or to 5V for full speed`)
    }
  }
}
