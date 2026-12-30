import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { assemble } from '../../src/core/assembly.ts'
import { TaskFile } from '../../src/core/format.ts'
import { LIBRARY } from '../../src/parts/library.ts'
import { readLayout } from '../../src/spec/layout.ts'
import { matchPart } from '../../src/spec/match.ts'
import { NEAR, sayGap, settle, type Answers } from '../../src/spec/settle.ts'
import { ORIGINAL, shape, WALL_STOPPER } from './words.ts'

const json = (path: string) => JSON.parse(readFileSync(path, 'utf8'))
const TASKS = ['open-floor', 'stop-before-wall', 'lift-can', 'wood-in-bin'].map((id) => TaskFile.parse(json(`tasks/${id}.json`)))
const read = (text: string, answers: Answers = {}) => settle(readLayout(text), LIBRARY, TASKS, answers)
/** What the plan says about the line with this in it. */
const about = (plan: ReturnType<typeof read>, words: string) => plan.findings.filter((f) => f.text.includes(words))

describe('the wall stopper, from words', () => {
  const plan = read(WALL_STOPPER)
  it('has the same parts, places and wires as the original', () => {
    expect(shape(plan.robot)).toEqual(shape(ORIGINAL))
  })
  it('leaves nothing to ask or check', () => {
    expect(plan.findings.filter((f) => f.state !== 'ok').map((f) => [f.text, f.note])).toEqual([])
  })
  it('knows what to test it on, and calls it what the spec does', () => {
    expect([plan.robot.name, plan.task?.id]).toEqual(['My wall stopper', 'stop-before-wall'])
    expect(plan.robot.parts.leftMotor?.label).toBe('Left motor')
  })
})

