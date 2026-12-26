// Building a robot by hand, one change at a time, without the page.
import { describe, expect, it } from 'vitest'
import { assemble } from '../../src/core/assembly.ts'
import { RobotFile } from '../../src/core/format.ts'
import { LIBRARY } from '../../src/parts/library.ts'
import { addPart, addWire, baseOn, boardOf, emptyRobot, isEmpty, movePart, removePart, removeWire, renamePart, swapPart, swapsFor, type Spot } from '../../src/app/build/robot.ts'
import { posesOf } from '../../src/cad/import/mount.ts'
import { compose, invert } from '../../src/core/math.ts'
import { readJson } from '../bench.ts'

const shipped = RobotFile.parse(readJson('examples/wall-stopper/robot.json'))
const part = (id: string) => LIBRARY.get(id)!
const at = (port: string, to: string, offset: [number, number] = [0, 0], turn = 0): Spot => ({ port, to, offset, turn })
const put = (robot: RobotFile, id: string, spot: Spot | null) => addPart(robot, LIBRARY, part(id), spot)

/** The wall stopper with nothing wired, in the order a person would do it. */
function rolling() {
  let robot = put(emptyRobot('Mine'), 'chassis-2wd', null).robot
  const add = (id: string, spot: Spot) => {
    const next = put(robot, id, spot)
    robot = next.robot
    return next.instance
  }
  const left = add('tt-motor', at('top', 'chassis-2wd.motorLeft'))
  const right = add('tt-motor', at('top', 'chassis-2wd.motorRight'))
  add('wheel-tt', at('hub', `${left}.shaftLeft`))
  add('wheel-tt', at('hub', `${right}.shaftRight`))
  add('ball-caster', at('top', 'chassis-2wd.underside', [-0.07, 0]))
  add('battery-2s-18650', at('base', 'chassis-2wd.underside', [-0.005, 0]))
  add('uno-r3', at('base', 'chassis-2wd.deck', [-0.035, 0]))
  add('tb6612fng', at('base', 'chassis-2wd.deck', [0.035, 0], 180))
  add('hc-sr04', at('back', 'chassis-2wd.front'))
  return robot
}

/** Where every part is, whatever it's called. */
const places = (robot: RobotFile) => assemble(robot, LIBRARY).bodies.map((b) => ({ part: b.part.id, body: b.body.id, pos: b.pose.pos, quat: b.pose.quat })).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))

describe('an empty bench', () => {
  it('is a robot with no parts, and can be saved like any other', () => {
    const robot = emptyRobot('Mine')
    expect(isEmpty(robot)).toBe(true)
    expect(RobotFile.parse(robot)).toEqual(robot)
    expect(assemble(robot, LIBRARY)).toMatchObject({ bodies: [], nets: [] })
  })
  it('hangs everything from the first part', () => {
    const { robot, instance } = put(emptyRobot('Mine'), 'chassis-2wd', null)
    expect(robot).toMatchObject({ root: instance, mounts: [], parts: { [instance]: { part: 'chassis-2wd' } } })
  })
})

describe('adding parts', () => {
  it('puts the wall stopper together exactly as we ship it', () => {
    expect(places(rolling())).toEqual(places(shipped))
  })
  it('gives two of the same part different names', () => {
    const { parts } = rolling()
    expect(parts['tt-motor']!.label).toBeUndefined()
    expect(parts['tt-motor-2']).toEqual({ part: 'tt-motor', label: 'TT gear motor 2' })
  })
  it('gives a board a sketch to run', () => {
    const robot = rolling()
    expect(robot.firmware).toEqual({ 'uno-r3': 'mine.ino' })
    expect(boardOf(robot, LIBRARY)).toBe('uno-r3')
    expect(boardOf(removePart(robot, 'uno-r3'), LIBRARY)).toBeNull()
  })
  it('says so when there is a board already', () => {
    expect(() => put(rolling(), 'uno-r3', at('base', 'chassis-2wd.deck'))).toThrow('one board')
  })
  it('refuses a place that something else is in', () => {
    expect(() => put(rolling(), 'tt-motor', at('top', 'chassis-2wd.motorLeft'))).toThrow('already')
  })
})

