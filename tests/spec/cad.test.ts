import { beforeAll, describe, expect, it } from 'vitest'
import { finish } from '../../src/cad/import/import.ts'
import { posesOf } from '../../src/cad/import/mount.ts'
import { loadKernel, type OcctKernel, type ShapeHandle } from '../../src/cad/kernel.ts'
import { makePart } from '../../src/cad/make-part.ts'
import { withFaces } from '../../src/app/build/seats.ts'
import { PartFile, type RobotFile, type Vec3 } from '../../src/core/format.ts'
import { compose, rotate, type Pose } from '../../src/core/math.ts'
import { LIBRARY } from '../../src/parts/library.ts'
import { readCsv, draftFrom } from '../../src/spec/sheet.ts'
import { readLayout } from '../../src/spec/layout.ts'
import { planFor, type Source } from '../../src/spec/spec.ts'
import { pieceOf, readAssembly } from '../../src/spec/step.ts'
import { ORIGINAL, shape, WALL_STOPPER } from './words.ts'

let k: OcctKernel
beforeAll(async () => {
  k = await loadKernel()
})

const matrix = ({ pos, quat }: Pose) => {
  const [x, y, z] = [rotate(quat, [1, 0, 0]), rotate(quat, [0, 1, 0]), rotate(quat, [0, 0, 1])]
  return [0, 1, 2].flatMap((r) => [x[r]!, y[r]!, z[r]!, pos[r]! * 1000])
}
/** A part as solids, from the same measurements the physics uses. */
function solidOf(part: PartFile, poses: (body: string) => Pose): ShapeHandle {
  return k.makeCompound(part.bodies.flatMap((b) => b.shapes.flatMap((s): ShapeHandle[] => {
    const at = matrix(compose(poses(b.id), s))
    if (s.type === 'box') return [k.transform(k.makeBoxFromCorners({ x: -s.size[0] * 500, y: -s.size[1] * 500, z: -s.size[2] * 500 }, { x: s.size[0] * 500, y: s.size[1] * 500, z: s.size[2] * 500 }), at)]
    if (s.type === 'cylinder') return [k.transform(k.translate(k.makeCylinder(s.radius * 1000, s.length * 1000), 0, 0, -s.length * 500), at)]
    if (s.type === 'sphere') return [k.transform(k.makeSphere(s.radius * 1000), at)]
    return []
  })))
}
/** A robot as a CAD program would save it. `turn` is how it's facing in the file. */
function stepOf(robot: RobotFile, names: Record<string, string>, turn: Pose, add: (doc: ReturnType<OcctKernel['createXCAFDocument']>) => { shape: ShapeHandle; name: string }[] = () => []): string {
  const poses = posesOf(robot, LIBRARY)
  const doc = k.createXCAFDocument()
  const top = doc.addShape(k.makeCompound([]), { name: 'Robot assembly' })
  const seen = new Map<string, number>()
  const put = (what: ShapeHandle, name: string) => {
    const n = (seen.get(name) ?? 0) + 1
    seen.set(name, n)
    doc.addReference(top, doc.addShape(what, { name }), { name: `${name}:${n}` })
  }
  for (const [instance, name] of Object.entries(names)) put(solidOf(LIBRARY.get(robot.parts[instance]!.part)!, (body) => compose(turn, poses.get(`${instance}.${body}`)!)), name)
  for (const { shape: s, name } of add(doc)) put(k.transform(s, matrix(turn)), name)
  return doc.exportSTEP()
}
const NAMES = { chassis: '2WD chassis plate', leftMotor: 'TT Motor', rightMotor: 'TT Motor', leftWheel: 'TT Wheel', rightWheel: 'TT Wheel', caster: 'Ball Caster', battery: '2S 18650 battery pack', uno: 'Arduino Uno R3', driver: 'TB6612FNG', sensor: 'HC-SR04' }
const AS_IS: Pose = { pos: [0, 0, 0], quat: [1, 0, 0, 0] }
/** Up is y and ahead is minus z, off to one side. */
const Y_UP: Pose = { pos: [0.3, -0.1, 0.05], quat: [0.5, -0.5, 0.5, -0.5] }
const cad = (text: string): Source => ({ kind: 'cad', file: 'robot.step', ...((a) => ({ name: a.name, pieces: a.pieces }))(readAssembly(k, text)) })
const mounts = (robot: RobotFile) => shape({ ...robot, wires: [] }).mounts

