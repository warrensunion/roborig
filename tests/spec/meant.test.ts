// Small words, titles, columns and answers that change what a line means. Each of these was once passed over without a word.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { TaskFile } from '../../src/core/format.ts'
import { LIBRARY } from '../../src/parts/library.ts'
import { readLayout, wiresIn } from '../../src/spec/layout.ts'
import { matchPart, matchPin } from '../../src/spec/match.ts'
import { shownAs, verdict } from '../../src/spec/say.ts'
import { settle, type Answers } from '../../src/spec/settle.ts'
import { draftFrom, readCsv } from '../../src/spec/sheet.ts'
import { WALL_STOPPER } from './words.ts'

const TASKS = ['open-floor', 'stop-before-wall'].map((id) => TaskFile.parse(JSON.parse(readFileSync(`tasks/${id}.json`, 'utf8'))))
const read = (text: string, answers: Answers = {}) => settle(readLayout(text), LIBRARY, TASKS, answers)
const sheet = (text: string, answers: Answers = {}) => settle(draftFrom(null, [{ name: null, rows: readCsv(text) }]), LIBRARY, TASKS, answers)
type Plan = ReturnType<typeof read>
const line = (plan: Plan, words: string, kind?: string) => plan.findings.find((f) => f.text.includes(words) && (!kind || f.kind === kind))!
const kinds = (plan: Plan) => Object.values(plan.robot.parts).map((p) => p.part).sort()
const mount = (plan: Plan, instance: string) => plan.robot.mounts.find((m) => m.port.startsWith(`${instance}.`))
const swap = (was: string, now: string, answers?: Answers) => read(WALL_STOPPER.replace(was, now), answers)
const wires = (plan: Plan) => plan.robot.wires.map((w) => `${w.from} ${w.to}`)
/** What the page says about it, once everything it asks to have looked at has been. */
const says = (plan: Plan) => verdict(plan.findings.map((f) => ({ f, as: shownAs(f, 'there', new Set(plan.findings.map((x) => `${x.text} ${x.note}`))) })), { gaps: plan.gaps.length, extras: 0, empty: false })
const MATCHES = 'The robot matches every line of your spec.'

it('starts from a spec that’s all there', () => {
  expect(says(read(WALL_STOPPER))).toBe(MATCHES)
})

describe('a spreadsheet', () => {
  it('goes on after a note partway down', () => {
    const plan = sheet('Ref,Part,Mounted on\nCH,Two-wheel chassis,base\nNote: fit the sensor last,,\nS1,HC-SR04,CH front\nU1,Arduino Uno,"CH deck, 35 mm back"')
    expect(kinds(plan)).toEqual(['chassis-2wd', 'hc-sr04', 'uno-r3'])
    expect(line(plan, 'Note: fit')).toMatchObject({ state: 'check', note: 'Couldn’t tell what this line is for, so it wasn’t used.' })
    const wired = read(`${WALL_STOPPER.replace(/## Wiring[\s\S]*## Test[\s\S]*/, '')}## Wiring\n| From | To |\n|---|---|\n| uno 5V | sensor VCC |\n| Program uses these two | |\n| uno D12 | sensor TRIG |\n| uno D11 | sensor ECHO |`)
    expect(wires(wired)).toHaveLength(3)
    expect(line(wired, 'Program').state).not.toBe('ok')
  })
  it('still starts another list at a title', () => {
    const plan = sheet('Parts,\nRef,Part,Mounted on\nCH,Two-wheel chassis,base\nU1,Arduino Uno,CH deck\nS1,HC-SR04,CH front\nWiring (all 22 AWG),\nFrom,To\nU1 5V,S1 VCC\nNotes:,\nkeep the wires short,')
    expect(wires(plan)).toEqual(['u1.5V s1.VCC'])
    expect(plan.findings).toHaveLength(7)
  })
  const fitted = (head: string, cell: string) => line(sheet(`Ref,Part,Mounted on,${head}\nCH,Two-wheel chassis,base,\nS1,HC-SR04,CH front,${cell}`), 'HC-SR04')
  it('says what it did about a “no”', () => {
    for (const no of ['no', 'N', 'N/A', '?', '✗', 'false', '0']) expect(fitted('Fitted', no), no).toMatchObject({ state: 'check', note: `Nothing was done with “Fitted: ${no}”.` })
    for (const yes of ['yes', 'Y', '✓', 'true', '']) expect(fitted('Fitted', yes), yes).toMatchObject({ state: 'ok', note: null })
    for (const none of ['', '-', '–', 'n/a', 'none']) expect(fitted('Notes', none), none).toMatchObject({ state: 'ok', note: null })
  })
  it('knows a shop’s columns from ones that only start the same', () => {
    for (const [head, cell] of [['Link length (mm)', '120'], ['Source voltage', '12 V'], ['Order', 'under the battery'], ['Line of sight', 'clear'], ['Total height', '40']] as const) {
      expect(fitted(head, cell), head).toMatchObject({ state: 'check', note: `Nothing was done with “${head}: ${cell}”.` })
    }
    for (const [head, cell] of [['Link', 'https://example.com/x'], ['Unit price ($)', '4.50'], ['Price each', '4.50'], ['Total cost (USD)', '9'], ['Supplier', 'SparkFun'], ['Order no.', '1234'], ['#', '4'], ['Item #', '4'], ['Ordered', 'yes'], ['Source', '2WD car kit']] as const) {
      expect(fitted(head, cell), head).toMatchObject({ state: 'ok', note: null })
    }
  })
  it('says what’s in the way of a wire', () => {
    const wire = (head: string, cell: string) => line(sheet(`Ref,Part,Mounted on\nCH,Two-wheel chassis,base\nU1,Arduino Uno,CH deck\nS1,HC-SR04,CH front\nWiring\nFrom,To,${head}\nU1 11,S1 ECHO,${cell}`), 'U1 11')
    for (const [head, cell] of [['Type', 'via 1k resistor'], ['Wire', 'do not fit'], ['Type', '10kΩ pull-up'], ['Function', 'optional'], ['Name', 'echo (not yet)']] as const) expect(wire(head, cell), cell).toMatchObject({ state: 'check', note: `Nothing was done with “${head}: ${cell}”.` })
    for (const [head, cell] of [['Type', 'signal'], ['Net', '+5V'], ['Wire', '22 AWG'], ['Function', 'Echo pulse'], ['Name', 'MOT_L+']] as const) expect(wire(head, cell), cell).toMatchObject({ state: 'ok', note: null })
  })
  it('counts what it’s told to, and says when it can’t', () => {
    const wheels = (qty: string) => {
      const plan = sheet(`Ref,Part,Qty,Mounted on\nCH,Two-wheel chassis,1,base\nC,Ball caster,${qty},under the CH`)
      return [plan.findings.find((f) => f.text.includes('caster') && f.kind !== 'place')!, plan.findings.flatMap((f) => (f.kind === 'part' ? f.instances : [])).length - 1] as const
    }
    for (const [qty, n] of [['2', 2], ['x2', 2], ['2x', 2], ['2 pcs', 2], ['two', 2], ['a pair', 2], ['2.0', 2], ['', 1]] as const) {
      const [f, many] = wheels(qty)
      expect([f.note, many], qty).toEqual([null, n])
    }
    for (const qty of ['TBD', '2-3', '1/2', '-1']) expect(wheels(qty)[0], qty).toMatchObject({ state: 'check', note: `Nothing was done with “Qty: ${qty}”.` })
    expect(wheels('0')[0]).toMatchObject({ state: 'out', note: 'It says there are none of these.' })
    expect(wheels('0')[1]).toBe(0)
    const two = (qty: string) => line(sheet(`Ref,Part,Qty,Mounted on\nCH,Two-wheel chassis,1,base\n"M1, M2",TT motor,${qty},CH`), 'M1', 'part')
    expect(two('2').note).toBeNull()
    expect(two('3')).toMatchObject({ state: 'check', note: 'Nothing was done with “Qty: 3”.' })
    expect(line(sheet('Ref,Part,Qty,Mounted on\nCH,Two-wheel chassis,1,base\nM,2 x TT motor,3,CH'), 'TT motor', 'part').note).toContain('It says 2 in one place and 3 in another, so there are 3.')
  })
  it('turns what faces somewhere, and knows which way a sign is', () => {
    const uno = (head: string, cell: string) => {
      const plan = sheet(`Ref,Part,Mounted on,${head}\nCH,Two-wheel chassis,base,${head.replace(/[^,]/g, '')}\nU1,Arduino Uno,CH deck,${cell}`)
      return { ...mount(plan, 'u1')!, f: line(plan, 'Arduino') }
    }
    expect(uno('Back (mm),Facing', '35,back')).toMatchObject({ offset: [-0.035, 0], turn: 180, f: { state: 'ok' } })
    expect(uno('Back (mm),Facing', '35,left')).toMatchObject({ offset: [-0.035, 0], turn: 90 })
    expect(uno('Back(-)/Fwd(+) mm', '35')).toMatchObject({ offset: [0.035, 0], f: { state: 'ok' } })
    expect(uno('Back(-)/Fwd(+) mm', '-35')).toMatchObject({ offset: [-0.035, 0], f: { state: 'ok' } })
    expect(uno('Left(-)/Right(+) mm', '10')).toMatchObject({ offset: [0, -0.01] })
    expect(uno('+left/-right (mm)', '10')).toMatchObject({ offset: [0, 0.01] })
    expect(uno('Back (mm)', '-35')).toMatchObject({ offset: [0.035, 0] })
    expect(uno('Fwd/back (mm)', '35').f).toMatchObject({ state: 'check' })
    expect(uno('Fwd/back (mm)', '35').f.note).toContain('“Fwd/back (mm): 35”')
    expect(uno('Fwd/back', '35 mm back')).toMatchObject({ offset: [-0.035, 0], f: { state: 'ok' } })
  })
})