describe('what it won’t guess', () => {
  it('names a part we don’t have, and doesn’t swap in another', () => {
    const plan = read(WALL_STOPPER.replace('TB6612FNG', 'L293D motor driver'))
    const [part] = about(plan, 'L293D')
    expect(part?.state).toBe('ask')
    expect(part?.note).toContain('L293D')
    expect(part?.question?.choices.map((c) => c.value)).toContain('tb6612fng')
    expect(Object.values(plan.robot.parts).map((p) => p.part)).not.toContain('tb6612fng')
    // The wires to it wait for it, and say so.
    expect(about(plan, 'driver PWMA')[0]).toMatchObject({ state: 'waits' })
  })
  it('names a wrong part number, with the nearest one', () => {
    const plan = read(WALL_STOPPER.replace('HC-SR04', 'HC-SR05'))
    const [part] = about(plan, 'HC-SR05')
    expect(part?.state).toBe('ask')
    expect(part?.question?.choices[0]?.value).toBe('hc-sr04')
    expect(plan.robot.parts.sensor).toBeUndefined()
  })
  it('only suggests parts that go by one of its words', () => {
    // A battery's summary says it can run a motor, which doesn't make it a motor bracket.
    const [part] = about(read(WALL_STOPPER.replace('driver       TB6612FNG', 'driver       Motor bracket')), 'Motor bracket')
    const near = part!.question!.choices.filter((c) => c.group === NEAR).map((c) => c.value)
    expect(near).toContain('tt-motor')
    expect(near.join()).not.toMatch(/battery|chassis/)
  })
  it('names a wire that goes nowhere', () => {
    const plan = read(WALL_STOPPER.replace('uno D9          driver STBY', 'uno D9'))
    expect(about(plan, 'uno D9')[0]).toMatchObject({ state: 'ask' })
    const other = read(WALL_STOPPER.replace('driver STBY', 'driver XYZ'))
    expect(about(other, 'driver XYZ')[0]?.note).toContain('XYZ')
    expect(about(other, 'driver XYZ')[0]?.question?.choices.map((c) => c.value)).toContain('STBY')
  })
  it('names the pins the spec forgot to wire', () => {
    const plan = read(WALL_STOPPER.replace('uno 11          sensor ECHO\n', ''))
    expect(plan.gaps.map(sayGap).join(' ')).toMatch(/HC-SR04|Sensor/)
    expect(plan.gaps.map(sayGap).join(' ')).toContain('ECHO')
    expect(read(WALL_STOPPER).gaps).toEqual([])
  })
  it.each([['TT gear motor, 1:120', '1:120'], ['65 mm wheel', '65'], ['Arduino Uno R4', 'r4'], ['Arduino Nano', 'nano']])('asks about %s, which is nearly one of ours', (words, odd) => {
    const plan = read(`## Parts\nthing: ${words}\n`)
    expect(plan.findings[0]).toMatchObject({ state: 'ask' })
    expect(plan.findings[0]!.note?.toLowerCase()).toContain(odd)
  })
  it('says so when it goes by a loose description', () => {
    const plan = read(WALL_STOPPER.replace('HC-SR04', 'distance sensor'))
    expect(about(plan, 'distance sensor')[0]).toMatchObject({ state: 'check' })
    expect(plan.robot.parts.sensor?.part).toBe('hc-sr04')
  })
  it('asks which one, when there are several', () => {
    const driver = about(read(WALL_STOPPER.replace('TB6612FNG', 'motor driver')), 'motor driver')[0]
    expect([driver?.state, driver?.question?.choices.map((c) => c.value)]).toEqual(['ask', expect.arrayContaining(['drv8833', 'l298n', 'tb6612fng'])])
    const [part] = read('## Parts\nbattery: battery pack\n').findings
    expect(part?.state).toBe('ask')
    expect(part?.question?.choices.length).toBeGreaterThan(2)
  })
  it('says where it put something the spec gives no place on the deck', () => {
    const plan = read(WALL_STOPPER.replace('chassis deck, 35 mm back', 'chassis deck'))
    expect(about(plan, 'uno          chassis deck')[0]).toMatchObject({ state: 'check' })
    expect(plan.robot.parts.uno).toBeDefined()
  })
  it('asks where a part goes if the spec never says', () => {
    const plan = read(WALL_STOPPER.replace('battery      under the chassis, 5 mm back\n', ''))
    const asks = plan.findings.filter((f) => f.state === 'ask')
    expect(asks).toHaveLength(1)
    expect(asks[0]!.question?.key).toBe('place battery')
  })
  it('points out words it couldn’t use', () => {
    const plan = read(WALL_STOPPER.replace('chassis front', 'chassis front, on a spring'))
    expect(about(plan, 'spring')[0]).toMatchObject({ state: 'check' })
    expect(about(plan, 'spring')[0]?.note).toContain('spring')
  })
  it('won’t put on a second board', () => {
    const plan = read(WALL_STOPPER.replace('## Where', 'brain  Arduino Uno R3\n\n## Where'))
    expect(about(plan, 'brain')[0]).toMatchObject({ state: 'ask' })
  })
  it('keeps ids safe, whatever things are called', () => {
    const plan = read('## Parts\n__proto__: Arduino Uno\nconstructor: Two-wheel chassis\n<b>x</b>: HC-SR04\n')
    for (const id of Object.keys(plan.robot.parts)) expect(id).toMatch(/^[a-z0-9][a-zA-Z0-9-]*$/)
    expect(() => assemble(plan.robot, LIBRARY)).not.toThrow()
  })
})

describe('a line the robot can’t do as written', () => {
  const place = (line: string, now: string) => about(read(WALL_STOPPER.replace(line, now)), now)[0]!
  it('stays marked as different, however far it had to go', () => {
    expect(place('chassis front', 'chassis front, 20 mm left')).toMatchObject({ state: 'check', unlike: true })
    expect(place('under the chassis, 70 mm back', 'under the chassis, 170 mm back')).toMatchObject({ state: 'check', unlike: true })
    expect(place('chassis, motor left', 'chassis, motor left, at the back')).toMatchObject({ state: 'check', unlike: true, note: 'The spec says “back”, but the only place it fits there is at the front.' })
  })
  it('isn’t one that only had a guess in it, or that says what’s true anyway', () => {
    expect(place('chassis deck, 35 mm back', 'chassis deck')).toMatchObject({ state: 'check', unlike: false })
    expect(place('chassis, motor left', 'under the chassis at the front, motor left')).toMatchObject({ state: 'ok', unlike: false, note: null })
  })
})