describe('a CAD assembly', () => {
  it.each([['the same way as ours', AS_IS], ['with y up', Y_UP]])('comes in with every part in its place, %s', (_, turn) => {
    const { plan } = planFor([cad(stepOf(ORIGINAL, NAMES, turn))], LIBRARY, [], {})
    expect(plan.findings.filter((f) => f.state === 'ask' || f.state === 'waits').map((f) => [f.text, f.note])).toEqual([])
    expect(shape({ ...plan.robot, wires: [] }).parts).toEqual(shape(ORIGINAL).parts)
    const [got, want] = [mounts(plan.robot), mounts(ORIGINAL)].map((all) => all.map((m) => JSON.parse(m) as [string, string, Vec3, number]))
    got!.forEach((m, i) => {
      expect([m[0], m[1]]).toEqual([want![i]![0], want![i]![1]])
      m[2].forEach((v, j) => expect(Math.abs(v - want![i]![2][j]!), m[0]).toBeLessThan(0.0015))
    })
    // A box looks the same turned halfway round, so that's pointed out and not decided in silence.
    for (const f of plan.findings.filter((x) => x.kind === 'place' && x.state === 'check')) expect(f.note).toMatch(/turned round|mm from/)
  })
})

/** The same robot on a plate of the person's own: wider, with rounded holes, and not in our library. */
const FRAME_NAMES = Object.fromEntries(Object.entries(NAMES).filter(([i]) => i !== 'chassis'))
const frame = () => {
  const [s] = LIBRARY.get('chassis-2wd')!.bodies[0]!.shapes
  if (s?.type !== 'box') throw new Error('Not a plate')
  const { size, pos: at } = s
  const corner = (side: number) => ({ x: (at[0] + (side * size[0]) / 2) * 1000, y: (at[1] + (side * size[1]) / 2) * 1000, z: (at[2] + (side * size[2]) / 2) * 1000 })
  return k.cut(k.makeBoxFromCorners(corner(-1), corner(1)), k.translate(k.makeCylinder(4, 20), 0, 0, -10))
}
const withFrame = () => stepOf(ORIGINAL, FRAME_NAMES, AS_IS, () => [
  { shape: frame(), name: 'Frame v3' },
  ...[0, 1, 2, 3].map((i) => ({ shape: k.translate(k.makeCylinder(1.5, 10), i * 10, 0, 0), name: 'M3 x 10 screw' })),
])

describe('a robot on a frame of the person’s own', () => {
  it('waits for what the frame is, then puts everything on it', async () => {
    const text = withFrame()
    const source = cad(text)
    const first = planFor([source], LIBRARY, [], {})
    const ask = first.plan.findings.find((f) => f.state === 'ask')!
    expect(ask).toMatchObject({ kind: 'part', question: { key: 'part Frame' } })
    expect(ask.question!.choices.map((c) => c.value)).toContain('make:pla')
    expect(first.plan.findings.filter((f) => f.state === 'ask')).toHaveLength(1)
    expect(Object.keys(first.plan.robot.parts)).toEqual([])
    expect(first.plan.findings.find((f) => f.text.includes('screws'))).toMatchObject({ state: 'out' })

    const { shapes, pieces } = readAssembly(k, text)
    const solid = await finish(pieceOf(k, shapes.get(pieces.find((p) => p.name === 'Frame v3')!.id)!, first.stand!), 1)
    const own = withFaces(makePart({ id: 'my-frame', name: 'Frame', material: 'acrylic', mass: solid.mass, surface: solid.surface, hulls: solid.collision.hulls }))
    // By hand: the plate less a hole 8 mm across, in acrylic.
    const [s] = LIBRARY.get('chassis-2wd')!.bodies[0]!.shapes
    const [x, y, z] = s!.type === 'box' ? s!.size : [0, 0, 0]
    expect(own.bodies[0]!.mass.value).toBeCloseTo((x! * y! - Math.PI * 0.004 ** 2) * z! * 1170, 5)

    const { plan } = planFor([source], new Map([...LIBRARY, [own.id, own]]), [], { 'part Frame': 'my-frame' })
    expect(plan.findings.filter((f) => f.state === 'ask' || f.state === 'waits').map((f) => [f.text, f.note])).toEqual([])
    expect(plan.findings.find((f) => f.kind === 'part' && f.text.startsWith('Frame'))).toMatchObject({ state: 'ok' })
    // Opened again later, its name alone is one of theirs. The frame may have changed since, a little or a lot.
    const later = (part: PartFile) => planFor([source], new Map([...LIBRARY, [part.id, part]]), [], {}).plan.findings.find((f) => f.kind === 'part' && f.text.startsWith('Frame'))!
    expect(later(own)).toMatchObject({ state: 'check', note: expect.stringContaining('This is the Frame you made before') })
    expect(later(own).question!.choices.map((c) => c.value)).toContain('make:pla')
    const shorter = withFaces(PartFile.parse({ ...own, ports: [], bodies: [{ ...own.bodies[0], shapes: [{ type: 'box', size: [0.178, 0.11, 0.003] }] }] }))
    expect(later(shorter)).toMatchObject({ state: 'check', note: expect.stringMatching(/^It’s 180 × 110 × 3 mm in the CAD file, and the Frame you made before is 178 × 110 × 3 mm/) })
    expect(Object.keys(plan.robot.parts)).toHaveLength(10)
    // Everything is where the drawing has it, or the plan says how far out it is.
    const poses = posesOf(plan.robot, new Map([...LIBRARY, [own.id, own]]))
    const was = posesOf(ORIGINAL, LIBRARY)
    const byPart = (robot: RobotFile, part: string) => Object.keys(robot.parts).filter((i) => robot.parts[i]!.part === part)
    for (const part of ['uno-r3', 'tb6612fng', 'battery-2s-18650', 'hc-sr04']) {
      const body = LIBRARY.get(part)!.bodies[0]!
      const mid = (p: Pose) => compose(p, { pos: body.shapes[0]!.pos, quat: [1, 0, 0, 0] }).pos
      const now = mid(poses.get(`${byPart(plan.robot, part)[0]}.${body.id}`)!)
      const then = mid(was.get(`${byPart(ORIGINAL, part)[0]}.${body.id}`)!)
      const [up, before] = [poses.get(`${byPart(plan.robot, part)[0]}.${body.id}`)!, was.get(`${byPart(ORIGINAL, part)[0]}.${body.id}`)!].map((p) => rotate(p.quat, [0, 0, 1]))
      expect(up!.map((v) => Math.round(v)), `which way up the ${part} is`).toEqual(before!.map((v) => Math.round(v)))
      const off = Math.hypot(...now.map((v, i) => v - then[i]! + (s!.pos[i] ?? 0)))
      const said = plan.findings.find((f) => f.kind === 'place' && f.instances.some((id) => plan.robot.parts[id]!.part === part))!
      const out = Number(/(\d+) mm from/.exec(said.note ?? '')?.[1] ?? 0) / 1000
      expect(Math.abs(off - out), `${part}: ${off} m, and it says ${said.note}`).toBeLessThan(0.004)
    }
  })
})

