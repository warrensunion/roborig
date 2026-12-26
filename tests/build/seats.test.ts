// Where a part can go, and where it goes if nobody says.
import { describe, expect, it } from 'vitest'
import { assemble } from '../../src/core/assembly.ts'
import { PartFile, RobotFile } from '../../src/core/format.ts'
import { rotate } from '../../src/core/math.ts'
import { LIBRARY, libraryWith } from '../../src/parts/library.ts'
import { goesThrough } from '../../src/cad/import/clash.ts'
import { posesOf } from '../../src/cad/import/mount.ts'
import { addPart, emptyRobot } from '../../src/app/build/robot.ts'
import { bestSpot, needs, seatsFor, withFaces } from '../../src/app/build/seats.ts'
import { readJson } from '../bench.ts'

const read = (id: string) => RobotFile.parse(readJson(`examples/${id}/robot.json`))
const part = (id: string) => LIBRARY.get(id)!
const start = addPart(emptyRobot('Mine'), LIBRARY, part('chassis-2wd'), null).robot
const est = (value: number) => ({ value, source: 'estimate', note: 'A guess' })
/** 200 x 100 x 4 mm, with its corner at its origin instead of its middle. */
const plate = withFaces(PartFile.parse({
  format: 'roborig.part/1', id: 'my-plate', name: 'My plate', category: 'custom', summary: 'Drawn', sources: {},
  bodies: [{ id: 'body', mass: est(0.1), material: 'pla', shapes: [{ type: 'box', size: [0.2, 0.1, 0.004], pos: [0.1, 0.05, 0.002] }] }],
}))

/** Adds each part wherever it goes by itself. */
function build(ids: string[], library = LIBRARY as ReturnType<typeof libraryWith>, from = start) {
  return ids.reduce((robot, id) => addPart(robot, library, library.get(id)!, bestSpot(robot, library, library.get(id)!)).robot, from)
}
const up = (robot: RobotFile, body: string, library = LIBRARY as ReturnType<typeof libraryWith>) => rotate(posesOf(robot, library).get(body)!.quat, [0, 0, 1])[2]

describe('where a part fits', () => {
  it('lists the free places of the right kind', () => {
    expect(seatsFor(start, LIBRARY, part('tt-motor'), null).map((s) => [s.port, s.to])).toEqual([['top', 'chassis-2wd.motorLeft'], ['top', 'chassis-2wd.motorRight']])
    expect(seatsFor(start, LIBRARY, part('wheel-tt'), null)).toEqual([])
    const one = build(['tt-motor'])
    expect(seatsFor(one, LIBRARY, part('tt-motor'), null).map((s) => s.to)).toEqual(['chassis-2wd.motorRight'])
  })
  it('never holds a motor by its shaft', () => {
    const wheelFirst = addPart(emptyRobot('Mine'), LIBRARY, part('wheel-tt'), null).robot
    expect(seatsFor(wheelFirst, LIBRARY, part('tt-motor'), null)).toEqual([])
  })
  it('leaves out the part being moved and everything on it, but not the place it is in', () => {
    const robot = read('wall-stopper')
    expect(seatsFor(robot, LIBRARY, part('tt-motor'), 'leftMotor').map((s) => s.to)).toEqual(['chassis.motorLeft'])
    expect(seatsFor(robot, LIBRARY, part('wheel-tt'), 'leftWheel').map((s) => s.to)).toEqual(['leftMotor.shaftLeft', 'leftMotor.shaftRight', 'rightMotor.shaftLeft'])
  })
})

describe('parts that go through each other', () => {
  it('finds none in the robots we ship', () => {
    for (const id of ['wall-stopper', 'brown-out', 'pick-up-wood', 'pick-up-can']) {
      const robot = read(id)
      expect([id, ...Object.keys(robot.parts).flatMap((i) => goesThrough(robot, LIBRARY, i).map((other) => `${i} through ${other}`))]).toEqual([id])
    }
  })
  it('finds a board put down in the middle of another', () => {
    const robot = read('wall-stopper')
    const moved = { ...robot, mounts: robot.mounts.map((m) => (m.port === 'driver.base' ? { ...m, offset: [-0.03, 0] as [number, number] } : m)) }
    expect(goesThrough(moved, LIBRARY, 'driver')).toEqual(['uno'])
  })
})

describe('where a part goes by itself', () => {
  it('makes a rover that goes together with nothing through anything else, whatever the order', () => {
    const all = ['tt-motor', 'tt-motor', 'wheel-tt', 'wheel-tt', 'ball-caster', 'battery-2s-18650', 'uno-r3', 'tb6612fng', 'hc-sr04']
    for (const ids of [all, ['hc-sr04', 'tb6612fng', 'uno-r3', 'battery-2s-18650', 'ball-caster', 'tt-motor', 'tt-motor', 'wheel-tt', 'wheel-tt']]) {
      const robot = build(ids)
      expect(assemble(robot, LIBRARY).bodies).toHaveLength(12)
      for (const instance of Object.keys(robot.parts)) expect([instance, goesThrough(robot, LIBRARY, instance)]).toEqual([instance, []])
    }
  })
  it('puts boards the right way up and the caster underneath', () => {
    const robot = build(['uno-r3', 'ball-caster'])
    expect(up(robot, 'uno-r3.board')).toBeCloseTo(1)
    expect(up(robot, 'ball-caster.cup')).toBeCloseTo(1)
  })
  it('puts wheels on the outside', () => {
    const robot = build(['tt-motor', 'tt-motor', 'wheel-tt', 'wheel-tt'])
    const poses = posesOf(robot, LIBRARY)
    expect([poses.get('wheel-tt.wheel')!.pos[1], poses.get('wheel-tt-2.wheel')!.pos[1]].map((y) => Math.abs(y) > 0.05)).toEqual([true, true])
  })
  it('gives nothing when there is nowhere', () => {
    expect(bestSpot(start, LIBRARY, part('wheel-tt'))).toBeNull()
  })
})