describe('several wires on one line', () => {
  const ends = (s: string) => wiresIn(s).map((w) => `${w.from} > ${w.to}`)
  it('come apart where the next one starts', () => {
    const both = ['battery + > uno VIN', 'battery + > driver VM', 'battery - > uno GND', 'battery - > driver GND']
    for (const s of [
      'battery + to uno VIN and driver VM, battery - to uno GND and driver GND', 'battery + to uno VIN and driver VM and battery - to uno GND and driver GND',
      'battery + -> uno VIN, driver VM; battery - -> uno GND, driver GND', 'battery + to uno VIN, driver VM, battery - to uno GND, driver GND',
    ]) expect(ends(s), s).toEqual(both)
    expect(ends('uno 5V to driver VCC and sensor VCC, uno GND to driver GND and sensor GND')).toEqual(['uno 5V > driver VCC', 'uno 5V > sensor VCC', 'uno GND > driver GND', 'uno GND > sensor GND'])
    expect(ends('uno D5 to driver PWMA, uno D4 to driver AIN1 and driver BIN1')).toEqual(['uno D5 > driver PWMA', 'uno D4 > driver AIN1', 'uno D4 > driver BIN1'])
  })
  it('are the wall stopper’s own when that’s what they say', () => {
    const plan = read(WALL_STOPPER.replace(/battery \+ {7}uno VIN[\s\S]*?driver GND\n/, 'battery + to uno VIN and driver VM, battery - to uno GND and driver GND\n'))
    expect(wires(plan).slice(0, 4)).toEqual(['battery.+ uno.VIN', 'battery.+ driver.VM', 'battery.- uno.GND', 'battery.- driver.GND'])
  })
})

describe('an answer that isn’t what the line says', () => {
  const other = (plan: Plan, words: string, kind?: string) => {
    expect(line(plan, words, kind)).toMatchObject({ unlike: true })
    expect(says(plan)).toContain('aren’t quite as written'.replace('aren’t', plan.findings.filter((f) => f.unlike).length > 1 ? 'aren’t' : 'isn’t'))
  }
  it('is never called a match', () => {
    other(swap('uno D5          driver PWMA', 'uno D15         driver PWMA', { 'from r25': 'D5' }), 'D15')
    other(swap('sensor       chassis front', 'sensor       on a mast 80 mm tall', { 'place sensor': 'chassis.front' }), 'mast')
    other(swap('uno          chassis deck, 35 mm back', 'uno          on top of the battery', { 'place uno': 'chassis.underside' }), 'on top of the battery')
    const via = WALL_STOPPER.replace('uno 11          sensor ECHO', 'sensor ECHO -> 1k resistor -> uno 11')
    const rows = read(via).findings.filter((f) => f.text.includes('resistor')).map((f) => f.row)
    other(read(via, { [`to ${rows[0]}`]: 'uno.D11', [`from ${rows[1]}`]: 'sensor.ECHO' }), 'resistor')
  })
  it('is a match when it only fills in what was left out', () => {
    expect(says(swap('sensor       chassis front\n', '', { 'place sensor': 'chassis.front' }))).toBe(MATCHES)
    expect(says(swap('sensor       chassis front', 'sensor       TBD', { 'place sensor': 'chassis.front' }))).toBe(MATCHES)
    expect(says(swap('battery +       driver VM', 'battery +       driver +', { 'to r22': 'VM' }))).toBe(MATCHES)
    // It says D5, and only not whose.
    expect(says(swap('uno D5          driver PWMA', 'brain D5        driver PWMA', { 'from r25': 'uno.D5' }))).toBe(MATCHES)
    expect(says(swap('battery      under the chassis, 5 mm back', 'battery      chassis', { 'place battery': 'chassis.underside' }))).toBe(MATCHES)
  })
  it('is still held to everything else on the line', () => {
    const plan = swap('uno          chassis deck, 35 mm back', 'uno          chassis deck, 35 mm back', { 'place uno': 'chassis.underside' })
    expect(line(plan, '35 mm back')).toMatchObject({ unlike: true, note: 'It goes through the battery. The spec says “deck”, and you chose somewhere else.' })
  })
})

