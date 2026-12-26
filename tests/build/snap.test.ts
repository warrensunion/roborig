// Dragging a part over the robot: what it snaps to under the pointer.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { RobotFile } from '../../src/core/format.ts'
import type { Pose } from '../../src/core/math.ts'
import { LIBRARY } from '../../src/parts/library.ts'
import { posesOf } from '../../src/cad/import/mount.ts'
import { addPart, emptyRobot, removePart } from '../../src/app/build/robot.ts'
import { seatsFor } from '../../src/app/build/seats.ts'
import { aim, hold, type Pointer } from '../../src/app/stage/snap.ts'
import { readJson } from '../bench.ts'

const part = (id: string) => LIBRARY.get(id)!
const chassis = addPart(emptyRobot('Mine'), LIBRARY, part('chassis-2wd'), null).robot
const HOME: Pose = { pos: [0, 0, 0.05], quat: [1, 0, 0, 0] }
const [WIDE, HIGH] = [1000, 700]

/** A camera above and behind the robot, or below it, and a pointer over some spot in the world. */
function look(from: [number, number, number]) {
  const camera = new THREE.PerspectiveCamera(32, WIDE / HIGH, 0.02, 30)
  camera.up.set(0, 0, 1)
  camera.position.set(...from)
  camera.lookAt(0, 0, 0.05)
  camera.updateMatrixWorld()
  const over = (x: number, y: number, z: number): Pointer => {
    const p = new THREE.Vector3(x, y, z).project(camera)
    return { x: ((p.x + 1) / 2) * WIDE, y: ((1 - p.y) / 2) * HIGH, camera, wide: WIDE, high: HIGH }
  }
  return over
}
const above = look([-0.3, -0.5, 0.6])
const below = look([-0.3, -0.5, -0.5])
const held = (robot: RobotFile, id: string, instance: string | null = null, grab: [number, number, number] = [0, 0, 0]) =>
  hold(robot, LIBRARY, posesOf(robot, LIBRARY), HOME, part(id), seatsFor(robot, LIBRARY, part(id), instance), grab)

describe('dragging a part over the robot', () => {
  it('takes the mount it is nearest', () => {
    const motor = held(chassis, 'tt-motor')
    expect(aim(motor, above(0.045, 0.046, 0.04), { turn: 0, under: false, now: null })).toMatchObject({ port: 'top', to: 'chassis-2wd.motorLeft', offset: [0, 0] })
    expect(aim(motor, above(0.045, -0.046, 0.04), { turn: 0, under: false, now: null })).toMatchObject({ to: 'chassis-2wd.motorRight' })
  })
  it('takes nothing when it is nowhere near', () => {
    expect(aim(held(chassis, 'tt-motor'), above(0.4, 0.4, 0), { turn: 0, under: false, now: null })).toBeNull()
  })
  it('slides on a flat place in steps of 5 mm, under the pointer', () => {
    const spot = aim(held(chassis, 'uno-r3'), above(-0.036, 0.011, 0.0515), { turn: 0, under: false, now: null })!
    expect(spot).toMatchObject({ port: 'base', to: 'chassis-2wd.deck', turn: 0 })
    expect(spot.offset[0]).toBeCloseTo(-0.035, 9)
    expect(spot.offset[1]).toBeCloseTo(0.01, 9)
  })
  it('stops at the edge', () => {
    const spot = aim(held(chassis, 'uno-r3'), above(0.1, 0.01, 0.0515), { turn: 0, under: false, now: null })!
    expect(spot.offset[0]).toBeCloseTo(0.085, 9)
  })
  it('goes on the side you look at, or the far side if asked', () => {
    const battery = held(chassis, 'battery-2s-18650')
    expect(aim(battery, above(0, 0, 0.05), { turn: 0, under: false, now: null })!.to).toBe('chassis-2wd.deck')
    expect(aim(battery, below(0, 0, 0.05), { turn: 0, under: false, now: null })!.to).toBe('chassis-2wd.underside')
    expect(aim(battery, above(0, 0, 0.05), { turn: 0, under: true, now: null })!.to).toBe('chassis-2wd.underside')
  })
  it('keeps hold of a part where it was grabbed, whichever way it is turned', () => {
    // Held by a corner, 20 mm along and 10 mm across from its middle.
    for (const [turn, x, y] of [[0, 0.02, 0.01], [90, -0.01, 0.02], [180, -0.02, -0.01]] as const) {
      const spot = aim(held(chassis, 'uno-r3', null, [0.02, 0.01, 0]), above(0.01 + x, -0.005 + y, 0.0515), { turn, under: false, now: null })!
      expect(spot.offset[0]).toBeCloseTo(0.01, 9)
      expect(spot.offset[1]).toBeCloseTo(-0.005, 9)
    }
  })
  it('moves a part that is on already without offering it to itself', () => {
    const robot = RobotFile.parse(readJson('examples/wall-stopper/robot.json'))
    const free = removePart(robot, 'rightMotor')
    const motor = held(free, 'tt-motor', 'leftMotor')
    expect(aim(motor, above(0.045, -0.046, 0.04), { turn: 0, under: false, now: null })).toMatchObject({ to: 'chassis.motorRight' })
  })
})
