import { readFileSync } from 'node:fs'
import { strToU8, zipSync } from 'three/examples/jsm/libs/fflate.module.js'
import { describe, expect, it } from 'vitest'
import { TaskFile } from '../../src/core/format.ts'
import { LIBRARY } from '../../src/parts/library.ts'
import { askClaude, readFile, readText } from '../../src/spec/open.ts'
import { EXAMPLE } from '../../src/spec/guide.ts'
import { planFor, SpecFile, withSources, type Source } from '../../src/spec/spec.ts'
import { ORIGINAL, shape, WALL_STOPPER } from './words.ts'

const bytes = (name: string) => new Uint8Array(readFileSync(`tests/spec/${name}`))
const open = (name: string, body: string | Uint8Array) => readFile(name, typeof body === 'string' ? strToU8(body) : body)
const tasks = ['stop-before-wall'].map((id) => TaskFile.parse(JSON.parse(readFileSync(`tasks/${id}.json`, 'utf8'))))
const built = (...sources: Source[]) => planFor(sources, LIBRARY, tasks, {}).plan
const source = (name: string, body: string | Uint8Array): Source => {
  const r = open(name, body)
  if (r.kind !== 'written') throw new Error(`${name} came back as ${r.kind}`)
  return r
}

describe('opening a file', () => {
  it('knows each kind by what’s in it, whatever it’s called', () => {
    for (const s of [source('spec.txt', WALL_STOPPER), source('book.xlsx', bytes('wall-stopper.xlsx')), source('book', bytes('wall-stopper.xlsx')), source('word.docx', bytes('wall-stopper.docx')), source('word.zip', bytes('wall-stopper.docx'))]) {
      expect(shape(built(s).robot), s.file).toEqual(shape(ORIGINAL))
    }
    expect(open('robot.txt', 'ISO-10303-21;\nHEADER;')).toEqual({ kind: 'step', file: 'robot.txt' })
  })
  it('takes cells pasted from a spreadsheet', () => {
    const r = readText('Ref\tPart\tQty\nU1\tArduino Uno\t1\nS1\tHC-SR04\t1\n')
    expect(r.kind === 'written' && built(r).findings.map((f) => f.instances)).toEqual([['u1'], ['s1']])
  })
  it('says when it takes a person or a model to read', () => {
    for (const [name, body, what] of [
      ['plan.pdf', '%PDF-1.7 ...', 'a PDF'], ['photo.png', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2]), 'a picture'],
      ['idea.txt', 'I want a small robot that drives up to a wall and stops. It has two motors and an Arduino.', 'ordinary writing'],
    ] as const) expect(open(name, body)).toMatchObject({ kind: 'prose', file: name, what })
  })
  it('refuses what isn’t a spec, and says what to do instead', () => {
    expect(() => open('a.txt', '')).toThrow('empty')
    expect(() => open('old.doc', new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 1, 1]))).toThrow('save it as .docx or .xlsx')
    expect(() => open('all.zip', zipSync({ 'a.txt': strToU8('hello') }))).toThrow('Unpack it')
    expect(() => open('mine.json', '{ "format": "roborig.project/1" }')).toThrow('Open a file')
  })
  it('names the robot after its first line, or the file', () => {
    expect(built(source('x.txt', WALL_STOPPER.replace('# My', 'My'))).robot.name).toBe('My wall stopper')
    expect(source('wiring.csv', 'From,To\nuno 5V,sensor VCC\n')).toMatchObject({ draft: { name: null } })
    expect(built(source('line-follower_2.csv', 'Ref,Part\nU1,Arduino Uno\n')).robot.name).toBe('Line follower 2')
  })
  it('hands on a request that names the file and nothing else about the computer', () => {
    expect(askClaude('plan.pdf')).toContain('The spec is in plan.pdf.')
    expect(askClaude('what you pasted')).toContain('The spec is below.')
  })
  it('reads its own example without a question', () => {
    const r = readText(EXAMPLE)
    expect(r.kind === 'written' && built(r).findings.filter((f) => f.state === 'ask' || f.state === 'check')).toEqual([])
  })
})

describe('a spec in several files', () => {
  const parts = source('parts.txt', WALL_STOPPER.slice(0, WALL_STOPPER.indexOf('## Wiring')))
  const wires = source('wires.txt', WALL_STOPPER.slice(WALL_STOPPER.indexOf('## Wiring')))
  it('comes together', () => {
    expect(shape(built(parts, wires).robot)).toEqual(shape(ORIGINAL))
  })
  it('takes a newer copy of a file in place of the old one, and keeps only the answers that still mean something', () => {
    const spec = { ...withSources(null, [parts, wires], LIBRARY, []), answers: { 'part uno': 'uno-r3', 'from r20': 'uno.D3', 'place caster': 'chassis.deck' } }
    const next = withSources(spec, [source('wires.txt', '## Wiring\nuno 5V   sensor VCC\n')], LIBRARY, [])
    expect(next.sources.map((s) => s.file)).toEqual(['parts.txt', 'wires.txt'])
    expect(next.answers).toEqual({ 'part uno': 'uno-r3', 'place caster': 'chassis.deck' })
    expect(built(...next.sources).robot.wires).toHaveLength(1)
  })
  it('keeps two files that only share a name', () => {
    const named = (s: Source) => ({ ...s, file: 'Sheet1.csv' })
    const both = withSources(null, [named(parts), named(wires)], LIBRARY, [])
    expect(both.sources.map((s) => s.file)).toEqual(['Sheet1.csv', 'Sheet1.csv (2)'])
    expect(shape(built(...both.sources).robot)).toEqual(shape(ORIGINAL))
    const again = withSources(both, [{ ...source('wires.txt', '## Wiring\nuno 5V   sensor VCC\n'), file: 'Sheet1.csv' }], LIBRARY, [])
    expect(again.sources.map((s) => s.file)).toEqual(['Sheet1.csv', 'Sheet1.csv (2)'])
    expect(built(...again.sources).robot.wires).toHaveLength(1)
  })
  it('is the same after being kept in the browser', () => {
    const spec = withSources(null, [parts, wires], LIBRARY, [])
    expect(SpecFile.parse(JSON.parse(JSON.stringify(spec)))).toEqual(spec)
  })
})