describe('a part chosen for a line', () => {
  const chosen = (said: string, id: string) => read(WALL_STOPPER.replace('TB6612FNG', said), { 'part driver': id }).findings.find((f) => f.kind === 'part' && f.text.startsWith('driver'))!
  it('isn’t what the line says, if the line says something else', () => {
    expect(chosen('L293D', 'tb6612fng')).toMatchObject({ state: 'ok', unlike: true, note: expect.stringContaining('instead of what the spec says') })
    expect(chosen('TB6612FNG', 'tb6612fng')).toMatchObject({ state: 'ok', unlike: false, note: null })
    expect(chosen('TB6612FNG', 'hc-sr04')).toMatchObject({ unlike: true })
  })
  it('is what the line says, if it only left out which', () => {
    const several = 'battery pack'
    const { any, others } = matchPart(several, LIBRARY)
    expect(any).toBe(true)
    expect(chosen(several, others[0]!.id)).toMatchObject({ state: 'ok', unlike: false })
    expect(chosen(several, 'tb6612fng')).toMatchObject({ unlike: true })
  })
})

describe('an end or a side, with no distance', () => {
  const spot = (says: string, part = 'uno') => {
    const plan = read(WALL_STOPPER.replace(part === 'uno' ? 'chassis deck, 35 mm back' : 'under the chassis, 70 mm back', says))
    return { ...plan.robot.mounts.find((m) => m.port.startsWith(`${part}.`))!, f: about(plan, says)[0]! }
  }
  it('goes as near there as there’s room, and says the distance is a guess', () => {
    const back = spot('on top at the back')
    expect(back.to).toBe('chassis.deck')
    expect(back.offset[0]).toBeLessThan(-0.02)
    expect(back.f).toMatchObject({ state: 'check', unlike: false, note: 'The spec doesn’t say how far back, so it’s in the nearest clear spot.' })
    expect(spot('under the chassis, front, centre', 'caster').offset[0]).toBeGreaterThan(0.03)
    expect(spot('under the chassis, front, centre', 'caster').offset[1]).toBe(0)
  })
  it('turns a part by the side of it that’s named', () => {
    expect(spot('chassis deck, 35 mm back, USB facing backwards')).toMatchObject({ turn: 0, f: { state: 'ok' } })
    expect(spot('chassis deck, 35 mm back, with the USB socket pointing left').turn).toBe(270)
    expect(spot('chassis deck, 35 mm back, facing backwards').turn).toBe(180)
    const odd = spot('chassis deck, 35 mm back, sticker facing left')
    expect(odd).toMatchObject({ turn: 0, f: { state: 'check', unlike: true } })
    expect(odd.f.note).toContain('sticker')
  })
  it('isn’t the part it’s next to', () => {
    const by = spot('on top at the back, behind the battery')
    expect(by.to).toBe('chassis.deck')
    expect(by.f.note).toContain('Nothing was done with “behind the battery”.')
  })
})