describe('a title inside a list', () => {
  const list = (places: string) => read(`## Parts\n- chassis: Two-wheel chassis\n- M1: TT motor\n- M2: TT motor\n- uno: Arduino Uno\n\n## Where things go\n- chassis: base\n\n${places}`)
  it('says which side what’s under it is on', () => {
    for (const [right, left] of [['Right side:', 'Left side:'], ['### Right', '### Left'], ['**Right:**', '**Left:**'], ['On the right:', 'On the left:']]) {
      const plan = list(`${right}\n- M1: chassis motor bracket\n\n${left}\n- M2: chassis motor bracket`)
      expect([mount(plan, 'm1')?.to, mount(plan, 'm2')?.to], right).toEqual(['chassis.motorRight', 'chassis.motorLeft'])
      expect(line(plan, 'M1: chassis')).toMatchObject({ state: 'ok', note: null })
    }
    expect(mount(list('Turned 180:\n- uno: chassis deck, 35 mm back'), 'uno')).toMatchObject({ turn: 180, offset: [-0.035, 0] })
  })
  it('is mentioned if it says something nobody could use', () => {
    const unused = (plan: Plan, words: string) => expect(line(plan, words), words).toMatchObject({ kind: 'lost', state: 'check' })
    unused(list('Glued on with epoxy:\n- uno: chassis deck'), 'epoxy')
    unused(swap('sensor       HC-SR04', '\nSensors (not bought yet):\nsensor       HC-SR04'), 'not bought yet')
    unused(swap('uno 12          sensor TRIG', '\nDo not connect these yet:\nuno 12          sensor TRIG'), 'Do not connect')
    unused(swap('sensor       HC-SR04', '\n### Optional\nsensor       HC-SR04'), 'Optional')
  })
  it('isn’t if it only says what the list is', () => {
    for (const title of ['Power:', 'Electronics:', '### Motors and wheels', '**Sensors**']) expect(says(swap('sensor       HC-SR04', `\n${title}\nsensor       HC-SR04`)), title).toBe(MATCHES)
    for (const title of ['Signals:', '### Sonar', 'Motor control:']) expect(says(swap('uno 12          sensor TRIG', `\n${title}\nuno 12          sensor TRIG`)), title).toBe(MATCHES)
  })
})

describe('a small word', () => {
  it('that says how many is never passed over', () => {
    expect(line(swap('left motor   TT gear motor, 1:48', 'left motor   both TT motors'), 'both TT motors').instances).toHaveLength(2)
    expect(line(swap('left wheel   63 mm wheel', 'left wheel   63 mm wheels'), '63 mm wheels')).toMatchObject({ state: 'check', instances: ['leftWheel'] })
    expect(line(swap('left motor   TT gear motor, 1:48', 'left motor   TT motors'), 'TT motors').note).toBe('The spec doesn’t say how many, so there’s one.')
    expect(matchPart('4 x AA batteries', LIBRARY)).toMatchObject({ state: 'ok', count: 1 })
    expect(line(swap('left wheel   left motor, left shaft', 'left wheel   left motor, both shafts'), 'both shafts')).toMatchObject({ state: 'check' })
    const pair = read('## Parts\nchassis  two-wheel chassis\nmotors  2 x TT motor\n## Where things go\nmotors: under the chassis, one on each side')
    expect(line(pair, 'one on each side')).toMatchObject({ state: 'ok' })
  })
  it('that says no', () => {
    expect(matchPart('no TB6612FNG', LIBRARY)).toMatchObject({ state: 'ask', part: null, note: 'The spec says “no TB6612FNG”.' })
    expect(matchPart('no TB6612FNG', LIBRARY).others[0]?.id).toBe('tb6612fng')
    expect(matchPart('2 x 18650, no cells', LIBRARY)).toMatchObject({ state: 'check', part: { id: 'battery-2s-18650' }, note: 'Read as the 2 x 18650 battery pack. Nothing was done with “no cells”.' })
    expect(matchPart('Part no. TB6612FNG', LIBRARY)).toMatchObject({ state: 'ok', part: { id: 'tb6612fng' } })
  })
  it('that says which way up', () => {
    for (const s of ['on its side', 'standing on its end']) {
      const plan = swap('chassis deck, 35 mm back', `chassis deck, 35 mm back, ${s}`)
      expect(line(plan, s), s).toMatchObject({ state: 'check', unlike: true, note: `Nothing here holds it “${s.replace('standing ', '')}”, so it lies flat.` })
    }
    expect(line(swap('left motor   chassis, motor left', 'left motor   chassis, on its left side'), 'on its left side')).toMatchObject({ state: 'ok' })
  })
  it('that joins two parts', () => {
    for (const [s, id, more] of [['LED with 220 ohm resistor', 'led-red-5mm', '220 ohm resistor'], ['red LED, 220 ohm resistor', 'led-red-5mm', '220 ohm resistor'], ['5 kg load cell with HX711', 'load-cell-5kg', 'HX711'], ['push button + 10k resistor', 'button-6mm', '10k resistor']] as const) {
      expect(matchPart(s, LIBRARY), s).toMatchObject({ state: 'check', part: { id }, note: expect.stringContaining(`Nothing was done with “${more}”`) })
    }
    expect(matchPart('TT motor with encoder', LIBRARY).part?.id).toBe('tt-motor-encoder')
    for (const s of ['TT motor / 63 mm wheel', 'TT motor, 63 mm wheel', 'TT motor; 63 mm wheel']) expect(matchPart(s, LIBRARY), s).toMatchObject({ state: 'check', part: { id: 'tt-motor' }, note: 'Read as the TT gear motor, 1:48. Nothing was done with “63 mm wheel”, so give that a line of its own.' })
    for (const s of ['wheel, 63 mm', 'TB6612FNG, motor driver', 'Arduino Uno, microcontroller board', 'TT motor, yellow, 1:48', 'HC-SR04, ultrasonic sensor']) expect(matchPart(s, LIBRARY).note ?? '', s).not.toContain('a line of its own')
  })
  it('that means a whole box of parts', () => {
    const kit = (more: string) => read(`## Parts\nchassis  2WD smart robot car chassis kit\nuno  Arduino Uno\n${more}## Where things go\nuno  chassis deck`)
    expect(line(kit(''), 'chassis kit')).toMatchObject({ state: 'check', note: 'A kit has more in it than the plate. The spec doesn’t list its motors and wheels, so they aren’t on the robot.' })
    expect(line(kit('motors  2 x TT motor\nwheels  2 x 63 mm wheel\n'), 'chassis kit')).toMatchObject({ state: 'ok' })
  })
})