describe('changing what is there', () => {
  it('moves a part with everything on it, and keeps its wires', () => {
    let robot = put(emptyRobot('Mine'), 'chassis-2wd', null).robot
    robot = put(robot, 'tt-motor', at('top', 'chassis-2wd.motorLeft')).robot
    robot = put(robot, 'wheel-tt', at('hub', 'tt-motor.shaftLeft')).robot
    robot = put(robot, 'battery-4xaa', at('base', 'chassis-2wd.deck')).robot
    robot = addWire(robot, LIBRARY, 'battery-4xaa.+', 'tt-motor.M+')
    const moved = movePart(robot, LIBRARY, 'tt-motor', at('top', 'chassis-2wd.motorRight'))
    expect(moved.mounts.map((m) => [m.port, m.to])).toEqual([['tt-motor.top', 'chassis-2wd.motorRight'], ['wheel-tt.hub', 'tt-motor.shaftLeft'], ['battery-4xaa.base', 'chassis-2wd.deck']])
    expect(moved.wires).toEqual(robot.wires)
  })
  it('never hangs a part from itself, or from something on it', () => {
    const robot = rolling()
    expect(() => movePart(robot, LIBRARY, 'tt-motor', at('shaftRight', 'wheel-tt.hub'))).toThrow()
  })
  it('takes off a part with everything on it, wires and program too', () => {
    const robot = { ...shipped }
    const without = removePart(robot, 'leftMotor')
    expect(Object.keys(without.parts)).not.toContain('leftWheel')
    expect(without.wires).toHaveLength(18)
    expect(() => assemble(without, LIBRARY)).not.toThrow()
    expect(removePart(robot, 'uno')).toMatchObject({ firmware: {} })
  })
  it('clears the bench when the part everything hangs from goes', () => {
    expect(removePart(shipped, 'chassis')).toEqual(emptyRobot('Wall stopper', shipped.notes))
  })
  it('renames, and an empty name gives back the part’s own', () => {
    const named = renamePart(shipped, 'uno', 'Brain')
    expect(named.parts.uno).toEqual({ part: 'uno-r3', label: 'Brain' })
    expect(renamePart(named, 'uno', ' ').parts.uno).toEqual({ part: 'uno-r3' })
  })
})

describe('swapping a part for another', () => {
  it('offers only parts that take the same mounts and wires', () => {
    expect(swapsFor(shipped, LIBRARY, 'battery').map((p) => p.id).sort()).toEqual(['battery-4xaa', 'battery-4xaa-used', 'supply-5v-10a'])
    expect(swapsFor(shipped, LIBRARY, 'uno')).toEqual([])
  })
  it('keeps the mounts and wires', () => {
    const next = swapPart(shipped, LIBRARY, 'battery', part('battery-4xaa'))
    expect(next.parts.battery).toEqual({ part: 'battery-4xaa' })
    expect(next.wires).toEqual(shipped.wires)
  })
})

describe('which part the rest hangs from', () => {
  /** Every part as seen from the chassis, so it doesn't matter which one comes first. */
  const fromChassis = (robot: RobotFile) => {
    const poses = posesOf(robot, LIBRARY)
    const home = invert(poses.get('chassis-2wd.plate')!)
    return new Map([...poses].map(([name, pose]) => [name, compose(home, pose)]))
  }
  const same = (a: RobotFile, b: RobotFile) => {
    const [mine, theirs] = [fromChassis(a), fromChassis(b)]
    expect([...mine.keys()].sort()).toEqual([...theirs.keys()].sort())
    for (const [name, p] of mine) {
      const q = theirs.get(name)!
      p.pos.forEach((v, i) => expect(v).toBeCloseTo(q.pos[i]!, 12))
      expect(Math.abs(p.quat.reduce((sum, v, i) => sum + v * q.quat[i]!, 0))).toBeCloseTo(1, 12)
    }
  }
  it('is the chassis, even if a motor was put down first', () => {
    const motor = put(emptyRobot('Mine'), 'tt-motor', null).robot
    const { robot, instance } = put(motor, 'chassis-2wd', at('motorLeft', 'tt-motor.top'))
    expect(robot).toMatchObject({ root: instance, mounts: [{ port: 'tt-motor.top', to: 'chassis-2wd.motorLeft' }] })
  })
  it('can be changed by hand, and nothing moves', () => {
    let robot = put(emptyRobot('Mine'), 'chassis-2wd', null).robot
    robot = put(robot, 'arm-base', at('deck', 'chassis-2wd.deck', [0.02, 0.01], 30)).robot
    robot = put(robot, 'uno-r3', at('base', 'arm-base.deck', [0.03, -0.02], 180)).robot
    const turned = baseOn(robot, LIBRARY, 'arm-base')
    expect(turned.root).toBe('arm-base')
    same(turned, robot)
    same(baseOn(turned, LIBRARY, 'chassis-2wd'), robot)
  })
  it('can’t be something held by a turning shaft', () => {
    expect(() => baseOn(shipped, LIBRARY, 'leftWheel')).toThrow()
  })
})

describe('wires', () => {
  const bare = rolling()
  it('join two pins', () => {
    expect(addWire(bare, LIBRARY, 'uno-r3.D5', 'tb6612fng.PWMA').wires).toEqual([{ from: 'uno-r3.D5', to: 'tb6612fng.PWMA' }])
  })
  it('are refused from a pin to itself, twice between the same pins, or to a pin that isn’t there', () => {
    const robot = addWire(bare, LIBRARY, 'uno-r3.D5', 'tb6612fng.PWMA')
    expect(() => addWire(robot, LIBRARY, 'uno-r3.D5', 'uno-r3.D5')).toThrow('itself')
    expect(() => addWire(robot, LIBRARY, 'tb6612fng.PWMA', 'uno-r3.D5')).toThrow('already')
    expect(() => addWire(robot, LIBRARY, 'uno-r3.D5', 'uno-r3.D99')).toThrow('D99')
  })
  it('come out one at a time', () => {
    const next = removeWire(shipped, shipped.wires[3]!)
    expect(next.wires).toHaveLength(19)
    expect(next.wires).not.toContain(shipped.wires[3])
  })
})
