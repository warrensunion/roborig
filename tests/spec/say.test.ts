import { describe, expect, it } from 'vitest'
import { movePart, removePart } from '../../src/app/build/robot.ts'
import { LIBRARY } from '../../src/parts/library.ts'
import { compare, openPins } from '../../src/spec/compare.ts'
import { readLayout } from '../../src/spec/layout.ts'
import { shownAs, verdict, whereIs, wording } from '../../src/spec/say.ts'
import { settle, type Answers } from '../../src/spec/settle.ts'
import { WALL_STOPPER } from './words.ts'

const read = (text: string, answers: Answers = {}) => settle(readLayout(text), LIBRARY, [], answers)
/** What the Spec tab says at the top, once every guess has been agreed with, or before. */
function says(text: string, { agree = true, answers = {}, robot }: { agree?: boolean; answers?: Answers; robot?: (r: ReturnType<typeof read>['robot']) => ReturnType<typeof read>['robot'] } = {}) {
  const plan = read(text.replace(/## Test[^]*$/, ''), answers)
  const on = robot ? robot(plan.robot) : plan.robot
  const { marks, extra } = compare(plan, on, LIBRARY)
  const agreed = new Set(agree ? plan.findings.map(wording) : [])
  return verdict(plan.findings.map((f) => ({ f, as: shownAs(f, marks.get(f.row) ?? 'there', agreed) })), { gaps: openPins(plan, on, LIBRARY).length, extras: extra.parts.length + extra.wires.length, empty: !Object.keys(on.parts).length })
}

describe('how a whole spec stands', () => {
  it('is only a match when every line is on the robot as written', () => {
    expect(says(WALL_STOPPER)).toBe('The robot matches every line of your spec.')
  })
  it('never forgets a line that couldn’t be done as written, even once that’s accepted', () => {
    const far = WALL_STOPPER.replace('chassis deck, 35 mm back', 'chassis deck, 400 mm back')
    const behind = WALL_STOPPER.replace('chassis, motor left', 'chassis, motor left, at the back')
    for (const text of [far, behind]) for (const agree of [false, true]) expect(says(text, { agree })).toBe('Your spec is on the robot, apart from 1 line that isn’t quite as written.')
  })
  it('counts another part used in place of one we don’t have', () => {
    expect(says(WALL_STOPPER.replace('TB6612FNG', 'L298N'), { answers: { 'part driver': 'tb6612fng' } })).toBe('Your spec is on the robot, apart from 1 line that isn’t quite as written.')
  })
  it('adds up what was left out and what’s different', () => {
    const text = WALL_STOPPER.replace('chassis deck, 35 mm back', 'chassis deck, 400 mm back').replace('HC-SR04', 'laser')
    expect(says(text, { answers: { 'part sensor': '' } })).toMatch(/^Your spec is on the robot, apart from \d lines left out and 1 line that isn’t quite as written\.$/)
  })
  it('says what still needs a look', () => {
    expect(says(WALL_STOPPER.replace('chassis deck, 35 mm back', 'chassis deck'), { agree: false })).toBe('Every line of your spec is on the robot, with 1 line worth checking.')
    expect(says(WALL_STOPPER.replace('TB6612FNG', 'L298N'))).toMatch(/needs an answer/)
    expect(says(WALL_STOPPER, { robot: (r) => removePart(r, 'caster') })).toMatch(/^2 lines aren’t the way/)
  })
  it('tells a spec with no parts list what it’s missing', () => {
    expect(says(WALL_STOPPER.replace(/## Parts[^]*?(?=## Where)/, ''))).toMatch(/no parts list/)
  })
})

describe('where a part is', () => {
  const plan = read(WALL_STOPPER)
  const turned = (instance: string, port: string, to: string, turn: number) => whereIs(movePart(plan.robot, LIBRARY, instance, { port, to, offset: [0, 0], turn }), LIBRARY, instance)
  it('says which way it’s turned, as seen from above', () => {
    expect(turned('uno', 'base', 'chassis.deck', 90)).toBe('Chassis, deck, in the middle, turned 90° anticlockwise')
    expect(turned('uno', 'base', 'chassis.deck', 270)).toBe('Chassis, deck, in the middle, turned 90° clockwise')
    expect(turned('uno', 'base', 'chassis.deck', 180)).toBe('Chassis, deck, in the middle, turned 180°')
    expect(turned('battery', 'base', 'chassis.underside', 90)).toBe('Chassis, underside, in the middle, turned 90° clockwise')
  })
  it('is read back the same', () => {
    for (const [instance, to] of [['uno', 'deck'], ['battery', 'underside']] as const) for (const turn of [0, 90, 180, 270]) {
      const says = turned(instance, 'base', `chassis.${to}`, turn)
      const again = read(WALL_STOPPER.replace(new RegExp(`(## Where[^]*?\n${instance} +)[^\n]+`), `$1${says}`))
      expect(again.robot.mounts.find((m) => m.port === `${instance}.base`), says).toEqual({ port: `${instance}.base`, to: `chassis.${to}`, offset: [0, 0], turn })
    }
  })
})