describe('what’s crossed out', () => {
  it('is left out, and that’s said', () => {
    const plan = read('## Parts\n- chassis: Two-wheel chassis\n- ~~sensor: HC-SR04~~\n- uno: ~~Arduino Nano~~ Arduino Uno\n\n## Where things go\n- uno: chassis deck')
    expect(kinds(plan)).toEqual(['chassis-2wd', 'uno-r3'])
    expect(line(plan, 'HC-SR04')).toMatchObject({ state: 'out', note: 'It’s crossed out.' })
    const table = read('## Parts\n| Ref | Part | Mounted on |\n|---|---|---|\n| CH | Two-wheel chassis | base |\n| ~~S1~~ | ~~HC-SR04~~ | ~~CH front~~ |')
    expect(kinds(table)).toEqual(['chassis-2wd'])
    expect(line(table, 'HC-SR04')).toMatchObject({ state: 'out', note: 'It’s crossed out.' })
  })
})

describe('what the last fixes got wrong', () => {
  it('says so when all that a line says about a part is crossed out', () => {
    const noCaster = WALL_STOPPER.replace(/caster +under.*\n/, '')
    const crossed = read(noCaster.replace(/caster +Ball caster/, 'caster: ~~Ball caster~~'))
    expect(line(crossed, 'Ball caster')).toMatchObject({ kind: 'lost', note: 'It’s crossed out.' })
    expect(says(crossed)).not.toBe(MATCHES)
    for (const s of ['uno A5: ~~sensor ECHO~~', 'uno A5 -> ~~sensor ECHO~~', 'uno A5  ~~sensor ECHO~~']) expect(line(read(`${WALL_STOPPER}\n## Wiring\n${s}\n`), 'uno A5'), s).toMatchObject({ kind: 'lost', note: 'It’s crossed out.' })
    expect(line(sheet('Ref,Part,Mounted on\nCH,Two-wheel chassis,base\nC1,~~Ball caster~~,'), 'C1').note).toBe('It’s crossed out.')
    expect(line(swap('uno          Arduino Uno R3', 'uno: ~~Nano~~ Arduino Uno R3'), 'Arduino Uno R3').state).toBe('ok')
  })
  it('stops using a title once its list ends', () => {
    const [before, places, after] = [WALL_STOPPER.slice(0, WALL_STOPPER.indexOf('left motor   chassis')), WALL_STOPPER.slice(WALL_STOPPER.indexOf('left motor   chassis'), WALL_STOPPER.indexOf('## Wiring')), WALL_STOPPER.slice(WALL_STOPPER.indexOf('## Wiring'))]
    const at = (name: string) => places.split('\n').find((l) => l.startsWith(name))!
    const rest = ['caster', 'battery', 'uno', 'driver', 'sensor'].map(at).join('\n')
    const sides = (gap: string) => `${before}Left side:${gap}${at('left motor')}\n${at('left wheel')}\n\nRight side:${gap}${at('right motor')}\n${at('right wheel')}\n\n${rest}\n\n${after}`
    for (const gap of ['\n', '\n\n']) {
      const plan = read(sides(gap))
      expect(plan.robot.mounts.map((m) => m.offset)).toEqual(read(WALL_STOPPER).robot.mounts.map((m) => m.offset))
      expect(says(plan)).toBe(MATCHES)
    }
    // Straight after it, without a gap, a line that says another level is still its own.
    const under = read(`${before}${at('left motor')}\n${at('left wheel')}\n${at('right motor')}\n${at('right wheel')}\n${at('sensor')}\nUnderneath:\ncaster  70 mm back\nbattery  5 mm back\n${at('uno')}\n${at('driver')}\n\n${after}`)
    expect(says(under)).toBe(MATCHES)
    expect(mount(under, 'caster')).toMatchObject({ to: 'chassis.underside', offset: [-0.07, 0] })
  })
  it('knows a title in a spreadsheet by how it goes on', () => {
    const parts = 'Ref,Part,Mounted on\nCH,Two-wheel chassis,base\nU1,Arduino Uno,"CH deck, 35 mm back"\nS1,HC-SR04,CH front\n'
    for (const title of ['Wiring between the parts', 'Connections for the sensor', 'Pins used on the Arduino', 'Wiring']) {
      const plan = sheet(`${parts}\n${title}\nS1 VCC,U1 5V\nS1 GND,U1 GND\n`)
      expect(wires(plan), title).toEqual(['s1.VCC u1.5V', 's1.GND u1.GND'])
      expect(plan.findings.filter((f) => f.kind === 'lost'), title).toEqual([])
    }
    const placed = sheet('Ref,Part,Mounted on\nCH,Two-wheel chassis,base\nU1,Arduino Uno,\n\nPlacement\nU1,"CH deck, 35 mm back"\n')
    expect(mount(placed, 'u1')).toMatchObject({ to: 'ch.deck', offset: [-0.035, 0] })
    // A note is still only a note.
    for (const note of ['Wires are all 22 AWG here', 'Mount the sensor last', 'Notes for whoever builds it', 'Parts for the arm are on order']) {
      const plan = sheet(`Ref,Part,Mounted on\nCH,Two-wheel chassis,base\n${note}\nU1,Arduino Uno,"CH deck, 35 mm back"\n`)
      expect(mount(plan, 'u1'), note).toMatchObject({ to: 'ch.deck' })
    }
  })
  it('counts how many when there’s a remark with it', () => {
    const motors = (qty: string) => sheet(`Ref,Part,Qty,Mounted on\nCH,Two-wheel chassis,1,base\n,TT gear motor,"${qty}",CH\n`)
    for (const qty of ['2', '2 (L+R)', '2 (one each side)', '2 motors', '2 nos', '2 total', '×2', 'x 2', '2 x', '2 pcs.']) {
      const plan = motors(qty)
      expect(kinds(plan).filter((p) => p === 'tt-motor'), qty).toHaveLength(2)
      expect(line(plan, 'TT gear motor', 'part').note ?? '', qty).not.toContain('Qty')
    }
    for (const qty of ['2 (1 spare)', '2 per side', '2 or 3']) expect(line(motors(qty), 'TT gear motor', 'part').note, qty).toContain('Qty')
  })
  it('knows which way a sign is when it’s in words', () => {
    const uno = (heading: string, far: string) => mount(sheet(`Ref,Part,Mounted on,"${heading}"\nCH,Two-wheel chassis,base,\nU1,Arduino Uno,CH deck,${far}`), 'u1')!.offset
    for (const h of ['Forward (mm, negative = back)', 'Forward (mm) (-ve = back)', 'Fwd +ve / back -ve (mm)', 'Forward (mm, minus is back)', 'Forward positive (mm)', 'Forward (mm). Negative means back', 'Forward (mm, - = back)']) {
      expect(uno(h, '-35'), h).toEqual([-0.035, 0])
      expect(uno(h, '35'), h).toEqual([0.035, 0])
    }
    for (const h of ['Back (mm, negative = forward)', 'Back +ve (mm)', 'Forward -ve (mm)']) expect(uno(h, '35'), h).toEqual([-0.035, 0])
  })
  it('doesn’t mention what a shop wants to know, or what a wire is for', () => {
    for (const h of ['Supplier part number', 'Datasheet link', 'Store link', 'Price/unit', 'Line total', 'Amount', 'Order code', 'Cost (USD)', 'Unit price', 'Total cost ($)', 'Manufacturer part no.']) {
      const plan = sheet(`Ref,Part,Qty,Mounted on,${h}\nCH,Two-wheel chassis,1,base,12.50\nU1,Arduino Uno,1,"CH deck, 35 mm back",A000066\n`)
      expect(plan.findings.map((f) => f.note).filter(Boolean), h).toEqual([])
    }
    for (const h of ['Length', 'Thickness', 'Height above deck', 'Part finish']) expect(line(sheet(`Ref,Part,Qty,Mounted on,${h}\nCH,Two-wheel chassis,1,base,\nU1,Arduino Uno,1,"CH deck, 35 mm back",30\n`), 'U1', 'part').note, h).toContain(h)
    const wired = sheet('Ref,Part,Mounted on\nCH,Two-wheel chassis,base\nU1,Arduino Uno,"CH deck, 35 mm back"\nS1,HC-SR04,CH front\n\nFrom,To,Purpose\nU1 5V,S1 VCC,Power for the distance sensor from the 5 V pin on the board\n')
    expect(line(wired, 'U1 5V').note).toBeNull()
  })
  it('knows a title that says to put parts on', () => {
    for (const title of ['### Attach the motors', '### Fit the wheels', 'Add the sensor:', '### Bolt on the battery']) expect(says(swap('left motor   chassis', `${title}\nleft motor   chassis`)), title).toBe(MATCHES)
    expect(says(swap('left motor   chassis', '### Paint it green\nleft motor   chassis'))).not.toBe(MATCHES)
  })
  it('joins one pin to each of two, however they’re listed', () => {
    for (const s of ['uno GND: to driver GND and to sensor GND', 'uno GND to driver GND and to sensor GND', 'uno GND: driver GND, sensor GND', 'uno GND -> driver GND and sensor GND']) expect(wiresIn(s).map((w) => [w.from, w.to]), s).toEqual([['uno GND', 'driver GND'], ['uno GND', 'sensor GND']])
  })
})

