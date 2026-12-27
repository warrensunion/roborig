import { describe, expect, it } from 'vitest'
import type { Row } from '../../src/spec/draft.ts'
import { readLayout } from '../../src/spec/layout.ts'

const brief = (rows: readonly Row[]) => rows.map((r) => (r.kind === 'part' ? [r.ref, r.says] : r.kind === 'place' ? [r.ref, r.says] : r.kind === 'wire' ? [r.from, r.to] : r.kind === 'test' ? [r.says] : [r.kind]))
const rows = (text: string) => brief(readLayout(text).rows)

describe('the simple layout', () => {
  it('takes parts any of the ways people list them', () => {
    const want = [['left motor', 'TT gear motor, 1:48'], ['uno', 'Arduino Uno R3']]
    for (const text of [
      '## Parts\nleft motor   TT gear motor, 1:48\nuno   Arduino Uno R3',
      '# Robot\n## Parts list\n- **left motor**: TT gear motor, 1:48\n- **uno**: Arduino Uno R3',
      'Parts:\n1. left motor - TT gear motor, 1:48\n2. uno - Arduino Uno R3',
      'BOM\n===\nleft motor\tTT gear motor, 1:48\r\nuno\tArduino Uno R3\r\n',
      '## Components\n| Name | Part |\n|---|:-:|\n| left motor | TT gear motor, 1:48 |\n| uno | Arduino Uno R3 |',
      '\uFEFF## Parts\n```\nleft motor   TT gear motor, 1:48\nuno          Arduino Uno R3\n```'.replace('```\nleft', 'left').replace('\n```', ''),
    ]) expect(rows(text), text).toEqual(want)
  })
  it('takes wires any of the ways people draw them', () => {
    for (const line of ['uno D5   driver PWMA', 'uno D5 -> driver PWMA', '* uno D5 → driver PWMA', 'uno D5 to driver PWMA', 'uno D5 --- driver PWMA', '| uno D5 | driver PWMA |', 'uno D5: driver PWMA']) expect(rows(`## Wiring\n${line}`), line).toEqual([['uno D5', 'driver PWMA']])
    expect(rows('## Wiring\nuno 5V -> driver VCC, sensor VCC')).toEqual([['uno 5V', 'driver VCC'], ['uno 5V', 'sensor VCC']])
    expect(rows('## Wiring\nbattery -   uno GND')).toEqual([['battery -', 'uno GND']])
  })
  it('keeps the part a wiring list is about', () => {
    const { rows } = readLayout('## Wiring\n### HC-SR04\n- VCC -> 5V\n### TB6612\n- STBY -> D9\n')
    expect(rows.map((r) => r.kind === 'wire' && [r.under, r.from, r.to])).toEqual([['HC-SR04', 'VCC', '5V'], ['TB6612', 'STBY', 'D9']])
  })
  it('reads tables that are about two parts’ pins', () => {
    expect(rows('## Connections\n| HC-SR04 pin | Arduino pin |\n|--|--|\n| VCC | 5V |\n| Trig | 12 |')).toEqual([['HC-SR04 VCC', 'Arduino 5V'], ['HC-SR04 Trig', 'Arduino 12']])
    expect(rows('| Component | Pin | Arduino pin |\n|--|--|--|\n| HC-SR04 | VCC | 5V |')).toEqual([['HC-SR04 VCC', 'Arduino 5V']])
  })
  it('knows a list by what’s in it, whatever it’s called', () => {
    expect(rows('# Bot\n## Stuff I’m using\n- 1x Arduino Uno\n- 2 x TT gear motor\n- a hat')).toEqual([['', '1x Arduino Uno'], ['', '2 x TT gear motor'], ['', 'a hat']])
    expect(rows('## Hooking it up\n- uno D5 -> driver PWMA\n- uno D4 -> driver AIN1')).toEqual([['uno D5', 'driver PWMA'], ['uno D4', 'driver AIN1']])
    // One of something in a page of writing isn't a list.
    expect(rows('## Budget\n- 2x what I hoped\n- about 40 dollars\n- no more')).toEqual([['lost'], ['lost'], ['lost']])
  })
  it('takes a line that ends in a colon for the title of the lines after it', () => {
    const { rows } = readLayout('## Wiring\nPower:\n- battery + to uno VIN\n\nSonar:\n- VCC to 5V')
    expect(rows.map((r) => r.kind === 'wire' && [r.under, r.from, r.to])).toEqual([['Power', 'battery +', 'uno VIN'], ['Sonar', 'VCC', '5V']])
  })
  it('takes two wires from one line, about the same part', () => {
    const { rows } = readLayout('## Wiring\n- left motor red to AO1, black to AO2   (swapped on purpose)')
    expect(rows.map((r) => r.kind === 'wire' && [r.under, r.from, r.to, r.aside])).toEqual([[null, 'left motor red', 'AO1', 'swapped on purpose'], ['left motor red', 'black', 'AO2', 'swapped on purpose']])
  })
  it('takes a sentence about where something goes', () => {
    expect(rows('## Where things go\n- The motors hang under the plate.\n- Ball caster goes under the plate at the front\n- Uno is mounted on top')).toEqual([['motors', 'under the plate.'], ['Ball caster', 'under the plate at the front'], ['Uno', 'on top']])
  })
  it('knows a table of places from a list of parts', () => {
    expect(rows('## Where things go\n| Part | Where |\n|---|---|\n| left motor | under the plate |')).toEqual([['left motor', 'under the plate']])
  })
  it('gives back what it can’t use, with where it was', () => {
    const { rows } = readLayout('# Robot\nHello there.\n\n## Parts\nuno: Arduino Uno\n\n## Budget\nabout 40 dollars\n')
    expect(rows.filter((r) => r.kind === 'lost').map((r) => [r.at, r.text])).toEqual([['line 2', 'Hello there.'], ['line 8', 'about 40 dollars']])
  })
  it('keeps notes out of it, and the code for the board', () => {
    const draft = readLayout('# Line follower\n## Parts\nuno: Arduino Uno\n## Notes\nI like blue.\n## Code\n```cpp\nvoid setup() {}\n// ## Parts\nvoid loop() {}\n```\n')
    expect(draft).toMatchObject({ name: 'Line follower', sketch: 'void setup() {}\n// ## Parts\nvoid loop() {}\n' })
    expect(draft.rows).toHaveLength(1)
  })
  it('stays quick, whatever is in the file', () => {
    const start = performance.now()
    for (const line of [' '.repeat(50_000) + 'x', 'a '.repeat(50_000), '('.repeat(50_000), '- '.repeat(50_000), '`'.repeat(50_000), '1'.repeat(50_000)]) for (const head of ['## Parts', '## Wiring', '## Where things go', '']) readLayout(`${head}\na${line}`)
    expect(performance.now() - start).toBeLessThan(1000)
    expect(() => readLayout('x'.repeat(500_000))).toThrow('too long')
    expect(() => readLayout(`## Parts\n${'uno: Arduino Uno\n'.repeat(500)}`)).toThrow('too much')
  })
})