describe('a part of the person’s own', () => {
  const library = libraryWith([plate])
  it('has a place on each side that takes anything, right out to its edges', () => {
    const faces = Object.fromEntries(plate.ports.map((p) => [p.id, p]))
    expect(Object.keys(faces)).toEqual(['top', 'underside', 'front', 'back', 'left', 'right'])
    const near = (id: string, pos: number[], area: number[], out: number[]) => {
      const f = faces[id]!
      pos.forEach((v, i) => expect(f.pos[i]).toBeCloseTo(v, 9))
      area.forEach((v, i) => expect(f.area![i]).toBeCloseTo(v, 9))
      rotate(f.quat, [0, 0, 1]).forEach((v, i) => expect(v).toBeCloseTo(out[i]!, 9))
    }
    near('top', [0.1, 0.05, 0.004], [0.1, 0.05], [0, 0, 1])
    near('underside', [0.1, 0.05, 0], [0.1, 0.05], [0, 0, -1])
    near('front', [0.2, 0.05, 0.002], [0.002, 0.05], [1, 0, 0])
    near('back', [0, 0.05, 0.002], [0.002, 0.05], [-1, 0, 0])
    near('left', [0.1, 0.1, 0.002], [0.002, 0.1], [0, 1, 0])
    near('right', [0.1, 0, 0.002], [0.002, 0.1], [0, -1, 0])
  })
  it('keeps places marked on it before, and doesn’t gain more each time', () => {
    const base = { id: 'base', body: 'body', kind: 'flat', pos: [0, 0, 0] as [number, number, number], quat: [0, 1, 0, 0] as [number, number, number, number] }
    const marked = withFaces({ ...plate, ports: [base, ...plate.ports] })
    expect(marked.ports.map((p) => p.id)).toEqual(['base', 'top', 'underside', 'front', 'back', 'left', 'right'])
    expect(withFaces(plate)).toEqual(plate)
  })
  it('works as a chassis', () => {
    const mine = addPart(emptyRobot('Mine'), library, plate, null).robot
    const robot = build(['tt-motor', 'uno-r3', 'hc-sr04'], library, mine)
    expect(robot.mounts.map((m) => m.to)).toEqual(['my-plate.underside', 'my-plate.top', 'my-plate.front'])
    expect(up(robot, 'uno-r3.board', library)).toBeCloseTo(1)
    // The sensor looks ahead, the right way up.
    const sensor = posesOf(robot, library).get('hc-sr04.board')!
    expect(rotate(sensor.quat, [1, 0, 0])[0]).toBeCloseTo(1)
    expect(rotate(sensor.quat, [0, 0, 1])[2]).toBeCloseTo(1)
  })
  it('goes on a robot standing on its underside', () => {
    const spot = bestSpot(start, library, plate)!
    expect(spot).toMatchObject({ port: 'underside', to: 'chassis-2wd.deck' })
  })
})

describe('what a part with nowhere to go needs first', () => {
  it('names what holds it, and not things held the same way', () => {
    const says = (id: string) => needs(LIBRARY.get(id)!, LIBRARY)
    expect(says('wheel-tt')).toBe('Goes on: TT gear motor, 1:48')
    expect(says('arm-turret')).toBe('Goes on: MG996R servo')
    expect(says('servo-mg996r')).toBe('Goes on: Arm base, or Arm turret')
    expect(says('gripper-bare')).toBe('Goes on: Forearm, 66 mm')
    expect(says('finger-notched')).toBe('Goes on: Gripper without fingers')
    // Nothing shipped takes a micro servo by its flange.
    expect(says('servo-sg90')).toBe('Goes on: a part of your own, from Shapes')
  })
})

describe('a ball caster', () => {
  it('goes under the back, where it holds up a two-wheeled robot', () => {
    let robot = addPart(emptyRobot('Mine'), LIBRARY, LIBRARY.get('chassis-2wd')!, null).robot
    for (const id of ['tt-motor', 'tt-motor', 'wheel-tt', 'wheel-tt']) robot = addPart(robot, LIBRARY, LIBRARY.get(id)!, bestSpot(robot, LIBRARY, LIBRARY.get(id)!)).robot
    const spot = bestSpot(robot, LIBRARY, LIBRARY.get('ball-caster')!)!
    expect(spot.to).toBe('chassis-2wd.underside')
    expect(spot.offset[0]).toBeLessThan(-0.05)
    expect(spot.offset[1]).toBe(0)
  })
})