describe('ordinary ways to write one', () => {
  it('goes by the Ref column when there’s an Item number too', () => {
    const plan = sheet('Item,Description,Qty,Ref,Unit price ($),Mounted on\n1,Two-wheel chassis plate,1,CH,4.50,base\n2,Arduino Uno R3,1,U1,22,"CH deck, 35 mm back"\n3,HC-SR04,1,S1,2.20,CH front\n,,,,28.70,Total\n\nWiring\nFrom,To\nS1 VCC,U1 5V\n')
    expect(wires(plan)).toEqual(['s1.VCC u1.5V'])
    expect(plan.findings.filter((f) => f.state !== 'ok').map((f) => [f.kind, f.text])).toEqual([['lost', '28.70 | Total']])
  })
  const places = WALL_STOPPER.slice(WALL_STOPPER.indexOf('left motor   chassis'), WALL_STOPPER.indexOf('## Wiring'))
  it('takes a title that says which part things are on', () => {
    const plan = read(WALL_STOPPER.replace(places, `Left motor: chassis, motor left
Right motor: chassis, motor right
Left wheel: left motor, left shaft
Right wheel: right motor, right shaft

On top of the chassis:
Uno: 35 mm back
Driver: 35 mm forward, turned 180

Under the chassis:
Caster: 70 mm back
Battery: 5 mm back

At the front:
Sensor

`))
    expect(says(plan)).toBe(MATCHES)
    expect(plan.robot.mounts.map((m) => [m.port, m.to, m.offset, m.turn]).sort()).toEqual(read(WALL_STOPPER).robot.mounts.map((m) => [m.port, m.to, m.offset, m.turn]).sort())
  })
  it('doesn’t take a part’s own title for a place', () => {
    expect(says(swap('left motor   chassis, motor left', 'Left motor:\nleft motor   chassis, motor left'))).toBe(MATCHES)
  })
  it('knows a plus from a bullet', () => {
    const plan = read(WALL_STOPPER.replace(/battery \+ +uno VIN\nbattery - +uno GND\n/, '\nBattery:\n+ -> uno VIN\n- → uno GND\n\nThe rest:\n'))
    expect(wires(plan)).toContain('battery.+ uno.VIN')
    expect(wires(plan)).toContain('battery.- uno.GND')
  })
  it('puts two motors on two sides when the line says both', () => {
    const plan = sheet('Ref,Part,Qty,Mounted on\nCH,Two-wheel chassis,1,base\nM,TT gear motor,2,CH left and right motor mounts\n')
    expect(plan.robot.mounts.map((m) => m.to).sort()).toEqual(['ch.motorLeft', 'ch.motorRight'])
    expect(line(plan, 'TT gear motor', 'place')).toMatchObject({ state: 'ok', unlike: false })
  })
})

