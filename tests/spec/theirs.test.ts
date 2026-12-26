// The wall stopper, written down by people who had only what-they-were-told.md to go by. Two of them had read the page on how
// to write a spec, and nobody had seen robot.json. The files are just as they wrote them.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { TaskFile } from '../../src/core/format.ts'
import { LIBRARY } from '../../src/parts/library.ts'
import { compare } from '../../src/spec/compare.ts'
import { readFile } from '../../src/spec/open.ts'
import { becomes } from '../../src/spec/say.ts'
import { sayGap, type Answers } from '../../src/spec/settle.ts'
import { planFor } from '../../src/spec/spec.ts'
import { ORIGINAL, shape } from './words.ts'

const TASKS = ['open-floor', 'stop-before-wall', 'lift-can', 'wood-in-bin'].map((id) => TaskFile.parse(JSON.parse(readFileSync(`tasks/${id}.json`, 'utf8'))))
function read(files: string[], answers: Answers = {}) {
  const sources = files.map((f) => readFile(f, new Uint8Array(readFileSync(`tests/spec/theirs/${f}`))))
  return planFor(sources.flatMap((s) => (s.kind === 'written' ? [s] : [])), LIBRARY, TASKS, answers).plan
}
type Plan = ReturnType<typeof read>
const asked = (plan: Plan) => plan.findings.filter((f) => f.state === 'ask').map((f) => f.text)
const want = shape(ORIGINAL)
/** Answers one question after another, as a person would, by what the choices say. */
function settled(files: string[], said: [string, string][]): Plan {
  const answers: Record<string, string> = {}
  for (const [about, choice] of said) {
    const plan = read(files, answers)
    const open = plan.findings.filter((f) => f.state === 'ask' && f.question).map((f) => ({ ...f.question!, text: f.text }))
    const q = open.find((o) => about === o.key || about === `part ${o.text.replaceAll(' | ', ' ').slice(0, about.length - 5)}`)
    const pick = q?.choices.find((c) => c.label.endsWith(choice))
    if (!pick) throw new Error(`No “${choice}” for “${about}”: ${JSON.stringify(open.map((o) => [o.key, o.choices.map((c) => c.label).slice(0, 8)]))}`)
    answers[q!.key] = pick.value
  }
  return read(files, answers)
}

it('can be shown line by line, however much of it is still open', () => {
  for (const files of [['guided.txt'], ['faulty.txt'], ['readme.md'], ['bom.csv', 'wiring.csv'], ['notes.txt']]) {
    const plan = read(files)
    const { marks } = compare(plan, plan.robot, LIBRARY)
    expect(plan.findings.filter((f) => f.kind === 'test').map((f) => f.task)).toEqual(files[0] === 'bom.csv' ? [] : ['stop-before-wall'])
    for (const f of plan.findings) {
      const said = becomes(f, marks.get(f.row) ?? 'there', plan.robot, LIBRARY, plan.task ?? TASKS[0]!)
      if (f.state === 'ok') expect(said, f.text).toBeTruthy()
    }
  }
})

describe('by someone who read the guide', () => {
  const plan = read(['guided.txt'])
  it('comes in with the same parts, places and wires', () => {
    expect(asked(plan)).toEqual([])
    expect(shape(plan.robot)).toEqual(want)
    expect([plan.robot.name, plan.task?.id, plan.gaps]).toEqual(['Wallflower', 'stop-before-wall', []])
  })
  it('only points out what it left', () => {
    expect(plan.findings.filter((f) => f.state === 'check').map((f) => f.note)).toEqual([
      'Read as the TB6612FNG motor driver. Nothing was done with “sparkfun”.',
      'Took this to be “Stop before the wall”.',
    ])
  })
})

describe('with a part we don’t have, a missing wire and a wrong part number', () => {
  const plan = read(['faulty.txt'])
  it('gets all three named, and nothing else asked', () => {
    expect(asked(plan)).toEqual(['Muscle board   SparkFun breakout, TB6621FNG', 'Camera         Pixy2 smart vision camera'])
    const [board, camera] = plan.findings.filter((f) => f.state === 'ask')
    expect(board!.question!.choices[0]!.value).toBe('tb6612fng')
    expect(camera!.note).toContain('Pixy2')
    // The driver has to be known before anyone can say which of its pins has no wire.
    expect(read(['faulty.txt'], { 'part Muscle board': 'tb6612fng' }).gaps.map(sayGap)).toEqual(['Muscle board: BIN2'])
  })
  it('is the same robot once they’re settled, but for that wire', () => {
    const { robot } = read(['faulty.txt'], { 'part Muscle board': 'tb6612fng', 'part Camera': '' })
    const got = shape(robot)
    expect([got.parts, got.mounts]).toEqual([want.parts, want.mounts])
    expect(want.nets.filter((n) => !got.nets.includes(n))).toEqual([expect.stringContaining('BIN2')])
  })
})

describe('by someone who hadn’t', () => {
  it('comes in from two exported sheets', () => {
    const plan = read(['bom.csv', 'wiring.csv'])
    expect(asked(plan)).toEqual([])
    expect(shape(plan.robot)).toEqual(want)
  })
  it('comes in from a README, once the lines written as sentences are answered', () => {
    const plan = read(['readme.md'])
    // "Bolt one TT motor to the left bracket and one to the right bracket" is for a person or a model to read.
    expect(asked(plan)).toEqual(['2 | Yellow TT gearmotor, 1:48 | from the same kit', '2 | Motor bracket (left and right) | on the plate'])
    expect(plan.task?.id).toBe('stop-before-wall')
    const { robot } = settled(['readme.md'], [
      ['part 2 Motor bracket', 'Leave it out'], ['place TT gear motor 1', 'motor left'],
      ['place 63 mm wheel for TT motor 1', 'motor 1 (left), shaft left'], ['place 63 mm wheel for TT motor 2', 'motor 2 (right), shaft right'],
    ])
    expect(shape(robot)).toEqual(want)
  })
  it('comes in from terse notes, apart from the letters only they know', () => {
    const plan = read(['notes.txt'])
    const parts = shape(plan.robot).parts
    expect(want.parts.filter((p) => !parts.includes(p) && !/^wheel/.test(p))).toEqual([])
    expect(asked(plan).filter((t) => !/^- (AO|BO|whls)/.test(t))).toEqual([])
  })
})
