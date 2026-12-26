// A robot saved as a file and opened again, and files that aren't what they say.
import { describe, expect, it } from 'vitest'
import { PartFile, RobotFile, TaskFile } from '../../src/core/format.ts'
import { LIBRARY } from '../../src/parts/library.ts'
import { addPart } from '../../src/app/build/robot.ts'
import { withFaces } from '../../src/app/build/seats.ts'
import { fileName, readProject, writeProject, type Project } from '../../src/app/build/file.ts'
import { readJson } from '../bench.ts'

const robot = RobotFile.parse(readJson('examples/wall-stopper/robot.json'))
const task = TaskFile.parse(readJson('tasks/stop-before-wall.json'))
const est = (value: number) => ({ value, source: 'estimate', note: 'A guess' })
const block = (id: string) => withFaces(PartFile.parse({
  format: 'roborig.part/1', id, name: 'My block', category: 'custom', summary: 'Drawn', sources: {},
  bodies: [{ id: 'body', mass: est(0.02), material: 'pla', shapes: [{ type: 'box', size: [0.02, 0.02, 0.02] }] }],
}))
const mine = block('my-block')
const library = new Map([...LIBRARY, [mine.id, mine]])
const project: Project = { robot: addPart(robot, library, mine, { port: 'underside', to: 'chassis.deck', offset: [0.07, 0.04], turn: 0 }).robot, parts: [mine], task, sketch: 'void setup() {}\nvoid loop() {}\n' }

describe('a saved robot', () => {
  it('comes back the same, with the person’s own parts that are on it', () => {
    const text = writeProject({ ...project, parts: [mine, block('not-used')] })
    expect(readProject(text)).toEqual(project)
  })
  it('has a file name made from its own', () => {
    expect(fileName('Wall stopper: mark 2')).toBe('wall-stopper-mark-2.roborig.json')
    expect(fileName('///')).toBe('robot.roborig.json')
  })
  it('can be just a robot.json, with nothing to pass and no sketch', () => {
    expect(readProject(JSON.stringify(robot))).toEqual({ robot, parts: [], task: null, sketch: null })
  })
})

describe('a file that can’t be opened', () => {
  const broken = (change: (p: any) => void) => {
    const p = JSON.parse(writeProject(project))
    change(p)
    return () => readProject(JSON.stringify(p))
  }
  it('says what’s wrong', () => {
    expect(() => readProject('not json')).toThrow('isn’t a RoboRig file')
    expect(() => readProject('{"format":"roborig.part/1"}')).toThrow('isn’t a RoboRig file')
    expect(() => readProject('null')).toThrow('isn’t a RoboRig file')
    expect(broken((p) => (p.format = 'roborig.project/9'))).toThrow('newer')
    expect(broken((p) => (p.robot.parts.uno.part = 'uno-r9'))).toThrow('no part called "uno-r9"')
    expect(broken((p) => p.robot.mounts.pop())).toThrow('Not mounted')
    expect(broken((p) => (p.robot.wires[0].from = 7))).toThrow('robot.wires.0.from')
  })
  it('can’t replace one of our parts, or bring two with one name', () => {
    expect(broken((p) => (p.parts[0].id = 'uno-r3'))).toThrow('uno-r3')
    expect(broken((p) => p.parts.push(p.parts[0]))).toThrow('my-block')
  })
  it('can’t point at a picture somewhere else', () => {
    const open = broken((p) => (p.parts[0].bodies[0] = { ...p.parts[0].bodies[0], com: [0, 0, 0], inertia: [1e-6, 1e-6, 1e-6], shapes: [{ type: 'mesh', display: 'https://example.com/x.glb', hulls: [[[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]]] }] }))
    expect(JSON.stringify(open())).not.toContain('example.com')
  })
  it('can’t put two parts in one place, or two boards on', () => {
    expect(broken((p) => {
      p.robot.parts.extra = { part: 'tt-motor' }
      p.robot.mounts.push({ port: 'extra.top', to: 'chassis.motorLeft' })
    })).toThrow('already there')
    expect(broken((p) => {
      p.robot.parts.extra = { part: 'uno-r3' }
      p.robot.mounts.push({ port: 'extra.base', to: 'chassis.deck' })
    })).toThrow('one board')
  })
  it('can’t give a sketch to something that doesn’t run one', () => {
    expect(broken((p) => (p.robot.firmware = { valueOf: 'x.ino' }))).toThrow('valueOf')
    expect(broken((p) => (p.robot.firmware = { battery: 'x.ino' }))).toThrow('battery')
  })
  it('can’t colour a wire with anything but a colour', () => {
    expect(broken((p) => (p.robot.wires[0].color = 'url(https://example.com/x)'))).toThrow('robot.wires.0.color')
  })
  it('can’t hide a part that would stop the page', () => {
    const [port] = mine.ports
    expect(broken((p) => (p.parts[0].ports = Array.from({ length: 1000 }, (_, i) => ({ ...port, id: `p${i}` }))))).toThrow('too much')
    expect(broken((p) => (p.parts[0].pins = Array.from({ length: 1000 }, (_, i) => ({ id: `p${i}`, kind: 'logic' }))))).toThrow('too much')
    expect(broken((p) => (p.parts[0].bodies[0].shapes = Array.from({ length: 8000 }, () => ({ type: 'box', size: [0.01, 0.01, 0.01] }))))).toThrow('too much')
    expect(broken((p) => (p.parts[0].bodies[0].shapes[0].size = [16, 16, 0.003]))).toThrow('bigger')
    expect(broken((p) => (p.parts[0].bodies[0].shapes[0].pos = [0, 1e9, 0]))).toThrow('bigger')
    // A few of each is fine, and hundreds of them isn't.
    expect(broken((p) => {
      p.parts[0].bodies[0].shapes = Array.from({ length: 150 }, () => ({ type: 'box', size: [0.01, 0.01, 0.01] }))
      for (let i = 0; i < 100; i++) {
        p.robot.parts[`x${i}`] = { part: 'my-block' }
        p.robot.mounts.push({ port: `x${i}.underside`, to: 'chassis.deck' })
      }
    })).toThrow('too many')
    expect(broken((p) => (p.robot.wires = Array.from({ length: 3001 }, () => p.robot.wires[0])))).toThrow('too many')
    expect(broken((p) => (p.task.objects = [...p.task.objects, ...Array.from({ length: 300 }, (_, i) => ({ ...p.task.objects[0], id: `o${i}` }))]))).toThrow('too many')
  })
  it('can’t be so big it stops the page', () => {
    expect(() => readProject(' '.repeat(30_000_001))).toThrow('too big')
    expect(broken((p) => { for (let i = 0; i < 400; i++) p.robot.parts[`x${i}`] = { part: 'uno-r3' } })).toThrow('too many')
  })
})