describe('never a match by mistake', () => {
  const motors = (heading: string, qty: string) => sheet(`Ref,Part,${heading},Mounted on\nCH,Two-wheel chassis,1,base\nM,TT motor,${qty},CH motor left\n`)
  it('takes a count only if nothing with it could change it', () => {
    for (const [qty, n] of [['1 pair', 2], ['2 pairs', 4], ['1 pair (L+R)', 2], ['pair', 2]] as const) expect(line(motors('Qty', qty), 'TT motor', 'part').instances, qty).toHaveLength(n)
    for (const qty of ['1 set of two', '1 pack of two', '1 for each side', '1 set', '1 per motor mount', '1 (each side)', '2 (each side)', '1 or so']) {
      expect(line(motors('Qty', qty), 'TT motor', 'part'), qty).toMatchObject({ state: 'check' })
    }
  })
  it('never passes over a column that counts', () => {
    for (const h of ['Total qty', 'Qty total', 'Total units', 'Qty to order', 'Qty ordered', 'Order qty', 'Quantity needed', 'Units']) expect(kinds(motors(h, '2')).filter((p) => p === 'tt-motor').length === 2 || line(motors(h, '2'), 'TT motor', 'part').state === 'check', h).toBe(true)
    // Unless it only says the same again.
    const twice = sheet('Ref,Part,Qty,Mounted on,Order qty\nCH,Two-wheel chassis,1,base,1\nU1,Arduino Uno,1,"CH deck, 35 mm back",1\nS1,HC-SR04,1,CH front,3\n')
    expect(line(twice, 'U1', 'part').note).toBeNull()
    expect(line(twice, 'S1', 'part').note).toContain('Order qty: 3')
  })
  const places = WALL_STOPPER.slice(WALL_STOPPER.indexOf('left motor   chassis'), WALL_STOPPER.indexOf('## Wiring'))
  const mounts = (plan: Plan) => plan.robot.mounts.map((m) => `${m.port} ${m.to} ${m.offset} ${m.turn}`).sort()
  it('keeps a title over a list with a gap between each line', () => {
    const [uno, driver, caster, battery] = ['uno', 'driver', 'caster', 'battery'].map((n) => places.split('\n').find((l) => l.startsWith(n))!)
    const others = places.split('\n').filter((l) => l && ![uno, driver, caster, battery].includes(l)).join('\n')
    for (const [t, dash] of [['**Turned 180**', '- '], ['Turned 180:', '- '], ['Turned 180:', '']] as const) {
      const plan = read(WALL_STOPPER.replace(places, `${others}\n${caster}\n${battery}\n\n${t}\n\n${dash}uno: chassis deck, 35 mm back\n\n${dash}driver: chassis deck, 35 mm forward\n\n`))
      expect([mount(plan, 'uno')!.turn, mount(plan, 'driver')!.turn], t).toEqual([180, 180])
    }
    const under = read(WALL_STOPPER.replace(places, `${others}\n${uno}\n${driver}\n\n**Underneath**\n\n- caster: 70 mm back\n\n- battery: 5 mm back\n\n`))
    expect(mounts(under)).toEqual(mounts(read(WALL_STOPPER)))
  })
  it('keeps a part whose remark is crossed out', () => {
    for (const s of ['- TB6612FNG ~~(was: L293D)~~', '- driver: TB6612FNG ~~- L293D~~']) expect(says(swap('driver       TB6612FNG', s)), s).toBe(MATCHES)
    for (const s of ['- TB6612FNG - ~~$4~~', 'TB6612FNG   ~~$4~~']) {
      const plan = swap('driver       TB6612FNG', s)
      expect(line(plan, '$4'), s).toMatchObject({ kind: 'part', state: 'check' })
      expect(line(plan, '$4').note, s).toContain('crossed out')
      expect(kinds(plan), s).toContain('tb6612fng')
    }
    expect(says(swap('sensor       chassis front', 'sensor on the chassis front ~~: facing back~~'))).toBe(MATCHES)
  })
  it('goes on with the same list after a row that only names a group', () => {
    for (const group of ['Mechanical', 'Mechanical parts', 'Assembly', 'Placement', 'Electrical', 'Hardware', 'Wiring', 'Test gear', 'Notes']) {
      for (const at of [0, 1, 2]) {
        const rows = ['CH,Two-wheel chassis,', 'M1,TT motor,CH motor left', 'M2,TT motor,CH motor right']
        rows.splice(at, 0, `${group},,`)
        const plan = sheet(`Ref,Part,Mounted on\n${rows.join('\n')}\n`)
        expect(kinds(plan), `${group} ${at}`).toEqual(['chassis-2wd', 'tt-motor', 'tt-motor'])
      }
    }
  })
  it('goes on with the same list after a note, and mentions the note', () => {
    for (const note of ['Wiring and soldering by hand', 'Wiring in a loom keeps it tidy', 'Connections to the battery last', 'Wires are all 22 AWG here', 'Mount the sensor last of all', 'Notes for whoever builds it']) {
      const plan = sheet(`Ref,Part,Mounted on\nCH,Two-wheel chassis,base\n${note},,\nS1,HC-SR04,CH front\n`)
      expect(kinds(plan), note).toEqual(['chassis-2wd', 'hc-sr04'])
      expect(line(plan, note), note).toMatchObject({ kind: 'lost', state: 'check' })
    }
  })
  it('knows a title for wires by the wires under it', () => {
    for (const title of ['Wiring - Uno to sensor and driver', 'Electrical connections and wire list', 'Wiring between the parts', 'Connections']) {
      const plan = sheet(`Ref,Part,Mounted on\nCH,Two-wheel chassis,base\nU1,Arduino Uno,"CH deck, 35 mm back"\nS1,HC-SR04,CH front\n\n${title},,\nS1 VCC,U1 5V,\nS1 GND,U1 GND,red\n`)
      expect(wires(plan), title).toEqual(['s1.VCC u1.5V', 's1.GND u1.GND'])
    }
  })
  it('knows more of a shop’s columns', () => {
    for (const h of ['Vendor P/N', 'Link to buy', 'Source link', 'Where to buy']) expect(line(sheet(`Ref,Part,Mounted on,${h}\nCH,Two-wheel chassis,base,\nU1,Arduino Uno,"CH deck, 35 mm back",A000066\n`), 'U1', 'part').note, h).toBeNull()
  })
})