describe('a CAD file with a wiring list', () => {
  const wiring = `From,To
battery +,uno VIN
battery -,uno GND
battery +,driver VM
battery -,driver GND
uno 5V,driver VCC
uno 5,driver PWMA
driver AO1,left motor +
driver AO2,left motor -
driver BO1,right motor +
driver BO2,right motor -
uno 12,HC-SR04 trig
`
  const wires = (plan: ReturnType<typeof planFor>['plan']) => plan.findings.filter((f) => f.kind === 'wire').map((f) => [f.state, f.text, f.note])
  it('goes by which side a motor is on when the names don’t say', () => {
    const { plan } = planFor([cad(stepOf(ORIGINAL, NAMES, Y_UP)), { kind: 'written', file: 'wiring.csv', draft: draftFrom(null, [{ name: 'wiring', rows: readCsv(wiring) }]) }], LIBRARY, [], {})
    expect(wires(plan).filter(([state]) => state !== 'ok' && state !== 'check')).toEqual([])
    const left = plan.robot.wires.find((w) => w.from.endsWith('.AO1'))!.to.split('.')[0]
    expect(plan.robot.mounts.find((m) => m.port === `${left}.top`)?.to).toMatch(/motorLeft$/)
    expect(wires(plan).find(([, text]) => text!.includes('left motor +'))?.[2]).toContain('left')
  })
  it('keeps the names of a parts list, and only takes places from the CAD file', () => {
    const text = WALL_STOPPER.replace(/## Where[\s\S]*?(?=## Wiring)/, '')
    const { plan } = planFor([{ kind: 'written', file: 'spec.txt', draft: readLayout(text) }, cad(stepOf(ORIGINAL, NAMES, Y_UP))], LIBRARY, [], {})
    expect(plan.findings.filter((f) => f.state === 'ask' || f.state === 'waits').map((f) => [f.text, f.note])).toEqual([])
    expect(Object.keys(plan.robot.parts)).toHaveLength(10)
    expect(shape(plan.robot).nets).toEqual(shape(ORIGINAL).nets)
  })
})

describe('models that aren’t quite the size of ours', () => {
  // Downloaded models come from all sorts of people. Every side is up to a tenth out here, and every piece up to 3 mm away.
  it.each([1, 2, 3, 4, 5, 6])('still land in the right places, %i', (seed) => {
    let at = seed * 7919
    const wobble = () => ((at = (at * 48271) % 2147483647) / 2147483647) * 2 - 1
    const source = cad(stepOf(ORIGINAL, NAMES, seed % 2 ? AS_IS : Y_UP))
    if (source.kind !== 'cad') return
    for (const p of source.pieces) for (const i of [0, 1, 2] as const) {
      const [by, grow] = [0.003 * wobble(), 0.05 * wobble() * (p.max[i] - p.min[i])]
      p.min[i] += by - grow
      p.max[i] += by + grow
    }
    const { plan } = planFor([source], LIBRARY, [], {})
    expect(plan.findings.filter((f) => f.state === 'ask' || f.state === 'waits').map((f) => [f.text, f.note])).toEqual([])
    const places = (robot: RobotFile) => mounts(robot).map((m) => (JSON.parse(m) as string[]).slice(0, 2).join(' > ')).sort()
    expect(places(plan.robot)).toEqual(places(ORIGINAL))
  })
})

describe('what a CAD file can get wrong', () => {
  it('names a piece it doesn’t know', () => {
    const { plan } = planFor([cad(stepOf(ORIGINAL, { ...NAMES, driver: 'L298N Motor Driver' }, AS_IS))], LIBRARY, [], {})
    expect(plan.findings.filter((f) => f.state === 'ask').map((f) => f.question?.key)).toEqual(['part L298N Motor Driver'])
  })
  it('turns down a single part, and a file that’s cut off', () => {
    const doc = k.createXCAFDocument()
    doc.addShape(k.makeBoxFromCorners({ x: 0, y: 0, z: 0 }, { x: 10, y: 10, z: 10 }), { name: 'Cube' })
    const text = doc.exportSTEP()
    expect(() => readAssembly(k, text)).toThrow('Import tab')
    expect(() => readAssembly(k, text.slice(0, -200))).toThrow('stops partway')
  })
  it('takes the way it faces from the person', () => {
    const { plan, stand } = planFor([cad(stepOf(ORIGINAL, NAMES, AS_IS))], LIBRARY, [], { 'cad up': '+z', 'cad front': '-x' })
    expect(stand).toEqual({ up: '+z', front: '-x' })
    expect(plan.findings.find((f) => f.question?.key === 'cad front')).toMatchObject({ state: 'ok', text: 'Minus X is ahead' })
  })
})

describe('a part that would fit either way round', () => {
  it('is pointed out, and turns round when the person says so', () => {
    const source = cad(stepOf(ORIGINAL, NAMES, AS_IS))
    const uno = (answers: Record<string, string>) => {
      const { plan } = planFor([source], LIBRARY, [], answers)
      const f = plan.findings.find((x) => x.kind === 'place' && x.text.startsWith('Arduino'))!
      return { f, turn: plan.robot.mounts.find((m) => m.port.startsWith(`${f.instances[0]}.`))!.turn }
    }
    const first = uno({})
    expect(first).toMatchObject({ turn: 0, f: { state: 'check', question: { choices: [{ value: 'as drawn' }, { value: 'round' }] } } })
    expect(uno({ [first.f.question!.key]: 'as drawn' })).toMatchObject({ turn: 0, f: { state: 'ok' } })
    expect(uno({ [first.f.question!.key]: 'round' })).toMatchObject({ turn: 180, f: { state: 'ok' } })
  })
})

describe('a piece with a name we know and a size we don’t', () => {
  it('is pointed out', () => {
    const { rightWheel: _, ...rest } = NAMES
    const at = matrix([...posesOf(ORIGINAL, LIBRARY)].find(([body]) => body.startsWith('rightWheel.'))![1])
    const wheel = () => [{ shape: k.transform(k.scale(solidOf(LIBRARY.get('wheel-tt')!, () => AS_IS), { x: 0, y: 0, z: 0 }, 1.25), at), name: 'TT Wheel' }]
    const { plan } = planFor([cad(stepOf(ORIGINAL, rest, AS_IS, wheel))], LIBRARY, [], {})
    const [mine] = plan.findings.filter((f) => f.kind === 'part' && f.text.includes(' 78.8'))
    expect(mine).toMatchObject({ state: 'check', note: expect.stringMatching(/78.8 × 78.8 × 37.8 mm in the CAD file, and ours is 63 × 63 × 30.2 mm/), question: { choices: expect.arrayContaining([expect.objectContaining({ value: 'make:rubber' })]) } })
    expect(plan.findings.filter((f) => f.kind === 'part' && f.state !== 'ok')).toHaveLength(1)
  })
})
