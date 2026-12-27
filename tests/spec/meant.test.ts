// Small words, titles, columns and answers that change what a line means. Each of these was once passed over without a word.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { TaskFile } from '../../src/core/format.ts'
import { LIBRARY } from '../../src/parts/library.ts'
import { readLayout, wiresIn } from '../../src/spec/layout.ts'
import { matchPart } from '../../src/spec/match.ts'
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