describe('found by changing specs at random', () => {
  const parts = ['CH,Two-wheel chassis,1,base', 'U1,Arduino Uno,1,"CH deck, 35 mm back"', 'S1,HC-SR04,1,CH front']
  const ends = ['U1 5V,S1 VCC', 'U1 D12,S1 TRIG', 'S1 ECHO,U1 D11']
  const build = (p: string[], w: string[]) => sheet(`Ref,Part,Qty,Mounted on\n${p.join('\n')}\n\nFrom,To\n${w.join('\n')}\n`)
  it('never lets a row that says “Notes” hide parts or wires', () => {
    for (const title of ['Notes', 'Notes:', 'Remarks', 'Placement', 'Assembly', 'Hardware', 'Mechanical', 'Firmware']) {
      for (const at of [1, 2]) {
        expect(kinds(build(parts.toSpliced(at, 0, `${title},,,`), ends)), `${title} in the parts`).toEqual(kinds(build(parts, ends)))
        expect(wires(build(parts, ends.toSpliced(at, 0, `${title},`))), `${title} in the wires`).toEqual(wires(build(parts, ends)))
      }
    }
    const short = sheet('Ref,Part\nCH,Two-wheel chassis\nNotes,\nS1,HC-SR04\n1,Glue the caster last\nU1 5V,S1 VCC\n')
    expect([kinds(short), short.findings.filter((f) => f.state !== 'ok').map((f) => f.text).includes('U1 5V | S1 VCC')]).toEqual([['chassis-2wd', 'hc-sr04'], true])
    // Under a heading in a text file, they are notes, but not ones to pass over.
    const text = read(WALL_STOPPER.replace(/^uno D5 /m, '## Notes\nuno D5 '))
    expect(line(text, 'uno D5')).toMatchObject({ kind: 'lost', state: 'check' })
  })
  it('starts a list at its headings, whatever the rows above them say', () => {
    for (const first of ['Test before you glue', 'Test stand', 'Notes', 'Goal: stop at the wall', 'Firmware']) expect(kinds(sheet(`${first},,,\nRef,Part,Qty,Mounted on\n${parts.join('\n')}\n`)), first).toEqual(kinds(build(parts, ends)))
  })
  it('takes “n/a” in a column as nothing to say', () => {
    const plan = sheet('Ref,Part,Mounted on,Angle\nCH,Two-wheel chassis,base,n/a\nS1,HC-SR04,CH front,-\n')
    expect(plan.findings.filter((f) => f.state !== 'ok')).toEqual([])
  })
  it('still leaves real notes alone', () => {
    const plan = build(parts, [...ends, '', 'Notes,', '1,Glue the caster last', '2,Keep the wires short', 'Charge the pack first,'])
    expect(plan.findings.filter((f) => f.state !== 'ok')).toEqual([])
  })
  it('goes by Qty when there’s a total too', () => {
    const plan = sheet('Ref,Part,Total qty,Qty,Mounted on\nCH,Two-wheel chassis,1,1,base\nM,TT motor,8,2,CH motor mounts\n')
    expect(kinds(plan).filter((k) => k === 'tt-motor')).toHaveLength(2)
    expect(line(plan, 'TT motor', 'part').note).toContain('Total qty: 8')
  })
  it('reads past a tick and a crossed-out remark', () => {
    expect(says(read(WALL_STOPPER.replace(/^(uno 5V .*)$/m, '$1 ✓')))).toBe(MATCHES)
    expect(says(swap('sensor       chassis front', 'sensor       chassis front - ~~$4~~'))).toBe(MATCHES)
    expect(line(swap('sensor       chassis front', 'sensor       ~~chassis front~~'), 'chassis front')).toMatchObject({ kind: 'lost', note: 'It’s crossed out.' })
  })
})
it('keeps wiring going past a stray word in a text file', () => {
  for (const word of ['Goal:', 'Goal', 'Firmware', 'Firmware.', 'Tools', '**Power**', 'Placement', 'Hardware:']) {
    const plan = read(WALL_STOPPER.replace(/^uno D5 /m, `${word}\nuno D5 `))
    expect(wires(plan), word).toEqual(wires(read(WALL_STOPPER)))
    const colons = (text: string) => text.replace(/^(\S+(?: \S+)?) {2,}(\S)/gm, '$1: $2')
    expect(wires(read(colons(WALL_STOPPER.replace(/^uno D5 /m, `${word}\nuno D5 `)))), word).toEqual(wires(read(WALL_STOPPER)))
  }
})
describe('what changes a line is never passed over', () => {
  const rows = (ref: string, part = 'Ball caster', at = 'CH underside') => sheet(`Ref,Part,Mounted on\nCH,Two-wheel chassis,base\n${ref},${part},"${at}, 70 mm back"\n`).findings.find((f) => f.text.includes('caster'))!
  it('beside a name', () => {
    for (const s of ['removed', 'not fitted', 'old', 'NC', 'mirrored', 'raised 5 mm', 'on both sides', 'version 2', 'spare']) for (const ref of [`CA (${s})`, `CA - ${s}`, `CA ${s}`, `CA: ${s}`, `Caster (${s})`]) expect(rows(ref), ref).toMatchObject({ state: 'check', note: `Nothing was done with “${s}”.` })
    for (const ref of ['CA', 'CA1', 'CA caster', 'Caster (CA1)', 'Back caster', 'Caster - rear', 'Caster (left)', 'J1 ball caster']) expect(rows(ref), ref).toMatchObject({ state: 'ok' })
  })
  it('as a question mark', () => {
    for (const f of [rows('CA', 'Ball caster ?'), rows('CA ?'), line(swap('sensor       chassis front', 'sensor       chassis front ?'), 'chassis front'), line(swap('caster       Ball caster', 'caster       Ball caster - ?'), 'Ball caster')]) expect(f).toMatchObject({ state: 'check' })
    expect(line(sheet('Ref,Part,Mounted on,Link\nCH,Two-wheel chassis,base,\nCA,Ball caster,"CH underside, 70 mm back",https://example.com/a?b=1\n'), 'caster', 'part')).toMatchObject({ state: 'ok' })
  })
})
it('finds room for a lot of parts without freezing the page', () => {
  // Before, this many took 13 seconds.
  const plan = sheet(`Ref,Part,Mounted on\nCH,Two-wheel chassis,base\n${Array.from({ length: 60 }, (_, i) => `X${i + 1},Ball caster,CH underside\n`).join('')}`)
  expect(plan.robot.mounts).toHaveLength(60)
}, 5000)
describe('a list is known by the parts it’s about', () => {
  const PARTS = 'Ref,Part,Mounted on\nCH,Two-wheel chassis,base\nM1,TT motor,\nM2,TT motor,\nU1,Arduino Uno,\nS1,HC-SR04,\nB1,2 x 18650 holder,\nD1,TB6612FNG,\n'
  it('for wires with no headings, even when a pin isn’t one we know', () => {
    for (const first of ['B1 +,D1 VMOT,', 'U1 D12,S1 Trigger,', 'U1 D12,S1 TRIG,']) for (const gap of ['', ',,\n']) {
      const plan = sheet(`${PARTS}${gap}Wiring,,\n${first}\nU1 5V,S1 VCC,\nU1 GND,S1 GND,\n`)
      expect(plan.findings.filter((f) => f.kind === 'wire'), first).toHaveLength(3)
      expect(plan.findings.filter((f) => f.kind === 'part'), first).toHaveLength(7)
    }
  })
  it('for places with no headings', () => {
    for (const first of ['Motors,"CH, one on each side",', '"M1, M2",CH motor mounts,', 'M1,CH motor left,', 'M1 (left),CH motor left,', 'Arduino Uno,"CH deck, 35 mm back",']) {
      const plan = sheet(`${PARTS}Placement,,\n${first}\nS1,CH front,\n`)
      expect(plan.findings.filter((f) => f.kind === 'part'), first).toHaveLength(7)
      expect(mount(plan, 's1')?.to, first).toBe('ch.front')
      expect(plan.robot.mounts.length, first).toBeGreaterThan(1)
    }
  })
  it('and notes are left as notes', () => {
    for (const note of ['Notes:\nBefore: uno D3 -> driver PWMA', '\nNotes:\nBefore: uno D3 -> driver PWMA', '\nNotes:\n5V: red\nGND: black', '\n## Notes\n5V: red\nGND: black']) {
      const plan = read(WALL_STOPPER.replace('\n## Test', `${note}\n\n## Test`))
      expect(wires(plan), note).toEqual(wires(read(WALL_STOPPER)))
      expect(says(plan), note).toBe(MATCHES)
    }
    // It could be how it was wired before.
    for (const title of ['\nNotes:', 'Notes:', 'Remarks:', '**Notes**']) {
      const old = read(WALL_STOPPER.replace('\n## Test', `${title}\nuno D3  driver PWMA\n\n## Test`))
      expect(wires(old), title).toEqual(wires(read(WALL_STOPPER)))
      expect(line(old, 'uno D3'), title).toMatchObject({ kind: 'lost', state: 'check' })
    }
  })
  it('and a remark beside its name is seen where it’s put, too', () => {
    const plan = swap('caster       under the chassis, 70 mm back', 'caster (not fitted): under the chassis, 70 mm back')
    expect(line(plan, 'not fitted')).toMatchObject({ state: 'check', note: 'Nothing was done with “not fitted”.' })
    expect(line(swap('caster       under the chassis, 70 mm back', 'Caster upside down: under the chassis, 70 mm back'), 'upside')).toMatchObject({ state: 'check' })
    expect(line(swap('driver       chassis deck, 35 mm forward, turned 180', 'driver (TB6612FNG): chassis deck, 35 mm forward, turned 180'), 'TB6612FNG): ')).toMatchObject({ state: 'ok' })
  })
  it('and a shop’s count still counts', () => {
    for (const h of ['Number bought', 'Total amount', 'Number needed', 'Total number', 'Amount ordered']) expect(line(sheet(`Ref,Part,${h},Mounted on\nCH,Two-wheel chassis,1,base\nM,TT motor,2,CH motor left\n`), 'TT motor', 'part'), h).toMatchObject({ state: 'check' })
    expect(line(sheet('Ref,Part,Total amount,Mounted on\nCH,Two-wheel chassis,$4.50,base\nS1,HC-SR04,2.20,CH front\n'), 'S1', 'part')).toMatchObject({ state: 'ok' })
  })
  it('and a crossed-out line stays out, whatever is said after it', () => {
    const plan = read(WALL_STOPPER.replace(/^caster +Ball caster$/m, '~~caster       Ball caster~~ (dropped)').replace(/^caster +under.*\n/m, ''))
    expect(line(plan, 'dropped')).toMatchObject({ kind: 'lost', state: 'out', note: 'It’s crossed out.' })
    // Unless that's what to use instead.
    expect(kinds(swap('sensor       HC-SR04', '~~sensor       HC-SR05~~ (HC-SR04)'))).toContain('hc-sr04')
  })
  it('and a group’s name leaves a list alone when its parts are named after what they are', () => {
    const plan = sheet('Part,Name,Qty\nTwo-wheel chassis,Chassis,1\nTT motor,Left motor,1\nMechanical,,\nTT motor,Right motor,1\nHC-SR04,Sensor,1\n')
    expect(plan.findings.filter((f) => f.kind === 'part')).toHaveLength(4)
  })
})

describe('what people call the pins of small parts', () => {
  it.each([
    ['led-red-5mm', { anode: 'A', '+': 'A', positive: 'A', 'long leg': 'A', cathode: 'K', '-': 'K', negative: 'K', 'short leg': 'K' }],
    ['potentiometer-10k', { wiper: '2', middle: '2', 'centre pin': '2' }],
    ['hx711', { DOUT: 'DT', data: 'DT', CLK: 'SCK', PD_SCK: 'SCK' }],
    ['line-sensor', { AO: 'AOUT', DO: 'DOUT', A0: 'AOUT', D0: 'DOUT', DOUT: 'DOUT' }],
  ] as const)('%s', (id, names) => {
    for (const [says, pin] of Object.entries(names)) expect([says, matchPin(says, LIBRARY.get(id)!)]).toMatchObject([says, { state: 'ok', pin }])
  })
  it('means nothing on a part that has no such thing', () => {
    expect(matchPin('wiper', LIBRARY.get('resistor-1k')!).pin).toBeNull()
    expect(matchPin('anode', LIBRARY.get('uno-r3')!).pin).toBeNull()
  })
})