describe('when nothing is left to answer', () => {
  it('nothing is left waiting', () => {
    const DRIVER = WALL_STOPPER.replace('TB6612FNG', 'L293D motor driver')
    for (const [text, answers] of [
      [DRIVER, { 'part driver': '' }], [DRIVER.replace(/battery {6}under.*\n/, ''), { 'part driver': '', 'place battery': '' }],
      [WALL_STOPPER.replace('left motor   chassis, motor left', 'left motor   on a spring'), { 'place left motor': '' }],
    ] as const) {
      const plan = read(text, answers)
      expect(plan.findings.filter((f) => f.state === 'ask' || f.state === 'waits').map((f) => [f.text, f.state, f.note])).toEqual([])
    }
  })
  it('a spec with no parts list doesn’t ask about its wires', () => {
    const plan = read(WALL_STOPPER.replace(/## Parts[\s\S]*## Where/, '## Where'))
    expect(plan.findings.filter((f) => f.state === 'ask')).toEqual([])
  })
})

describe('answers', () => {
  const spec = WALL_STOPPER.replace('TB6612FNG', 'L293D motor driver').replace('HC-SR04', 'HC-SR05').replace('driver STBY', 'driver XYZ')
  it('finish the robot', () => {
    const first = read(spec)
    const answers = { 'part driver': 'tb6612fng', 'part sensor': 'hc-sr04' }
    const next = read(spec, answers)
    expect(first.findings.filter((f) => f.state === 'ask').length).toBeGreaterThan(0)
    const [wire] = about(next, 'XYZ')
    const last = read(spec, { ...answers, [wire!.question!.key]: 'STBY' })
    expect(shape(last.robot)).toEqual(shape(ORIGINAL))
    // It still says what was swapped.
    expect(about(last, 'L293D')[0]).toMatchObject({ state: 'ok' })
    expect(about(last, 'L293D')[0]?.note).toContain('TB6612FNG')
  })
  it('can leave a part out, and its wires go too', () => {
    const plan = read(spec, { 'part driver': '' })
    expect(plan.robot.parts.driver).toBeUndefined()
    expect(about(plan, 'driver PWMA')[0]).toMatchObject({ state: 'out' })
  })
  it('that make no sense are asked again', () => {
    expect(about(read(spec, { 'part driver': 'nonsense' }), 'L293D')[0]).toMatchObject({ state: 'ask' })
  })
})

describe('other ways of putting it', () => {
  it.each([
    ['chassis, motor left', 'on the left of the chassis'],
    ['under the chassis, 70 mm back', 'chassis underside, 7 cm behind the middle'],
    ['chassis deck, 35 mm forward, turned 180', 'on top of the chassis, 3.5 cm towards the front, rotated 180°'],
    ['chassis deck, 35 mm back', 'chassis deck, along -35 mm, across 0 mm'],
    ['battery +       uno VIN', 'battery positive -> Arduino VIN'],
    ['uno D5          driver PWMA', '- `uno` pin 5 → `driver` PWMA (yellow)'],
    ['driver AO1      left motor +', 'driver.AO1 to left motor M+'],
    ['uno 12          sensor TRIG', 'uno D12 => HC-SR04 trigger'],
    ['uno GND         sensor GND', 'sensor ground -- uno ground'],
  ])('%s, or %s', (was, now) => {
    expect(WALL_STOPPER).toContain(was)
    const plan = read(WALL_STOPPER.replace(was, now))
    expect(plan.findings.filter((f) => f.state !== 'ok').map((f) => [f.text, f.note])).toEqual([])
    expect(shape(plan.robot)).toEqual(shape(ORIGINAL))
  })
  it('takes a colour for a wire', () => {
    const plan = read(WALL_STOPPER.replace('uno D5          driver PWMA', 'uno D5 -> driver PWMA (yellow)'))
    expect(plan.robot.wires.find((w) => w.to === 'driver.PWMA')?.color).toMatch(/^#/)
  })
})

describe('names that are easy to get wrong', () => {
  const wire = (line: string) => read(WALL_STOPPER.replace('uno 12          sensor TRIG', line)).findings.find((f) => f.text === line)!
  it('never takes the dash in a name for a minus pin', () => {
    expect(wire('uno 12 -> HC-SR04')).toMatchObject({ state: 'ask', wire: null })
    expect(wire('uno 12 -> HC-SR04 trig').wire?.to).toBe('sensor.TRIG')
  })
  it('tells the two motors apart, either way round', () => {
    expect(wire('uno 12 -> motor left -').wire?.to).toBe('leftMotor.M-')
    expect(wire('uno 12 -> right motor M+').wire?.to).toBe('rightMotor.M+')
    expect(wire('uno 12 -> motor +')).toMatchObject({ state: 'ask' })
  })
  it('doesn’t take a number in a summary for a part’s own', () => {
    // The TB6612's says an L298N loses more.
    const plan = read('## Parts\ndriver: L298N\n')
    expect(plan.robot.parts.driver?.part).toBe('l298n')
  })
  it('counts parts, but leaves "2 x 18650" as one pack', () => {
    const plan = read('## Parts\n- Two-wheel chassis\n- 2x TT motor\n- 2 x 18650\n- 2x wheels\n')
    // No places are given, so it asks for the ones that have a choice, and the wheels wait for the motors.
    expect(plan.findings.map((f) => f.state)).toEqual(['check', 'ask', 'ask', 'waits'])
    expect(plan.findings[1]!.instances).toHaveLength(2)
    expect(plan.findings[2]!.instances).toHaveLength(1)
  })
})

describe('wires that leave out whose pin it is', () => {
  const parts = WALL_STOPPER.slice(0, WALL_STOPPER.indexOf('## Wiring'))
  const wires = (text: string) => {
    const plan = read(`${parts}## Wiring\n${text}\n`)
    return plan.findings.filter((f) => f.kind === 'wire').map((f) => [f.state, f.wire?.from ?? null, f.wire?.to ?? null])
  }
  it('take it from the list’s own title, and the board for the rest', () => {
    expect(wires('### HC-SR04\nVCC -> 5V\nTrig -> 12\nD11 -> Echo\nGND -> GND')).toEqual([
      ['ok', 'sensor.VCC', 'uno.5V'], ['ok', 'sensor.TRIG', 'uno.D12'], ['ok', 'uno.D11', 'sensor.ECHO'], ['check', 'sensor.GND', 'uno.GND'],
    ])
    expect(wires('| HC-SR04 pin | Arduino pin |\n|--|--|\n| VCC | 5V |\n| Trig | 12 |')).toEqual([['ok', 'sensor.VCC', 'uno.5V'], ['ok', 'sensor.TRIG', 'uno.D12']])
  })
  it('ask when it could be anyone’s', () => {
    expect(wires('sensor VCC -> VCC')).toEqual([['ask', null, null]])
    expect(wires('sensor GND -> GND')).toEqual([['check', 'sensor.GND', 'uno.GND']])
  })
})

describe('a line that says it’s done', () => {
  it('has something on the robot to show for it', () => {
    const specs: [string, Answers][] = [
      [WALL_STOPPER, {}], [WALL_STOPPER.replace('TB6612FNG', 'TB6621FNG'), {}], [WALL_STOPPER.replace('TB6612FNG', 'TB6621FNG'), { 'part driver': '' }],
      [WALL_STOPPER.replace('Two-wheel chassis plate', 'My own plate'), {}], [WALL_STOPPER.replace('Two-wheel chassis plate', 'My own plate'), { 'part chassis': '' }],
      [WALL_STOPPER.replace('Arduino Uno R3', 'ESP32'), {}], [WALL_STOPPER.replace(/## Parts[\s\S]*## Where/, '## Where'), {}],
      [WALL_STOPPER.replace(/left motor {3}chassis, motor left\n/, ''), {}],
    ]
    for (const [text, answers] of specs) {
      const { findings, robot } = read(text, answers)
      for (const f of findings.filter((x) => x.kind !== 'test' && (x.state === 'ok' || x.state === 'check'))) {
        if (f.kind === 'wire') expect(robot.wires.some((w) => w.from === f.wire?.from && w.to === f.wire.to), f.text).toBe(true)
        else if (!f.instances.length) expect([f.state, f.note], f.text).toEqual(['check', expect.stringContaining('so this wasn’t used')])
        else expect( f.instances.every((i) => robot.parts[i]), `${f.text}: ${f.state}`).toBe(true)
      }
    }
  })
})
