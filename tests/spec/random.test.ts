// Changes specs at random. What doesn't matter must leave the robot as it was, or be pointed out, and what does matter must never be passed over.
import { expect, it } from 'vitest'
import { LIBRARY } from '../../src/parts/library.ts'
import { readFile } from '../../src/spec/open.ts'
import { planFor } from '../../src/spec/spec.ts'
import { shape, WALL_STOPPER } from './words.ts'

const SHEET = `Ref,Part,Qty,Mounted on
CH,Two-wheel chassis,1,base
M1,TT motor,1,CH motor left
M2,TT motor,1,CH motor right
W1,63 mm wheel,1,M1 left shaft
W2,63 mm wheel,1,M2 right shaft
CA,Ball caster,1,"CH underside, 70 mm back"
B1,2 x 18650 holder,1,"CH underside, 5 mm back"
U1,Arduino Uno,1,"CH deck, 35 mm back"
U2,TB6612FNG,1,"CH deck, 35 mm forward, turned 180"
S1,HC-SR04,1,CH front

From,To
B1 +,U1 VIN
B1 -,U1 GND
U1 5V,S1 VCC
U1 D12,S1 TRIG
S1 ECHO,U1 D11
`
/** The same with a title over each list instead of headings, and the places apart. */
const TITLED = `Ref,Part
CH,Two-wheel chassis
M1,TT motor
M2,TT motor
CA,Ball caster
U1,Arduino Uno
S1,HC-SR04
B1,2 x 18650 holder

Placement,
CH,base
"M1, M2",CH motor mounts
CA,"CH underside, 70 mm back"
B1,"CH underside, 5 mm back"
U1,"CH deck, 35 mm back"
S1,CH front

Wiring,
B1 +,U1 VIN
B1 -,U1 GND
U1 5V,S1 VCC
U1 D12,S1 Trig
`
/** The same numbers every time, so a failure can be found again. */
function numbers(seed: number) {
  const next = () => (seed = (seed * 48271) % 2147483647) / 2147483647
  return { below: (n: number) => Math.floor(next() * n), pick: <T>(from: readonly T[]): T => from[Math.floor(next() * from.length)]! }
}
const planOf = (name: string, text: string) => {
  const s = readFile(name, new TextEncoder().encode(text))
  return s.kind === 'written' ? planFor([s], LIBRARY, [], {}).plan : null
}
const FILES = [['a.csv', SHEET], ['b.csv', TITLED], ['a.txt', WALL_STOPPER]].map(([name, text]) => {
  const plan = planOf(name!, text!)!
  return { name: name!, lines: text!.split('\n'), robot: JSON.stringify(shape(plan.robot)), flagged: new Set(plan.findings.filter((f) => f.state !== 'ok').map((f) => `${f.text} ${f.note}`)) }
})
/** Whether the robot came out as it was before, with nothing pointed out. */
function passedOver({ name, robot, flagged }: (typeof FILES)[number], lines: readonly string[]): { same: boolean; quiet: boolean } {
  const plan = planOf(name, lines.join('\n'))
  return { same: !!plan && JSON.stringify(shape(plan.robot)) === robot, quiet: !!plan && plan.findings.every((f) => f.state === 'ok' || flagged.has(`${f.text} ${f.note}`)) }
}

const ASIDES = ['Mechanical', 'Electronics', 'Wiring by hand', 'Power', 'Notes', 'Assembly', 'Placement', 'Hardware', 'Goal', 'Firmware', 'Remarks', 'Tools', 'Left side', 'Connections go last', 'Test before you glue', 'Positions are from the middle']
it('never gets a robot wrong without a word when something harmless is added', () => {
  const { below, pick } = numbers(7)
  for (let n = 0; n < 400; n++) {
    const file = pick(FILES)
    const row = file.name.endsWith('csv') ? `${pick(ASIDES)},` : pick([pick(ASIDES), `${pick(ASIDES)}:`, `**${pick(ASIDES)}**`, ''])
    const lines = file.lines.toSpliced(1 + below(file.lines.length - 2), 0, row)
    const { same, quiet } = passedOver(file, lines)
    expect(same || !quiet, lines.join('\n')).toBe(true)
  }
}, 30_000)

const TURNS = ['not fitted', 'mirrored', 'upside down', 'on a 10 mm spacer', 'optional', 'tilted 10 degrees', 'one per side', 'x2', 'rotated 45', '3 mm left', 'removed', 'later', '?', 'through a switch', 'version 2', 'raised 5 mm', 'NC', 'reverse polarity', 'in inches', 'broken']
it('never passes over words that change what a line means', () => {
  const { below, pick } = numbers(3)
  for (let n = 0; n < 400; n++) {
    const file = pick(FILES)
    const at = 1 + below(file.lines.length - 1)
    const line = file.lines[at]!
    if (!line.trim() || /^#|^From|^Ref|^Placement|^Wiring|floor|stop/i.test(line)) continue
    const words = pick([' ', ', ', ' - ', ': ']) + pick(TURNS)
    // After any of a row's cells but its count.
    const cell = pick([/^[^,]+/, /^[^,]+,[^,"]+/])
    const changed = file.name.endsWith('csv') ? line.replace(cell, (c) => `${c}${words.replace(',', '')}`) : line + words
    if (changed === line) continue
    const { same, quiet } = passedOver(file, file.lines.with(at, changed))
    expect(same && quiet, changed).toBe(false)
  }
}, 30_000)
